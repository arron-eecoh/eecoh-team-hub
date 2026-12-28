/* Reporting data for the Hub: the Shopify numbers. Saved in Supabase (public.docs, col "reports", id "twws"); the Hub
   draws the charts from that record.
   This job owns only: weeks, sold, shopify, status.shopify, updatedAt, by, source. Everything else in the record (ads,
   sheet, status.meta, status.sheet, book, bookRates, claudeSync ...) is written by the daily Claude task and is kept as is.
   If Shopify can't be read, its last numbers stay and status.shopify.note says why.
   Two more records: reports/clarity (landing page numbers, one entry a day, daily job only) and the collection "changes"
   (Change log: this job adds the first entry once, and one when the book price changes).

   Keys (Netlify environment variables, never in the repo):
     SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_STORE_DOMAIN   app "EECOH Hub reporting". Every run asks for a fresh
                                                                      token (it lasts about 24 h); never save or log it.
     SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY                          to save the record
     CLARITY_API_TOKEN                                                Clarity's Data Export API; never save or log it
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

/* ---------- Clarity (landing page) ----------
   Clarity only hands out the last 1 to 3 days, so each day has to be saved the day after or it's gone. About 10 calls a day
   are allowed: one per run, a second only if the first never got a proper answer, none if the day is already saved. */
export const CLARITY_URL = "https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1";
const CLARITY_TRIES = 2, CLARITY_TIMEOUT = 10000;
export const torontoDay = d => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Toronto", year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
/* the answer covers the last 24 hours. At 5:00 am Toronto that is yesterday, so it's saved under the day its middle falls on. */
export const clarityDay = now => torontoDay(new Date(now.getTime() - 12 * 3600e3));
/* the answer is [{ metricName, information: [{ ... }] }]. A number Clarity doesn't send is null, never 0.
   raw keeps the same metrics as Clarity sent them (numbers only): a day can't be asked for again if a name here turns out wrong. */
