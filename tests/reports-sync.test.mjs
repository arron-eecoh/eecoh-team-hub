/* The daily Reporting job, with a fake Shopify and Supabase (no real network): node tests/reports-sync.test.mjs */
import { runSync, normalizeShopify, normalizeClarity, clarityDay, FIRST_CHANGE } from "../netlify/lib/reports-sync.mjs";
import dailyJob from "../netlify/functions/reports-sync.mjs";
import refresh from "../netlify/functions/reports-refresh.mjs";

let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };

const SHOP = { wk: { tableData: { rows: [
  { week: "2026-12-07", shipping_country: "Canada", net_items_sold: "40", net_sales: "1545.6", shipping_charges: "140.46", orders: "20" },
  { week: "2026-12-07", shipping_country: "United States", net_items_sold: "37", net_sales: "1439.33", shipping_charges: "296.43", orders: "25" },
  { week: "2026-12-07", shipping_country: null, net_items_sold: "20", net_sales: "600", shipping_charges: "0", orders: "16" },
  { week: "2026-11-30", shipping_country: "Canada", net_items_sold: "20", net_sales: "787.83", shipping_charges: "197.6", orders: "15" }
] }, parseErrors: [] }, all: { tableData: { rows: [{ shipping_country: "Canada", net_items_sold: "994" }, { shipping_country: "United States", net_items_sold: "766" }, { shipping_country: null, net_items_sold: "21" }] }, parseErrors: [] },
  inv: { nodes: [{ price: "33.99", inventoryItem: { inventoryLevels: { nodes: [{ location: { name: "1171 Elson Rd" }, quantities: [{ name: "on_hand", quantity: 5317 }, { name: "committed", quantity: 9 }, { name: "available", quantity: 5308 }] }] } } }] } };

/* 1. pure helpers */
const n = normalizeShopify(SHOP);
ok(n.weeks.length === 2 && n.weeks[0].week === "2026-11-30", "weeks sorted oldest first");
ok(n.weeks[1].ca.books === 40 && n.weeks[1].us.books === 37 && n.weeks[1].other.books === 20 && n.weeks[1].us.orders === 25, "books and orders split by country, no-country rows kept apart");
ok(n.sold.ca === 994 && n.sold.us === 766 && n.shopify.onHand === 5317 && n.shopify.committed === 9 && n.shopify.price === 33.99, "all-time sold by country and stock on hand");
let threw = ""; try { normalizeShopify({ wk: { parseErrors: [{ message: "bad" }], tableData: { rows: [] } }, all: { tableData: { rows: [] } } }); } catch (e) { threw = e.message; }
ok(/query error/.test(threw), "a ShopifyQL error isn't saved as zero sales");

threw = ""; try { normalizeShopify({ wk: null, all: null }); } catch (e) { threw = e.message; }
ok(/no sales data/.test(threw), "an empty answer gives a clear error, not zeros");

