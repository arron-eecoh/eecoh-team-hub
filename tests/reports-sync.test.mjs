/* The daily Reporting job, with fake Shopify, Meta, Google and Supabase: node tests/reports-sync.test.mjs */
import { runSync, normalizeShopify, parseStockSheet, normalizeMeta } from "../netlify/lib/reports-sync.mjs";
import { generateKeyPairSync } from "node:crypto";

let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };

const SHOP = { wk: { tableData: { rows: [
  { week: "2026-12-07", shipping_country: "Canada", net_items_sold: "40", net_sales: "1545.6", shipping_charges: "140.46", orders: "20" },
  { week: "2026-12-07", shipping_country: "United States", net_items_sold: "37", net_sales: "1439.33", shipping_charges: "296.43", orders: "25" },
  { week: "2026-12-07", shipping_country: null, net_items_sold: "20", net_sales: "600", shipping_charges: "0", orders: "16" },
  { week: "2026-11-30", shipping_country: "Canada", net_items_sold: "20", net_sales: "787.83", shipping_charges: "197.6", orders: "15" }
] }, parseErrors: [] }, all: { tableData: { rows: [{ shipping_country: "Canada", net_items_sold: "994" }, { shipping_country: "United States", net_items_sold: "766" }, { shipping_country: null, net_items_sold: "21" }] }, parseErrors: [] },
  inv: { nodes: [{ price: "33.99", inventoryItem: { inventoryLevels: { nodes: [{ location: { name: "1171 Elson Rd" }, quantities: [{ name: "on_hand", quantity: 5317 }, { name: "committed", quantity: 9 }, { name: "available", quantity: 5308 }] }] } } }] } };
const SHEET = [["TWWS stock tracker"], [], ["", "Envoy", "East", "Total"], ["Books received", "4454", "2856", "7310"], ["Sold outside our store (East site, etc.)", "204", "19", "223"], ["Books shipped from our store (enter from Shopify)", "", "", "1770"]];
const META = [{ date_start: "2026-12-07", date_stop: "2026-12-13", spend: "412.55", actions: [{ action_type: "omni_purchase", value: "9" }] }, { date_start: "2026-11-30", date_stop: "2026-12-06", spend: "380", actions: [] }];

/* 1. pure helpers */
const n = normalizeShopify(SHOP);
ok(n.weeks.length === 2 && n.weeks[0].week === "2026-11-30", "weeks sorted oldest first");
ok(n.weeks[1].ca.books === 40 && n.weeks[1].us.books === 37 && n.weeks[1].other.books === 20 && n.weeks[1].us.orders === 25, "books and orders split by country, no-country rows kept apart");
ok(n.sold.ca === 994 && n.sold.us === 766 && n.shopify.onHand === 5317 && n.shopify.committed === 9 && n.shopify.price === 33.99, "all-time sold by country and stock on hand");
ok(JSON.stringify(parseStockSheet(SHEET)) === JSON.stringify({ envoyReceived: 4454, eastReceived: 2856, envoyOutside: 204, eastOutside: 19, shippedTotal: 1770 }), "stock tracker Summary rows are read by their labels");
let threw = ""; try { parseStockSheet([["Something else"]]); } catch (e) { threw = e.message; }
ok(/Books received/.test(threw), "a changed tracker layout gives a clear error, not zeros");
const m = normalizeMeta(META);
ok(m["2026-12-07"].spend === 412.55 && m["2026-12-07"].purchases === 9 && m["2026-11-30"].purchases === 0, "Meta weekly spend and purchases by week start");
threw = ""; try { normalizeShopify({ wk: { parseErrors: [{ message: "bad" }], tableData: { rows: [] } }, all: { tableData: { rows: [] } } }); } catch (e) { threw = e.message; }
ok(/query error/.test(threw), "a ShopifyQL error isn't saved as zero sales");

