/* Dec 7 feedback batch in a real browser against an in-memory database: node tests/browser/feedback-dec7.test.js (needs Playwright).
   Task "On hold" status, Schedule priority / on-hold filters, outdated approval requests, and Hub updates kept apart in Messages. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10), day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const task = (item, o) => Object.assign({ item, owner: "Lucia", status: "Not started", prio: "Medium", start: day(0), end: day(0), hrs: 1, dep: "", notes: "", group: "", project: "", client: "TWWS", parent: "", order: 1 }, o);
const ROWS = [
  { col: "tasks", id: "late", data: task("Late but paused", { start: day(-5), end: day(-3) }) },
  { col: "tasks", id: "hi", data: task("High one", { prio: "High" }) },
  { col: "tasks", id: "lo", data: task("Low one", { prio: "Low" }) },
  { col: "tasks", id: "shop", data: task("Create Shopify store and choose plan", { owner: "Florencia", prio: "High", start: "2027-03-05", end: "2027-03-05" }) },
  { col: "requests", id: "r1", data: { title: "Edited Create Shopify store and choose plan", from: "Arron", at: "2026-11-25T12:58:00Z", level: "team", status: "pending", reviewers: ["Florencia", "Lucia", "Luciana", "Jo"], votes: { Lucia: { vote: "approve" } }, closesAt: "2026-11-27",
      lines: ['"Create Shopify store and choose plan": Oct 30 → no dates'], patches: [{ path: "tasks/shop", fields: { start: "", end: "" }, prev: { start: "2026-10-30", end: "2026-10-30" }, item: "Create Shopify store and choose plan" }] } },
  { col: "requests", id: "r2", data: { title: "Moved High one", from: "Florencia", at: new Date().toISOString(), level: "lucia", status: "pending", reviewers: ["Arron", "Lucia", "Jo"], votes: {}, closesAt: day(2),
      lines: ['"High one": later'], patches: [{ path: "tasks/hi", fields: { start: day(3), end: day(3) }, prev: { start: day(0), end: day(0) }, item: "High one" }] } },
  { col: "notify", id: "n1", data: { to: "Arron", type: "feedback", text: "Florencia marked your feedback Done", from: "Florencia", at: new Date().toISOString(), read: false } },
  { col: "notify", id: "n2", data: { to: "Arron", type: "feedback", text: "Florencia marked your feedback Next batch", from: "Florencia", at: new Date().toISOString(), read: false } },
  { col: "notify", id: "n3", data: { to: "Arron", type: "mention", text: "Lucia mentioned you", from: "Lucia", at: new Date().toISOString(), read: false } },
  { col: "notify", id: "n4", data: { to: "Lucia", type: "mention", text: "Arron mentioned you", from: "Arron", at: new Date().toISOString(), read: false } }
];
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  const ok = (c, m) => console.log((c ? "  ok   " : "  FAIL ") + m);
  const b = await chromium.launch();
  const open = async who => {
    const pg = await b.newPage({ viewport: { width: 1300, height: 900 } }); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(ROWS)]);
    await pg.goto(url); await pg.waitForTimeout(1200); return pg;
  };
  const text = pg => pg.evaluate(() => document.getElementById("view").innerText);

  /* 1. task status On hold (as Lucia) */
  let pg = await open("lucia@eecoh.ca");
  ok(await pg.evaluate(() => state(task("late")) === "late"), "before: the overdue task counts as late");
  await pg.evaluate(() => saveTask("late", { status: "On hold" }, "Paused")); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => state(task("late")) === "hold"), "after setting status On hold it is paused, not late");
  ok(await pg.evaluate(() => STATUSES.includes("On hold")), "On hold is a status choice in the task panel, All tasks and Board");
  await pg.evaluate(() => go("today")); await pg.waitForTimeout(150);
  ok(!/Late but paused/.test(await text(pg)), "Today no longer lists the paused task");

  /* 2. Schedule filters */
  await pg.evaluate(() => { S.sched = "gantt"; S.sproj = "TWWS"; go("schedule"); }); await pg.waitForTimeout(200); /* the filters are in a project's timeline; Overall has none */
  await pg.click("[data-showmenu] summary"); await pg.waitForTimeout(100); /* Hide done and Hide on hold live in the Show menu */
  let t = await text(pg);
  ok(!/Late but paused/.test(t) && /Hide on hold \(1\)/.test(t), "Schedule hides on-hold tasks by default and says how many");
  await pg.click("#fHeld"); await pg.waitForTimeout(200);
  ok(/Late but paused/.test(await text(pg)), "unticking Hide on hold shows them again");
  await pg.selectOption("#fPrio", "High"); await pg.waitForTimeout(200); t = await text(pg);
  ok(/High one/.test(t) && !/Low one/.test(t), "the priority filter shows only High tasks");
  await pg.click("[data-fclear]"); await pg.waitForTimeout(200);
  ok(/Low one/.test(await text(pg)), "Clear filters resets priority too");

  /* 3. approvals: outdated request */
  ok(await pg.evaluate(() => reqOutdated(S.requests.r1) && !reqOutdated(S.requests.r2)), "the old Shopify request is outdated (the task's dates changed since); the new one isn't");
  ok(await pg.evaluate(() => !awaitingMe().some(r => r.id === "r1") && awaitingMe().some(r => r.id === "r2")), "outdated requests no longer count as waiting for review");
  await pg.evaluate(() => go("approvals")); await pg.waitForTimeout(200);
  ok(/Outdated:/.test(await text(pg)), "Approvals marks it as Outdated");
  await pg.click('[data-closeold="r1"]'); await pg.waitForTimeout(300);
  const r1 = await pg.evaluate(() => S.requests.r1);
  const shop = await pg.evaluate(() => task("shop"));
  ok(r1.status === "withdrawn" && shop.start === "2027-03-05", "a lead closes it; the task keeps its current dates");
  ok(pg.errs.length === 0, "no page errors (Lucia)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 4. Arron: own request text, and Hub updates kept apart */
  pg = await open("arron@eecoh.ca");
  await pg.evaluate(() => go("approvals")); await pg.waitForTimeout(200);
  t = await text(pg);
  ok(/You asked for this, so you don.t vote on it/.test(t), "Arron sees why he has no Approve button on his own request");
  ok(await pg.evaluate(() => unread().length === 1 && unreadUpdates().length === 2), "Hub updates don't count in the red Messages badge (1 real, 2 updates)");
  const badge = await pg.evaluate(() => { const el = [...document.querySelectorAll("#tabs button, #tabs a")].find(x => /Messages/.test(x.textContent)); return el ? el.textContent.replace(/\D/g, "") : ""; });
  ok(badge === "1", "the Messages tab shows 1, not 3 (shows " + badge + ")");
  await pg.evaluate(() => go("messages")); await pg.waitForTimeout(200);
  ok(/Hub updates/i.test(await text(pg)), "Messages has its own Hub updates list");
  await pg.click('[data-ikind="updates"]'); await pg.waitForTimeout(200);
  await pg.click("[data-readall]"); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => unreadUpdates().length === 0 && unread().length === 1), "Mark read on Hub updates clears only those");
  await pg.click('[data-ikind="all"]'); await pg.waitForTimeout(200);
  await pg.evaluate(() => { window.__FAIL = true; }); await pg.click("[data-readall]"); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => /Couldn.t mark them as read/.test(document.body.innerText)), "if marking as read fails, it says so instead of failing silently");
  await pg.evaluate(() => { window.__FAIL = false; }); await pg.click("[data-readall]"); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => unread().length === 0), "retrying marks it read");
  ok(pg.errs.length === 0, "no page errors (Arron)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await b.close(); srv.close();
});