export function normalizeClarity(list) {
  if (!Array.isArray(list)) throw new Error("Clarity said: an answer in a format we don't know");
  const key = t => String(t || "").toLowerCase().replace(/[^a-z]/g, "").replace(/count$/, "").replace(/s$/, ""), by = {};
  list.forEach(m => { const row = m && Array.isArray(m.information) && m.information[0]; if (row && typeof row === "object") by[key(m.metricName)] = row; });
  const get = (metric, ...names) => {
    const row = by[metric] || {};
    for (const n of names) { const k = Object.keys(row).find(x => x.toLowerCase() === n.toLowerCase()), v = k == null || row[k] == null || row[k] === "" ? NaN : Number(row[k]); if (Number.isFinite(v)) return round(v); }
    return null;
  };
  const day = {
    sessions: get("traffic", "totalSessionCount"),
    users: get("traffic", "distinctUserCount", "distantUserCount" /* Clarity's own spelling in some answers */),
    pagesPerSession: get("traffic", "pagesPerSessionPercentage", "pagesPerSession"),
    scrollDepth: get("scrolldepth", "averageScrollDepth"),
    engagementSeconds: get("engagementtime", "activeTime"),
    deadClicks: get("deadclick", "subTotal"), rageClicks: get("rageclick", "subTotal"), quickBacks: get("quickbackclick", "subTotal")
  };
  if (day.sessions == null) throw new Error("Clarity's answer has no session count");
  const raw = {};
  ["traffic", "scrolldepth", "engagementtime", "deadclick", "rageclick", "quickbackclick"].forEach(m => {
    const nums = Object.entries(by[m] || {}).filter(([, v]) => v != null && v !== "" && typeof v !== "boolean" && Number.isFinite(Number(v))).map(([k, v]) => [k, Number(v)]);
    if (nums.length) raw[m] = Object.fromEntries(nums);
  });
  return { day, raw };
}
async function fetchClarity(env, f, wait) {
  let last;
  for (let i = 0; i < CLARITY_TRIES; i++) {
    if (i) await wait(1500);
    let r; try { r = await f(CLARITY_URL, { method: "GET", headers: { authorization: "Bearer " + env.CLARITY_API_TOKEN, accept: "application/json" }, signal: AbortSignal.timeout(CLARITY_TIMEOUT) }); }
    catch (e) { last = new Error("Couldn't reach Clarity: " + ((e && e.message) || e)); continue; }
    if (r.ok) return normalizeClarity(await r.json().catch(() => null));
    const said = String(await r.text().catch(() => "")).replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
    last = new Error(r.status === 401 || r.status === 403 ? "Clarity refused the key (" + r.status + "). Make a new one in Clarity and update CLARITY_API_TOKEN." : r.status === 429 ? "Clarity's daily limit is used up (429)" : "Clarity said: error " + r.status + (said ? ": " + said : ""));
    if (r.status < 500) break; /* asking again won't help */
  }
  throw last;
}
/* → status. Never throws, so it can't stop the Shopify step (nor the other way round). */
async function clarityStep(env, f, { now, clean, wait }) {
  const at = now.toISOString(), day = clarityDay(now);
  let status, got = null;
  try {
    const prev = (await sbGet(env, f, "reports", "clarity")) || {};
    if (!env.CLARITY_API_TOKEN) status = { state: "waiting", at, note: "Waiting for key: CLARITY_API_TOKEN" };
    else if (prev.days && prev.days[day]) return prev.status || { state: "ok", at };
    else try { got = await fetchClarity(env, f, wait); status = { state: "ok", at, note: "Saved " + day }; }
    catch (e) { status = { state: "error", at, note: clean((e && e.message) || e) }; }
    const save = async () => {
      const cur = (await sbGet(env, f, "reports", "clarity")) || {};
      await sbSave(env, f, Object.assign({}, cur, { days: Object.assign({}, cur.days, got ? { [day]: got.day } : {}), raw: Object.assign({}, cur.raw, got ? { [day]: got.raw } : {}), status }), "reports", "clarity");
    };
    try { await save(); } catch (e) { await wait(1500); await save(); } /* the day can't be asked for again tomorrow */
    return status;
  } catch (e) { return { state: "error", at, note: clean("Not saved. " + ((e && e.message) || e)) }; }
}

/* ---------- Change log (collection "changes") ---------- */
export const FIRST_CHANGE = { date: "2026-12-17", kind: "landing", title: "Landing v1_67", note: "New first screen: $33.99 price, Winter Sale 15% off, coloring pages and free shipping 3+ pills" };
/* once, ever: meta/changes remembers it, so deleting the entry in the Hub doesn't bring it back */
async function seedChanges(env, f, at) {
  const m = await sbGet(env, f, "meta", "changes"); if (m && m.seeded) return;
  if (!(await sbGet(env, f, "changes", "first-landing-v1-67"))) await sbSave(env, f, Object.assign({}, FIRST_CHANGE, { by: "daily job", at }), "changes", "first-landing-v1-67");
  await sbSave(env, f, Object.assign({}, m, { seeded: at }), "meta", "changes");
}
const usd = n => "$" + n.toFixed(2);
async function priceChange(env, f, was, is, prevAt, now) {
  const date = torontoDay(now);
  await sbSave(env, f, { date, kind: "price", title: "Price " + usd(was) + " → " + usd(is), note: "Found by the Shopify check" + (prevAt ? "; it changed after the check on " + torontoDay(new Date(prevAt)) : "") + ".", by: "daily job", at: now.toISOString() },
    "changes", "price-" + date + "-" + Math.round(was * 100) + "-" + Math.round(is * 100));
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
async function sbGet(env, f, col = "reports", id = "twws") {
  const r = await f(env.SUPABASE_URL + "/rest/v1/docs?col=eq." + col + "&id=eq." + id + "&select=data", { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY } });
  if (!r.ok) throw new Error("Supabase read " + r.status);
  const rows = await r.json(); return rows[0] ? rows[0].data : null;
}
async function sbSave(env, f, data, col = "reports", id = "twws") {
  const r = await f(env.SUPABASE_URL + "/rest/v1/docs", { method: "POST", headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY, "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal" }, body: JSON.stringify({ col, id, data }) });
  if (!r.ok) throw new Error("Supabase save " + r.status + ": " + (await r.text()).slice(0, 300));
}

