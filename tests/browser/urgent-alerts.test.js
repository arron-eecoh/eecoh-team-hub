/* While Hub emails are paused, nudges, flags and messages marked Urgent still go out by email (Lucia's ask, Dec 16-17).
   node tests/browser/urgent-alerts.test.js (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const today = new Date().toISOString().slice(0, 10);
const ROWS = [
  { col: "tasks", id: "t1", data: { item: "Open Jan 3 registration", owner: "Lucia", status: "Not started", prio: "Medium", start: today, end: today, hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1, watchers: ["Jo"] } },
  { col: "meta", id: "sender", data: { lastRun: new Date().toISOString(), mode: "live", emails: "paused", emailsBy: "Florencia" } }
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
  const pg = await b.newPage({ viewport: { width: 1300, height: 900 } }); const errs = []; pg.on("pageerror", e => errs.push(e.message));
  await pg.addInitScript(a => { window.__ME = a[0]; window.__ROWS = JSON.parse(a[1]); try { localStorage.clear(); } catch (e) {} }, ["florencia@eecoh.ca", JSON.stringify(ROWS)]);
  await pg.goto(url); await pg.waitForTimeout(1300);
  const sent = () => pg.evaluate(() => Object.values(S.notify).map(n => ({ to: n.to, type: n.type, urgent: !!n.urgent, emailed: n.emailed, skipped: n.emailSkipped || "", text: n.text })));

  /* 1. a normal comment: bell only */
  await pg.evaluate(() => openTask("t1")); await pg.waitForTimeout(250);
  await pg.fill('#drawerRoot [data-compose="t1"] textarea', "@Arron can you check the price?"); await pg.click('#drawerRoot [data-compose="t1"] [type=submit]'); await pg.waitForTimeout(400);
  let n = await sent();
  ok(n.length === 3 && n.every(x => x.emailed === true && x.skipped === "paused" && !x.urgent), "a normal comment: Arron, Lucia and the follower get it in the bell only, no email (" + n.length + ")");

  /* 2. the same, marked Urgent */
  ok(await pg.evaluate(() => !!document.querySelector('#drawerRoot [data-compose="t1"] input[name=urgent]')), "the message box has an Urgent box");
  await pg.fill('#drawerRoot [data-compose="t1"] textarea', "@Arron the page goes live at 5, need your OK"); await pg.check('#drawerRoot [data-compose="t1"] input[name=urgent]'); await pg.click('#drawerRoot [data-compose="t1"] [type=submit]'); await pg.waitForTimeout(400);
  n = (await sent()).filter(x => /goes live/.test(x.text));
  ok(n.length === 3 && n.every(x => x.urgent && x.emailed === false && !x.skipped && /^URGENT: /.test(x.text)), "marked Urgent: everyone it goes to gets it by email too, starting with URGENT:");
  ok(await pg.evaluate(() => { const c = commentsOn("t1").slice(-1)[0]; return c.urgent === true && !document.querySelector('#drawerRoot [data-compose="t1"] input[name=urgent]').checked; }), "the comment is marked Urgent and the box clears for the next message");
  ok(await pg.evaluate(() => !!document.querySelector("#drawerRoot .cmt .urgp")), "the comment shows an Urgent tag");
  await pg.evaluate(() => closeDrawer());

  /* 3. nudges and flags always go out; other notices don't */
  await pg.evaluate(() => queueNotify([{ to: "Jo", type: "nudge", taskId: "t1", text: "Florencia is waiting on you" }, { to: "Lucia", type: "flag", text: "New flag" }, { to: "Luciana", type: "assign", taskId: "t1", text: "New task" }]));
  await pg.waitForTimeout(300);
  n = await sent();
  const by = t => n.find(x => x.type === t && x.text.indexOf("URGENT") < 0 && !/check the price/.test(x.text));
  ok(by("nudge").emailed === false && by("flag").emailed === false, "nudges and flags still go out by email while paused");
  ok(by("assign").emailed === true && by("assign").skipped === "paused", "a new-task notice stays in the bell only");

  /* 4. one-on-one message marked Urgent */
  await pg.evaluate(() => { S.msgMode = "chat"; S.chatWith = "Lucia"; go("messages"); }); await pg.waitForTimeout(250);
  ok(/except nudges, flags and messages marked Urgent/.test(await pg.evaluate(() => document.getElementById("view").innerText)), "Messages says what still goes by email");
  await pg.fill("#chatlist ~ .chatfoot textarea", "Call me when you can"); await pg.check(".chatfoot input[name=urgent]"); await pg.click(".chatfoot [type=submit]"); await pg.waitForTimeout(400);
  n = (await sent()).filter(x => x.type === "dm");
  ok(n.length === 1 && n[0].urgent && n[0].emailed === false, "an urgent one-on-one message goes by email");

  /* 5. inbox and bell show the tag */
  await pg.evaluate(() => { S.me = "Arron"; S.msgMode = "inbox"; S.inboxKind = "all"; render(); }); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.querySelectorAll("#view .nrow .urgp").length >= 1), "the inbox shows Urgent on those notices");
  await pg.click("[data-bell]"); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.querySelectorAll(".bellpanel .urgp").length >= 1), "and so does the bell");

  /* 5. emails on: nothing changes for normal notices */
  await pg.evaluate(() => { S.me = "Florencia"; S.meta.sender.emails = "on"; });
  await pg.evaluate(() => queueNotify([{ to: "Luciana", type: "mention", taskId: "t1", text: "Back on" }])); await pg.waitForTimeout(200);
  n = await sent();
  ok(n.find(x => x.text === "Back on").emailed === false, "with emails on, every notice goes out as before");
  ok(errs.length === 0, "no page errors" + (errs.length ? ": " + errs[0] : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed");
});
