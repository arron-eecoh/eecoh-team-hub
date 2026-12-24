/* Links into the Hub (#task=, #chat=, #messages, #approvals, #feedback) and "Copy link": node tests/browser/deep-links.test.js (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), today = new Date().toISOString().slice(0, 10);
const ROWS = [{ id: "t1", item: "Write the newsletter" }, { id: "a/b 1", item: "Odd id" }].map(x => ({ col: "tasks", id: x.id, data: { item: x.item, owner: "Lucia", status: "Not started", prio: "Low", start: today, end: today, hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 } }))
  .concat([{ col: "comments", id: "c1", data: { target: "dm:Florencia|Lucia", by: "Lucia", text: "hello Flor", at: new Date().toISOString() } }]);
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const origin = "http://127.0.0.1:" + srv.address().port + "/";
  let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch(), errs = [];
  const signIn = async pg => { await pg.click('[data-lg="Florencia"]'); await pg.fill("#lgP", "x"); await pg.click("#lgF [type=submit]"); };
  const open = async (hash, signedOut) => {
    const cx = await b.newContext({ viewport: { width: 1200, height: 900 }, permissions: ["clipboard-read", "clipboard-write"] }), pg = await cx.newPage();
    pg.on("pageerror", e => errs.push(e.message));
    await pg.addInitScript(a => { window.__ME = "florencia@eecoh.ca"; window.__ROWS = JSON.parse(a[0]); window.__SIGNED_OUT = a[1]; }, [JSON.stringify(ROWS), !!signedOut]);
    await pg.goto(origin + hash);
    if (signedOut) { await pg.waitForSelector("#lgP"); pg.before = await look(pg); await signIn(pg); }
    await pg.waitForFunction(() => S.uid && S.deepReady); await pg.waitForTimeout(150); return pg;
  };
  const look = pg => pg.evaluate(() => ({ view: S.view, drawer: S.drawer, item: (document.getElementById("tItem") || {}).value || "", chat: S.view === "messages" && S.msgMode === "chat" ? S.chatWith || "team" : "", chatText: (document.getElementById("chatlist") || {}).innerText || "", form: !!document.getElementById("fbForm"), toast: document.getElementById("toastRoot").innerText, hash: location.hash }));
  const done = pg => pg.context().close();

  for (const out of [false, true]) {
    const w = out ? " (link opened before signing in)" : "";
    let pg = await open("#task=t1", out), v = await look(pg);
    ok(v.drawer === "t1" && v.item === "Write the newsletter", "#task= opens that task's panel" + w);
    ok(!/task=/.test(v.hash), "and the link is cleared from the address (" + v.hash + ")" + w);
    if (out) ok(!pg.before.drawer && pg.before.hash === "#task=t1", "nothing opens until sign-in, and the link is kept meanwhile");
    await pg.evaluate(() => closeDrawer()); await pg.reload(); if (out) await signIn(pg); await pg.waitForFunction(() => S.uid && S.deepReady); await pg.waitForTimeout(150);
    ok(!(await look(pg)).drawer, "a reload doesn't open it again" + w); await done(pg);
    pg = await open("#chat=Lucia", out); v = await look(pg);
    ok(v.view === "messages" && v.chat === "Lucia" && /hello Flor/.test(v.chatText) && !/chat=/.test(v.hash), "#chat= opens the one-on-one chat with that person" + w); await done(pg);
    pg = await open("#messages", out); ok((await look(pg)).view === "messages", "#messages opens Messages" + w); await done(pg);
    pg = await open("#approvals", out); ok((await look(pg)).view === "approvals", "#approvals opens Approvals" + w); await done(pg);
    pg = await open("#feedback", out); v = await look(pg); ok(v.form && v.hash !== "#feedback", "#feedback opens the feedback form, once" + w); await done(pg);
    pg = await open("#task=deleted", out); v = await look(pg);
    ok(!v.drawer && v.view === "today" && /This task no longer exists/.test(v.toast) && !/task=/.test(v.hash), "a deleted task opens the Hub and says \"This task no longer exists\"" + w); await done(pg);
  }

  /* with the Hub already open */
  const pg = await open("");
  const jump = async h => { await pg.evaluate(x => { location.hash = x; }, h); await pg.waitForTimeout(150); return look(pg); };
  let v = await jump("#task=a%2Fb%201"); ok(v.item === "Odd id", "an open Hub follows a link too, with an encoded id");
  v = await jump("#chat=Lucia"); ok(v.view === "messages" && v.chat === "Lucia" && !v.drawer, "moving from a task to a chat closes the task");
  v = await jump("#chat=Nobody"); ok(v.view === "messages" && !v.drawer, "an unknown person just opens Messages");
  await pg.evaluate(() => openTask("t1")); await pg.fill("#tItem", "Changed but not saved"); v = await jump("#feedback");
  ok(v.drawer === "t1" && v.item === "Changed but not saved" && /unsaved changes/.test(v.toast), "a link never throws away unsaved edits: it warns and stays");
  await pg.evaluate(() => { closeDrawer(); go("feedback"); }); await pg.reload(); await pg.waitForFunction(() => S.uid && S.deepReady); v = await look(pg);
  ok(v.view === "feedback" && !v.form, "reloading on the Feedback tab stays there without opening the form");
  for (const id of ["t1", "a/b 1"]) {
    await pg.evaluate(x => { closeDrawer(); openTask(x); }, id); await pg.click("[data-copylink]"); await pg.waitForTimeout(150);
    const url = await pg.evaluate(() => navigator.clipboard.readText());
    ok(url === "https://eecoh-team-hub.netlify.app/#task=" + encodeURIComponent(id) && /Link copied/.test((await look(pg)).toast), "Copy link copies " + url + " and says so");
  }
  ok(errs.length === 0, "no page errors " + errs.join("; "));
  await b.close(); srv.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
});