/* ---------- one run ---------- */
const has = (env, ...k) => k.every(x => env[x]);
const useGrant = env => has(env, "SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET");
/* clarity: true only from the daily job; "Refresh now" leaves it out to save Clarity's daily limit */
export async function runSync(env, { fetch: f = fetch, by = "daily job", now = new Date(), clarity = false, wait = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  if (!has(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")) return { ok: false, error: "Supabase key missing (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)" };
  const secrets = [env.SHOPIFY_CLIENT_SECRET, env.SHOPIFY_CLIENT_ID, env.SHOPIFY_ADMIN_TOKEN, env.SUPABASE_SERVICE_ROLE_KEY, env.CLARITY_API_TOKEN];
  const clean = t => secrets.filter(x => x && x.length >= 6).reduce((s, x) => s.split(x).join("[hidden]"), String(t)).slice(0, 200);
  /* side by side: a slow Shopify doesn't use up Clarity's time, and each one saves its own record */
  const land = clarity ? clarityStep(env, f, { now, clean, wait }) : null;
  let shopify, failed = null;
  try { shopify = await shopifyStep(env, f, { now, by, clean, secrets }); } catch (e) { failed = e; }
  const status = Object.assign({}, shopify ? { shopify } : {}, land ? { clarity: await land } : {});
  if (failed) { if (!land) throw failed; return { ok: false, error: clean((failed && failed.message) || failed), status }; }
  return { ok: Object.values(status).every(s => s.state !== "error"), status };
}
async function shopifyStep(env, f, { now, by, clean, secrets }) {
  const at = now.toISOString();
  const missing = (!useGrant(env) && env.SHOPIFY_ADMIN_TOKEN ? ["SHOPIFY_STORE_DOMAIN"] : ["SHOPIFY_CLIENT_ID", "SHOPIFY_CLIENT_SECRET", "SHOPIFY_STORE_DOMAIN"]).filter(k => !env[k]);
  let fresh = {}, shopify;
  if (missing.length) shopify = { state: "waiting", at, note: "Waiting for key: " + missing.join(", ") };
  else try { fresh = await fetchShopify(env, f, secrets); shopify = { state: "ok", at }; }
  catch (e) { shopify = { state: "error", at, note: clean((e && e.message) || e) }; }
  /* the Change log is extra: if it can't be saved, the numbers still are, and it's tried again on the next run */
  const logNote = e => { shopify.changes = clean("Change log not updated: " + ((e && e.message) || e)); };
  try { await seedChanges(env, f, at); } catch (e) { logNote(e); }
  const before = fresh.shopify ? await sbGet(env, f) : null, was = before && before.shopify && before.shopify.price;
  if (fresh.shopify && was) {
    if (!fresh.shopify.price) fresh.shopify.price = was; /* no price in this answer: keep the last one to compare with */
    else if (fresh.shopify.price !== was) try { await priceChange(env, f, was, fresh.shopify.price, before.status && before.status.shopify && before.status.shopify.state === "ok" ? before.status.shopify.at : "", now); }
    catch (e) { fresh.shopify.price = was; logNote(e); }
  }
  /* read the record only now, right before saving, so something the Claude task saved while Shopify was answering isn't lost */
  const prev = (await sbGet(env, f)) || {};
  await sbSave(env, f, Object.assign({}, prev, fresh, { status: Object.assign({}, prev.status, { shopify }), updatedAt: at, by, source: "sync" }));
  return shopify;
}