/* 2. full runs with a fake network */
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const SA = JSON.stringify({ client_email: "hub-reporting@eecoh-hub.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) });
function net(opts = {}) {
  const calls = [], db = { row: opts.prev ? { data: opts.prev } : null };
  const f = async (url, init = {}) => {
    calls.push({ url, init });
    const res = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (url.includes("/rest/v1/docs?")) return res(db.row ? [db.row] : []);
    if (url.endsWith("/rest/v1/docs")) { db.saved = JSON.parse(init.body); db.headers = init.headers; return res(null, 201); }
    if (url.includes("myshopify.com")) return opts.shopFail ? res({ errors: [{ message: "Invalid API key" }] }, 401) : res({ data: SHOP });
    if (url.includes("graph.facebook.com")) return res({ data: META });
    if (url.includes("oauth2.googleapis.com")) { db.jwt = init.body; return res({ access_token: "ya29.test" }); }
    if (url.includes("sheets.googleapis.com")) { db.sheetAuth = init.headers.authorization; return res({ values: SHEET }); }
    return res({}, 404);
  };
  return { f, calls, db };
}
const SB = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service" };
const NOW = new Date("2026-12-18T10:00:00Z");

let r = await runSync({}, { fetch: net().f });
ok(!r.ok && /Supabase key missing/.test(r.error), "without the Supabase key nothing runs and it says why");

let x = net();
r = await runSync(Object.assign({}, SB), { fetch: x.f, now: NOW });
ok(x.db.saved && x.db.saved.col === "reports" && x.db.saved.id === "twws", "saves one record: reports/twws");
ok(["shopify", "meta", "sheet"].every(k => x.db.saved.data.status[k].state === "waiting"), "with no source keys every source says Waiting for key");
ok(!x.calls.some(c => /shopify|facebook|google/.test(c.url)), "and nothing is called without its key");
ok(/merge-duplicates/.test(x.db.headers.prefer), "saving merges into the existing row");

const prev = { weeks: [{ week: "2026-11-23", ca: { books: 1 } }], sold: { ca: 1 }, sheet: { envoyReceived: 1 }, source: "snapshot" };
x = net({ prev });
r = await runSync(Object.assign({ SHOPIFY_ADMIN_TOKEN: "shpat_x", SHOPIFY_STORE_DOMAIN: "twws.myshopify.com" }, SB), { fetch: x.f, now: NOW });
const d = x.db.saved.data;
ok(r.ok && d.status.shopify.state === "ok" && d.weeks.length === 2 && d.sold.ca === 994, "with only the Shopify key, Shopify is refreshed");
ok(d.sheet.envoyReceived === 1 && d.status.meta.state === "waiting", "the sources still waiting keep their last numbers");
const shopCall = x.calls.find(c => c.url.includes("myshopify.com"));
ok(shopCall.init.headers["X-Shopify-Access-Token"] === "shpat_x" && /admin\/api\/2026-10\/graphql\.json$/.test(shopCall.url), "Shopify is called read-only with the app token");
ok(d.source === "sync" && d.updatedAt === NOW.toISOString(), "the record says it came from the daily job and when");

x = net();
r = await runSync(Object.assign({ SHOPIFY_ADMIN_TOKEN: "t", SHOPIFY_STORE_DOMAIN: "twws.myshopify.com", META_ACCESS_TOKEN: "m", META_AD_ACCOUNT_ID: "act_4356149988034891", GOOGLE_SERVICE_ACCOUNT_JSON: SA }, SB), { fetch: x.f, now: NOW });
const all = x.db.saved.data;
ok(r.ok && ["shopify", "meta", "sheet"].every(k => all.status[k].state === "ok"), "with every key, all three sources refresh");
const metaCall = x.calls.find(c => c.url.includes("facebook"));
ok(/act_4356149988034891\/insights/.test(metaCall.url) && /time_increment=7/.test(metaCall.url) && decodeURIComponent(metaCall.url).includes('"since":"2026-09-21"'), "Meta: weekly buckets starting on a Monday 12 weeks back (" + decodeURIComponent(metaCall.url).match(/"since":"[\d-]+"/) + ")");
ok(all.ads["2026-12-07"].spend === 412.55, "Meta spend saved by week");
ok(/grant_type=urn%3Aietf%3Aparams%3Aoauth%3Agrant-type%3Ajwt-bearer&assertion=[\w-]+\.[\w-]+\.[\w-]+$/.test(x.db.jwt) && x.db.sheetAuth === "Bearer ya29.test", "Google: signs in with the service account and reads the Sheet read-only");
ok(all.sheet.envoyReceived === 4454 && all.sheet.eastOutside === 19, "stock tracker numbers saved");

x = net({ prev, shopFail: true });
r = await runSync(Object.assign({ SHOPIFY_ADMIN_TOKEN: "bad", SHOPIFY_STORE_DOMAIN: "twws.myshopify.com", GOOGLE_SERVICE_ACCOUNT_JSON: SA }, SB), { fetch: x.f, now: NOW });
ok(!r.ok && x.db.saved.data.status.shopify.state === "error" && /401/.test(x.db.saved.data.status.shopify.note), "a failing source is reported with its error");
ok(x.db.saved.data.weeks[0].week === "2026-11-23" && x.db.saved.data.status.sheet.state === "ok", "its last numbers stay, and the other sources still refresh");
ok(!JSON.stringify(x.db.saved.data).includes("bad") && !JSON.stringify(x.db.saved.data).includes("PRIVATE KEY"), "no key ever ends up in the saved record");

console.log(fails ? fails + " failed" : "all passed");
process.exit(fails ? 1 : 0);
