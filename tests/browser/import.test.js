/* Add-from-spreadsheet in a real browser against an in-memory database: node tests/browser/import.test.js (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  const ok = (c, m) => console.log((c ? "  ok   " : "  FAIL ") + m);
  const b = await chromium.launch();
  for (const who of ["lucia@eecoh.ca", "florencia@eecoh.ca"]) {
    const pg = await b.newPage({ viewport: { width: 1300, height: 900 } });
    const errs = []; pg.on("pageerror", e => errs.push(e.message));
    await pg.addInitScript(w => { window.__ME = w; window.__ROWS = [{ col: "tasks", id: "t0", data: { item: "Book the venue", owner: "Lucia", status: "Not started", prio: "High", start: "2026-12-07", end: "2026-12-07", hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 } },
      { col: "meta", id: "clients", data: { list: [{ id: "SWEAT", name: "Sweat Equity Series" }, { id: "BM-26-000", name: "General sales and admin" }] } }]; }, who);
    await pg.goto(url); await pg.waitForTimeout(1200);
    await pg.evaluate(() => go("list")); await pg.waitForTimeout(200);
    await pg.click("[data-import]"); await pg.waitForTimeout(150);
    const paste = ["Task\tOwner\tPriority\tStart\tEnd\tHours\tClient\tNotes\tWaits on",
      "Send invites\tFlor\tHigh\t8/12/2026\t9/12/2026\t2\tsweat\tUse the Luma list\tBook the venue",
      "Print waivers\tLu\tLow\t2026-12-10\t\t1,5\tSWEAT\t\tSend invites",
      "\tJo\tMedium\t\t\t\t\t\t",
      "Order towels\tNicole\tMedium\t31/02/2026\t\t1\tUnknown co\t\t",
      "Wrap-up post\tJoanna\t\t\t\t\t\t\t",
      "Design flyer\tLufi\t\t\t\t\t\t\t",
      "Approve budget\tARRON\t\t\t\t\t\t\t"].join("\n");
    await pg.fill("#impText", paste); await pg.dispatchEvent("#impText", "input"); await pg.waitForTimeout(150);
    const btn = await pg.textContent("[data-impgo]");
    const lead = who.startsWith("lucia");
    ok(/Add 5 tasks/.test(btn), who + ": 5 good rows, 2 with problems (button says: " + btn + ")");
    await pg.click("[data-impgo]"); await pg.waitForTimeout(400);
    const made = await pg.evaluate(() => window.__ROWS.filter(r => r.col === "tasks" && r.id !== "t0").map(r => Object.assign({ id: r.id }, r.data)));
    ok(made.length === 5, who + ": 5 tasks created");
    ok(made.some(t => t.item === "Design flyer" && t.owner === "Luciana") && made.some(t => t.item === "Approve budget" && t.owner === "Arron"), who + ": Lufi is Luciana, ARRON is Arron");
    const inv = made.find(t => t.item === "Send invites"), pw = made.find(t => t.item === "Print waivers"), wr = made.find(t => t.item === "Wrap-up post");
    ok(inv && inv.owner === "Florencia" && inv.start === "2026-12-08" && inv.end === "2026-12-09" && inv.client === "SWEAT" && inv.hrs === 2 && inv.dep === "t0", who + ": names, day-first dates, client by name, hours and waits-on an existing task");
    ok(pw && pw.owner === "Lucia" && pw.hrs === 1.5 && pw.start === "2026-12-10" && pw.end === "2026-12-10" && pw.dep === (inv && inv.id), who + ": 1,5 hours, single date and waits-on a task from the same paste");
    ok(wr && wr.owner === "Jo" && wr.prio === "Medium" && wr.start === "" , who + ": blank cells get the defaults");
    ok(inv && inv.prio === (lead ? "High" : "Medium"), who + ": High priority " + (lead ? "kept for a lead" : "becomes Medium for a non-lead"));
    ok(errs.length === 0, who + ": no page errors" + (errs.length ? " " + errs[0] : ""));
    await pg.close();
  }
  await b.close(); srv.close();
});
