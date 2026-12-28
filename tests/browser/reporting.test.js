/* Reporting tab in a real browser against an in-memory database: node tests/browser/reporting.test.js (needs Playwright).
   Uses tests/browser/reports-sample.json, a real Shopify + stock tracker snapshot from Dec 18, 2026. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const SAMPLE = JSON.parse(fs.readFileSync(path.join(__dirname, "reports-sample.json"), "utf8"));
const FN = { calls: [], status: 404, body: {} }; /* what the fake reports-refresh answers */
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  if (p.startsWith("/.netlify/functions/")) { FN.calls.push({ url: p, method: req.method, auth: req.headers.authorization }); res.writeHead(FN.status, { "content-type": "application/json" }); return res.end(JSON.stringify(FN.body)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  let fails = 0;
  const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch();
  const open = async (who, rows, vp, clock) => {
    const pg = await b.newPage({ viewport: vp || { width: 1300, height: 900 } }); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    if (clock) await pg.clock.setFixedTime(new Date(clock));
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(rows)]);
    await pg.goto(url); await pg.waitForTimeout(1200);
    await pg.evaluate(() => go("reports")); await pg.waitForTimeout(300); return pg;
  };
  const text = pg => pg.evaluate(() => document.getElementById("view").innerText);
  const WITH = [{ col: "reports", id: "twws", data: SAMPLE }];

  /* 1. nothing loaded yet */
  let pg = await open("florencia@eecoh.ca", []);
  ok(await pg.evaluate(() => [...document.querySelectorAll("[data-view]")].some(x => x.dataset.view === "reports" && /Reporting/.test(x.textContent))), "Reporting is in the menu for everyone");
  ok(/No numbers yet/.test(await text(pg)) && /daily Claude task adds Meta/.test(await text(pg)) && !/Arron/.test(await text(pg)), "before any data it says where the numbers will come from");
  await pg.close();

  /* 2. with the Dec 18 snapshot, on Dec 18 */
  pg = await open("florencia@eecoh.ca", WITH, null, "2026-12-18T15:00:00");
  let t = await text(pg);
  ok(/Before ad spend, each book made \$23\.78 last week \(Dec 7–13\)/.test(t), "answer first: profit per book last full week, before ads");
  ok(!/Dec 14–20/.test(t) && await pg.evaluate(() => twwsModel(S.reports.twws, reportCosts()).weeks.slice(-1)[0].week === "2026-12-07"), "the partial week (Dec 14–20) is left out");
  ok(/reorder from China by Nov \d+, 2027/.test(t), "reorder date with its year");
  ok(/Shopify: updated Dec 18/.test(t) && /Meta and stock tracker: daily Claude task, Dec 18.*No Meta numbers yet/.test(t), "the source lines, with Meta still missing");
  ok(!/Arron's key|Meta key|Meta is connected|tracker is connected/.test(t), "no more waiting for Meta or stock tracker keys");
  ok(await pg.evaluate(() => document.querySelectorAll(".rcard").length === 8 && document.querySelectorAll(".rcard svg.rchart").length === 4), "eight cards, four of them charts (Clarity has no full week yet)");
  ok(/Envoy \(Canada\)\s*3,256/.test(t) && /East \(US\)\s*2,071/.test(t), "stock per warehouse from the tracker and Shopify");
  ok(/No ad spend yet\. Break-even now: \$23\.78/.test(t), "no ad spend yet, break-even still shows");
  ok(await pg.evaluate(() => { const m = twwsModel(S.reports.twws, reportCosts()); return Math.abs(m.breakdown.reduce((s, x) => s + x[1], 0) - m.profitPerBook4) < 1e-9; }), "the money breakdown adds up to what's left per book");

  /* comments on a chart */
  await pg.click('[data-repcm="money"]'); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => !!document.querySelector("#rc-money textarea")), "Comment opens a box under that chart");
  await pg.fill("#rc-money textarea", "@Arron can we see this per country?"); await pg.click("#rc-money form.composer [type=submit]"); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => commentsOn("report:twws:money").length === 1 && Object.values(S.notify).some(n => n.to === "Arron" && n.type === "mention")), "the comment is saved on the chart and Arron gets the mention");
  ok(/Comments \(1\)/.test(await text(pg)), "the chart shows its comment count");

  /* cost settings: Flor can see, not change */
  await pg.click("[data-repcosts]"); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.querySelector('#rcForm [name="book_cost_cad"]').disabled && !document.querySelector('#rcForm [type=submit]')), "Flor sees the cost settings but can't change them");
  await pg.evaluate(() => closeModal());
  /* refresh: Shopify only, and it says how it went */
  for (const [status, body, re, m] of [
    [404, {}, /Refresh isn't set up on this site yet/, "Refresh says when it isn't set up"],
    [200, { ok: true, status: { shopify: { state: "ok" } } }, /Shopify numbers updated/, "Refresh says the Shopify numbers are updated"],
    [200, { ok: true, status: { shopify: { state: "waiting", note: "Waiting for key: SHOPIFY_CLIENT_ID" } } }, /Shopify didn't update\. Waiting for key: SHOPIFY_CLIENT_ID/, "Refresh doesn't say updated while a key is missing"],
    [502, { ok: false, status: { shopify: { state: "error", note: "Missing Shopify scope: read_reports." } } }, /Shopify didn't update\. Missing Shopify scope: read_reports/, "Refresh shows Shopify's error"]]) {
    FN.status = status; FN.body = body; FN.calls = [];
    await pg.click("[data-reprefresh]"); await pg.waitForTimeout(400);
    ok(re.test(await pg.evaluate(() => document.body.innerText)) && FN.calls.length === 1 && FN.calls[0].method === "POST" && FN.calls[0].auth === "Bearer x" && FN.calls[0].url.endsWith("/reports-refresh"), m);
  }
  ok(await pg.evaluate(() => { const b = document.querySelector("[data-reprefresh]"); return !b.disabled && b.textContent === "Refresh now"; }), "the button is ready again");
  ok(pg.errs.length === 0, "no page errors (Flor)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 3. a lead changes a cost and the numbers follow */
  pg = await open("lucia@eecoh.ca", WITH, null, "2026-12-18T15:00:00");
  await pg.click("[data-repcosts]"); await pg.waitForTimeout(150);
  await pg.fill('#rcForm [name="book_cost_cad"]', "3.8"); await pg.click("#rcForm [type=submit]"); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => S.meta.reportCosts && S.meta.reportCosts.values.book_cost_cad === 3.8 && S.meta.reportCosts.by === "Lucia"), "Lucia saves a new book cost");
  t = await text(pg);
  ok(/each book made \$22\.78 last week/.test(t), "profit per book drops by exactly that dollar");
  await pg.click("[data-repcosts]"); await pg.waitForTimeout(150);
  await pg.fill('#rcForm [name="ca_ship"]', "-2"); await pg.click("#rcForm [type=submit]"); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => S.meta.reportCosts.values.ca_ship === 11.56 && !!document.getElementById("rcForm")), "a negative number isn't saved");
  await pg.evaluate(() => closeModal());
  await pg.click('[data-reptab="email"]'); await pg.waitForTimeout(150);
  ok(/Comes next, in the same format\. Needs a read-only Klaviyo key/.test(await text(pg)), "the next dashboards say what they'll show and what they need");
  ok(pg.errs.length === 0, "no page errors (Lucia)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 3b. the record as the daily job and the Claude task write it */
  const LIVE = (shopify, sheet) => [{ col: "reports", id: "twws", data: Object.assign({}, SAMPLE, { source: "sync", ads: { "2026-12-07": { spend: 412.55, purchases: 9 } }, status: {
    shopify: Object.assign({ state: "ok", at: "2026-12-18T15:00:00" }, shopify), meta: { state: "ok", at: "2026-12-18T05:23:00", note: "Daily Claude task" }, sheet: Object.assign({ state: "ok", at: "2026-12-18T05:24:00", note: "Daily Claude task" }, sheet) } }) }];
  const lines = p => p.evaluate(() => [...document.querySelectorAll(".rsrc")].map(e => e.className.replace("rsrc ", "") + "|" + e.innerText + "|" + (e.innerText.split(/updated |task, /)[1] || "")));
  for (const who of ["arron@eecoh.ca", "joanna@eecoh.ca"]) {
    pg = await open(who, LIVE(), null, "2026-12-18T16:00:00");
    const l = await lines(pg), at = await pg.evaluate(() => [fmtTime("2026-12-18T15:00:00"), fmtTime("2026-12-18T05:23:00")]);
    ok(l.length === 2 && l[0].startsWith("ok|Shopify: updated " + at[0] + "|") && l[1].startsWith("ok|Meta and stock tracker: daily Claude task, " + at[1] + "|"), "source lines (" + who.split("@")[0] + "): " + l.map(x => x.split("|")[1]).join(" / "));
    ok(await pg.evaluate(() => !!document.querySelector("[data-reprefresh]")) && /after ads/.test(await text(pg)), "with Refresh now and ad spend in the numbers");
    if (process.argv[3] && who.startsWith("arron")) await pg.screenshot({ path: path.join(process.argv[3], "reporting.png") });
    await pg.close();
  }
  pg = await open("lucia@eecoh.ca", LIVE({ state: "error", note: "Missing Shopify scope: read_reports. <b>x</b>" }, { state: "error", note: "tab renamed" }), { width: 390, height: 844 }, "2026-12-18T16:00:00");
  let l = await lines(pg);
  ok(/^bad\|Shopify: couldn't update\. Missing Shopify scope: read_reports\. <b>x<\/b>/.test(l[0]), "a Shopify error is shown as plain text");
  ok(/^bad\|.*daily Claude task, .*Couldn't update stock tracker: tab renamed/.test(l[1]), "so is a problem with the Claude task");
  ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "long notes fit on a phone");
  if (process.argv[3]) await pg.screenshot({ path: path.join(process.argv[3], "reporting-phone-error.png") });
  await pg.close();
  pg = await open("lucia@eecoh.ca", LIVE({ state: "waiting", note: "Waiting for key: SHOPIFY_CLIENT_ID" }), null, "2026-12-18T16:00:00");
  ok(/^wait\|Shopify: Waiting for key: SHOPIFY_CLIENT_ID/.test((await lines(pg))[0]), "a missing Shopify key is named");
  await pg.close();

  /* 4. Luciana: no refresh button; phone fits */
  pg = await open("luciana@eecoh.ca", WITH, { width: 390, height: 844 }, "2026-12-18T15:00:00");
  ok(await pg.evaluate(() => !document.querySelector("[data-reprefresh]")), "only Arron, Lucia, Jo and Flor see Refresh now");
  ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways scroll on a phone");
  ok(pg.errs.length === 0, "no page errors (phone)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed");
});
