/* Notifications: delivery on every notice, the settings and the previews in "Email and tracker sender":
   node tests/browser/notify-preview.test.js [screenshots folder]  (needs Playwright). Nothing is ever sent. */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), SHOTS = process.argv[2];
const day = n => new Date(Date.now() + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const ago = h => new Date(Date.now() - h * 36e5).toISOString();
const task = (id, item, owner, end, x) => ({ col: "tasks", id, data: Object.assign({ item, owner, status: "Not started", prio: "Medium", start: end, end, hrs: 1, dep: "", notes: "", group: "", project: "", client: "BM-26-000", parent: "", order: 1 }, x) });
const note = (id, to, type, from, text, h, x) => ({ col: "notify", id, data: Object.assign({ to, type, taskId: "", text, from, at: ago(h), read: false, emailed: false }, x) });
const SENDER = { emails: "on", emailsBy: "Lucia", emailsAt: ago(70), lastRun: ago(1), mode: "trial", note: "3 emails sent", lastDigest: { Lucia: ago(80) } };
const ROWS = [
  { col: "meta", id: "sender", data: SENDER },
  task("t1", "Write the January newsletter", "Lucia", day(1), { prio: "High" }), task("t2", "Approve the Kite for Two proofs", "Lucia", day(4), { client: "BM-26-003" }), task("t3", "Send Patti the launch calendar", "Lucia", day(-2), { client: "BM-26-002" }),
  task("t4", "Finished one", "Lucia", day(1), { status: "Done" }), task("t5", "Paused one", "Lucia", day(1), { status: "On hold" }), task("t6", "Held project one", "Lucia", day(1), { client: "IGPCo." }), task("t7", "Update the shipping table", "Florencia", day(2)),
  note("n1", "Lucia", "comment", "Florencia", "Florencia commented on \"Write the January newsletter\": the subject line is ready, two options in the doc", 3, { taskId: "t1" }),
  note("n2", "Lucia", "comment", "Luciana", "Luciana commented on \"Approve the Kite for Two proofs\": page 14 still has the old illustration", 5, { taskId: "t2" }),
  note("n3", "Lucia", "update", "Jo", "Jo moved \"Holiday sale landing page\" to Dec 28 → Dec 30", 6), note("n4", "Lucia", "update", "Florencia", "Florencia closed \"Upload the new book photos\"", 8),
  note("n5", "Lucia", "decision", "Arron", "Approved and applied: Move the launch call to January (Arron: good idea, tell Viviana)", 9), note("n6", "Lucia", "dm", "Luciana", "Luciana: I can cover the inbox on Monday", 10),
  note("n7", "Lucia", "dm", "Florencia", "Florencia: can we talk about the ads at 3?", 11), note("n8", "Lucia", "nudge", "Jo", "Jo is waiting on \"Approve the Kite for Two proofs\" before they can start \"Send to print\".", 2, { taskId: "t2" }),
  note("n9", "Luciana", "mention", "Jo", "Jo in a one-on-one chat: @Luciana private words", 2)
];
const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const origin = "http://127.0.0.1:" + srv.address().port;
  let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch(), outside = [];
  const open = async (who, rows, o) => {
    const cx = await b.newContext(Object.assign({ viewport: { width: 1300, height: 900 } }, o)), pg = await cx.newPage();
    pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message)); pg.on("dialog", d => d.accept());
    /* the page's two font hosts were there before; anything else outside the app is a failure */
    pg.on("request", r => { const u = r.url(); if (!u.startsWith(origin) && !/^(data|blob|about):/.test(u) && !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) outside.push(u); });
    await pg.addInitScript(a => { if (window.top !== window) return; window.__ME = a[0]; window.__ROWS = JSON.parse(a[1]); try { localStorage.clear(); } catch (e) {} }, [who + "@eecoh.ca", JSON.stringify(rows)]);
    await pg.goto(origin + "/"); await pg.waitForFunction(() => S.loaded.tasks && S.uid, null, { timeout: 10000 }); await pg.waitForTimeout(250);
    /* any use of the Gmail connector is counted */
    await pg.evaluate(() => { window.__MCP = 0; const u = window.claude.use; window.claude.use = n => { if (n === "mcp") window.__MCP++; return u(n); }; go("backup"); });
    return pg;
  };
  const row = (pg, col, id) => pg.evaluate(a => { const r = window.__ROWS.find(x => x.col === a[0] && x.id === a[1]); return r ? JSON.parse(JSON.stringify(r.data)) : null; }, [col, id]);
  const mail = async pg => { const h = await pg.$("#npvFrame"); if (!h) return ""; const f = await h.contentFrame(); await f.waitForSelector("text=Open the Team Hub"); return f.evaluate(() => document.body.innerText); };
  const subject = pg => pg.evaluate(() => { const x = document.getElementById("npvSubject"); return x ? x.innerText : ""; });

  /* 1. every notice gets delivery, and the email flags are what they were before */
  const TYPES = { nudge: "instant", flag: "instant", mention: "instant", assign: "instant", approval: "instant", comment: "digest", update: "digest", decision: "digest", dm: "digest", feedback: "hub" };
  const flags = d => JSON.stringify([d.emailed, d.emailSkipped || "", d.emailUrgent || false]);
  for (const paused of [false, true]) {
    const pg = await open("florencia", [{ col: "meta", id: "sender", data: { emails: paused ? "paused" : "on" } }, task("t1", "A task", "Lucia", day(1))]);
    await pg.evaluate(async types => { for (const t of types) { await queueNotify([{ to: "Lucia", type: t, taskId: "t1", text: "plain " + t }]); await queueNotify([{ to: "Lucia", type: t, taskId: "t1", text: "loud " + t, urgent: true }]); } }, Object.keys(TYPES));
    const saved = await pg.evaluate(() => window.__ROWS.filter(r => r.col === "notify").map(r => r.data)), get = s => saved.find(d => d.text === s);
    const w = paused ? " (paused)" : " (on)", GO = JSON.stringify([false, "", false]), SKIP = JSON.stringify([true, "paused", false]), URG = JSON.stringify([false, "", true]);
    ok(saved.length === 20 && Object.keys(TYPES).every(t => get("plain " + t).delivery === TYPES[t] && get("URGENT: loud " + t).delivery === "instant"), "every notice is saved with its delivery" + w);
    ok(Object.keys(TYPES).every(t => flags(get("plain " + t)) === (!paused ? GO : ["nudge", "flag"].includes(t) ? URG : SKIP) && flags(get("URGENT: loud " + t)) === (paused ? URG : GO)), "emailed, emailSkipped and emailUrgent are the same as before" + w);
    ok(Object.keys(get("plain comment")).filter(k => !["emailSkipped", "delivery"].includes(k)).sort().join() === "at,emailed,from,read,taskId,text,to,type", "every earlier field is still there, only delivery is new" + w);
    if (!paused) {
      /* the three places that add a follower */
      await pg.evaluate(() => { openTask("t1"); }); await pg.waitForTimeout(100);
      await pg.click('#tFolBox [data-person="Jo"]'); await pg.waitForTimeout(300);
      const fol = await pg.evaluate(() => window.__ROWS.filter(r => r.col === "notify" && r.data.to === "Jo").map(r => r.data));
      ok(fol.length === 1 && /added you as a follower/.test(fol[0].text) && fol[0].type === "update" && fol[0].hubOnly === true && fol[0].delivery === "hub" && fol[0].emailed === false, "\"added you as a follower\" is Hub only in the new rules, and today's sender still sees it as before");
      const src = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
      ok((src.match(/added you as a follower of/g) || []).length === 3 && (src.match(/hubOnly: true, text: S\.me \+ ' added you as a follower of/g) || []).length === 3, "all three follower notices are marked hubOnly");
    }
    ok(await pg.evaluate(() => window.__MCP) === 0 && !pg.errs.length, "nothing tried to send, no page errors" + w + " " + pg.errs.join("; "));
    await pg.context().close();
  }

  /* 2. own preview (Lucia) */
  const lu = await open("lucia", ROWS);
  ok(/Preview only, nothing is sent yet\./.test(await lu.innerText("#notifPanel")) && await lu.locator("#notifPanel tbody tr").count() === 3, "the section says it's a preview and lists the three rules");
  ok(/Pausing covers the summary email too\. Urgent messages, nudges and flags always go\./.test(await lu.innerText("#pauseNote")), "the pause text covers the summary and says urgent always goes");
  ok(/Mon and Thu, 8:00 am \(Toronto\)/.test(await lu.innerText("#digestWhen")) && /Last summary: Lucia/.test(await lu.innerText("#digestWhen")), "the default days, hour and time zone show, with the last summary");
  const since = await lu.inputValue("#npvSince"), sd = new Date(since + "T12:00:00Z").getUTCDay();
  ok((sd === 1 || sd === 4) && since < day(0) && since >= day(-4), "Since starts at the last Monday or Thursday (" + since + ")");
  await lu.fill("#npvSince", day(-3)); await lu.click('[data-npv="digest"]');
  let m = await mail(lu);
  ok(/^Subject: Team Hub summary: 2 comments · 2 task changes · 1 decision · 2 unread messages · 2 due this week · 1 late$/.test(await subject(lu)), "the subject has the counts: " + await subject(lu));
  ok(/January newsletter/.test(m) && /launch calendar/.test(m) && /cover the inbox/.test(m) && !/Finished one|Paused one|Held project one|shipping table/.test(m), "Lucia's summary has her items, without done, on-hold or other people's tasks");
  if (SHOTS) {
    await lu.setViewportSize({ width: 1300, height: 1400 }); await lu.evaluate(() => scrollTo(0, 0)); await lu.screenshot({ path: SHOTS + "/panel-desktop.png", fullPage: true });
    const html = await lu.getAttribute("#npvFrame", "srcdoc");
    await lu.click('[data-npv="instant"]'); await mail(lu); const inst = await lu.getAttribute("#npvFrame", "srcdoc");
    for (const [name, o, h] of [["summary-desktop", { viewport: { width: 900, height: 700 }, deviceScaleFactor: 2 }, html], ["summary-phone", devices["iPhone 13"], html], ["instant-phone", devices["iPhone 13"], inst]]) { const c = await b.newContext(o), p = await c.newPage(); await p.setContent(h); await p.screenshot({ path: SHOTS + "/" + name + ".png", fullPage: true }); await c.close(); }
    await lu.click('[data-npv="digest"]'); await mail(lu);
  }
  await lu.evaluate(() => { const n = window.__ROWS.find(r => r.id === "n2").data; window.__remoteEdit("notify", "n2", Object.assign({}, n, { text: n.text + " <script>window.top.__HACK=1</script>" })); });
  await lu.waitForFunction(() => /__HACK/.test((document.getElementById("npvFrame") || {}).srcdoc || ""), null, { timeout: 10000 }); m = await mail(lu);
  ok(await lu.getAttribute("#npvFrame", "sandbox") === "" && /<script>window\.top/.test(m) && await lu.evaluate(() => window.__HACK === undefined), "it's in a fully sandboxed frame and a <script> in a comment shows as text");
  await lu.click('[data-npv="instant"]'); m = await mail(lu);
  ok(/Someone is waiting on you/.test(await subject(lu)) && /Jo is waiting on/.test(m) && /Task: Approve the Kite for Two proofs/.test(m), "Preview instant email shows her latest instant notice: " + await subject(lu));
  await lu.evaluate(() => window.__remoteEdit("notify", "new1", { to: "Lucia", type: "mention", taskId: "", text: "Arron in team chat: @Lucia hello", from: "Arron", at: new Date().toISOString(), read: false, emailed: false })); await lu.waitForFunction(() => /You were mentioned/.test((document.getElementById("npvSubject") || {}).innerText || ""), null, { timeout: 10000 });
  ok(true, "the preview follows live changes");
  await lu.click('[data-npv=""]'); ok(!await lu.$("#npvFrame"), "Close preview closes it");

  /* 3. Florencia picks Lucia; one-on-one chat with others stays private */
  const fl = await open("florencia", ROWS);
  await fl.selectOption("#npvPerson", "Lucia"); await fl.fill("#npvSince", day(-3)); await fl.click('[data-npv="digest"]'); m = await mail(fl);
  ok(/Hi Lucia/.test(m) && /January newsletter/.test(m), "Florencia can pick Lucia");
  ok(!/cover the inbox/.test(m) && /private message, only Lucia sees the text/.test(m) && /talk about the ads at 3/.test(m), "Luciana's private message to Lucia is hidden from Florencia; Florencia's own message shows");
  await fl.selectOption("#npvPerson", "Luciana"); await fl.click('[data-npv="instant"]'); m = await mail(fl);
  ok(!/private words/.test(m) && /private message/.test(m), "a mention inside someone else's one-on-one chat is hidden too");
  await fl.click('[data-npv="digest"]');
  ok(await fl.innerText("#npvNone") === "No email: nothing to report" && !await fl.$("#npvFrame"), "nothing to report shows \"No email: nothing to report\"");

  /* 4. settings: only the three fields change */
  await fl.uncheck('#digestForm input[value="Thu"]'); await fl.check('#digestForm input[value="Fri"]'); await fl.selectOption("#digestHour", "9");
  await fl.evaluate(() => render());
  ok(await fl.isChecked('#digestForm input[value="Fri"]') && await fl.inputValue("#digestHour") === "9", "a redraw keeps settings that aren't saved yet");
  await fl.click("#digestSave"); await fl.waitForTimeout(300);
  let s = await row(fl, "meta", "sender");
  ok(s.digestDays.join() === "Mon,Fri" && s.digestHour === 9 && s.digestTz === "America/Toronto", "the new days and hour are saved");
  ok(Object.keys(SENDER).every(k => JSON.stringify(s[k]) === JSON.stringify(SENDER[k])), "emails, emailsBy, lastRun, mode, note and lastDigest are untouched");
  ok(/Mon and Fri, 9:00 am/.test(await fl.innerText("#digestWhen")), "and everyone sees the new schedule");
  for (const d of ["Mon", "Fri"]) await fl.uncheck('#digestForm input[value="' + d + '"]');
  await fl.click("#digestSave"); await fl.waitForTimeout(150);
  ok((await row(fl, "meta", "sender")).digestDays.join() === "Mon,Fri", "saving with no day picked is refused");
  await fl.click('[data-emails="paused"]'); await fl.waitForTimeout(300); s = await row(fl, "meta", "sender");
  ok(s.emails === "paused" && s.digestDays.join() === "Mon,Fri" && s.digestHour === 9, "the pause switch keeps the summary settings");
  await fl.selectOption("#npvPerson", "Lucia"); await mail(fl);
  ok(/this summary would be skipped/.test(await fl.innerText("#npvOut")), "while paused the preview says the summary would be skipped");

  /* Jo can do what Arron and Lucia can */
  const jo = await open("joanna", ROWS);
  await jo.selectOption("#npvPerson", "Lucia"); await jo.fill("#npvSince", day(-3)); await jo.click('[data-npv="digest"]'); m = await mail(jo);
  ok(/Hi Lucia/.test(m) && /January newsletter/.test(m) && !/cover the inbox/.test(m), "Jo can preview Lucia's summary, with other people's private messages hidden");
  await jo.check('#digestForm input[value="Wed"]'); await jo.selectOption("#digestHour", "7"); await jo.click("#digestSave"); await jo.waitForTimeout(300);
  s = await row(jo, "meta", "sender");
  ok(s.digestDays.join() === "Mon,Wed,Thu" && s.digestHour === 7 && Object.keys(SENDER).every(k => JSON.stringify(s[k]) === JSON.stringify(SENDER[k])), "Jo can edit the summary settings, and the other sender fields stay");

  /* 5. Luciana: only her own, no settings */
  const la = await open("luciana", ROWS);
  ok(!await la.$("#npvPerson") && !await la.$("#digestForm") && /Mon and Thu/.test(await la.innerText("#digestWhen")), "Luciana sees the schedule but can't pick others or edit");
  ok(await la.evaluate(() => { S.npv = { person: "Lucia", since: "2020-01-01", mode: "digest" }; render(); return npvPerson(); }) === "Luciana" && await la.innerText("#npvNone") === "No email: nothing to report", "forcing another person still shows her own");
  ok(await la.evaluate(() => saveDigestSettings(["Tue"], 5, "UTC")) === false && !(await row(la, "meta", "sender")).digestDays, "and she can't save settings by calling the function");
  await la.click('[data-npv="instant"]'); ok(/private words/.test(await mail(la)), "her own private message shows in her own preview");

  /* 6. iPhone 13 */
  const ph = await open("florencia", ROWS, devices["iPhone 13"]);
  await ph.selectOption("#npvPerson", "Lucia"); await ph.fill("#npvSince", day(-3)); await ph.locator('[data-npv="digest"]').tap(); await mail(ph);
  const fit = await ph.evaluate(() => { const w = innerWidth, p = document.getElementById("notifPanel"); return { page: document.documentElement.scrollWidth - w, out: [...p.querySelectorAll("*")].filter(x => { const r = x.getBoundingClientRect(); return r.width && (r.right > w + 1 || r.left < -1); }).length, small: [...p.closest(".panel").querySelectorAll("button, select, input[type=date], .ndays label")].filter(x => x.getBoundingClientRect().height < 34).map(x => x.id || x.textContent) }; });
  ok(fit.page <= 1 && fit.out === 0, "iPhone 13: the panel and preview fit, no sideways page scroll");
  ok(fit.small.length === 0, "iPhone 13: buttons and fields are at least 34px tall" + (fit.small.length ? " (small: " + fit.small.join(", ") + ")" : ""));
  const fr = await (await ph.$("#npvFrame")).contentFrame();
  ok(await fr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll("a")].filter(a => a.textContent === "Open the Team Hub")[0].getBoundingClientRect().height >= 44), "iPhone 13: the email itself fits, with a big button");
  if (SHOTS) { await ph.evaluate(() => scrollBy(0, document.getElementById("npvOut").getBoundingClientRect().top - 200)); await ph.screenshot({ path: SHOTS + "/panel-phone.png" }); await ph.evaluate(() => scrollBy(0, document.getElementById("emailsSwitch").getBoundingClientRect().top - 200)); await ph.screenshot({ path: SHOTS + "/panel-phone-top.png" }); }

  for (const [k, pg] of [["Lucia", lu], ["Florencia", fl], ["Jo", jo], ["Luciana", la], ["phone", ph]]) ok(!pg.errs.length && await pg.evaluate(() => window.__MCP) === 0, k + ": no page errors and no send attempt " + pg.errs.join("; "));
  ok(outside.length === 0, "no request left the app" + (outside.length ? ": " + outside.join(", ") : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
});
