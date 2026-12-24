/* Reporting data for the Hub: pulls Shopify, Meta Ads and the TWWS stock tracker Sheet with read-only keys,
   tidies them into one small record and saves it in Supabase (public.docs, col "reports", id "twws").
   The Hub draws the charts from that record. A source whose key is missing keeps its last numbers and shows
   "Waiting for key", so the job can run before every key is in.

   Keys (Netlify environment variables, never in the repo):
     SHOPIFY_ADMIN_TOKEN, SHOPIFY_STORE_DOMAIN           read-only custom app
     META_ACCESS_TOKEN, META_AD_ACCOUNT_ID               system user with ads_read
     GOOGLE_SERVICE_ACCOUNT_JSON                         service account that can view the stock tracker
     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY             to save the record
   Optional: SHOPIFY_API_VERSION, META_API_VERSION, STOCK_SHEET_ID, BOOK_SKU */
import { createSign } from "node:crypto";

export const DEFAULTS = {
  SHOPIFY_API_VERSION: "2026-10",
  META_API_VERSION: "v24.0",
  STOCK_SHEET_ID: "1O-o8WRSd3nwe-dX7vcUX0hfKM6SsnBooGo19iACkdD0",
  BOOK_SKU: "TWWS-BOOK-1E-EN",
  WEEKS: 12
};
const num = v => { const n = parseFloat(String(v == null ? "" : v).replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const COUNTRY = { Canada: "ca", "United States": "us" };

/* ---------- Shopify ---------- */
export const SHOPIFY_QUERY = (sku, weeks) => `{ wk: shopifyqlQuery(query: "FROM sales SHOW net_items_sold, net_sales, shipping_charges, orders GROUP BY week, shipping_country SINCE -${weeks}w UNTIL today ORDER BY week") { tableData { rows } parseErrors } all: shopifyqlQuery(query: "FROM sales SHOW net_items_sold GROUP BY shipping_country SINCE 2026-07-01 UNTIL today") { tableData { rows } parseErrors } inv: productVariants(first: 1, query: "sku:${sku}") { nodes { price inventoryItem { inventoryLevels(first: 10) { nodes { location { name } quantities(names: ["on_hand", "committed", "available"]) { name quantity } } } } } } }`;

/* the GraphQL answer → { weeks: [{ week, ca, us, other }], sold: { ca, us, other }, shopify: { onHand, committed, available, price } } */
export function normalizeShopify(data) {
  if (!data) throw new Error("Shopify sent no data");
  ["wk", "all"].forEach(k => { const e = data[k] && data[k].parseErrors; if (e && e.length) throw new Error("Shopify query error: " + JSON.stringify(e)); });
  const empty = () => ({ books: 0, sales: 0, ship: 0, orders: 0 }), byWeek = new Map();
  (data.wk.tableData.rows || []).forEach(r => {
    if (!byWeek.has(r.week)) byWeek.set(r.week, { week: r.week, ca: empty(), us: empty(), other: empty() });
    const w = byWeek.get(r.week)[COUNTRY[r.shipping_country] || "other"];
    w.books += num(r.net_items_sold); w.sales = round(w.sales + num(r.net_sales)); w.ship = round(w.ship + num(r.shipping_charges)); w.orders += num(r.orders);
  });
  const sold = { ca: 0, us: 0, other: 0 };
  (data.all.tableData.rows || []).forEach(r => { sold[COUNTRY[r.shipping_country] || "other"] += num(r.net_items_sold); });
  const shopify = { onHand: 0, committed: 0, available: 0, price: null };
  const v = data.inv && data.inv.nodes && data.inv.nodes[0];
  if (v) {
    shopify.price = num(v.price);
    v.inventoryItem.inventoryLevels.nodes.forEach(l => l.quantities.forEach(q => {
      if (q.name === "on_hand") shopify.onHand += q.quantity; else if (q.name === "committed") shopify.committed += q.quantity; else if (q.name === "available") shopify.available += q.quantity;
    }));
  }
  return { weeks: [...byWeek.values()].sort((a, b) => a.week.localeCompare(b.week)), sold, shopify };
}
async function fetchShopify(env, f) {
  const url = "https://" + env.SHOPIFY_STORE_DOMAIN + "/admin/api/" + (env.SHOPIFY_API_VERSION || DEFAULTS.SHOPIFY_API_VERSION) + "/graphql.json";
  const r = await f(url, { method: "POST", headers: { "content-type": "application/json", "X-Shopify-Access-Token": env.SHOPIFY_ADMIN_TOKEN }, body: JSON.stringify({ query: SHOPIFY_QUERY(env.BOOK_SKU || DEFAULTS.BOOK_SKU, DEFAULTS.WEEKS) }) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.errors) throw new Error("Shopify " + r.status + ": " + JSON.stringify(j.errors || j).slice(0, 300));
  return normalizeShopify(j.data);
}

/* ---------- Meta Ads ---------- */
/* insights rows (7-day buckets) → { "2026-12-07": { spend, purchases } } keyed by the bucket's first day */
export function normalizeMeta(rows) {
  const out = {};
  (rows || []).forEach(r => {
    const p = (r.actions || []).find(a => a.action_type === "omni_purchase" || a.action_type === "purchase");
    out[r.date_start] = { spend: round(num(r.spend)), purchases: p ? num(p.value) : 0 };
  });
  return out;
}
async function fetchMeta(env, f, since, until) {
  const v = env.META_API_VERSION || DEFAULTS.META_API_VERSION, act = String(env.META_AD_ACCOUNT_ID).replace(/^act_/, "");
  let url = "https://graph.facebook.com/" + v + "/act_" + act + "/insights?" + new URLSearchParams({ fields: "spend,actions", time_increment: "7", time_range: JSON.stringify({ since, until }), level: "account", limit: "100", access_token: env.META_ACCESS_TOKEN });
  const rows = [];
  for (let page = 0; url && page < 10; page++) {
    const r = await f(url), j = await r.json().catch(() => ({}));
    if (!r.ok || j.error) throw new Error("Meta " + r.status + ": " + ((j.error && j.error.message) || "").slice(0, 300));
    rows.push(...(j.data || [])); url = j.paging && j.paging.next;
  }
  return normalizeMeta(rows);
}

/* ---------- Stock tracker (Google Sheet) ---------- */
/* Summary tab rows → books received and sold outside the store, per warehouse */
export function parseStockSheet(values) {
  const find = re => (values || []).find(r => re.test(String(r[0] || "")));
  const rec = find(/^Books received/i), out = find(/^Sold outside our store/i), shipped = find(/^Books shipped from our store/i);
  if (!rec) throw new Error('The stock tracker has no "Books received" row on the Summary tab');
  return { envoyReceived: num(rec[1]), eastReceived: num(rec[2]), envoyOutside: out ? num(out[1]) : 0, eastOutside: out ? num(out[2]) : 0, shippedTotal: shipped ? num(shipped[3]) : null };
}
const b64url = s => Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
/* also used by notify-run.mjs, with its own scope; subject: the mailbox to act as (domain-wide delegation) */
export async function googleToken(sa, f, { scope = "https://www.googleapis.com/auth/spreadsheets.readonly", subject } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })), claim = b64url(JSON.stringify(Object.assign({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }, subject ? { sub: subject } : {})));
  const sig = createSign("RSA-SHA256").update(head + "." + claim).sign(sa.private_key).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const r = await f("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + head + "." + claim + "." + sig });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Google sign-in " + r.status + ": " + (j.error_description || j.error || ""));
  return j.access_token;
}
async function fetchSheet(env, f) {
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), token = await googleToken(sa, f);
  const r = await f("https://sheets.googleapis.com/v4/spreadsheets/" + (env.STOCK_SHEET_ID || DEFAULTS.STOCK_SHEET_ID) + "/values/" + encodeURIComponent("Summary!A1:E30"), { headers: { authorization: "Bearer " + token } });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error("Google Sheets " + r.status + ": " + ((j.error && j.error.message) || "").slice(0, 300));
  return parseStockSheet(j.values);
}

