/* "New sender" in "Email and tracker sender": the switch, the practice list, previews and who sees what.
   node tests/browser/new-sender.test.js [screenshots folder]  (needs Playwright). The practice data comes from the real netlify/lib/notify-run.mjs. */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path"), { pathToFileURL } = require("url");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), SHOTS = process.argv[2];
const P = { Florencia: "florencia", Lucia: "lucia", Luciana: "luciana", Arron: "arron", Jo: "joanna" };
/* the last Monday 8:00 in Toronto (the summary moment), so the list always looks recent */
const parts = d => Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "America/Toronto", weekday: "short", hour: "2-digit", hourCycle: "h23" }).formatToParts(d).map(x => [x.type, x.value]));
let MON = new Date(Math.floor(Date.now() / 36e5) * 36e5 - 36e5); while (parts(MON).weekday !== "Mon" || parts(MON).hour !== "08") MON = new Date(MON - 36e5);
const at = h => new Date(+MON + h * 36e5).toISOString(), day = n => new Date(+MON + n * 864e5).toLocaleDateString("en-CA", { timeZone: "America/Toronto" });
const task = (id, item, owner, end) => ({ col: "tasks", id, data: { item, owner, status: "Not started", prio: "Medium", start: end, end, hrs: 1, dep: "", notes: "", group: "", client: "BM-26-000", parent: "", order: 1 } });
const note = (id, to, type, from, text, h, x) => ({ col: "notify", id, data: Object.assign({ to, type, taskId: "", text, from, at: at(h), read: false, emailed: false }, x) });
const hour = (id, p, item, d, start, finish, minutes) => ({ col: "time/" + p + "/entries", id, data: { person: p, by: p, task: item, client: "TWWS", workType: "Build", recurring: "One-off", start, finish, minutes, date: d, notes: "", synced: false } });
const SENDER = { emails: "on", emailsBy: "Lucia", emailsAt: at(-90), lastRun: at(0), mode: "trial", note: "3 emails sent", newSender: "practice", newSenderBy: "Florencia", newSenderAt: at(-60) };
const ROWS = [
  { col: "meta", id: "sender", data: SENDER }, { col: "meta", id: "trackers", data: { Florencia: { sheetId: "F", dateFormat: "D/M/YYYY" }, Luciana: { sheetId: "L", dateFormat: "YYYY-MM-DD" } } },
  ...Object.keys(P).map(p => ({ col: "people", id: p, data: { email: P[p] + "@eecoh.ca" } })), ...Object.keys(P).map(p => ({ col: "time", id: p, data: { person: p } })),
  task("t1", "Write the January newsletter", "Lucia", day(1)), task("t2", "Approve the Kite for Two proofs", "Lucia", day(-2)), task("t3", "Audit Illuminis invoice", "Florencia", day(2)), task("t4", "Upload the ad set", "Luciana", day(3)),
  note("n1", "Lucia", "comment", "Florencia", "Florencia commented on \"Write the January newsletter\": two options in the doc", -10, { taskId: "t1" }), note("n2", "Lucia", "dm", "Luciana", "Luciana: secret lunch plan", -9),
  note("n3", "Jo", "nudge", "Lucia", "Lucia is waiting on \"Check Envoy\".", -20), note("n4", "Luciana", "mention", "Jo", "URGENT: Jo in a one-on-one chat: @Luciana private words", 2, { urgent: true }), note("n5", "Lucia", "flag", "Arron", "Arron flagged the shipping table", 3),
  hour("h1", "Florencia", "Monday report", day(-3), "09:00", "10:30", 90), hour("h2", "Florencia", "Newsletter copy", day(-3), "11:00", "12:00", 60), hour("h3", "Luciana", "Ad set", day(-3), "09:00", "09:45", 45)
];
/* the real sender over the same rows: just enough of Supabase's REST for it */
const practice = async rows => {
  const { runNotify } = await import(pathToFileURL(path.join(ROOT, "netlify/lib/notify-run.mjs")).href);
  let clock = ""; /* a notice exists from its own time on */
  const f = async (url, init = {}) => {
    const q = new URL(url).searchParams, col = q.get("col"), id = q.get("id"), res = b => ({ ok: true, status: 200, json: async () => b, text: async () => "" });
    if (init.method === "DELETE") return res(null);
    if (init.method === "POST") { JSON.parse(init.body).forEach(n => { const i = rows.findIndex(r => r.col === n.col && r.id === n.id); if (i >= 0) rows[i] = n; else rows.push(n); }); return res(null); }
    return res(JSON.parse(JSON.stringify(rows.filter(r => "eq." + r.col === col && !(r.col === "notify" && r.data.at > clock) && (!id || id === "eq." + r.id || (id.startsWith("in.(") && id.slice(4, -1).split(",").includes(r.id)))))));
  };
  for (const h of [-19.75, 0, 2.25, 3.25]) { clock = at(h); await runNotify({ SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "k" }, { fetch: f, now: new Date(at(h)) }); }
  rows.find(r => r.id === "notifyPractice").data.lastRunAt = new Date(Date.now() - 6 * 6e4).toISOString();
  return rows;
};
const FN = { calls: [], status: 200, body: { ok: true } }; /* what the fake practice-summary answers */
const srv = http.createServer((req, res) => {
  if (req.url === "/.netlify/functions/practice-summary") { FN.calls.push([req.method, req.headers.authorization]); return setTimeout(() => { res.writeHead(FN.status, { "content-type": "application/json" }); res.end(JSON.stringify(FN.body)); }, 300); }
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const origin = "http://127.0.0.1:" + srv.address().port;
  let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const DATA = await practice(JSON.parse(JSON.stringify(ROWS))), b = await chromium.launch(), outside = [], pages = [];
  /* the database only gives each person their own hours (Arron: everyone's), so the fake does the same */
  const visible = (rows, who) => rows.filter(r => !r.col.startsWith("time/") || who === "Arron" || r.col.startsWith("time/" + who + "/"));
  const open = async (who, rows, o) => {
    const cx = await b.newContext(Object.assign({ viewport: { width: 1300, height: 900 }, deviceScaleFactor: SHOTS ? 2 : 1 }, o)), pg = await cx.newPage(); pages.push([who, pg]);
    pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message)); pg.on("dialog", d => d.accept());
    pg.on("request", r => { const u = r.url(); if (!u.startsWith(origin) && !/^(data|blob|about):/.test(u) && !/^https:\/\/fonts\.(googleapis|gstatic)\.com\//.test(u)) outside.push(u); });
    await pg.addInitScript(a => { if (window.top !== window) return; window.__ME = a[0]; window.__ROWS = JSON.parse(a[1]); try { localStorage.clear(); } catch (e) {} }, [P[who] + "@eecoh.ca", JSON.stringify(visible(rows, who))]);
    await pg.goto(origin + "/"); await pg.waitForFunction(() => S.loaded.tasks && S.uid, null, { timeout: 10000 }); await pg.waitForTimeout(250); await pg.evaluate(() => go("backup")); await pg.waitForSelector("#newSender");
    return pg;
  };
  const row = (pg, col, id) => pg.evaluate(a => { const r = window.__ROWS.find(x => x.col === a[0] && x.id === a[1]); return r ? r.data : null; }, [col, id]);
  const list = pg => pg.innerText("#pracList"), line = (pg, t) => pg.locator(".pracrow", { hasText: t });
  const mail = async pg => { const f = await (await pg.waitForSelector("#npvFrame")).contentFrame(); await f.waitForSelector("a"); return f.evaluate(() => document.body.innerText); };
  const shut = pg => pg.click("#npvClose");

  /* the panel alone, without the bars that float over the page */
  const shot = async (pg, name) => { const st = await pg.addStyleTag({ content: "header,.tabs,nav,[class*=fab],[id*=fb]{visibility:hidden!important}" }); await pg.locator(".panel", { has: pg.locator("#newSender") }).last().screenshot({ path: SHOTS + "/" + name + ".png" }); await st.evaluate(x => x.remove()); };

  /* 1. the switch */
  for (const who of Object.keys(P)) {
    const rows = JSON.parse(JSON.stringify(ROWS)); delete rows[0].data.newSender; const pg = await open(who, rows), admin = who !== "Luciana";
    ok(/New sender: Off/.test(await pg.innerText("#newSender")) && await pg.locator("[data-newsender]").count() === (admin ? 2 : 0), who + (admin ? " can switch the new sender" : " sees the status but no switch") + ", off by default");
    if (admin) {
      ok(await pg.locator("#newSender .nsmodes button:disabled").innerText() === "Live" && /Live: Needs Arron's setup \(Google account and send permission\)/.test(await pg.innerText("#nsLive")), who + ": Live is disabled and says why");
      await pg.click('[data-newsender="practice"]'); await pg.waitForFunction(() => /New sender: Practice run/.test(document.getElementById("newSender").innerText));
      const s = await row(pg, "meta", "sender"); ok(s.newSender === "practice" && s.newSenderBy === who && Math.abs(Date.now() - new Date(s.newSenderAt)) < 60000 && ["emails", "emailsBy", "emailsAt", "lastRun", "mode", "note"].every(k => s[k] === SENDER[k]), who + ": the switch is saved and Arron's sender fields stay as they were");
      if (who === "Jo") { await pg.click('[data-newsender="off"]'); await pg.waitForFunction(() => /New sender: Off/.test(document.getElementById("newSender").innerText)); ok((await row(pg, "meta", "sender")).newSender === "off", "Jo can turn it off again"); }
    } else { await pg.evaluate(() => setNewSender("practice")); ok(!(await row(pg, "meta", "sender")).newSender, "Luciana can't switch it from the console either"); }
    ok(await pg.evaluate(() => setNewSender("live")) === false, who + ": live can't be set from the Hub");
    await pg.context().close();
  }

  /* 2. an admin's list and previews */
  const fl = await open("Florencia", DATA), t = await list(fl);
  ok(/Summary for Lucia · 4 items/.test(t) && /Instant · nudge for Jo/.test(t) && /Instant · urgent mention for Luciana/.test(t) && /Hours · Florencia · 2 rows for/.test(t) && /Hours · Luciana · 1 row for/.test(t) && /No summary for Jo: nothing new/.test(t), "the list has everyone's summaries, instant emails and hours");
  ok(t.indexOf("flag for Lucia") < t.indexOf("urgent mention") && t.indexOf("urgent mention") < t.indexOf("Summary for Lucia") && t.indexOf("Summary for Lucia") < t.indexOf("nudge for Jo") && await fl.locator(".pracday").count() === 2 && /8:00 am · Summary for Lucia/.test(t), "newest first, grouped by day, in Toronto time");
  ok(/Last run: \w{3}, \w{3} \d+, \d+:\d\d [ap]m$/.test((await fl.innerText("#pracLast")).trim()), "the last run time shows");
  await line(fl, "Summary for Lucia ·").locator("button").click(); let m = await mail(fl);
  ok(/Your week ahead, Lucia/.test(m) && /two options in the doc/.test(m) && /Not sent/.test(await fl.innerText("#npvOut")) && !/secret lunch/.test(m) && /private message, only Lucia sees the text/.test(m), "Preview opens the summary; private chat text stays hidden"); if (SHOTS) { await fl.waitForTimeout(900); await fl.screenshot({ path: SHOTS + "/practice-preview.png" }); } await shut(fl);
  await line(fl, "urgent mention").locator("button").click(); m = await mail(fl); ok(!/private words/.test(m) && /private message/.test(m), "an urgent one-on-one message is hidden too"); await shut(fl);
  await line(fl, "nudge for Jo").locator("button").click(); ok(/waiting on "Check Envoy"/.test(await mail(fl)), "Preview opens the instant email"); await shut(fl);
  await line(fl, "Hours · Florencia").locator("button").click(); const cells = await fl.locator("#pracRows tbody tr").first().locator("td").allInnerTexts(), d = day(-3).split("-");
  ok(cells.join("|") === ["Monday report", "TWWS", "Build", "One-off", "09:00", "10:30", "90", +d[2] + "/" + +d[1] + "/" + d[0], ""].join("|"), "Show rows lists columns A to I: " + cells.join(" | ")); if (SHOTS) await fl.screenshot({ path: SHOTS + "/practice-rows.png" }); await shut(fl);
  ok(await line(fl, "Hours · Luciana").locator("button").count() === 0, "someone else's rows can't be opened, as in the Hours tab");
  if (SHOTS) await shot(fl, "practice-desktop");
  await fl.evaluate(() => { const n = window.__ROWS.find(r => r.col === "notify" && r.id === "n1").data; window.__remoteEdit("notify", "n1", Object.assign({}, n, { read: true })); }); await fl.waitForTimeout(300);
  await line(fl, "Summary for Lucia ·").locator("button").click(); ok(/two options in the doc/.test(await mail(fl)), "a preview still shows a notice that was read afterwards"); await shut(fl);

  /* 3. Luciana: only her own lines */
  const la = await open("Luciana", DATA), lt = await list(la);
  ok(/Summary for Luciana/.test(lt) && /urgent mention for Luciana/.test(lt) && /Hours · Luciana/.test(lt) && !/Lucia\b|Jo\b|Florencia|Arron/.test(lt), "Luciana sees only their own lines");
  await line(la, "urgent mention").locator("button").click(); ok(/private words/.test(await mail(la)), "and their own private message in full"); await shut(la);
  await line(la, "Hours · Luciana").locator("button").click(); ok(/Ad set/.test(await la.innerText("#pracRows")), "and their own rows"); await shut(la);
  await la.evaluate(() => { const id = Object.values(S.runs).find(r => r.digests.some(x => x.to === "Lucia")).id; openPractice("digest", id, S.runs[id].digests.findIndex(x => x.to === "Lucia")); }); ok(await la.locator("#npvOut").count() === 0, "another person's preview doesn't open");

  /* 4. Arron and Jo */
  const ar = await open("Arron", DATA); await line(ar, "Hours · Luciana").locator("button").click(); ok(/Ad set/.test(await ar.innerText("#pracRows")), "Arron can open everyone's rows"); await shut(ar);
  const jo = await open("Jo", DATA); ok(await list(jo) !== lt && /Summary for Lucia · /.test(await list(jo)) && /Hours · Florencia/.test(await list(jo)), "Jo sees everyone's lines");

  /* 5. errors, a stalled sender, and a long list */
  const E = JSON.parse(JSON.stringify(DATA)), st = E.find(r => r.id === "notifyPractice").data; st.lastRunAt = new Date(Date.now() - 6e5).toISOString(); st.lastError = { at: st.lastRunAt, text: "Jo, hours: no tracker sheet <b>x</b>" };
  E.push({ col: "notifyRuns", id: "e1", data: { at: st.lastRunAt, mode: "practice", instant: [], digests: [], hours: [], errors: [st.lastError.text] } });
  for (let i = 0; i < 30; i++) E.push({ col: "notifyRuns", id: "x" + i, data: { at: at(-100 - i), mode: "practice", instant: [{ to: "Jo", subject: "Old one", noticeIds: ["gone"], type: "nudge" }], digests: [], hours: [], errors: [] } });
  const je = await open("Jo", E); ok(/Last error:.*\n?.*Jo, hours: no tracker sheet <b>x<\/b>/.test(await je.innerText("#pracError")) && /Problem: Jo, hours/.test(await list(je)) && !/something may be wrong/.test(await je.innerText("#pracLast")), "the last error shows, as text");
  ok(await je.locator(".pracrow").count() === 20, "20 lines at first"); await je.click("[data-pracall]"); ok(await je.locator(".pracrow").count() > 40, "Show all lists the rest");
  await line(je, "nudge for Jo").last().locator("button").click(); ok(/too old to show\. Subject: Old one/.test(await je.innerText("#npvNone")), "a notice that's no longer loaded says so"); await shut(je);
  const le = await open("Luciana", E); ok(/Last error/.test(await le.innerText("#pracError")) && !/tracker sheet/.test(await le.innerText("#newSender")), "Luciana sees that there was an error, not other people's details");
  const F = JSON.parse(JSON.stringify(E)), sf = F.find(r => r.id === "notifyPractice").data; sf.lastRunAt = new Date(Date.now() - 2 * 36e5).toISOString(); const js = await open("Jo", F); ok(/something may be wrong/.test(await js.innerText("#pracLast")), "a sender that stopped running is pointed out");

  /* 6. paused, and "Run practice summary now" */
  const H = JSON.parse(JSON.stringify(DATA)), run = H.find(r => r.col === "notifyRuns" && r.data.digests.some(d => d.to === "Lucia" && d.subject)); H.find(r => r.id === "sender").data.emails = "paused"; run.data.digests.forEach(d => { d.skipped = "paused"; });
  const pa = await open("Florencia", H), pt = await list(pa); ok(/Summary for Lucia · Would be skipped while paused · 4 items\s+Preview/.test(pt) && /No summary for Jo: emails are paused/.test(pt), "a paused summary shows what it would have sent");
  await line(pa, "Summary for Lucia ·").locator("button").click(); ok(/two options in the doc/.test(await mail(pa)), "and Preview opens it"); await shut(pa); if (SHOTS) await shot(pa, "practice-paused");
  const now = pa.locator("[data-pracnow]"); await now.click(); ok(await now.isDisabled() && /Running/.test(await now.innerText()), "the button is off while it runs"); await pa.waitForFunction(() => /Practice summary ready/.test(document.body.innerText));
  ok(FN.calls.length === 1 && FN.calls[0].join() === "POST,Bearer x" && await now.isEnabled(), "Run practice summary now asks the function once, signed in");
  await pa.evaluate(d => window.__remoteEdit("notifyRuns", "m1", d), Object.assign({}, run.data, { at: new Date().toISOString(), manual: true, by: "Florencia" })); await pa.waitForTimeout(300); ok(/Summary for Lucia · Would be skipped while paused · 4 items · run by hand/.test(await list(pa)), "its lines appear by themselves, marked run by hand");
  for (const [status, body, re] of [[409, { error: "This only works while the new sender is on Practice run" }, /had a problem: This only works while/], [404, {}, /isn't set up on this site yet/]]) { Object.assign(FN, { status, body }); await now.click(); await pa.waitForFunction(s => new RegExp(s).test(document.body.innerText), re.source); ok(true, "a " + status + " is explained"); }
  const n0 = FN.calls.length, ls = await open("Luciana", H); ok(await ls.locator("[data-pracnow]").count() === 0 && await ls.evaluate(() => runPracticeNow()) === false && FN.calls.length === n0, "Luciana has no button and can't run it from the console");
  for (const m of ["off", "live"]) { const O = JSON.parse(JSON.stringify(H)); O.find(r => r.id === "sender").data.newSender = m; const op = await open("Arron", O); ok(await op.locator("[data-pracnow]").count() === 0 && await op.evaluate(() => runPracticeNow()) === false && FN.calls.length === n0, "no button when the new sender is " + m); }

  /* 7. phone */
  const ph = await open("Florencia", DATA, devices["iPhone 13"]); ok(await ph.evaluate(() => document.documentElement.scrollWidth <= innerWidth), "fits the phone without sideways scrolling"); if (SHOTS) await shot(ph, "practice-phone");
  await line(ph, "Hours · Florencia").locator("button").click(); ok(await ph.evaluate(() => { const r = document.getElementById("npvOut").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && document.getElementById("pracRows").scrollWidth > document.getElementById("pracRows").clientWidth; }), "on a phone the rows scroll inside their window");

  for (const [k, pg] of pages) if (pg.errs.length) ok(false, k + ": page errors " + pg.errs.join("; "));
  ok(!outside.length, "no request left the app " + outside.join(", "));
  await b.close(); srv.close(); console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
});
