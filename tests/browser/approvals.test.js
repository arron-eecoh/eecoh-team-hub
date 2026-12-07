/* Approvals for leads and restoring deleted tasks, in a real browser against an in-memory database:
   node tests/browser/approvals.test.js  (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10), today = iso(new Date());
const base = { status: "Not started", start: today, end: today, hrs: 1, dep: "", group: "", project: "", client: "BM-26-000", parent: "" };
const ROWS = [
  { col: "tasks", id: "t1", data: Object.assign({}, base, { item: "Launch the holiday offer", owner: "Florencia", prio: "High", notes: "keep these notes", order: 1 }) },
  { col: "tasks", id: "s1", data: Object.assign({}, base, { item: "Write the offer email", owner: "Florencia", prio: "High", parent: "t1", notes: "subtask notes", order: 1 }) },
  { col: "tasks", id: "t4", data: Object.assign({}, base, { item: "Send the offer", owner: "Luciana", prio: "Low", dep: "t1", order: 4 }) },
  { col: "tasks", id: "t2", data: Object.assign({}, base, { item: "Plan the January ads", owner: "Florencia", prio: "High", order: 2 }) },
  { col: "tasks", id: "t3", data: Object.assign({}, base, { item: "Order the shipping boxes", owner: "Florencia", prio: "Medium", order: 3 }) },
  { col: "people", id: "Florencia", data: { name: "Florencia", cap: 4 } }
];
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch();
  const strip = d => { const x = Object.assign({}, d); delete x.updatedAt; delete x.updatedBy; return JSON.stringify(Object.keys(x).sort().map(k => [k, x[k]])); };
  const login = async who => {
    const pg = await b.newPage({ viewport: { width: 1300, height: 900 } });
    const errs = []; pg.on("pageerror", e => errs.push(e.message));
    await pg.addInitScript(a => { window.__ME = a[0]; window.__ROWS = a[1]; }, [who, JSON.parse(JSON.stringify(ROWS))]);
    await pg.goto(url); await pg.waitForTimeout(1500);
    pg.errs = errs; return pg;
  };
  const rows = (pg, col) => pg.evaluate(c => JSON.parse(JSON.stringify(window.__ROWS.filter(r => r.col === c))), col);
  const row = async (pg, id) => (await rows(pg, "tasks")).find(r => r.id === id);
  const del = async (pg, id) => {
    await pg.evaluate(i => openTask(i), id); await pg.waitForTimeout(200);
    await pg.click("aside.drawer button[data-del]"); await pg.waitForTimeout(100);
    const txt = await pg.textContent("aside.drawer button[data-del]");
    ok(txt.includes("Click again to delete"), "first click asks to click again");
    await pg.click("aside.drawer button[data-del]"); await pg.waitForTimeout(500);
  };

  /* ---- Lucia (lead) ---- */
  let pg = await login("lucia@eecoh.ca");
  await del(pg, "t1");
  ok(!(await row(pg, "t1")) && !(await row(pg, "s1")), "Lucia deletes a High task: it and its subtask are gone");
  ok((await rows(pg, "requests")).length === 0, "no approval request was created");
  ok(await pg.evaluate(() => !!document.querySelector("#toastRoot [data-undo]")), "the Undo message shows");
  ok(((await row(pg, "t4")).data.dep || "") === "", "the task that waited on it lost its link");
  const log = (await rows(pg, "log")).map(r => r.data).find(l => /^Deleted/.test(l.action));
  ok(log && (log.deleted || []).length === 2, "History entry keeps a full copy of the task and its subtask");

  await pg.evaluate(() => go("backup")); await pg.waitForTimeout(400);
  ok(await pg.$("[data-logrestore]") !== null, "History shows Restore on the entry for a lead");
  if (await pg.$("[data-logrestore]")) { await pg.click("[data-logrestore]"); await pg.waitForTimeout(500); }
  const t1 = await row(pg, "t1"), s1 = await row(pg, "s1");
  ok(t1 && strip(t1.data) === strip(ROWS[0].data), "restored task comes back unchanged");
  ok(s1 && strip(s1.data) === strip(ROWS[1].data), "restored subtask comes back unchanged");
  ok((await row(pg, "t4")).data.dep === "t1", "the link from the task that waited on it is back");
  ok(await pg.$("[data-logrestore]") === null, "Restore goes away once the task is back");
  ok((await rows(pg, "requests")).length === 0, "restoring created no request");

  // owner and priority change on a High task, through the task panel
  await pg.evaluate(() => openTask("t2")); await pg.waitForTimeout(200);
  await pg.selectOption("#tOwner", "Luciana"); await pg.selectOption("#tPrio", "Low");
  await pg.click("#taskForm button[type=submit]"); await pg.waitForTimeout(500);
  const t2 = await row(pg, "t2");
  ok(t2.data.owner === "Luciana" && t2.data.prio === "Low", "Lucia changes owner and priority of a High task: applied (" + t2.data.owner + ", " + t2.data.prio + ")");
  ok((await rows(pg, "requests")).length === 0, "no approval request was created");
  ok(pg.errs.length === 0, "no page errors as Lucia" + (pg.errs.length ? ": " + pg.errs.slice(0, 3).join(" | ") : ""));
  await pg.close();

  /* ---- Florencia (not a lead) ---- */
  pg = await login("florencia@eecoh.ca");
  await del(pg, "t3");
  const rq = (await rows(pg, "requests")).map(r => r.data);
  ok(rq.length === 1 && JSON.stringify(rq[0].reviewers) === JSON.stringify(["Arron", "Lucia", "Jo"]), "Flor deletes a Medium task: a request goes to Arron, Lucia or Jo (" + (rq[0] && rq[0].reviewers) + ")");
  ok(!!(await row(pg, "t3")), "the task stays until approved");
  await pg.evaluate(() => go("backup")); await pg.waitForTimeout(300);
  ok(await pg.$("[data-logrestore]") === null, "no Restore button for Flor");
  ok(pg.errs.length === 0, "no page errors as Flor" + (pg.errs.length ? ": " + pg.errs.slice(0, 3).join(" | ") : ""));
  await pg.close();

  await b.close(); srv.close();
  if (fails) process.exitCode = 1;
});