/* 2. full runs with a fake network. Anything that isn't Shopify or Supabase throws. */
const TOKEN = "shpat_fresh_token_123", SECRET = "shpss_client_secret_456", ID = "client-id-789";
const SB = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SERVICE_ROLE_KEY: "service-role-key" };
const APP = { SHOPIFY_CLIENT_ID: ID, SHOPIFY_CLIENT_SECRET: SECRET, SHOPIFY_STORE_DOMAIN: "twws.myshopify.com" };
const ALL_SCOPES = "read_reports,read_products,read_inventory";
const NOW = new Date("2026-12-18T10:00:00Z"), CLARITY = "clarity-token-abc-999";
const everyCall = [];
function net(opts = {}) {
  const calls = [], db = { data: opts.prev ? JSON.parse(JSON.stringify(opts.prev)) : null }, docs = JSON.parse(JSON.stringify(opts.docs || {}));
  const f = async (url, init = {}) => {
    url = String(url); calls.push({ url, init }); everyCall.push(url);
    const res = (body, status = 200) => ({ ok: status < 300, status, json: async () => { if (typeof body === "string") throw new SyntaxError("not JSON"); return body; }, text: async () => JSON.stringify(body) });
    if (url.includes("/auth/v1/user")) return opts.user ? res({ email: opts.user }) : res({}, 401);
    /* the other records (reports/clarity, changes, meta/changes) */
    const other = url.includes("/rest/v1/docs?") ? url.match(/col=eq\.([^&]+)&id=eq\.([^&]+)/).slice(1).join("/") : url.endsWith("/rest/v1/docs") ? (b => b.col + "/" + b.id)(JSON.parse(init.body)) : null;
    if (other && other !== "reports/twws") {
      if (init.method !== "POST") return res(docs[other] ? [{ data: JSON.parse(JSON.stringify(docs[other])) }] : []);
      if (opts.failSave && opts.failSave(other)) return res({ message: "no" }, 500);
      docs[other] = JSON.parse(init.body).data; return res(null, 201);
    }
    if (url.startsWith("https://www.clarity.ms/")) { const a = [].concat(opts.clarity || [])[calls.filter(c => c.url === url).length - 1]; if (!a) throw new Error("unexpected Clarity call"); if (a.down) throw new TypeError("fetch failed " + CLARITY); return res(a.body, a.status); }
    if (url.includes("/rest/v1/docs?")) return res(db.data ? [{ data: JSON.parse(JSON.stringify(db.data)) }] : []);
    if (url.endsWith("/rest/v1/docs")) { db.saved = JSON.parse(init.body); db.data = db.saved.data; db.headers = init.headers; return res(null, 201); }
    if (url.endsWith("/admin/oauth/access_token")) { if (opts.down) throw new TypeError("fetch failed"); return opts.token ? res(...opts.token) : res({ access_token: TOKEN, scope: ALL_SCOPES, expires_in: 86399 }); }
    if (url.includes("/admin/api/")) { if (opts.during) opts.during(db); return opts.gql ? res(...opts.gql) : res({ data: SHOP }); }
    throw new Error("unexpected request: " + url);
  };
  return { f, calls, db, docs, land: () => calls.filter(c => c.url.includes("clarity.ms")), shop: () => calls.filter(c => c.url.includes("myshopify.com")) };
}
const run = async (opts, env) => { const x = net(opts); x.r = await runSync(Object.assign({}, SB, env), { fetch: x.f, now: NOW }); x.d = x.db.saved && x.db.saved.data; x.st = x.d && x.d.status.shopify; return x; };
const clean = (x, ...more) => { const t = JSON.stringify([x.db.saved, x.r, ...more]); return ![TOKEN, SECRET, ID, SB.SUPABASE_SERVICE_ROLE_KEY].some(k => t.includes(k)); };

let r = await runSync({}, { fetch: net().f });
ok(!r.ok && /Supabase key missing/.test(r.error), "without the Supabase key nothing runs and it says why");

