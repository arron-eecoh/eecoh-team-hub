/* Reporting data for the Hub: the Shopify numbers. Saved in Supabase (public.docs, col "reports", id "twws"); the Hub
   draws the charts from that record.
   This job owns only: weeks, sold, shopify, status.shopify, updatedAt, by, source. Everything else in the record (ads,
   sheet, status.meta, status.sheet, book, bookRates, claudeSync ...) is written by the daily Claude task and is kept as is.
   If Shopify can't be read, its last numbers stay and status.shopify.note says why.

   Keys (Netlify environment variables, never in the repo):
     SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_STORE_DOMAIN   app "EECOH Hub reporting". Every run asks for a fresh
                                                                      token (it lasts about 24 h); never save or log it.
     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY                          to save the record
   Optional: SHOPIFY_ADMIN_TOKEN (used only when the client id and secret aren't both set), SHOPIFY_API_VERSION, BOOK_SKU */
import { createSign } from "node:crypto";

export const DEFAULTS = {
  SHOPIFY_API_VERSION: "2026-10",
  BOOK_SKU: "TWWS-BOOK-1E-EN",
  WEEKS: 12
};
const num = v => { const n = parseFloat(String(v == null ? "" : v).replace(/[$,\s]/g, "")); return Number.isFinite(n) ? n : 0; };
const round = (n, d = 2) => Math.round(n * 10 ** d) / 10 ** d;
const COUNTRY = { Canada: "ca", "United States": "us" };

/* ---------- Shopify ---------- */
export const SHOPIFY_QUERY = (sku, weeks) => `{ wk: shopifyqlQuery(query: "FROM sales SHOW net_items_sold, net_sales, shipping_charges, orders GROUP BY week, shipping_country SINCE -${weeks}w UNTIL today ORDER BY week") { tableData { rows } parseErrors } all: shopifyqlQuery(query: "FROM sales SHOW net_items_sold GROUP BY shipping_country SINCE 2026-07-01 UNTIL today") { tableData { rows } parseErrors } inv: productVariants(first: 1, query: "sku:${sku}") { nodes { price inventoryItem { inventoryLevels(first: 10) { nodes { quantities(names: ["on_hand", "committed", "available"]) { name quantity } } } } } } }`;

