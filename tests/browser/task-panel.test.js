/* Task panel in a real browser against an in-memory database: run with  node tests/browser/task-panel.test.js  (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const today = new Date(); const iso = d => d.toISOString().slice(0, 10);
const T = { item: "Write the welcome email", owner: "Florencia", status: "Not started", prio: "High", start: iso(today), end: iso(today), hrs: 1, dep: "", notes: "old notes", group: "", project: "", client: "BM-26-000", parent: "", order: 1 };
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  if (p === "/sw.js") { res.writeHead(404); return res.end(); }
  const f = path.join(ROOT, p); if (!fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1300, height: 900 } });
  const errs = []; pg.on("pageerror", e => errs.push(e.message)); // resource errors (fonts, sw.js) are expected offline; only real page errors count
  await pg.addInitScript(t => { window.__ME = "florencia@eecoh.ca"; window.__ROWS = [{ col: "tasks", id: "t1", data: t }, { col: "people", id: "Florencia", data: { name: "Florencia", cap: 4 } }]; }, T);
  await pg.goto(url); await pg.waitForTimeout(1500);
  const ok = (c, m) => console.log((c ? "  ok   " : "  FAIL ") + m);
  const get = () => pg.evaluate(() => JSON.parse(JSON.stringify(window.__ROWS.find(r => r.id === "t1").data)));
  const open = async () => { await pg.evaluate(() => openTask("t1")); await pg.waitForTimeout(200); };

  // 1) teammate changes the date while my panel is open; I edit the notes and save
  await open();
  await pg.fill("#tNotes", "my new notes");
  await pg.evaluate(() => window.__remoteEdit("tasks", "t1", Object.assign({}, window.__ROWS.find(r => r.id === "t1").data, { prio: "Low", owner: "Luciana" })));
  await pg.waitForTimeout(200);
  await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(400);
  let d = await get();
  ok(d.notes === "my new notes", "my edit is saved (notes = " + d.notes + ")");
  ok(d.prio === "Low" && d.owner === "Luciana", "the teammate's edit made while my panel was open is kept (prio " + d.prio + ", owner " + d.owner + ")");
  const reqs = await pg.evaluate(() => window.__ROWS.filter(r => r.col === "requests").length);
  ok(reqs === 0, "editing only the notes did not send anything for approval (requests: " + reqs + ")");

  // 2) nothing changed -> no write
  const w0 = await pg.evaluate(() => (window.__WRITES || []).filter(w => w.col === "tasks").length);
  await open(); await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(300);
  const w1 = await pg.evaluate(() => (window.__WRITES || []).filter(w => w.col === "tasks").length);
  ok(w1 === w0, "saving with no changes writes nothing");

  // 3) unsaved edits: Close warns first, second Close discards
  await open(); await pg.fill("#tItem", "Changed name");
  await pg.click('aside.drawer button[data-close]'); await pg.waitForTimeout(150);
  ok(await pg.$("aside.drawer") !== null, "first Close with unsaved edits keeps the panel open");
  const toast1 = await pg.evaluate(() => document.body.innerText.includes("unsaved changes"));
  ok(toast1, "it shows the unsaved-changes message");
  await pg.click('aside.drawer button[data-close]'); await pg.waitForTimeout(150);
  ok(await pg.$("aside.drawer") === null, "second Close discards");
  ok((await get()).item === "Write the welcome email", "discarded edit was not saved");
  // Escape the same way
  await open(); await pg.fill("#tNotes", "typed"); await pg.keyboard.press("Escape"); await pg.waitForTimeout(150);
  ok(await pg.$("aside.drawer") !== null, "Escape with unsaved edits warns first");
  await pg.keyboard.press("Escape"); await pg.waitForTimeout(150);
  ok(await pg.$("aside.drawer") === null, "second Escape closes");
  // no edits: closes at once
  await open(); await pg.click('aside.drawer button[data-close]'); await pg.waitForTimeout(150);
  ok(await pg.$("aside.drawer") === null, "Close with no edits closes right away");

  // 4) save fails: panel comes back with the text
  await open(); await pg.evaluate(() => { window.__FAIL = true; });
  await pg.fill("#tNotes", "text I must not lose"); await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(600);
  const back = await pg.evaluate(() => { const n = document.getElementById("tNotes"); return n ? n.value : null; });
  ok(back === "text I must not lose", "after a failed save the panel reopens with the text (" + back + ")");
  await pg.evaluate(() => { window.__FAIL = false; });
  await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(400);
  ok((await get()).notes === "text I must not lose", "retrying saves it");

  // 5) date change still goes through the normal path (Florencia is not a lead: High task -> approval)
  await open(); await pg.evaluate(() => { const e = document.getElementById("tEnd"); const d = new Date(); d.setDate(d.getDate() + 7); e.value = d.toISOString().slice(0, 10); e.dispatchEvent(new Event("change", { bubbles: true })); });
  await pg.evaluate(() => window.__remoteEdit("tasks", "t1", Object.assign({}, window.__ROWS.find(r => r.id === "t1").data, { prio: "High" })));
  await pg.waitForTimeout(100);
  await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(400);
  const rq = await pg.evaluate(() => window.__ROWS.filter(r => r.col === "requests").map(r => r.data));
  ok(rq.length === 1 && JSON.stringify(rq[0].reviewers) === JSON.stringify(["Arron", "Lucia", "Jo"]), "a date change by Flor on a High task goes to Arron, Lucia or Jo (" + (rq[0] && rq[0].reviewers) + ")");

  // 6) new task still works
  await pg.evaluate(() => openTask(null)); await pg.fill("#tItem", "Brand new task"); await pg.click('#taskForm button[type=submit]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => window.__ROWS.some(r => r.col === "tasks" && r.data.item === "Brand new task")), "adding a new task still works");

  ok(errs.length === 0, "no page errors" + (errs.length ? ": " + errs.slice(0, 3).join(" | ") : ""));
  await b.close(); srv.close();
});
