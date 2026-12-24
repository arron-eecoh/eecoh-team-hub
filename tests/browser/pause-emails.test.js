/* Team Hub emails on/off switch (meta/sender.emails), in a real browser against an in-memory database:
   node tests/browser/pause-emails.test.js  (needs Playwright). */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10), today = iso(new Date());
const ago = m => new Date(Date.now() - m * 60000).toISOString();
const SENDER = { lastRun: ago(30), mode: "trial", note: "3 emails sent" };
const ROWS = [
  { col: "tasks", id: "t1", data: { item: "Write the newsletter", owner: "Lucia", status: "Not started", prio: "Low", start: today, end: today, hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 } },
  { col: "meta", id: "sender", data: SENDER },
  { col: "notify", id: "w1", data: { to: "Lucia", type: "mention", text: "Arron mentioned you", from: "Arron", at: ago(40), read: false, emailed: false } },
  { col: "notify", id: "w2", data: { to: "Jo", type: "nudge", text: "Florencia is waiting on you", from: "Florencia", at: ago(35), read: false, emailed: false } },
  { col: "notify", id: "w3", data: { to: "Luciana", type: "assign", text: "Lucia gave you a task", from: "Lucia", at: ago(20), read: false, emailed: false } },
  { col: "notify", id: "s1", data: { to: "Lucia", type: "mention", text: "Already emailed one", from: "Jo", at: ago(90), read: true, emailed: true, emailedAt: ago(80) } }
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
  const open = async (who, rows) => {
    const pg = await b.newPage({ viewport: { width: 1300, height: 900 } });
    pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    pg.dialogs = []; pg.on("dialog", d => { pg.dialogs.push(d.message()); pg.answer === false ? d.dismiss() : d.accept(); });
    await pg.addInitScript(a => { window.__ME = a[0]; window.__ROWS = JSON.parse(a[1]); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(rows)]);
    await pg.goto(url); await pg.waitForTimeout(1300);
    return pg;
  };
  const rows = pg => pg.evaluate(() => JSON.parse(JSON.stringify(window.__ROWS)));
  const notifyRows = async pg => (await rows(pg)).filter(r => r.col === "notify");
  const senderRow = async pg => ((await rows(pg)).find(r => r.col === "meta" && r.id === "sender") || {}).data || {};
  const backup = async pg => { await pg.evaluate(() => go("backup")); await pg.waitForTimeout(200); };
  const switchBtn = pg => pg.evaluate(() => { const x = document.querySelector("[data-emails]"); return x ? x.textContent : ""; });
  const status = pg => pg.evaluate(() => { const x = document.getElementById("emailsSwitch"); return x ? x.innerText : ""; });
  /* a lead adds a comment mentioning someone: goes through queueNotify like any notice */
  const mention = async (pg, who, text) => {
    await pg.evaluate(a => queueNotify([{ to: a[0], type: "mention", taskId: "t1", text: a[1] }]), [who, text]); await pg.waitForTimeout(300);
  };

  /* 1. Only Arron, Lucia, Jo and Florencia see the button; everyone sees the status */
  for (const [email, can] of [["arron@eecoh.ca", true], ["lucia@eecoh.ca", true], ["florencia@eecoh.ca", true], ["joanna@eecoh.ca", true], ["luciana@eecoh.ca", false]]) {
    const pg = await open(email, ROWS); await backup(pg);
    const st = await status(pg), btn = await switchBtn(pg);
    ok(/Team Hub emails: On/.test(st), email + " sees \"Team Hub emails: On\" in the sender panel (" + st.replace(/\n/g, " ") + ")");
    ok(can ? btn === "Pause emails" : btn === "", email + (can ? " sees the Pause emails button" : " doesn't see the button"));
    ok(await pg.evaluate(() => !!document.getElementById("emailsSwitch").closest(".panel").querySelector("h3").textContent.match(/Email and tracker sender/)), email + ": it's inside the \"Email and tracker sender\" panel");
    ok(!pg.errs.length, email + ": no page errors " + pg.errs.join("; "));
    await pg.close();
  }

  /* 2. Florencia pauses: confirm first, then one write marks the waiting queue */
  const flo = await open("florencia@eecoh.ca", ROWS); await backup(flo);
  flo.answer = false; await flo.click("[data-emails]"); await flo.waitForTimeout(300);
  ok(flo.dialogs[0] === "Pause the Team Hub emails? 3 waiting notifications won't be emailed. The bell keeps working.", "a confirm shows first: " + flo.dialogs[0]);
  ok((await senderRow(flo)).emails === undefined && (await notifyRows(flo)).filter(r => r.data.emailed === false).length === 3, "cancelling the confirm changes nothing");
  flo.answer = true;
  const upBefore = await flo.evaluate(() => window.__UPSERTS || 0), wBefore = await flo.evaluate(() => (window.__WRITES || []).length);
  await flo.click("[data-emails]"); await flo.waitForTimeout(500);
  const upAfter = await flo.evaluate(() => window.__UPSERTS || 0);
  const written = (await flo.evaluate(() => window.__WRITES || [])).slice(wBefore).filter(w => w.col !== "log");
  const logUps = (await flo.evaluate(() => window.__WRITES || [])).slice(wBefore).filter(w => w.col === "log").length;
  ok(upAfter - upBefore - logUps === 1, "pausing is one batch write for the switch and the waiting queue (" + (upAfter - upBefore - logUps) + " upserts besides the history entry)");
  ok(written.filter(w => w.col === "notify").map(w => w.id).sort().join() === "w1,w2,w3", "that write holds exactly the 3 waiting notices (" + written.map(w => w.col + "/" + w.id).join(", ") + ")");
  const nr = await notifyRows(flo);
  ok(["w1", "w2", "w3"].every(id => { const d = nr.find(r => r.id === id).data; return d.emailed === true && d.emailSkipped === "paused"; }), "waiting notices are now emailed:true, emailSkipped:\"paused\"");
  ok(["w1", "w2", "w3"].every(id => { const d = nr.find(r => r.id === id).data, o = ROWS.find(r => r.id === id).data; return Object.keys(o).every(k => k === "emailed" || JSON.stringify(d[k]) === JSON.stringify(o[k])); }), "everything else in those notices is unchanged");
  const s1 = nr.find(r => r.id === "s1").data;
  ok(!s1.emailSkipped && s1.emailedAt, "an already-emailed notice is left alone");
  let snd = await senderRow(flo);
  ok(snd.emails === "paused" && snd.emailsBy === "Florencia" && !!snd.emailsAt, "meta/sender gets emails:\"paused\", emailsBy, emailsAt");
  ok(snd.lastRun === SENDER.lastRun && snd.mode === SENDER.mode && snd.note === SENDER.note, "the sender's own lastRun, mode and note are untouched");
  ok(/Team Hub emails: Paused/.test(await status(flo)) && /Florencia/.test(await status(flo)) && await switchBtn(flo) === "Turn emails back on", "panel shows Paused, who changed it, and \"Turn emails back on\"");

  /* 3. While paused: new notices are saved with emailed:true and still show in the bell */
  await mention(flo, "Lucia", "Florencia mentioned you while paused");
  const p1 = (await notifyRows(flo)).find(r => /while paused/.test(r.data.text));
  ok(p1 && p1.data.emailed === true && p1.data.emailSkipped === "paused" && p1.data.read === false && p1.data.to === "Lucia" && p1.data.from === "Florencia" && p1.data.type === "mention", "a new notice while paused is saved with emailed:true, emailSkipped:\"paused\", the rest as usual");
  ok((await notifyRows(flo)).every(r => r.data.emailed !== false), "the sender has nothing to send (no notify doc with emailed:false)");
  /* stub the Gmail connector so a send would be seen */
  const sendCalls = async () => flo.evaluate(async () => { const orig = window.claude.use; let calls = 0; const hadP = S.people.Lucia; S.people.Lucia = Object.assign({}, hadP, { email: "lucia@example.test" }); window.claude.use = async n => n === "mcp" ? { callTool: async () => { calls++; } } : orig(n); try { await sendNow("x", { to: "Lucia", text: "hi", type: "mention" }); } finally { window.claude.use = orig; if (hadP) S.people.Lucia = hadP; else delete S.people.Lucia; } delete S.notify.x; return calls; });
  ok(await sendCalls() === 0, "sendNow does nothing while paused (no Gmail call)");
  const lu = await open("lucia@eecoh.ca", await rows(flo));
  ok(await lu.evaluate(() => bellList().some(n => /while paused/.test(n.text) && !n.read)), "Lucia still gets it in the bell list");
  ok(await lu.evaluate(() => document.getElementById("bellN").textContent) === "2" && !(await lu.evaluate(() => document.getElementById("bellN").hidden)), "the bell badge counts it (2 unread: w1 and the new one)");
  await lu.click("#bellBtn"); await lu.waitForTimeout(200);
  ok(/while paused/.test(await lu.evaluate(() => document.getElementById("bellRoot").innerText)), "opening the bell shows it");
  await lu.click("#bellBtn"); await lu.waitForTimeout(100);
  await lu.evaluate(() => go("messages")); await lu.waitForTimeout(200);
  const vt = await lu.evaluate(() => document.getElementById("view").innerText);
  ok(/while paused/.test(vt), "and it shows in her Messages inbox");
  ok(/Email notifications are paused, except nudges, flags and messages marked Urgent\. Everything still shows here and in the bell\./.test(vt), "Messages shows the paused line");
  ok(!/while paused[\s\S]{0,5}emailed/.test(vt) && !/· emailed/.test(await lu.evaluate(() => [...document.querySelectorAll(".nrow")].filter(x => /while paused/.test(x.innerText)).map(x => x.innerText).join(""))), "a paused notice isn't labelled \"emailed\"");
  await backup(lu);
  ok(/Team Hub emails: Paused/.test(await status(lu)), "Lucia sees Paused too (live from meta/sender)");
  await lu.close();
  const la = await open("luciana@eecoh.ca", await rows(flo)); await backup(la);
  ok(/Team Hub emails: Paused/.test(await status(la)) && await switchBtn(la) === "", "Luciana sees the status without a button");
  ok(await la.evaluate(() => typeof setEmails === "function") && (await la.evaluate(() => setEmails(false))) === false && (await senderRow(la)).emails === "paused", "Luciana can't switch it even by calling setEmails");
  await la.close();
  const jo = await open("joanna@eecoh.ca", await rows(flo)); await backup(jo);
  await jo.click("[data-emails]"); await jo.waitForTimeout(400);
  let js = await senderRow(jo);
  ok(js.emails === "on" && js.emailsBy === "Jo" && js.lastRun === SENDER.lastRun, "Jo can turn the emails back on, and the sender's fields stay");
  await jo.click("[data-emails]"); await jo.waitForTimeout(400); js = await senderRow(jo);
  ok(js.emails === "paused" && js.emailsBy === "Jo" && /Paused/.test(await status(jo)) && /Jo/.test(await status(jo)), "Jo can pause them, and the panel says who did");
  await jo.close();

  /* 4. The sender writes its fields while paused; turning it back on keeps them and resends nothing */
  await flo.evaluate(() => window.__remoteEdit("meta", "sender", Object.assign({}, window.__ROWS.find(r => r.col === "meta" && r.id === "sender").data, { lastRun: "2026-12-16T15:00:00.000Z", note: "0 emails, paused" })));
  await flo.waitForTimeout(300);
  await backup(flo);
  const dBefore = flo.dialogs.length;
  await flo.click("[data-emails]"); await flo.waitForTimeout(500);
  ok(flo.dialogs.length === dBefore, "turning it back on doesn't ask");
  snd = await senderRow(flo);
  ok(snd.emails === "on" && snd.emailsBy === "Florencia", "meta/sender is back to emails:\"on\"");
  ok(snd.lastRun === "2026-12-16T15:00:00.000Z" && snd.mode === "trial" && snd.note === "0 emails, paused", "the sender's latest lastRun, mode and note are kept");
  ok((await notifyRows(flo)).every(r => r.data.emailed !== false), "the paused notices are not resent (none went back to emailed:false)");
  ok(/Team Hub emails: On/.test(await status(flo)) && await switchBtn(flo) === "Pause emails", "panel shows On and \"Pause emails\" again");
  await mention(flo, "Luciana", "Florencia mentioned you after resuming");
  const p2 = (await notifyRows(flo)).find(r => /after resuming/.test(r.data.text));
  ok(p2 && p2.data.emailed === false && !("emailSkipped" in p2.data), "new notices have emailed:false again");
  ok(await sendCalls() === 1, "sendNow sends again once emails are back on");
  await flo.evaluate(() => go("messages")); await flo.waitForTimeout(200);
  ok(!/Email notifications are paused/.test(await flo.evaluate(() => document.getElementById("view").innerText)), "the paused line is gone from Messages");
  ok(!flo.errs.length, "no page errors " + flo.errs.join("; "));

  /* 5. Missing emails field means on */
  const ar = await open("arron@eecoh.ca", ROWS.filter(r => r.col !== "meta"));
  await mention(ar, "Lucia", "Arron with no sender doc");
  const p3 = (await notifyRows(ar)).find(r => /no sender doc/.test(r.data.text));
  ok(p3 && p3.data.emailed === false, "with no meta/sender doc emails default to on");

  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed");
  process.exit(fails ? 1 : 0);
});
