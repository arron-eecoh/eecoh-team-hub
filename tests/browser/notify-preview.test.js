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
  note("n9", "Luciana", "mention", "Jo", "URGENT: Jo in a one-on-one chat: @Luciana private words", 2, { urgent: true })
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
  const shut = pg => pg.evaluate(() => closeModal());
  const subject = pg => pg.evaluate(() => { const x = document.getElementById("npvSubject"); return x ? x.innerText : ""; });

  /* 1. every notice gets delivery, and the email flags are what they were before */
  const TYPES = { nudge: "instant", flag: "instant", mention: "digest", assign: "digest", approval: "hub", comment: "digest", update: "digest", decision: "digest", dm: "digest", feedback: "hub" };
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
  ok(/^Subject: 1 late, 2 due · Your (Monday|Thursday) summary$/.test(await subject(lu)), "the subject leads with late and due: " + await subject(lu));
  ok(/January newsletter/.test(m) && /launch calendar/.test(m) && /cover the inbox/.test(m) && !/Finished one|Paused one|Held project one|shipping table/.test(m), "Lucia's summary has her items, without done, on-hold or other people's tasks");
  await shut(lu); await lu.evaluate(() => { const n = window.__ROWS.find(r => r.id === "n2").data; window.__remoteEdit("notify", "n2", Object.assign({}, n, { text: n.text + " <script>window.top.__HACK=1</script>" })); });
  await lu.waitForFunction(() => /__HACK/.test(S.notify.n2.text)); await lu.click('[data-npv="digest"]'); m = await mail(lu);
  ok(await lu.getAttribute("#npvFrame", "sandbox") === "" && /<script>window\.top/.test(m) && await lu.evaluate(() => window.__HACK === undefined), "it's in a fully sandboxed frame and a <script> in a comment shows as text");
  await lu.click("#npvClose"); ok(!await lu.$("#npvFrame"), "Close closes the preview");
  await lu.click('[data-npv="instant"]'); m = await mail(lu); await shut(lu);
  ok(/Task: Approve the Kite/.test(m), "a nudge is an instant email");
  await lu.click('[data-npv="instant"]'); m = await mail(lu);
  ok(/Someone is waiting on you/.test(await subject(lu)) && /Jo is waiting on/.test(m) && /Task: Approve the Kite for Two proofs/.test(m), "Preview instant email shows her latest instant notice: " + await subject(lu));

  /* 3. Florencia picks Lucia; one-on-one chat with others stays private */
  const fl = await open("florencia", ROWS);
  await fl.selectOption("#npvPerson", "Lucia"); await fl.fill("#npvSince", day(-3)); await fl.click('[data-npv="digest"]'); m = await mail(fl);
  ok(/, Lucia/.test(m) && /January newsletter/.test(m), "Florencia can pick Lucia");
  ok(!/cover the inbox/.test(m) && /private message, only Lucia sees the text/.test(m) && /talk about the ads at 3/.test(m), "Luciana's private message to Lucia is hidden from Florencia; Florencia's own message shows");
  await shut(fl); await fl.selectOption("#npvPerson", "Luciana"); await fl.click('[data-npv="instant"]'); m = await mail(fl);
  ok(!/private words/.test(m) && /private message/.test(m), "a mention inside someone else's one-on-one chat is hidden too"); await shut(fl);
  await fl.click('[data-npv="digest"]');
  ok(await fl.innerText("#npvNone") === "No email: nothing to report" && !await fl.$("#npvFrame"), "nothing to report shows \"No email: nothing to report\""); await shut(fl);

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
  await fl.selectOption("#npvPerson", "Lucia"); await fl.click('[data-npv="digest"]'); await mail(fl);
  ok(/this summary would be skipped/.test(await fl.innerText("#npvOut")), "while paused the preview says the summary would be skipped");

  /* Jo can do what Arron and Lucia can */
  const jo = await open("joanna", ROWS);
  await jo.selectOption("#npvPerson", "Lucia"); await jo.fill("#npvSince", day(-3)); await jo.click('[data-npv="digest"]'); m = await mail(jo);
  ok(/, Lucia/.test(m) && /January newsletter/.test(m) && !/cover the inbox/.test(m), "Jo can preview Lucia's summary, with other people's private messages hidden"); await shut(jo);
  await jo.check('#digestForm input[value="Wed"]'); await jo.selectOption("#digestHour", "7"); await jo.click("#digestSave"); await jo.waitForTimeout(300);
  s = await row(jo, "meta", "sender");
  ok(s.digestDays.join() === "Mon,Wed,Thu" && s.digestHour === 7 && Object.keys(SENDER).every(k => JSON.stringify(s[k]) === JSON.stringify(SENDER[k])), "Jo can edit the summary settings, and the other sender fields stay");

  /* 5. Luciana: only her own, no settings */
  const la = await open("luciana", ROWS);
  ok(!await la.$("#npvPerson") && !await la.$("#digestForm") && /Mon and Thu/.test(await la.innerText("#digestWhen")), "Luciana sees the schedule but can't pick others or edit");
  ok(await la.evaluate(() => { S.npv = { person: "Lucia", since: "2020-01-01" }; openNotifPreview("digest"); return npvPerson(); }) === "Luciana" && await la.innerText("#npvNone") === "No email: nothing to report", "forcing another person still shows her own");
  ok(await la.evaluate(() => saveDigestSettings(["Tue"], 5, "UTC")) === false && !(await row(la, "meta", "sender")).digestDays, "and she can't save settings by calling the function");
  await shut(la); await la.click('[data-npv="instant"]'); ok(/private words/.test(await mail(la)), "her own private message shows in her own preview");

  /* 6. iPhone 13 */
  const ph = await open("florencia", ROWS, devices["iPhone 13"]);
  await ph.selectOption("#npvPerson", "Lucia"); await ph.fill("#npvSince", day(-3)); await ph.locator('[data-npv="digest"]').tap(); await mail(ph);
  const fit = await ph.evaluate(() => { const w = innerWidth, p = document.getElementById("notifPanel"), o = document.getElementById("npvOut"); return { page: document.documentElement.scrollWidth - w, out: [...p.querySelectorAll("*"), o, ...o.querySelectorAll("*")].filter(x => { const r = x.getBoundingClientRect(); return r.width && (r.right > w + 1 || r.left < -1); }).length, small: [...p.closest(".panel").querySelectorAll("button, select, input[type=date], .ndays label"), ...o.querySelectorAll("button")].filter(x => x.getBoundingClientRect().height < 34).map(x => x.id || x.textContent) }; });
  ok(fit.page <= 1 && fit.out === 0, "iPhone 13: the panel and preview fit, no sideways page scroll");
  ok(fit.small.length === 0, "iPhone 13: buttons and fields are at least 34px tall" + (fit.small.length ? " (small: " + fit.small.join(", ") + ")" : ""));
  const fr = await (await ph.$("#npvFrame")).contentFrame();
  ok(await fr.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1 && [...document.querySelectorAll("a")].filter(a => a.textContent === "Open the Team Hub")[0].getBoundingClientRect().height >= 44), "iPhone 13: the email itself fits, with a big button");
  const stack = await fr.evaluate(() => [...document.querySelectorAll(".sp")].map(t => [...t.querySelectorAll(".col")].map(x => x.getBoundingClientRect())).every(r => r.every((x, i) => Math.abs(x.left - r[0].left) < 1 && Math.abs(x.width - r[0].width) < 1 && (!i || Math.abs(x.top - r[i - 1].bottom - 12) < 1))));
  ok(stack, "iPhone 13: cards and number tiles stack, full width, 12px apart");
  if (SHOTS) await ph.waitForTimeout(900); if (SHOTS) await ph.screenshot({ path: SHOTS + "/preview-phone.png" });

  /* 7. the model on a computer: Monday and Thursday, with cards of equal height */
  const DS = [{ col: "meta", id: "sender", data: SENDER }, task("s1", "Set the book category to Print Books", "Florencia", day(-2), { group: "GST setup", dep: "s9", client: "TWWS" }), task("s9", "The tax number", "Arron", day(3)),
    task("s2", "Audit Illuminis invoice", "Florencia", day(1)), task("s3", "2 for $100 one-use codes", "Florencia", day(4)), task("s4", "Daily Shopify check", "Florencia", day(6)), task("s5", "Holiday landing page", "Florencia", day(20)), task("s6", "New ad set", "Luciana", day(20)), task("s7", "Write the Sweat Equity playbook", "Florencia", day(15)),
    note("d1", "Florencia", "comment", "Lucia", "Lucia commented on \"Holiday landing page\": Looks great, can we try a warmer photo in the hero?", 1, { taskId: "s5" }), note("d2", "Florencia", "comment", "Luciana", "Luciana commented on \"New ad set\" (you follow it): First 3 creatives are uploaded for review.", 2, { taskId: "s6" }), note("d3", "Florencia", "dm", "Lucia", "Lucia: Can we review the schedule view together tomorrow at 10?", 3), note("d4", "Florencia", "mention", "Jo", "Jo on \"Daily Shopify check\": @Flor two orders from the UK came in overnight, both paid.", 4, { taskId: "s4" }),
    note("d5", "Florencia", "decision", "Arron", "Approved and applied: Book 2 artist meetings to Feb 22", 5), note("d6", "Florencia", "update", "Lucia", "Lucia moved \"Write the Sweat Equity playbook\" to Jan 6 to Jan 8", 6, { taskId: "s7" }), note("d7", "Florencia", "assign", "Jo", "Jo gave you \"Check Envoy December invoice\", due Fri Jan 8", 7, { taskId: "s8" })];
  const ds = await open("florencia", DS), DOCS = {};
  for (const [d, name, title] of [["Mon", "monday", "Your week ahead, Flor"], ["Thu", "thursday", "Before the weekend, Flor"]]) {
    await ds.selectOption("#npvDay", d); const s0 = await ds.inputValue("#npvSince"); await ds.click('[data-npv="digest"]'); m = await mail(ds);
    ok(/@Flor two orders/.test(m) && /YOURS NOW\s*Jo gave you Check Envoy December invoice/.test(m), "the " + name + " summary has the mention and the new task");
    ok(m.includes(title) && m.toUpperCase().includes("TEAM HUB · " + name.toUpperCase() + " SUMMARY") && new Date(s0 + "T12:00:00Z").getUTCDay() === (d === "Mon" ? 4 : 1), "the preview can show the " + name + " summary, counting from the one before (" + s0 + ")");
    const f = await (await ds.$("#npvFrame")).contentFrame(), rows = await f.evaluate(() => [...document.querySelectorAll(".sp")].map(t => [...t.querySelectorAll(".col")].map(x => { const r = x.getBoundingClientRect(); return [Math.round(r.top), +r.height.toFixed(1)]; })));
    ok(rows.map(r => r.length).join() === "4,2,3,1" && rows.every(r => r.every(x => x[0] === r[0][0] && x[1] === r[0][1])), "on a computer the " + name + " tiles and cards in a row start and end together " + JSON.stringify(rows.map(r => r.map(x => x[1]))));
    if (SHOTS) { await f.evaluate(() => document.fonts.ready); await ds.waitForTimeout(900); } if (SHOTS) await ds.screenshot({ path: SHOTS + "/preview-desktop-" + name + ".png" });
    DOCS[name] = await ds.getAttribute("#npvFrame", "srcdoc"); await shut(ds);
  }
  if (SHOTS) {
    const mock = fs.readFileSync(path.join(ROOT, "docs", "summary-email-mockup.html"), "utf8"), page = await b.newPage({ viewport: { width: 2160, height: 900 } });
    for (const [k, w] of [["desktop", 700], ["phone", 390]]) {
      const imgs = []; for (const h of [mock, DOCS.monday, DOCS.thursday]) { const p = await b.newPage({ viewport: { width: w, height: 800 }, deviceScaleFactor: 2 }); await p.setContent(h, { waitUntil: "networkidle" }); imgs.push((await p.screenshot({ fullPage: true })).toString("base64")); await p.close(); }
      await page.setViewportSize({ width: w * 3 + 80, height: 900 }); await page.setContent('<body style="margin:20px;background:#fff;font:600 20px sans-serif;display:flex;gap:20px;align-items:flex-start">' + imgs.map((x, i) => "<div>" + ["Mockup", "Hub preview: Monday", "Hub preview: Thursday"][i] + '<br><img style="margin-top:8px;width:' + w + 'px" src="data:image/png;base64,' + x + '"></div>').join(""));
      await page.screenshot({ path: SHOTS + "/side-by-side-" + k + ".png", fullPage: true });
    }
  }

  for (const [k, pg] of [["Lucia", lu], ["Florencia", fl], ["Jo", jo], ["Luciana", la], ["phone", ph], ["summary design", ds]]) ok(!pg.errs.length && await pg.evaluate(() => window.__MCP) === 0, k + ": no page errors and no send attempt " + pg.errs.join("; "));
  ok(outside.length === 0, "no request left the app" + (outside.length ? ": " + outside.join(", ") : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
});
