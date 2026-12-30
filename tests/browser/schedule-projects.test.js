/* Schedule by project in a real browser against an in-memory database: node tests/browser/schedule-projects.test.js [shots-dir] (needs Playwright).
   Book 2 plan (Jan 2027 to Jan 2028), project buttons, phases and priority, gates, checkpoints, zoom, hover summary, Edit timeline, data safety, phone. */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), SHOTS = process.argv[2];
const NOW = new Date("2026-12-22T15:00:00"); /* fixed clock, so the countdown and the plan never go stale */

const PHASES = [
  { id: "q1", name: "Q1 Setup", color: "purple", start: "2027-01-04", end: "2027-03-31" },
  { id: "q2", name: "Q2 Manuscript", color: "green", start: "2027-04-01", end: "2027-06-30" },
  { id: "q3", name: "Q3 Illustration", color: "indigo", start: "2027-07-01", end: "2027-09-30" },
  { id: "q4", name: "Q4 Presale and print", color: "amber", start: "2027-10-01", end: "2028-01-07" }
];
const CLIENTS = [
  { id: "MKT", name: "Marketing platforms", prio: "Low" }, { id: "OLD", name: "Archived book", prio: "High", archived: true, phases: [PHASES[0]] },
  { id: "SWEAT", name: "Sweat Equity", prio: "Medium" }, { id: "BOOK2", name: "Book 2", prio: "High", phases: PHASES }, { id: "IDLE", name: "Nothing open", prio: "High" }
];
const ms = (id, title, date, owner, o) => ({ col: "milestones", id, data: Object.assign({ title, date, owner, parent: "", client: "BOOK2", note: "", status: "open" }, o) });
const tk = (id, item, owner, start, end, m, dep, o) => ({ col: "tasks", id, data: Object.assign({ item, owner, start, end, ms: m, dep: dep || "", status: "Not started", prio: "High", hrs: 12, notes: "", group: "Book", project: "", client: "BOOK2", parent: "", order: 1 }, o) });
const ROWS = [
  { col: "meta", id: "clients", data: { list: CLIENTS } },
  ms("m1", "Quotes compared", "2027-02-26", "Lucia", { gate: true }), ms("m2", "Audience sized", "2027-02-12", "Luciana"), ms("m3", "Artist shortlist", "2027-03-19", "Lucia"),
  ms("m4", "Process agreed, contracts signed", "2027-03-31", "Lucia", { gate: true }), ms("m5", "Manuscript locked", "2027-06-30", "Arron", { gate: true }), ms("m6", "Art brief ready", "2027-07-23", "Jo"),
  ms("m7", "Illustration delivered", "2027-09-17", "Jo"), ms("m8", "PDF approved", "2027-09-30", "Arron", { gate: true }), ms("m9", "Presale live", "2027-10-15", "Luciana"), ms("m10", "In stock", "2028-01-07", "Florencia", { gate: true }),
  ms("s1", "First draft", "2027-05-14", "Arron", { parent: "m5" }), ms("s2", "Second draft", "2027-06-11", "Arron", { parent: "m5" }), ms("s3", "Sketches in", "2027-08-13", "Jo", { parent: "m7" }),
  ms("o1", "Course outline", "2027-02-10", "Arron", { client: "SWEAT" }),
  tk("t1", "Quote requests out", "Lucia", "2027-01-07", "2027-01-22", "m1"), tk("t2", "Quotes back and compared", "Lucia", "2027-01-25", "2027-02-12", "m1", "t1"),
  tk("t3", "Size the 55+ audience", "Luciana", "2027-01-14", "2027-02-01", "m2"), tk("t4", "Artist search", "Lucia", "2027-01-14", "2027-02-19", "m3"), tk("t5", "Artist meetings", "Lucia", "2027-02-22", "2027-03-17", "m3", "t4"),
  tk("t6", "Design the process and sign", "Lucia", "2027-03-01", "2027-03-31", "m4", "t2"), tk("t7", "Write the manuscript", "Arron", "2027-04-05", "2027-06-30", "m5", "t6", { hrs: 48 }), tk("t7b", "Edit first draft", "Arron", "2027-05-03", "2027-05-14", "s1"),
  tk("t8", "Art brief for Stella", "Jo", "2027-07-05", "2027-07-23", "m6", "t7"), tk("t9", "Illustration", "Jo", "2027-07-26", "2027-09-17", "m7", "t8"), tk("t10", "Layout and PDF", "Jo", "2027-09-20", "2027-10-06", "m8", "t9"),
  tk("t11", "Presale", "Luciana", "2027-10-01", "2027-10-15", "m9"), tk("t12", "Printing and freight", "Florencia", "2027-10-07", "2028-01-06", "m10", "t10"),
  tk("t13", "Tidy the Book 2 folder", "Florencia", "2027-01-11", "2027-01-15", "", "", { prio: "Low" }), tk("t14", "Finished already", "Lucia", "2027-01-05", "2027-01-08", "m1", "", { status: "Done" }), tk("t15", "Paused bit", "Lucia", "2027-01-05", "2027-01-08", "m1", "", { status: "On hold" }),
  tk("w1", "Outline the course", "Arron", "2027-01-05", "2027-01-20", "o1", "", { client: "SWEAT" }), tk("k1", "Compare email tools", "Luciana", "2026-12-28", "2027-01-08", "", "", { client: "MKT" }),
  tk("z1", "Archived book task", "Lucia", "2027-01-05", "2027-01-08", "", "", { client: "OLD" })
];