/* the GraphQL answer → { weeks: [{ week, ca, us, other }], sold: { ca, us, other }, shopify: { onHand, committed, available, price } } */
export function normalizeShopify(data) {
  if (!data) throw new Error("Shopify sent no data");
  ["wk", "all"].forEach(k => { const e = data[k] && data[k].parseErrors; if (e && e.length) throw new Error("Shopify said: query error: " + JSON.stringify(e)); });
  ["wk", "all"].forEach(k => { if (!data[k] || !data[k].tableData) throw new Error("Shopify said: no sales data in the answer"); });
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
/* what went wrong, in Shopify's words: sign-in errors use error/error_description, GraphQL uses errors (a list or a text) */
const shopSaid = (j, status) => {
  const e = j.errors, t = Array.isArray(e) ? e.map(x => (x && x.message) || String(x)).join("; ") : e ? (typeof e === "string" ? e : JSON.stringify(e)) : [j.error, j.error_description].filter(Boolean).join(": ");
  return new Error("Shopify said: " + (t ? t + (status >= 400 ? " (" + status + ")" : "") : "error " + status + " with no details"));
};
const callShopify = async (f, url, init) => {
  let r; try { r = await f(url, init); } catch (e) { throw new Error("Couldn't reach Shopify: " + ((e && e.message) || e)); }
  return { r, j: (await r.json().catch(() => null)) || {} };
};
/* client credentials grant → { token, scopes }. scopes is null when Shopify doesn't list them. */
async function shopifyToken(env, f, store) {
  const { r, j } = await callShopify(f, "https://" + store + "/admin/oauth/access_token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded", accept: "application/json" },
    body: new URLSearchParams({ grant_type: "client_credentials", client_id: env.SHOPIFY_CLIENT_ID, client_secret: env.SHOPIFY_CLIENT_SECRET }).toString() });
  if (!r.ok || !j.access_token) throw shopSaid(j, r.status);
  return { token: j.access_token, scopes: typeof j.scope === "string" ? j.scope.split(/[\s,]+/).filter(Boolean) : null };
}
/* scopes Shopify refused for. One the token already has isn't missing (then it's another permission, like customer data). */
function missingScopes(errors, granted) {
  const has = s => !!granted && (granted.includes(s) || granted.includes(s.replace(/^read_/, "write_"))), out = new Set();
  (Array.isArray(errors) ? errors : []).forEach(e => {
    const x = (e && e.extensions) || {}, text = String(x.requiredAccess || (e && e.message) || "");
    if (x.code === "ACCESS_DENIED" || /access denied|required access|access scope/i.test((e && e.message) || "")) (text.match(/\b(?:read|write)_[a-z_]+/g) || []).forEach(s => { if (!has(s)) out.add(s); });
  });
  return [...out];
}
async function fetchShopify(env, f, secrets) {
  const store = String(env.SHOPIFY_STORE_DOMAIN).trim().replace(/^https?:\/\//, "").replace(/\/.*$/, "");
  const { token, scopes } = useGrant(env) ? await shopifyToken(env, f, store) : { token: env.SHOPIFY_ADMIN_TOKEN, scopes: null };
  secrets.push(token);
  const url = "https://" + store + "/admin/api/" + (env.SHOPIFY_API_VERSION || DEFAULTS.SHOPIFY_API_VERSION) + "/graphql.json";
  const { r, j } = await callShopify(f, url, { method: "POST", headers: { "content-type": "application/json", "X-Shopify-Access-Token": token }, body: JSON.stringify({ query: SHOPIFY_QUERY(env.BOOK_SKU || DEFAULTS.BOOK_SKU, DEFAULTS.WEEKS) }) });
  if (!r.ok || j.errors) {
    const miss = missingScopes(j.errors, scopes);
    throw miss.length ? new Error("Missing Shopify scope: " + miss.join(", ") + ". Add it to the app \"EECOH Hub reporting\" and approve it in the store.") : shopSaid(j, r.status);
  }
  return normalizeShopify(j.data);
}

/* ---------- Google sign-in: not used by Reporting, only by notify-run.mjs ---------- */
const b64url = s => Buffer.from(s).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
/* subject: the mailbox to act as (domain-wide delegation) */
export async function googleToken(sa, f, { scope = "https://www.googleapis.com/auth/spreadsheets.readonly", subject } = {}) {
  const now = Math.floor(Date.now() / 1000);
  const head = b64url(JSON.stringify({ alg: "RS256", typ: "JWT" })), claim = b64url(JSON.stringify(Object.assign({ iss: sa.client_email, scope, aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 }, subject ? { sub: subject } : {})));
  const sig = createSign("RSA-SHA256").update(head + "." + claim).sign(sa.private_key).toString("base64").replace(/=+$/, "").replace(/\+/g, "-").replace(/\//g, "_");
  const r = await f("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: "grant_type=" + encodeURIComponent("urn:ietf:params:oauth:grant-type:jwt-bearer") + "&assertion=" + head + "." + claim + "." + sig });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || !j.access_token) throw new Error("Google sign-in " + r.status + ": " + (j.error_description || j.error || ""));
  return j.access_token;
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
const useGrant = env => has(env, "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET");
export async function runSync(env, { fetch: f = fetch, by = "daily job", now = new Date() } = {}) {
  if (!has(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")) return { ok: false, error: "Supabase key missing (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)" };
  const at = now.toISOString(), secrets = [env.SHOPIFY_CLIENT_SECRET, env.SHOPIFY_CLIENT_ID, env.SHOPIFY_ADMIN_TOKEN, env.SUPABASE_SERVICE_ROLE_KEY];
  const clean = t => secrets.filter(x => x && x.length >= 6).reduce((s, x) => s.split(x).join("[hidden]"), String(t)).slice(0, 200);
  const missing = (!useGrant(env) && env.SHOPIFY_ADMIN_TOKEN ? ["SHOPIFY_STORE_DOMAIN"] : ["SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET", "SHOPIFY_STORE_DOMAIN"]).filter(k => !env[k]);
  let fresh = {}, shopify;
  if (missing.length) shopify = { state: "waiting", at, note: "Waiting for key: " + missing.join(", ") };
  else try { fresh = await fetchShopify(env, f, secrets); shopify = { state: "ok", at }; }
  catch (e) { shopify = { state: "error", at, note: clean((e && e.message) || e) }; }
  /* read the record only now, right before saving, so something the Claude task saved while Shopify was answering isn't lost */
  const prev = (await sbGet(env, f)) || {};
  await sbSave(env, f, Object.assign({}, prev, fresh, { status: Object.assign({}, prev.status, { shopify }), updatedAt: at, by, source: "sync" }));
  return { ok: shopify.state !== "error", status: { shopify } };
}
