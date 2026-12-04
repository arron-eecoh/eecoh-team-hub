/* Phone checks in a real browser (iPhone size, touch): node tests/browser/phone.test.js [shots-dir] (needs Playwright). */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), SHOTS = process.argv[2];
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const ok = (c, m) => console.log((c ? "  ok   " : "  FAIL ") + m);
  const iso = d => d.toISOString().slice(0, 10), today = iso(new Date());
  const b = await chromium.launch(); const ctx = await b.newContext(devices["iPhone 13"]); const pg = await ctx.newPage();
  const errs = []; pg.on("pageerror", e => errs.push(e.message));
  await pg.addInitScript(t => { window.__ME = "florencia@eecoh.ca"; window.__ROWS = [{ col: "tasks", id: "t1", data: { item: "Answer customer emails", owner: "Florencia", status: "Not started", prio: "Medium", start: t, end: t, hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 } }]; }, today);
  await pg.goto("http://127.0.0.1:" + srv.address().port + "/"); await pg.waitForTimeout(1200);
  // fields: 16px or more, so iOS won't zoom
  await pg.evaluate(() => openTask("t1")); await pg.waitForTimeout(200);
  const small = await pg.evaluate(() => [...document.querySelectorAll("input:not([type=checkbox]):not([type=radio]), select, textarea")].filter(e => e.offsetParent && parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.tagName));
  ok(small.length === 0, "every visible field in the task panel is 16px or more" + (small.length ? " (small: " + small.join(", ") + ")" : ""));
  const tiny = await pg.evaluate(() => [...document.querySelectorAll(".drawer .btn")].filter(e => e.offsetParent && e.getBoundingClientRect().height < 34).map(e => e.textContent.trim()));
  ok(tiny.length === 0, "task panel buttons are at least 34px tall" + (tiny.length ? " (small: " + tiny.join(", ") + ")" : ""));
  if (SHOTS) await pg.screenshot({ path: SHOTS + "/phone-task.png" });
  // start a timer, then open Stop timer: the toast must not cover the dialog's buttons
  await pg.evaluate(() => closeDrawer());
  // real order: Start timer shows "Timer started" for 7 s, then Stop timer opens the dialog while that message is still up
  await pg.evaluate(() => startTimer("t1")); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => !!document.querySelector(".toast")), "starting the timer shows a message");
  await pg.evaluate(() => openStopTimer()); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => !!document.querySelector("#modalRoot .modal")), "the Stop timer window is open");
  const over = await pg.evaluate(() => {
    const t = document.querySelector(".toast"); if (!t) return "no toast";
    const tr = t.getBoundingClientRect();
    const hit = [...document.querySelectorAll("#modalRoot button")].filter(x => { const r = x.getBoundingClientRect(); return r.width && !(r.right < tr.left || r.left > tr.right || r.bottom < tr.top || r.top > tr.bottom); });
    return hit.map(x => x.textContent.trim());
  });
  ok(Array.isArray(over) && over.length === 0, "with a window open the message doesn't cover its buttons" + (Array.isArray(over) && over.length ? " (covers: " + over.join(", ") + ")" : over === "no toast" ? " (no toast found)" : ""));
  if (SHOTS) await pg.screenshot({ path: SHOTS + "/phone-stoptimer.png" });
  // every tab: no sideways page scroll
  const tabs = ["today", "schedule", "load", "board", "list", "messages", "approvals", "flags", "ideas", "hours", "feedback", "backup"], side = [];
  await pg.evaluate(() => closeModal());
  for (const v of tabs) { await pg.evaluate(x => { try { go(x); } catch (e) {} }, v); await pg.waitForTimeout(120); if (await pg.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1)) side.push(v); }
  ok(side.length === 0, "no tab scrolls the whole page sideways" + (side.length ? " (" + side.join(", ") + ")" : ""));
  ok(errs.length === 0, "no page errors" + (errs.length ? ": " + errs[0] : ""));
  await b.close(); srv.close();
});
