/* Reporting: Landing page (Clarity) card, Change log and the change markers on the charts:
   node tests/browser/report-changes.test.js [repo folder] [screenshots folder] (needs Playwright) */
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
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r);  }, [who, JSON.stringify(rows)]);
    await pg.goto(url); await pg.waitForTimeout(1200);
    await pg.evaluate(() => go("reports")); await pg.waitForTimeout(300); return pg;
  };
  const text = pg => pg.evaluate(() => document.getElementById("view").innerText);
  const WITH = [{ col: "reports", id: "twws", data: SAMPLE }];

  const shot = async (pg, name, sel) => { if (process.argv[3]) await (sel ? pg.locator(sel) : pg).screenshot({ path: path.join(process.argv[3], name + ".png") }); };
  const NOW = "2026-12-28T15:00:00";
  /* 12 full weeks up to Dec 21 */
  const weeks = SAMPLE.weeks.concat([]).filter(w => w.week < "2026-12-14").concat(["2026-12-14", "2026-12-21"].map((week, i) => Object.assign({}, SAMPLE.weeks[3 + i], { week })));
  const change = (id, date, kind, title, by, note) => ({ col: "changes", id, data: { date, kind, title, note: note || "", by, at: date + "T12:00:00Z" } });
  const CH = [change("c1", "2026-12-17", "landing", "Landing v1_67", "daily job", "New first screen"), change("c2", "2026-12-14", "price", "Price $35.99 → $33.99", "daily job"), change("c3", "2026-12-20", "ad", "Holiday <b>set</b>", "Luciana"),
    change("c4", "2026-11-23", "other", "Pop-up", "Lucia"), change("c5", "2026-12-28", "ad", "This week's ad", "Lucia"), change("c6", "2025-01-06", "ad", "Before the chart", "Lucia")];
  const cl = {}, day = n => { const d = new Date(2026, 10, 26 + n); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
  for (let i = 0; i < 32; i++) cl[day(i)] = { sessions: 100 + i, users: 90, engagementSeconds: i % 2 ? 40 : 50 };  /* Thu Nov 26 to Sun Dec 27 */
  const clar = (days, status) => ({ col: "reports", id: "clarity", data: { days, status: status || { state: "ok", at: NOW } } });
  const ROWS = [{ col: "reports", id: "twws", data: Object.assign({}, SAMPLE, { weeks }) }, clar(cl)].concat(CH);
  const marks = (pg, sel) => pg.evaluate(s => [...document.querySelectorAll(s + " .rmark")].map(m => m.dataset.chg + "@" + m.dataset.week).sort().join(), sel);
  const saved = (pg, id) => pg.evaluate(i => { const x = window.__ROWS.find(r => r.col === "changes" && r.id === i); return x ? x.data : null; }, id);
  const tip = pg => pg.evaluate(() => { const g = document.getElementById("gtip"); return g ? g.innerText : ""; });
  const rows = pg => pg.evaluate(() => [...document.querySelectorAll("#rc-changes .chrow")].map(r => r.querySelector("b").textContent + (r.querySelector("[data-chgedit]") ? " [edit]" : "")));

  /* 1. Clarity card */
  let pg = await open("lucia@eecoh.ca", ROWS, null, NOW);
  let t = await pg.innerText("#rc-clarity");
  ok(/Collecting since Nov 26, 2026/.test(t), "Clarity: collecting since the first day");
  let m = await pg.evaluate(() => clarityModel(S.reports.clarity));
  ok(m.weeks.map(w => w.week).join() === "2026-11-30,2026-12-07,2026-12-14,2026-12-21", "only full weeks: the half week at the start is left out");
  ok(m.weeks[0].sessions === 749 && m.weeks[0].engagement === 46 && /Dec 21–27: 896 sessions, 4\d seconds/.test(t), "weekly sessions add up; engagement is the average per session");
  ok(await pg.evaluate(() => document.querySelectorAll("#rc-clarity svg.rchart").length === 2), "one chart for sessions, one for engagement");
  await pg.evaluate(() => { const d = JSON.parse(JSON.stringify(S.reports.clarity.days)); delete d["2026-12-09"]; __remoteEdit("reports", "clarity", { days: d, status: { state: "error", at: "x", note: "Clarity's daily limit is used up (429) <i>" } }); }); await pg.waitForTimeout(200);
  t = await pg.innerText("#rc-clarity");
  ok(await pg.evaluate(() => clarityModel(S.reports.clarity).weeks[1].sessions === null) && /Left out, some days missing: Dec 7–13/.test(t), "a week with a missing day is a gap, not a drop, and it says so");
  ok(/last try didn't work\. Clarity's daily limit is used up \(429\) <i>/.test(t), "why the last try failed, as plain text");
  await pg.evaluate(() => __remoteEdit("reports", "clarity", { days: { "2026-12-27": { sessions: 9 } }, status: { state: "ok" } })); await pg.waitForTimeout(200);
  ok(/Collecting since Dec 27, 2026/.test(t = await pg.innerText("#rc-clarity")) && /first full week shows on Jan 4, 2027/.test(t), "first days: says when the first full week shows");

  /* 2. markers: right week, filter, hover and focus */
  for (const c of ["profit", "books", "perorder", "ads"]) ok(await marks(pg, "#rc-" + c) === "c1@2026-12-14,c2@2026-12-14,c3@2026-12-14,c4@2026-11-23", "markers in the week of each change (Monday to Sunday) on: " + c);
  await pg.evaluate(d => __remoteEdit("reports", "clarity", { days: d, status: { state: "ok" } }), cl); await pg.waitForTimeout(200);
  ok(await marks(pg, "#rc-clarity") === "c1@2026-12-14,c1@2026-12-14,c2@2026-12-14,c2@2026-12-14,c3@2026-12-14,c3@2026-12-14", "and on both Clarity charts");
  ok(await pg.evaluate(() => { const svg = document.querySelector("#rc-perorder svg"), n = twwsModel(S.reports.twws, reportCosts()).weeks.findIndex(w => w.week === "2026-11-23"), c = svg.querySelectorAll("circle:not(.cap)")[n]; return +svg.querySelector('[data-chg="c4"] .ln').getAttribute("x1") === +c.getAttribute("cx"); }), "the line stands on that week's point");
  const st = await pg.evaluate(() => ["ad", "price", "landing", "other"].map(k => { const l = document.querySelector('#rc-books [data-kind="' + k + '"] .ln'), s = getComputedStyle(l); return [s.stroke, s.strokeDasharray]; }));
  ok(new Set(st.map(x => x[0])).size === 4 && st.every(x => x[1] !== "none"), "dashed, one colour per kind");
  await pg.hover('#rc-books [data-chg="c4"] .cap'); await pg.waitForTimeout(80);
  ok(/Pop-up/.test(await tip(pg)) && /Other · Nov 23, 2026/.test(await tip(pg)), "hover shows the title: " + (await tip(pg)).replace(/\n/g, " | "));
  await pg.mouse.move(5, 5); await pg.waitForTimeout(80); ok(!(await tip(pg)), "and it goes away");
  await pg.focus('#rc-books [data-chg="c3"]'); await pg.waitForTimeout(80); ok(/Holiday <b>set<\/b>/.test(await tip(pg)), "keyboard focus shows it too, as plain text");
  ok((await pg.innerText(".rfilter")).replace(/\s+/g, " ").trim() === "Changes on the charts: Ads Price Landing Other", "legend: Ads, Price, Landing, Other");
  await pg.evaluate(() => document.activeElement.blur()); await shot(pg, "charts");
  await pg.click('[data-chgkind="landing"]'); await pg.click('[data-chgkind="ad"]'); await pg.waitForTimeout(80);
  ok(await marks(pg, "#rc-books") === "c2@2026-12-14,c4@2026-11-23" && (await rows(pg)).length === 6, "hiding Landing and Ads hides only their lines; the list stays whole");
  ok(await pg.getAttribute('[data-chgkind="ad"]', "aria-pressed") === "false" && await pg.getAttribute('[data-chgkind="price"]', "aria-pressed") === "true", "the buttons say what's hidden");
  await pg.reload(); await pg.waitForTimeout(1200); await pg.evaluate(() => go("reports")); await pg.waitForTimeout(200);
  ok(await marks(pg, "#rc-books") === "c2@2026-12-14,c4@2026-11-23", "remembered on this device");
  await pg.click('[data-chgkind="landing"]'); await pg.click('[data-chgkind="ad"]'); await pg.waitForTimeout(80);
  ok((await marks(pg, "#rc-books")).split(",").length === 4, "and shown again");

  /* 3. add, edit, delete */
  ok((await rows(pg)).join() === ["This week's ad", "Holiday <b>set</b>", "Landing v1_67", "Price $35.99 → $33.99", "Pop-up", "Before the chart"].map(x => x + " [edit]").join(), "newest first; a NOTIFY_ADMINS person can edit all");
  await shot(pg, "changelog", "#rc-changes");
  await pg.click('[data-chgedit="c3"]'); await pg.fill('#chgForm [name=title]', "Holiday ads"); await pg.click("#chgForm [type=submit]"); await pg.waitForTimeout(250);
  let d = await saved(pg, "c3"); ok(d.title === "Holiday ads" && d.by === "Luciana" && d.at === "2026-12-20T12:00:00Z", "Lucia edits Luciana's; it stays Luciana's");
  await pg.click('[data-chgedit="c1"]'); await pg.click("[data-chgdel]"); await pg.waitForTimeout(80); ok(!!(await saved(pg, "c1")), "delete asks first");
  await pg.click("[data-chgdel]"); await pg.waitForTimeout(250); ok(!(await saved(pg, "c1")) && !(await marks(pg, "#rc-books")).includes("c1"), "and deletes any, with its line");
  await pg.click("[data-undo]"); await pg.waitForTimeout(250); ok((await saved(pg, "c1") || {}).title === "Landing v1_67", "Undo brings it back");
  ok(!pg.errs.length, "no page errors (Lucia) " + (pg.errs[0] || "")); await pg.close();
  for (const [who, all] of [["arron", 6], ["joanna", 6], ["florencia", 6], ["luciana", 1]]) { pg = await open(who + "@eecoh.ca", ROWS, null, NOW); const n = (await rows(pg)).filter(x => / \[edit\]/.test(x)).length; ok(n === all, who + " can edit " + n + " of 6"); if (who !== "luciana") await pg.close(); }
  /* still on Luciana's page */
  await pg.click("[data-chgadd]"); await pg.fill('#chgForm [name=date]', "2026-12-22"); await pg.selectOption('#chgForm [name=kind]', "price"); await pg.fill('#chgForm [name=title]', "  "); await pg.click("#chgForm [type=submit]"); await pg.waitForTimeout(80);
  ok(!!(await pg.$("#chgForm")), "no title: not saved");
  await pg.fill('#chgForm [name=title]', "Winter price"); await pg.fill('#chgForm [name=note]', "15% off"); await pg.evaluate(() => { window.__FAIL = true; }); await pg.click("#chgForm [type=submit]"); await pg.waitForTimeout(250);
  ok(await pg.inputValue('#chgForm [name=title]') === "Winter price" && (await rows(pg)).length === 6, "if it can't be saved, the window keeps what was typed");
  await pg.evaluate(() => { window.__FAIL = false; }); await pg.click("#chgForm [type=submit]"); await pg.waitForTimeout(250);
  const mine = await pg.evaluate(() => { const r = window.__ROWS.find(r => r.col === "changes" && r.data.title === "Winter price"); return { id: r.id, keys: Object.keys(r.data).sort().join(), d: r.data }; });
  ok(mine.keys === "at,by,date,kind,note,title" && mine.d.by === "Luciana" && mine.d.kind === "price" && mine.d.date === "2026-12-22" && mine.d.at, "any team member can add one, saved with their name");
  ok((await marks(pg, "#rc-books")).includes(mine.id + "@2026-12-21"), "and its line shows in that week");
  await pg.evaluate(() => { openChange("c4"); deleteChange("c4", { dataset: { sure: "1" } }); }); await pg.waitForTimeout(150);
  ok(!(await pg.$("#chgForm")) && !!(await saved(pg, "c4")), "Luciana can't open or delete someone else's");
  await pg.click('[data-chgedit="' + mine.id + '"]'); await pg.fill('#chgForm [name=title]', "Winter sale"); await pg.click("#chgForm [type=submit]"); await pg.waitForTimeout(250);
  ok((await saved(pg, mine.id)).title === "Winter sale", "she edits her own");
  await pg.click('[data-chgedit="' + mine.id + '"]'); await pg.click("[data-chgdel]"); await pg.click("[data-chgdel]"); await pg.waitForTimeout(250); ok(!(await saved(pg, mine.id)), "and deletes it");
  ok(!pg.errs.length, "no page errors (Luciana) " + (pg.errs[0] || "")); await pg.close();

  /* 4. phone, and before there are numbers */
  pg = await open("luciana@eecoh.ca", ROWS, { width: 390, height: 844 }, NOW);
  const fits = () => pg.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && ["#rc-clarity", "#rc-changes", ".rfilter"].every(s => { const r = document.querySelector(s).getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth + 1; }));
  ok(await fits(), "phone: both cards and the filter fit");
  await pg.locator("#rc-clarity").scrollIntoViewIfNeeded(); await shot(pg, "phone-clarity", "#rc-clarity"); await shot(pg, "phone-changelog", "#rc-changes"); await shot(pg, "phone-filter", ".rfilter");
  await pg.click("[data-chgadd]"); ok(await pg.evaluate(() => { const r = document.querySelector(".modal").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && r.bottom <= innerHeight; }), "phone: the add window fits"); await shot(pg, "phone-add"); await pg.evaluate(() => closeModal());
  await pg.evaluate(() => document.querySelector('#rc-books [data-chg="c4"]').scrollIntoView({ block: "center" })); await pg.click('#rc-books [data-chg="c4"] .cap'); await pg.waitForTimeout(80);
  ok(/Pop-up/.test(await tip(pg)), "phone: a tap on a line shows its title"); await pg.close();
  pg = await open("florencia@eecoh.ca", [], null, NOW); t = await text(pg);
  ok(/No numbers yet/.test(t) && /Collecting starts with the next daily run/.test(t) && /\+ Add change/.test(t) && !pg.errs.length, "with no data at all, both cards still show");
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
});