const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  let fails = 0;
  const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch();
  const open = async (who, ctxOpts, stored) => {
    const ctx = await b.newContext(ctxOpts || { viewport: { width: 1400, height: SHOTS ? 1450 : 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 }); await ctx.clock.setFixedTime(NOW);
    const pg = await ctx.newPage(); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r, l]) => { window.__ME = w + "@eecoh.ca"; window.__ROWS = JSON.parse(r); try { if (!sessionStorage.getItem("seeded")) { localStorage.clear(); if (l) localStorage.setItem("eecoh-hub-v3", l); sessionStorage.setItem("seeded", "1"); } } catch (e) {} }, [who, JSON.stringify(ROWS), stored ? JSON.stringify(stored) : ""]);
    await pg.goto("http://127.0.0.1:" + srv.address().port + "/"); await pg.waitForFunction(() => typeof S !== "undefined" && S.loaded.tasks && S.meta.clients && Object.keys(S.milestones).length); await pg.waitForTimeout(500); return pg;
  };
  const schedule = async pg => { await pg.evaluate(() => go("schedule")); await pg.waitForTimeout(150); };
  const pick = async (pg, id) => { await pg.click('[data-sproj="' + id + '"]'); await pg.waitForTimeout(150); };
  const n = (pg, sel) => pg.locator(sel).count();
  const noErr = (pg, who) => ok(pg.errs.length === 0, "no page errors (" + who + ")" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  const proj = (pg, id) => pg.evaluate(i => clients().find(c => c.id === i), id);
  const lastLog = pg => pg.evaluate(() => window.__ROWS.filter(r => r.col === "log").pop().data.action);
  const shot = async (pg, name) => { if (SHOTS) await pg.screenshot({ path: SHOTS + "/" + name + ".png" }); };

  /* 1. Overall, starting from settings saved by the old version */
  let pg = await open("lucia", null, { me: "Lucia", sched: "gantt", gby: "group", colorBy: "priority", lw: 480, dayW: 46, f: { owner: "All", client: "SWEAT", group: "All", q: "" } });
  await schedule(pg);
  const btns = await pg.locator("[data-sproj]").evaluateAll(l => l.map(x => x.dataset.sproj));
  ok(btns.join() === ",BOOK2,SWEAT,MKT", "buttons: Overall, then High, Medium, Low; archived and finished projects hidden (" + btns.join() + ")");
  ok(await pg.locator('[data-sproj=""]').getAttribute("aria-pressed") === "true", "Overall is on by default");
  ok(await n(pg, "#gscroll, [data-bar], #fq") === 0 && await n(pg, ".ovrow[data-oproj]") === 3, "Overall is the projects and weekly load page (see schedule-overall.test.js), even with an old Project filter saved");
  ok(await n(pg, "[data-lw], [data-colorby], [data-gby]") === 0, "Names S/M/L, Person/Project/Priority and By group are gone; old saved values don't break anything");
  await shot(pg, "desktop-overall");

  /* the Show menu, in a project */
  await pick(pg, "BOOK2");
  ok(await pg.locator('[data-pzoom="q1"]').getAttribute("aria-pressed") === "true", "before the plan starts, the project opens on its first phase");
  await pg.click('[data-pzoom="all"]'); await pg.waitForTimeout(150);
  ok(await n(pg, '[data-bar="t14"], [data-bar="t15"]') === 0, "done and on-hold tasks are hidden by default");
  await pg.click("[data-showmenu] summary"); await pg.waitForTimeout(100);
  ok(await pg.isChecked("#fHide") && await pg.isChecked("#fHeld"), "the Show menu has Hide done and Hide on hold, both on");
  await pg.uncheck("#fHide"); await pg.waitForTimeout(200);
  ok(await n(pg, '[data-bar="t14"]') === 1 && await pg.isVisible("#fHeld"), "turning off Hide done shows done tasks and the menu stays open");
  await pg.check("#fHide"); await pg.mouse.click(5, 500); await pg.waitForTimeout(150);
  ok(!(await pg.isVisible("#fHide")), "clicking elsewhere closes the Show menu");

  /* 2. Book 2 */
  await pick(pg, "BOOK2");
  const head = await pg.locator(".projhead").innerText();
  ok(/^Book 2/.test(head) && /Ends Jan 7, 2028/.test(head), "header: name and end date (" + head.split("\n").pop() + ")");
  ok(/Next gate: Quotes compared, Feb 26, 2027 \(in 66 days\)/.test(head), "header: countdown to the next open gate");
  ok(/9 of 10 milestones on track/.test(head), "header: milestones on track (the PDF one runs late)");
  ok((await pg.locator("[data-phase]").allInnerTexts()).join() === PHASES.map(p => p.name).join(), "a band per phase, in order");
  const band = await pg.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), a = r('[data-phase="q2"]'), t = r('[data-bar="t7"]'); return { inside: t.left >= a.left - 2 && t.right <= a.right + 4, above: a.bottom <= r(".gdays").top + 1, same: getComputedStyle(document.querySelector('[data-phase="q2"]')).backgroundColor === getComputedStyle(document.querySelector('[data-bar="t7"]')).backgroundColor }; });
  ok(band.inside && band.above && band.same, "the bands sit above the dates, line up with the bars, and bars take the phase colour " + JSON.stringify(band));
  const lanes = await pg.locator("[data-lane]").evaluateAll(l => l.map(x => x.dataset.lane));
  ok(lanes.join() === "m2,m1,m3,m4,m5,m6,m7,m8,m9,m10,none", "one lane per main milestone in date order, then No milestone (" + lanes.join() + ")");
  ok(/Lucia/.test(await pg.locator('[data-lane="m1"] .glabel').innerText()) && await n(pg, '[data-lane="m1"] [data-bar]') === 2 && await n(pg, '[data-lane="none"] [data-bar="t13"]') === 1, "each lane shows its owner and its own tasks");
  ok(await n(pg, '[data-lane="m5"] [data-bar="t7b"]') === 1, "a checkpoint's task sits in its main milestone's lane");
  ok(await n(pg, ".gdia.gate") === 5 && await n(pg, "[data-gate]") === 5 && await n(pg, ".gdia:not(.gate):not(.gring)") === 5, "5 gate diamonds with their vertical lines; the other 5 keep the normal diamond");
  ok(await n(pg, '[data-lane="m5"] .gdia.gring') === 2 && await n(pg, '[data-lane="m7"] .gdia.gring') === 1 && await pg.evaluate(() => { const c = getComputedStyle(document.querySelector(".gdia.gring")); return c.borderTopLeftRadius === "50%" && c.width === c.height; }), "checkpoints are rings on their main milestone's lane");
  ok(await pg.evaluate(() => { const g = document.getElementById("gscroll").getBoundingClientRect(), l = document.querySelector(".gline").getBoundingClientRect(); return l.left > g.left && l.right < g.right && l.height > 300; }), "the Today line is on the chart");
  ok(await n(pg, '[data-bar="w1"], [data-bar="k1"]') === 0, "no other project's tasks");
  ok(await pg.evaluate(() => { const l = [...document.querySelectorAll("[data-lane]")]; return l.every(x => { const r = [...x.querySelectorAll("[data-bar], .gdia")].map(e => e.getBoundingClientRect()); return r.every((a, i) => r.every((c, j) => i >= j || a.right <= c.left + 6 || c.right <= a.left + 6 || a.bottom <= c.top + 6 || c.bottom <= a.top + 6)); }); }), "bars and diamonds in a lane don't cover each other");
  ok(await n(pg, "svg.glinks .lkhit") >= 6, "dependency arrows are still drawn");
  const fits = () => pg.evaluate(() => { const g = document.getElementById("gscroll"); return g.scrollWidth <= g.clientWidth + 1; });
  ok(await fits(), "Whole plan fits the screen with no sideways scroll");
  await shot(pg, "desktop-book2");

  /* 3. zoom to a phase */
  ok((await pg.locator("[data-pzoom]").allInnerTexts()).join() === ["Whole plan"].concat(PHASES.map(p => p.name)).join() && await n(pg, "[data-zoom]") === 0, "zoom: Whole plan plus one button per phase, instead of S/M/L");
  await pg.click('[data-pzoom="q3"]'); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => { const l = document.querySelector('[data-lane="m5"] .glabel').getBoundingClientRect(); return [...document.querySelectorAll('[data-lane="m5"] .gdia')].every(d => { const r = d.getBoundingClientRect(), x = r.left + r.width / 2 - 4; return x > l.right || x < l.left || !!document.elementFromPoint(x, r.top + r.height / 2).closest(".glabel"); }); }), "diamonds scrolled out of view go behind the milestone names");
  const z = await pg.evaluate(() => { const g = document.getElementById("gscroll").getBoundingClientRect(), l = document.querySelector(".glabel").getBoundingClientRect().right, p = document.querySelector('[data-phase="q3"]').getBoundingClientRect(); return { l: Math.round(p.left - l), r: Math.round(g.right - p.right), w: p.width / (g.right - l) }; });
  ok(Math.abs(z.l) < 6 && z.r >= 0 && z.w > .9, "a phase button fits that phase's dates " + JSON.stringify(z));
  await shot(pg, "desktop-book2-q3");
  await pg.click('[data-pzoom="all"]'); await pg.waitForTimeout(150); ok(await fits(), "Whole plan goes back");

  /* 4. hover, focus, click */
  await pg.hover('[data-bar="t7"]'); await pg.waitForTimeout(100);
  const tip = await pg.locator("#gtip").innerText();
  ok(/Write the manuscript/.test(tip) && /Apr 5 to Jun 30/.test(tip) && /Arron/.test(tip) && /48\.0 h planned/.test(tip) && /Critical path: yes/.test(tip), "hover shows task, dates, owner, hours and critical path (" + tip.replace(/\n/g, " | ") + ")");
  await pg.hover('[data-bar="t13"]'); await pg.waitForTimeout(100); ok(/Critical path: no/.test(await pg.locator("#gtip").innerText()), "and says no for a task off the critical path");
  await pg.mouse.move(5, 5); await pg.waitForTimeout(100); ok(await n(pg, "#gtip") === 0, "it goes away when the mouse leaves");
  await pg.focus('[data-lane="m1"] [data-ms]'); await pg.keyboard.press("Tab"); await pg.waitForTimeout(100);
  ok(await n(pg, "#gtip") === 1 || await pg.evaluate(() => document.activeElement.matches(".gdia")), "keyboard moves on from the lane name into the lane");
  for (let i = 0; i < 4 && !(await pg.evaluate(() => document.activeElement.matches("[data-bar]"))); i++) await pg.keyboard.press("Tab");
  await pg.waitForTimeout(100); ok(await n(pg, "#gtip") === 1, "focusing a bar with the keyboard shows the same summary");
  await pg.click('[data-bar="t7"]'); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => S.drawer === "t7") && await n(pg, "#gtip") === 0, "clicking a bar opens the task"); await pg.evaluate(() => closeDrawer());

  /* 5. critical path, + Milestone, Edit timeline */
  await pg.click("[data-crit]"); await pg.waitForTimeout(150);
  ok(await n(pg, '[data-bar="t7"].crit') === 1 && await n(pg, '[data-bar="t13"].dim') === 1, "Critical path still marks its bars and fades the rest");
  ok(!/Course outline/.test(await pg.locator(".critbar").innerText()), "its list is only about this project"); await pg.click("[data-crit]"); await pg.waitForTimeout(100);
  await pg.click("[data-newms]"); await pg.waitForTimeout(100);
  ok(await pg.inputValue("#mClient") === "BOOK2", "+ Milestone starts with this project picked");
  await pg.fill("#mTitleIn", "Reviews in"); await pg.fill("#mDate", "2027-11-19"); await pg.check("#mGate"); await pg.click('#msForm [type=submit]'); await pg.waitForTimeout(300);
  ok(await n(pg, ".gdia.gate") === 6 && /Added milestone: Reviews in \(now a gate\)/.test(await lastLog(pg)), "a new milestone ticked as a gate gets its lane, diamond and History line");
  const drag = async (id, days) => { const r = await pg.locator('[data-bar="' + id + '"]').boundingBox(), cw = await pg.evaluate(() => S.gx.cw); await pg.mouse.move(r.x + 5, r.y + 10); await pg.mouse.down(); await pg.mouse.move(r.x + 5 + cw * days, r.y + 10, { steps: 6 }); await pg.mouse.up(); await pg.waitForTimeout(300); };
  await pg.click('[data-pzoom="q1"]'); await pg.waitForTimeout(150);
  await drag("t3", 5); ok(await pg.evaluate(() => task("t3").start === "2027-01-14"), "bars don't move until Edit timeline is on"); await pg.evaluate(() => closeDrawer());
  await pg.click("[data-gedit]"); await pg.waitForTimeout(150); await drag("t3", 5);
  ok(await pg.evaluate(() => task("t3").start === "2027-01-21" && task("t3").end === "2027-02-08"), "a lead drags a bar 5 workdays and it moves right away");
  ok(await pg.evaluate(() => mainOf("s1").id === "m5" && document.querySelectorAll(".gdot").length > 5), "the link dots are there in edit mode");

  /* 6. Projects panel: phases and priority */
  await pg.click(".projhead [data-pjplanopen]"); await pg.waitForTimeout(150);
  ok(await n(pg, ".pjx .phrow") === 4 && await pg.inputValue("[data-pjprio]") === "High", "Projects shows the project's priority and phases");
  await shot(pg, "desktop-phases");
  await pg.click("[data-phadd]"); await pg.click("[data-phsave]"); ok(/name/.test(await pg.locator("[data-phmsg]").innerText()), "a phase without a name isn't saved");
  const row = pg.locator(".phrow").last(); await row.locator("[data-ph=name]").fill("Launch"); await row.locator("[data-ph=start]").fill("2028-02-10"); await row.locator("[data-ph=end]").fill("2028-01-10");
  await pg.click("[data-phsave]"); ok(/ends before it starts/.test(await pg.locator("[data-phmsg]").innerText()), "nor one that ends before it starts");
  await row.locator("[data-ph=start]").fill("2028-01-10"); await row.locator("[data-ph=end]").fill("2028-02-11"); await row.locator("[data-phpick]").click(); await row.locator('[data-phcolor="rose"]').click();
  await pg.selectOption("[data-pjprio]", "Low"); await pg.locator('.phrow[data-phid="q1"] [data-ph=name]').fill("Q1 Get ready"); await pg.locator('.phrow[data-phid="q3"] [data-phdel]').click();
  await pg.click("[data-phsave]"); await pg.waitForTimeout(300);
  let c = await proj(pg, "BOOK2");
  ok(c.prio === "Low" && c.phases.map(p => p.name).join() === "Q1 Get ready,Q2 Manuscript,Q4 Presale and print,Launch" && c.phases[3].color === "rose" && c.phases[0].id === "q1", "add, edit, remove, colour and priority all save together");
  const lg = await lastLog(pg); ok(/Project Book 2: priority High → Low; added phase Launch; changed phase Q1 Get ready; removed phase Q3 Illustration/.test(lg), "History says exactly what changed (" + lg + ")");
  ok(await pg.evaluate(() => Object.keys(S.requests).length === 0), "with no approval request, like other project edits");

  /* 7. data safety */
  const keep = JSON.stringify([c.prio, c.phases]), same = async () => { const x = await proj(pg, "BOOK2"); return JSON.stringify([x.prio, x.phases]) === keep; };
  await pg.fill('[data-pjname="BOOK2"]', "Book Two"); await pg.press('[data-pjname="BOOK2"]', "Tab"); await pg.waitForTimeout(250);
  ok((await proj(pg, "BOOK2")).name === "Book Two" && await same(), "renaming keeps phases and priority");
  await pg.click('[data-pjarch="BOOK2"]'); await pg.waitForTimeout(300);
  ok((await proj(pg, "BOOK2")).archived && await same() && await n(pg, '[data-sproj="BOOK2"]') === 0 && await pg.locator('[data-sproj=""]').getAttribute("aria-pressed") === "true", "archiving keeps them, hides the button and falls back to Overall");
  await pg.click('[data-pjarch="BOOK2"]'); await pg.waitForTimeout(300); ok(!(await proj(pg, "BOOK2")).archived && await same(), "restoring keeps them");
  await pg.fill("#pjId", "NEW1"); await pg.fill("#pjName", "New one"); await pg.click("[data-pjadd]"); await pg.waitForTimeout(300);
  ok(await proj(pg, "NEW1") && await same(), "adding a project from the panel keeps them"); await pg.evaluate(() => closeModal());
  await pg.evaluate(() => openTask("t1")); await pg.waitForTimeout(150); await pg.selectOption("#tClient", "__new"); await pg.fill("#qpId", "NEW2"); await pg.fill("#qpName", "New two"); await pg.click("[data-qpadd]"); await pg.waitForTimeout(300);
  ok(await proj(pg, "NEW2") && await same(), "adding one from a task (+ New project) keeps them"); await pg.evaluate(() => closeDrawer());
  await pg.evaluate(() => { openImport(); }); await pg.waitForTimeout(100); await pg.fill("#modalRoot textarea", "Task\tOwner\tClient\nImported one\tLucia\tBOOK2"); await pg.waitForTimeout(400);
  await pg.evaluate(() => doImport()); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => tasks().some(t => t.item === "Imported one" && t.client === "BOOK2")) && await same(), "a spreadsheet import keeps them");
  await pg.evaluate(() => openMs("m1")); await pg.fill("#mNote", "Three quotes"); await pg.click('#msForm [type=submit]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => S.milestones.m1.gate === true && S.milestones.m1.note === "Three quotes"), "editing a milestone without touching the gate box keeps the gate");
  await pg.evaluate(() => openMs("m1")); await pg.uncheck("#mGate"); await pg.fill("#mDate", "2027-03-05"); await pg.click('#msForm [type=submit]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => !isGate(S.milestones.m1) && S.milestones.m1.date === "2027-02-26" && Object.values(S.requests).some(r => r.level === "team")), "unticking the gate saves; the new deadline still goes to a team vote");
  await pg.evaluate(() => openMs("s1")); ok(!(await pg.isVisible("#mGate")), "a sub-milestone has no gate box"); await pg.evaluate(() => closeModal());

  /* 8. other views, and the remembered choice */
  await pick(pg, "SWEAT"); ok(await n(pg, "[data-zoom]") === 3 && await n(pg, "[data-pzoom], [data-phase]") === 0 && await n(pg, '[data-lane="o1"] [data-bar="w1"]') === 1, "a project with no phases gets the S/M/L zoom");
  await pg.click('.projhead [data-hold="SWEAT"]'); await pg.waitForTimeout(250);
  ok(await n(pg, '[data-bar="w1"]') === 1 && /On hold/.test(await pg.locator(".projhead").innerText()), "a project on hold still shows its own plan, marked On hold");
  await pick(pg, ""); ok(await n(pg, '.ovrow.held[data-oproj="SWEAT"]') === 1, "and is greyed in Overall"); await pick(pg, "SWEAT"); await pg.click('.projhead [data-hold="SWEAT"]'); await pg.waitForTimeout(250);
  await pg.reload(); await pg.waitForFunction(() => typeof S !== "undefined" && S.loaded.tasks); await pg.waitForTimeout(500); await schedule(pg);
  ok(await pg.locator('[data-sproj="SWEAT"]').getAttribute("aria-pressed") === "true", "the chosen project is remembered after a reload");
  for (const [v, re] of [["today", /./], ["list", /All tasks/], ["board", /Board/], ["load", /./]]) { await pg.evaluate(x => go(x), v); await pg.waitForTimeout(120); ok(re.test(await pg.locator("#view").innerText()), v + " still renders"); }
  await schedule(pg); await pg.click('[data-sched="calendar"]'); await pg.waitForTimeout(150);
  ok(await n(pg, ".cal .cday") >= 28 && await n(pg, "[data-sproj]") === 0 && await n(pg, "#fClient") === 1, "the Calendar view is as it was");
  noErr(pg, "Lucia"); await pg.context().close();

  /* 9. who can edit what */
  pg = await open("florencia"); await schedule(pg); await pick(pg, "BOOK2");
  await pg.click(".projhead [data-pjplanopen]"); await pg.waitForTimeout(100); await pg.selectOption("[data-pjprio]", "Medium"); await pg.click("[data-phsave]"); await pg.waitForTimeout(250);
  ok((await proj(pg, "BOOK2")).prio === "Medium" && (await proj(pg, "BOOK2")).phases.length === 4, "Flor can edit phases and priority"); await pg.evaluate(() => closeModal());
  await pg.evaluate(() => openMs("m1")); ok(await pg.isDisabled("#mGate"), "but not the gate box");
  await pg.fill("#mNote", "Flor's note"); await pg.click('#msForm [type=submit]'); await pg.waitForTimeout(250); ok(await pg.evaluate(() => S.milestones.m1.gate === true && S.milestones.m1.note === "Flor's note"), "and her other milestone edits keep the gate".replace("her", "Flor's"));
  await pg.click('[data-pzoom="q1"]'); await pg.click("[data-gedit]"); await pg.waitForTimeout(150);
  { const r = await pg.locator('[data-bar="t3"]').boundingBox(), cw = await pg.evaluate(() => S.gx.cw); await pg.mouse.move(r.x + 5, r.y + 10); await pg.mouse.down(); await pg.mouse.move(r.x + 5 + cw * 5, r.y + 10, { steps: 6 }); await pg.mouse.up(); await pg.waitForTimeout(400); }
  ok(await pg.evaluate(() => task("t3").start === "2027-01-14" && Object.values(S.requests).length === 1) && await n(pg, ".gghost") === 1, "Flor dragging a High task still asks for approval, with the dashed outline");
  noErr(pg, "Flor"); await pg.context().close();
  pg = await open("luciana"); await pg.evaluate(() => openProjects("", "BOOK2")); await pg.waitForTimeout(100);
  ok(await n(pg, ".pjx input, .pjx select, [data-phsave]") === 0 && /Q2 Manuscript/.test(await pg.locator(".pjx").innerText()), "Luciana sees phases and priority but can't change them");
  noErr(pg, "Luciana"); await pg.context().close();

  /* 10. dark mode */
  pg = await open("arron", { viewport: { width: 1400, height: 1000 }, colorScheme: "dark" }); await schedule(pg); await shot(pg, "desktop-overall-dark"); await pick(pg, "BOOK2"); await pg.click('[data-pzoom="all"]'); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => getComputedStyle(document.querySelector('[data-phase="q2"]')).backgroundColor === "rgb(143, 203, 114)"), "phases use the palette's dark colours in dark mode"); await shot(pg, "desktop-book2-dark");
  noErr(pg, "Arron, dark"); await pg.context().close();

  /* 11. phone */
  pg = await open("florencia", devices["iPhone 13"]); await schedule(pg); await shot(pg, "phone-overall");
  const phone = async what => {
    const r = await pg.evaluate(() => { const vis = e => e.getClientRects().length && getComputedStyle(e).visibility !== "hidden", scope = [...document.querySelectorAll("#view, #modalRoot")], all = s => scope.flatMap(x => [...x.querySelectorAll(s)]).filter(vis);
      return { side: document.documentElement.scrollWidth > innerWidth + 1, small: all(".sprojs button, .btn, .seg button, .showpop label").filter(e => e.getBoundingClientRect().height < 34).map(e => e.textContent.trim()), font: all("input:not([type=checkbox]):not([type=radio]), select, textarea").filter(e => parseFloat(getComputedStyle(e).fontSize) < 16).map(e => e.id || e.tagName) }; });
    ok(!r.side && !r.small.length && !r.font.length, what + ": no sideways page scroll, buttons 34px+, fields 16px+ " + JSON.stringify(r));
  };
  await phone("phone, Overall");
  await pick(pg, "BOOK2"); await pg.click('[data-pzoom="all"]'); await pg.waitForTimeout(150); await phone("phone, Book 2"); await shot(pg, "phone-book2");
  await pg.locator("#gscroll").scrollIntoViewIfNeeded(); await shot(pg, "phone-book2-chart");
  ok(await pg.evaluate(() => { const g = document.getElementById("gscroll"); g.scrollLeft = 200; return g.scrollWidth > g.clientWidth + 50 && g.scrollLeft === 200 && g.getBoundingClientRect().right <= innerWidth; }), "phone: the timeline scrolls inside its box");
  await pg.click('[data-pzoom="q2"]'); await pg.waitForTimeout(150); await phone("phone, zoomed to a phase");
  await pg.click("[data-showmenu] summary"); await pg.waitForTimeout(100); await phone("phone, Show menu open"); await pg.keyboard.press("Escape");
  await pg.click(".projhead [data-pjplanopen]"); await pg.waitForTimeout(150); await phone("phone, Phases and priority");
  ok(await pg.evaluate(() => { const m = document.querySelector("#modalRoot .modal"); return m.scrollWidth <= m.clientWidth + 1; }), "phone: the phases form fits"); await shot(pg, "phone-phases");
  noErr(pg, "phone"); await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed"); process.exitCode = fails ? 1 : 0;
});