/* ---------- Supabase ---------- */
async function sbGet(env, f) {
  const r = await f(env.SUPABASE_URL + "/rest/v1/docs?col=eq.reports&id=eq.twws&select=data", { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY } });
  if (!r.ok) throw new Error("Supabase read " + r.status);
  const rows = await r.json(); return rows[0] ? rows[0].data : null;
}
async function sbSave(env, f, data) {
  const r = await f(env.SUPABASE_URL + "/rest/v1/docs", { method: "POST", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ col: "reports", id: "twws", data }) });
  if (!r.ok) throw new Error("Supabase save " + r.status + ": " + (await r.text()).slice(0, 300));
}

/* ---------- one run ---------- */
const has = (env, ...k) => k.every(x => env[x]);
export async function runSync(env, { fetch: f = fetch, by = "daily job", now = new Date() } = {}) {
  if (!has(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")) return { ok: false, error: "Supabase key missing (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)" };
  const prev = (await sbGet(env, f)) || {};
  const at = now.toISOString(), status = Object.assign({}, prev.status), next = Object.assign({}, prev);
  /* Meta's 7-day buckets start on "since", so start on a Monday to line up with Shopify's weeks */
  const mon = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())); mon.setUTCDate(mon.getUTCDate() - ((mon.getUTCDay() + 6) % 7) - DEFAULTS.WEEKS * 7);
  const until = at.slice(0, 10), since = mon.toISOString().slice(0, 10);

  const step = async (key, needs, run) => {
    if (!has(env, ...needs)) { status[key] = { state: "waiting", at, note: "Waiting for key: " + needs.join(", ") }; return; }
    try { await run(); status[key] = { state: "ok", at }; }
    catch (e) { status[key] = { state: "error", at, note: String(e.message || e).slice(0, 300) }; }
  };
  await step("shopify", ["SHOPIFY_ADMIN_TOKEN", "SHOPIFY_STORE_DOMAIN"], async () => { const s = await fetchShopify(env, f); next.weeks = s.weeks; next.sold = s.sold; next.shopify = s.shopify; });
  await step("meta", ["META_ACCESS_TOKEN", "META_AD_ACCOUNT_ID"], async () => { next.ads = await fetchMeta(env, f, since, until); });
  await step("sheet", ["GOOGLE_SERVICE_ACCOUNT_JSON"], async () => { next.sheet = await fetchSheet(env, f); });
  next.status = status; next.updatedAt = at; next.by = by; next.source = "sync";
  await sbSave(env, f, next);
  return { ok: Object.values(status).every(s => s.state !== "error"), status };
}