/* the client credentials grant */
let x = await run({}, APP);
const [tok, gql] = x.shop(), form = new URLSearchParams(tok.init.body);
ok(tok.url === "https://twws.myshopify.com/admin/oauth/access_token" && tok.init.method === "POST" && tok.init.headers["content-type"] === "application/x-www-form-urlencoded", "asks the store for a token (POST, form)");
ok([...form.keys()].sort().join() === "client_id,client_secret,grant_type" && form.get("grant_type") === "client_credentials" && form.get("client_id") === ID && form.get("client_secret") === SECRET, "with grant_type=client_credentials, the client id and the secret, nothing else");
ok(gql.init.headers["X-Shopify-Access-Token"] === TOKEN && /\/admin\/api\/2026-10\/graphql\.json$/.test(gql.url) && /^\{ wk: shopifyqlQuery/.test(JSON.parse(gql.init.body).query), "the numbers are read with that token, with a query (no changes)");
ok(x.r.ok && x.st.state === "ok" && x.d.weeks.length === 2 && x.d.sold.ca === 994 && x.d.shopify.available === 5308 && x.d.shopify.price === 33.99, "sales, sold by country and stock are saved");
ok(x.db.saved.col === "reports" && x.db.saved.id === "twws" && /merge-duplicates/.test(x.db.headers.prefer) && x.d.source === "sync" && x.d.updatedAt === NOW.toISOString(), "in reports/twws, with when and by what");
ok(clean(x), "no token, client id or secret in the record or the result");
const again = net(); await runSync({ ...SB, ...APP }, { fetch: again.f }); await runSync({ ...SB, ...APP }, { fetch: again.f });
ok(again.calls.filter(c => c.url.endsWith("/access_token")).length === 2, "every run asks for a fresh token");
x = await run({}, { ...APP, SHOPIFY_STORE_DOMAIN: "https://twws.myshopify.com/" });
ok(x.st.state === "ok" && x.shop()[0].url === tok.url, "a store domain pasted with https:// still works");

/* the old token is only a fallback */
x = await run({}, { ...APP, SHOPIFY_ADMIN_TOKEN: "shpat_old_token" });
ok(x.shop()[1].init.headers["X-Shopify-Access-Token"] === TOKEN, "with both, the client credentials win over SHOPIFY_ADMIN_TOKEN");
x = await run({}, { SHOPIFY_ADMIN_TOKEN: "shpat_old_token", SHOPIFY_STORE_DOMAIN: "twws.myshopify.com" });
ok(x.st.state === "ok" && x.shop().length === 1 && x.shop()[0].init.headers["X-Shopify-Access-Token"] === "shpat_old_token", "SHOPIFY_ADMIN_TOKEN is used only without them");

/* everything the Claude task writes survives */
const PREV = { weeks: [{ week: "2026-11-23", ca: { books: 1 } }], sold: { ca: 1 }, shopify: { onHand: 7 }, ads: { "2026-12-07": { spend: 412.55, purchases: 9 } }, sheet: { envoyReceived: 4454 },
  book: { title: "TWWS", nested: { a: [1, 2] } }, bookRates: { ca: 1.5 }, claudeSync: { at: "2026-12-18T10:23:00Z", ok: true }, somethingNew: [1, { b: 2 }], source: "snapshot",
  status: { shopify: { state: "waiting" }, meta: { state: "ok", at: "2026-12-18T10:23:00Z", note: "Daily Claude task" }, sheet: { state: "ok", at: "2026-12-18T10:23:00Z", note: "Daily Claude task" }, extra: { state: "ok" } } };
const theirs = d => { const c = JSON.parse(JSON.stringify(d)); ["weeks", "sold", "shopify", "updatedAt", "by", "source"].forEach(k => delete c[k]); delete c.status.shopify; return JSON.stringify(Object.keys(c).sort().map(k => [k, c[k]])); };
const denied = scope => [{ errors: [{ message: "Access denied for shopifyqlQuery field. Required access: `" + scope + "` access scope.", extensions: { code: "ACCESS_DENIED", requiredAccess: "`" + scope + "` access scope." }, path: ["wk"] }], data: null }];
const OTHER_KEYS = { META_ACCESS_TOKEN: "m", META_AD_ACCOUNT_ID: "1", GOOGLE_SERVICE_ACCOUNT_JSON: "{}" };
for (const [name, opts, env] of [["a good run", {}, APP], ["a run with no Shopify key", {}, {}], ["a failed run", { token: [{ error: "invalid_client" }, 401] }, APP], ["a run with old Meta and Google keys still set", {}, { ...APP, ...OTHER_KEYS }]]) {
  x = await run({ prev: PREV, ...opts }, env);
  ok(theirs(x.d) === theirs(PREV), "ads, sheet, book, bookRates, claudeSync, status.meta, status.sheet and unknown fields are unchanged after " + name);
}
x = await run({ prev: PREV, during: db => { db.data.ads = { "2026-12-14": { spend: 1, purchases: 1 } }; db.data.status.meta.at = "2026-12-19T10:23:00Z"; } }, APP);
ok(x.d.ads["2026-12-14"] && x.d.status.meta.at === "2026-12-19T10:23:00Z" && x.d.sold.ca === 994, "numbers the Claude task saves while Shopify is answering aren't lost");

/* status notes */
x = await run({ prev: PREV }, {});
ok(x.st.state === "waiting" && x.st.note === "Waiting for key: SHOPIFY_CLIENT_ID, SHOPIFY_CLIENT_SECRET, SHOPIFY_STORE_DOMAIN" && !x.shop().length, "no keys: waiting, names them, and Shopify isn't called");
x = await run({}, { ...APP, SHOPIFY_CLIENT_SECRET: "" });
ok(x.st.note === "Waiting for key: SHOPIFY_CLIENT_SECRET", "one key missing: only that one is named");
x = await run({ prev: PREV, token: [{ error: "invalid_client", error_description: "Bad secret " + SECRET }, 401] }, APP);
ok(!x.r.ok && x.st.state === "error" && x.st.note === "Shopify said: invalid_client: Bad secret [hidden] (401)" && clean(x), "sign-in refused: Shopify's words, with any secret hidden");
ok(x.d.weeks[0].week === "2026-11-23" && x.d.sold.ca === 1 && x.d.shopify.onHand === 7, "and the last numbers stay");
x = await run({ token: ["<html>Oops</html>", 400] }, APP);
ok(x.st.note === "Shopify said: error 400 with no details", "a web page instead of an answer is still a short note");
x = await run({ down: true }, APP);
ok(x.st.state === "error" && x.st.note === "Couldn't reach Shopify: fetch failed", "no connection to Shopify says so");
x = await run({ gql: [{ errors: "[API] Invalid API key or access token " + TOKEN }, 401] }, APP);
ok(/^Shopify said: \[API\] Invalid API key/.test(x.st.note) && clean(x), "an error on the numbers: Shopify's words, token hidden");
x = await run({ gql: [{ errors: [{ message: "x".repeat(900) }] }] }, APP);
ok(x.st.note.length === 200, "long errors are cut short");
x = await run({ prev: PREV, token: [{ access_token: TOKEN, scope: "read_products,read_inventory" }], gql: denied("read_reports") }, APP);
ok(x.st.state === "error" && /^Missing Shopify scope: read_reports\./.test(x.st.note) && x.d.sold.ca === 1, "a missing scope is named: " + x.st.note);
x = await run({ token: [{ access_token: TOKEN, scope: "read_reports,write_inventory" }], gql: [{ errors: [...denied("read_products")[0].errors, ...denied("read_inventory")[0].errors] }] }, APP);
ok(/^Missing Shopify scope: read_products\./.test(x.st.note), "only the scope the app doesn't have is named (write covers read)");
x = await run({ gql: denied("read_reports") }, APP);
ok(/^Shopify said: Access denied/.test(x.st.note), "refused although the scope is there (customer data access): not called a missing scope");

/* 3. the two functions, as Netlify calls them */
const logs = [], real = { fetch: globalThis.fetch, log: console.log, error: console.error }, envKeys = Object.keys({ ...SB, ...APP });
const asNetlify = async (opts, fn) => {
  const n = net(opts); envKeys.forEach(k => { process.env[k] = { ...SB, ...APP }[k]; }); globalThis.fetch = n.f;
  console.log = console.error = (...a) => logs.push(a.join(" "));
  try { const res = await fn(); n.status = res.status; n.r = await res.json(); } finally { console.log = real.log; console.error = real.error; globalThis.fetch = real.fetch; envKeys.forEach(k => delete process.env[k]); }
  return n;
};
const press = () => refresh(new Request("https://hub.example/.netlify/functions/reports-refresh", { method: "POST", headers: { authorization: "Bearer user-session" } }));
x = await asNetlify({ prev: PREV }, dailyJob);
ok(x.status === 200 && x.db.data.sold.ca === 994 && logs.length === 1 && clean(x, logs), "daily job: saves, logs one line, no token or secret in it");
x = await asNetlify({ prev: PREV, token: [{ error: "bad " + SECRET }, 401] }, dailyJob);
ok(x.status === 500 && clean(x, logs), "nor when it fails");
for (const who of ["arron", "lucia", "joanna", "florencia"]) {
  x = await asNetlify({ prev: PREV, user: who + "@eecoh.ca" }, press);
  ok(x.status === 200 && x.db.data.by === who + "@eecoh.ca" && x.db.data.sold.ca === 994 && theirs(x.db.data) === theirs(PREV) && clean(x, logs), "Refresh works for " + who + " and changes only the Shopify part");
}
x = await asNetlify({ prev: PREV, user: "luciana@eecoh.ca" }, press);
ok(x.status === 403 && !x.shop().length && !x.db.saved, "Refresh is refused for anyone else, and nothing runs");
x = await asNetlify({ prev: PREV }, press);
ok(x.status === 403 && !x.db.saved, "and without a valid session");
ok(everyCall.length > 50 && everyCall.every(u => /^https:\/\/(twws\.myshopify\.com|x\.supabase\.co)\//.test(u)), "in all these runs, no request to Meta or Google (" + everyCall.length + " requests, all Shopify or Supabase)");

/* 4. Clarity: the daily job only */
const ANSWER = [
  { metricName: "Traffic", information: [{ totalSessionCount: "120", totalBotSessionCount: "14", distinctUserCount: "101", pagesPerSessionPercentage: 1.256, secretText: "Bearer " + CLARITY }] },
  { metricName: "ScrollDepth", information: [{ averageScrollDepth: 47.31 }] }, { metricName: "EngagementTime", information: [{ totalTime: "95", activeTime: "41" }] },
  { metricName: "DeadClickCount", information: [{ sessionsCount: "120", sessionsWithMetricPercentage: 5, subTotal: "9" }] }, { metricName: "RageClickCount", information: [{ subTotal: "0" }] },
  { metricName: "QuickbackClick", information: [{ subTotal: "3" }] }, { metricName: "PopularPages", information: [{ url: "https://book.eecoh.ca", visitsCount: "7" }] }];
const DAY17 = { sessions: 120, users: 101, pagesPerSession: 1.26, scrollDepth: 47.31, engagementSeconds: 41, deadClicks: 9, rageClicks: 0, quickBacks: 3 };
const land = async (opts, env = { CLARITY_API_TOKEN: CLARITY }) => { const x = net(opts); x.r = await runSync({ ...SB, ...APP, ...env }, { fetch: x.f, now: opts.now || NOW, clarity: true, wait: async () => {} }); x.c = x.docs["reports/clarity"]; return x; };
const OLD = { days: { "2026-12-15": { sessions: 5 }, "2026-12-16": { sessions: 6 } }, status: { state: "ok", at: "x" }, keepMe: 1 };
x = await land({ clarity: { body: ANSWER } });
const call = x.land()[0], cu = new URL(call.url);
ok(x.land().length === 1 && call.init.method === "GET" && cu.origin + cu.pathname === "https://www.clarity.ms/export-data/api/v1/project-live-insights" && cu.search === "?numOfDays=1", "Clarity: one GET to project-live-insights with numOfDays=1 and nothing else");
ok(call.init.headers.authorization === "Bearer " + CLARITY && !call.url.includes(CLARITY) && !call.init.body, "with the token only in the Authorization header");
ok(JSON.stringify(x.c.days) === JSON.stringify({ "2026-12-17": DAY17 }) && x.c.status.state === "ok" && x.c.status.at === NOW.toISOString(), "the day is saved with its eight numbers, under yesterday (the 24 hours it covers)");
ok(x.r.ok && x.r.status.clarity.state === "ok" && x.db.data.sold.ca === 994 && !x.db.data.days, "in its own record, with Shopify saved as usual");
ok(!JSON.stringify([x.docs, x.db.saved, x.r]).includes(CLARITY) && x.c.raw["2026-12-17"].traffic.totalBotSessionCount === 14 && !/secretText|book\.eecoh/.test(JSON.stringify(x.c)), "the token isn't saved; the kept original has numbers only");
ok(clarityDay(new Date("2026-07-02T10:00:00Z")) === "2026-07-01" && clarityDay(new Date("2027-01-01T10:00:00Z")) === "2026-12-31", "the right day in summer time and at new year");
x = await land({ clarity: { body: ANSWER }, docs: { "reports/clarity": OLD } });
ok(x.c.days["2026-12-15"].sessions === 5 && x.c.days["2026-12-16"].sessions === 6 && x.c.days["2026-12-17"].sessions === 120 && x.c.keepMe === 1, "merged: earlier days and other fields stay");
const calls1 = x.docs; x = await land({ docs: calls1 });
ok(!x.land().length && Object.keys(x.c.days).length === 3 && x.r.status.clarity.state === "ok", "run again the same day: no Clarity call");
for (const [name, answers, re, n] of [
  ["limit used up", [{ status: 429, body: {} }], /daily limit is used up \(429\)/, 1], ["key refused", [{ status: 401, body: { m: CLARITY } }], /refused the key \(401\)/, 1],
  ["bad request", [{ status: 400, body: { m: "x " + CLARITY } }], /error 400: .*\[hidden\]/, 1], ["server errors", [{ status: 500, body: {} }, { status: 503, body: {} }], /error 503/, 2],
  ["no connection", [{ down: 1 }, { down: 1 }], /Couldn't reach Clarity: fetch failed \[hidden\]/, 2], ["a web page", [{ body: "<html>" }], /format we don't know/, 1], ["no traffic in it", [{ body: [] }], /no session count/, 1]]) {
  x = await land({ clarity: answers, docs: { "reports/clarity": OLD } });
  ok(!x.r.ok && x.c.status.state === "error" && re.test(x.c.status.note) && JSON.stringify(x.c.days) === JSON.stringify(OLD.days) && x.land().length === n && x.db.data.sold.ca === 994 && !JSON.stringify([x.docs, x.r]).includes(CLARITY), "Clarity fails (" + name + "): old days stay, note says why, " + n + " call" + (n > 1 ? "s at most" : "") + ", Shopify still saved");
}
x = await land({ clarity: [{ status: 502, body: {} }, { body: ANSWER }] });
ok(x.land().length === 2 && x.c.days["2026-12-17"].sessions === 120, "a passing error: the second try saves the day");
let miss = 1; x = await land({ clarity: { body: ANSWER }, failSave: k => k === "reports/clarity" && miss-- > 0 });
ok(x.land().length === 1 && x.c.days["2026-12-17"].sessions === 120, "a failed save is tried again without another Clarity call");
x = await land({ clarity: { body: ANSWER }, token: [{ error: "invalid_client" }, 401] });
ok(x.c.days["2026-12-17"].sessions === 120 && x.st !== "ok" && !x.r.ok, "Clarity is saved also when Shopify fails");
x = await land({ docs: { "reports/clarity": OLD } }, {});
ok(!x.land().length && x.c.status.note === "Waiting for key: CLARITY_API_TOKEN" && Object.keys(x.c.days).length === 2 && x.r.ok, "no token: waiting, no call, days stay");
ok(normalizeClarity([{ metricName: "Traffic", information: [{ totalSessionCount: "3" }] }]).day.deadClicks === null, "a number Clarity doesn't send is empty, not 0");
process.env.CLARITY_API_TOKEN = CLARITY; logs.length = 0;
x = await asNetlify({ prev: PREV, clarity: { body: ANSWER } }, dailyJob);
ok(x.status === 200 && x.land().length === 1 && logs.length === 1 && !logs.join().includes(CLARITY), "the daily job calls Clarity once and doesn't log the token");
x = await asNetlify({ prev: PREV, user: "florencia@eecoh.ca" }, press);
ok(x.status === 200 && !x.land().length && !x.docs["reports/clarity"], "Refresh now never calls Clarity");
delete process.env.CLARITY_API_TOKEN;

/* 5. Change log entries the job adds */
const SEED = "changes/first-landing-v1-67", entries = x => Object.keys(x.docs).filter(k => k.startsWith("changes/")), prices = x => entries(x).filter(k => k.includes("price-"));
x = await run({}, {});
ok(entries(x).join() === SEED && Object.keys(FIRST_CHANGE).every(k => x.docs[SEED][k] === FIRST_CHANGE[k]) && x.docs[SEED].date === "2026-12-17" && x.docs[SEED].at, "the first change is added, also without Shopify");
const edited = { ...x.docs, [SEED]: { ...x.docs[SEED], title: "Renamed" } }; x = await run({ docs: edited }, {});
ok(x.docs[SEED].title === "Renamed" && entries(x).length === 1, "once: an edited one isn't overwritten");
const { [SEED]: _, ...deleted } = edited; x = await run({ docs: deleted }, {});
ok(!entries(x).length, "and a deleted one doesn't come back");
const at = (price, more) => run({ prev: { ...PREV, shopify: { onHand: 7, price }, status: { shopify: { state: "ok", at: "2026-12-17T10:00:00Z" } } }, ...more }, APP);
x = await at(33.99); ok(!prices(x).length, "same price: no change added");
x = await run({ prev: PREV }, APP); ok(!prices(x).length, "no earlier price to compare with: none either");
x = await at(39.99); let pc = x.docs[prices(x)[0]];
ok(prices(x).length === 1 && pc.kind === "price" && pc.title === "Price $39.99 → $33.99" && pc.by === "daily job" && pc.date === "2026-12-18" && x.d.shopify.price === 33.99, "a new price adds one price change, by daily job: " + pc.title);
const x2 = await run({ prev: x.d, docs: x.docs }, APP); ok(prices(x2).length === 1, "the next run adds nothing");
x = await at(39.99, { token: [{ error: "invalid_client" }, 401] }); ok(!prices(x).length && x.d.shopify.price === 39.99, "Shopify failed: no change, last price stays");
x = await at(39.99, { gql: [{ data: { ...SHOP, inv: { nodes: [] } } }] }); ok(!prices(x).length && x.d.shopify.price === 39.99, "no price in the answer: not a change, last price stays");
x = await at(39.99, { failSave: k => k.startsWith("changes/price") }); ok(x.d.sold.ca === 994 && x.d.shopify.price === 39.99 && /Change log not updated/.test(x.st.changes), "if the change can't be saved, the sales are, and it's tried again next run");

console.log(fails ? fails + " failed" : "all passed");
process.exit(fails ? 1 : 0);
