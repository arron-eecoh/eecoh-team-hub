/* Schedule > Overall in a real browser against an in-memory database: node tests/browser/schedule-overall.test.js [shots-dir] (needs Playwright).
   Projects on one timeline, weekly load per person, the zoom a project opens on, On hold tags, phone. */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js"), SHOTS = process.argv[2];
const NOW = "2027-02-10T15:00:00"; /* a Wednesday, in the first phase of Book 2 */

const ph = (id, name, color, start, end) => ({ id, name, color, start, end });
const BOOK2 = [ph("b1", "Q1 Setup", "purple", "2027-01-04", "2027-03-31"), ph("b2", "Q2 Manuscript", "green", "2027-04-01", "2027-06-30"), ph("b3", "Q3 Illustration", "indigo", "2027-07-01", "2027-09-30"), ph("b4", "Q4 Presale and print", "amber", "2027-10-01", "2028-01-07")];
const INDIE = [ph("i1", "Offer", "teal", "2027-03-01", "2027-04-16"), ph("i2", "Pilot", "rose", "2027-04-19", "2027-07-30"), ph("i3", "Launch", "blue", "2027-08-02", "2027-10-29")];
const ms = (id, title, date, client, o) => ({ col: "milestones", id, data: Object.assign({ title, date, owner: "Arron", parent: "", client, note: "", status: "open" }, o) });
const tk = (id, item, owner, start, end, hrs, o) => ({ col: "tasks", id, data: Object.assign({ item, owner, start, end, hrs, ms: "", dep: "", status: "Not started", prio: "Medium", notes: "", group: "Book", project: "", client: "BOOK2", parent: "", order: 1 }, o) });
const person = (id, c) => ({ col: "people", id, data: { cap: c } });
const kd = (id, title, cat, start, o) => ({ col: "dates", id, data: Object.assign({ title, short: title.slice(0, 10), cat, start, end: "", status: "ok", note: "" }, o) });
const ROWS = [
  kd("d00", "Before the range", "launch", "2027-01-12"), kd("d0", "Winter promo", "launch", "2027-02-01"),
  kd("l1", "Long campaign", "phase", "2027-01-05", { end: "2027-02-20" }), kd("l2", "Old campaign", "phase", "2027-01-05", { end: "2027-02-09" }), kd("l3", "Summer event", "other", "2027-06-20", { end: "2027-07-05" }),
  kd("r0", "Ends today", "phase", "2027-01-28", { end: "2027-02-10" }), kd("r1", "Running sale", "phase", "2027-02-03", { end: "2027-02-12" }), kd("r2", "Ended sale", "phase", "2027-02-04", { end: "2027-02-09" }),
  kd("r3", "One day, over", "other", "2027-02-05"), kd("r4", "Same start, still running", "phase", "2027-02-05", { end: "2027-02-19" }), kd("y1", "Yesterday", "other", "2027-02-09"), kd("t1", "Only today", "other", "2027-02-10"),
  kd("d1", "Course launch", "launch", "2027-03-10"), kd("d2", "Spring sale", "phase", "2027-05-03", { end: "2027-05-07", status: "tbc" }), kd("d3", "Mother's Day", "holiday", "2027-05-09"),
  kd("d4", "Freight cut-off", "ship", "2027-05-03", { status: "tbc" }), kd("d5", "Black Friday", "holiday", "2027-11-26"),
  { col: "meta", id: "clients", data: { list: [{ id: "IGP", name: "Indie Grow", prio: "Low", phases: INDIE }, { id: "BOOK2", name: "Book 2", prio: "Medium", phases: BOOK2 }, { id: "SWEAT", name: "Sweat Equity", prio: "High" }, { id: "IDLE", name: "Nothing open", prio: "High" }, { id: "OLD", name: "Archived", archived: true }] } },
  { col: "meta", id: "projects", data: { hold: ["IGP"] } },
  person("Florencia", 6), person("Luciana", 6), person("Lucia", 5), person("Arron", 4), person("Jo", 3),
  ms("g1", "Gate 1: contracts", "2027-03-31", "BOOK2", { gate: true }), ms("g2", "Gate 2: manuscript", "2027-06-30", "BOOK2", { gate: true }), ms("g3", "Gate 3: PDF", "2027-09-30", "BOOK2", { gate: true }), ms("g4", "Gate 4: in stock", "2028-01-07", "BOOK2", { gate: true }), ms("m1", "Audience sized", "2027-02-26", "BOOK2"),
  ms("h1", "Gate 1: offer", "2027-04-16", "IGP", { gate: true }), ms("h3", "Gate 3: launch", "2027-10-29", "IGP", { gate: true }), ms("o1", "Course outline", "2027-03-19", "SWEAT"),
  /* Luciana: 26 h in the week of Feb 15, plus 20 h from Thu Feb 18 to Wed Feb 24 (5 workdays, 4 h each: 8 + 12) */
  tk("two", "Audience report", "Luciana", "2027-02-18", "2027-02-24", 20), tk("kid", "Ad tests", "Luciana", "2027-02-15", "2027-02-19", 26, { parent: "par", client: "SWEAT" }),
  tk("par", "Parent of ad tests", "Luciana", "2027-02-15", "2027-02-19", 40, { client: "SWEAT" }), tk("done", "Finished work", "Luciana", "2027-02-15", "2027-02-19", 40, { status: "Done" }),
  tk("held", "Paused work", "Luciana", "2027-02-15", "2027-02-19", 40, { status: "On hold" }), tk("igp", "Indie work", "Luciana", "2027-02-15", "2027-02-19", 40, { client: "IGP" }),
  tk("lu1", "Quotes", "Lucia", "2027-02-15", "2027-02-19", 22), tk("lu2", "Contracts", "Lucia", "2027-02-22", "2027-02-26", 25),
  tk("fl", "Late site fix", "Florencia", "2027-02-01", "2027-02-05", 5, { client: "" }), tk("ar", "Course videos", "Arron", "2027-01-11", "2027-03-12", 46, { client: "SWEAT" }), tk("jo", "Art brief", "Jo", "2027-02-15", "2027-02-19", 9)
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
  const ready = async pg => { await pg.waitForFunction(() => typeof S !== "undefined" && S.loaded.tasks && S.meta.clients && S.people.Jo && Object.keys(S.milestones).length); await pg.waitForTimeout(400); await pg.evaluate(() => go("schedule")); await pg.waitForTimeout(150); };
  const open = async (who, now, ctxOpts) => {
    const ctx = await b.newContext(ctxOpts || { viewport: { width: 1400, height: 1000 }, deviceScaleFactor: SHOTS ? 2 : 1 }); await ctx.clock.setFixedTime(new Date(now || NOW));
    const pg = await ctx.newPage(); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r]) => { window.__ME = w + "@eecoh.ca"; window.__ROWS = JSON.parse(r); }, [who, JSON.stringify(ROWS)]);
    await pg.goto("http://127.0.0.1:" + srv.address().port + "/"); await ready(pg); return pg;
  };
  const n = (pg, sel) => pg.locator(sel).count();
  const click = async (pg, sel) => { await pg.click(sel); await pg.waitForTimeout(150); };
  const attrs = (pg, sel, k) => pg.locator(sel).evaluateAll((l, k) => l.map(x => x.dataset[k]), k);
  const shot = async (pg, name, full) => { if (SHOTS) await pg.screenshot({ path: SHOTS + "/" + name + ".png", fullPage: !!full }); };
  const cell = (pg, who, wk) => pg.evaluate(([p, w]) => { const e = document.getElementById("wk-" + p + "-" + w); return e ? e.innerText.replace(/\s+/g, " ").trim() + " [" + e.closest("td").className + "]" : "none"; }, [who, wk]);
  const pressed = pg => pg.locator('[data-ozoom][aria-pressed="true"]').innerText();
  const range = pg => pg.locator("[data-orange]").innerText();

  /* 1. projects */
  let pg = await open("lucia");
  const rows = await attrs(pg, ".ovrow[data-oproj]", "oproj"), btns = await attrs(pg, "[data-sproj]", "sproj");
  ok(rows.join() === "SWEAT,BOOK2,IGP" && btns.join() === "," + rows.join(), "one row per active project, same list and order as the buttons (" + rows.join() + ")");
  ok(await pressed(pg) === "Now" && await range(pg) === "Jan 25, 2027 to May 10, 2027", "opens on Now: the Monday two weeks back to three months ahead");
  ok((await attrs(pg, '[data-oproj="BOOK2"] [data-ophase]', "ophase")).join() === "b1,b2" && (await attrs(pg, '[data-oproj="IGP"] [data-ophase]', "ophase")).join() === "i1,i2", "each bar is split into its phases");
  const pos = await pg.evaluate(() => {
    const r = s => document.querySelector(s).getBoundingClientRect(), T = r('.ovrow[data-oproj="BOOK2"] .ovtrack'), at = s => { const x = r(s); return [(x.left - T.left) / T.width * 106, (x.right - T.left) / T.width * 106]; };
    const L = r(".ovp .gline"), g = r('[data-ogate="g1"]'), bg = s => getComputedStyle(document.querySelector(s)).backgroundColor;
    return { q1: at('[data-ophase="b1"]'), q2: at('[data-ophase="b2"]'), gate: ((g.left + g.width / 2) - T.left) / T.width * 106, line: (L.left + L.width / 2 - T.left) / T.width * 106, c1: bg('[data-ophase="b1"]'), c2: bg('[data-ophase="b2"]'), v1: getComputedStyle(document.documentElement).getPropertyValue("--pal-purple"), sweat: bg('[data-oproj="SWEAT"] .ovbar'), dot: (() => { const i = document.createElement("i"); i.className = "bcl " + ckey("SWEAT"); document.body.append(i); const c = getComputedStyle(i).backgroundColor; i.remove(); return c; })() };
  });
  const near = (a, b2) => Math.abs(a - b2) < .8;
  ok(near(pos.q1[0], 0) && near(pos.q1[1], 66) && near(pos.q2[0], 66) && near(pos.q2[1], 106), "phase bars start and end on their dates, cut at the edges " + JSON.stringify([pos.q1, pos.q2]));
  ok(pos.c1 !== pos.c2 && pos.v1, "phases have their own colours (" + pos.c1 + ", " + pos.c2 + ")");
  ok(near(pos.line, 16.5) && near(pos.gate, 65.5), "the today line and the gate diamonds sit on their dates");
  ok((await attrs(pg, "[data-ogate]", "ogate")).join() === "g1,h1", "only gates are diamonds, not other milestones");
  ok(await n(pg, '[data-oproj="SWEAT"] .ovbar') === 1 && /Jan 11 to Mar 19/.test(await pg.locator('[data-oproj="SWEAT"] .ovbar').innerText()) && pos.sweat === pos.dot, "a project with no phases gets one bar in its colour, from its first to its last task or milestone date");
  ok(await n(pg, ".ovrow.held") === 1 && /On hold/.test(await pg.locator('.ovrow.held[data-oproj="IGP"] .ovname').innerText()) && await pg.evaluate(() => getComputedStyle(document.querySelector(".held .ovbar")).filter.includes("grayscale")), "the on-hold project is greyed, with an On hold tag");
  ok(/On hold/.test(await pg.locator('[data-sproj="IGP"]').innerText()) && !/On hold/.test(await pg.locator('[data-sproj="BOOK2"]').innerText()), "its button has the tag too");
  await shot(pg, "overall-desktop", true);

  /* key dates */
  ok((await attrs(pg, ".ovdate", "kdate")).join() === "l1,r0,d0,r1,r2,r4 r3,y1,t1,d1,d4 d2,d3", "one line per key date from the range's start on, of any type; two on the same day share it");
  const op = await pg.evaluate(() => Object.fromEntries([...document.querySelectorAll(".ovdate")].map(e => [e.dataset.kdate, +getComputedStyle(e).opacity])));
  const faded = k => op[k] < .5, full = k => op[k] === 1;
  ok(faded("d0") && faded("y1") && full("t1") && full("d1") && full("d3"), "a one-day key date fades the day after; today's and the coming ones don't " + JSON.stringify(op));
  ok(full("r1") && full("r0"), "one that lasts several days stays at full strength while it runs, its last day included");
  ok(faded("r2"), "and fades once its last day has passed");
  ok(full("r4 r3"), "a shared line stays full while one of its dates is still running");
  const today = () => pg.evaluate(() => { const l = document.querySelector(".gline"), t = document.querySelector(".todaylb"), c = getComputedStyle(l), i = document.createElement("i"); i.style.color = "var(--bad)"; document.body.append(i); const red = getComputedStyle(i).color; i.remove(); const a = l.getBoundingClientRect(), b2 = t.getBoundingClientRect(), box = l.closest(".panel").getBoundingClientRect(); return { red: c.backgroundColor === red, w: a.width, text: t.textContent, over: Math.abs(a.left + a.width / 2 - b2.left - b2.width / 2) < 1.5, top: b2.top - box.top < 90 && b2.top > box.top, seen: document.elementsFromPoint(b2.left + b2.width / 2, b2.top + 3).length > 0, n: document.querySelectorAll(".todaylb").length }; });
  const tl = await today(); ok(tl.red && tl.w === 3 && tl.text === "Today" && tl.over && tl.top && tl.n === 1, "the today line is red, thicker, with a Today label at the top " + JSON.stringify(tl));
  ok(await pg.evaluate(() => { const was = REAL_TODAY; REAL_TODAY = "2027-11-30"; const r = ovRange(); REAL_TODAY = was; return r.from === "2027-11-15" && r.to === "2028-02-29"; }), "three months from Nov 30 ends on the last day of February");
  ok(full("l1") && !("l2" in op) && !("d00" in op), "one that started before the range shows while it runs, at full strength; ended ones stay hidden");
  const edge = () => pg.evaluate(() => { const T = document.querySelector(".ovhead .ovtrack").getBoundingClientRect(), d = document.querySelector(".ovdate").getBoundingClientRect(); return d.left + d.width / 2 - T.left; });
  let ex = await edge(); ok(ex >= 4 && ex < 8, "it sits at the left edge (" + ex.toFixed(1) + "px)");
  await pg.hover('[data-kdate="l1"]', { position: { x: 9, y: 60 } }); await pg.waitForTimeout(100);
  ok(/Long campaign\s+Jan 5 to Feb 20/.test(await pg.locator("#gtip").innerText()), "hovering it shows its full dates");
  await pg.mouse.move(5, 5); await pg.focus('[data-kdate="l1"]'); await pg.waitForTimeout(100);
  ok(/Long campaign\s+Jan 5 to Feb 20/.test(await pg.locator("#gtip").innerText()) && /Jan 5 to Feb 20/.test(await pg.locator('[data-kdate="l1"]').getAttribute("aria-label")), "so does the keyboard"); await pg.evaluate(() => document.activeElement.blur());
  const kl = await pg.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect(), T = r(".ovhead .ovtrack"), P = r(".ovp"), d = r('[data-kdate="d1"]'), rows = [...document.querySelectorAll(".ovrow")].pop().getBoundingClientRect(); return { at: (d.left + d.width / 2 - T.left) / T.width * 106, full: d.top <= P.top + 1 && d.bottom >= rows.bottom - 2 }; });
  ok(near(kl.at, 44.5) && kl.full, "the line sits on its date and crosses every project row " + JSON.stringify(kl));
  const lineAt = async id => { const r = await pg.locator('[data-kdate="' + id + '"]').boundingBox(); return [r.x + r.width / 2, r.y + r.height - 6]; };
  await pg.mouse.move(...await lineAt("d1")); await pg.waitForTimeout(100);
  ok(/Course launch\s+Mar 10 · Launch and offers/.test(await pg.locator("#gtip").innerText()), "hovering it shows the name"); await shot(pg, "overall-desktop-keydate");
  await pg.mouse.move(5, 5); await pg.waitForTimeout(100); ok(await n(pg, "#gtip") === 0, "which goes away after");
  await pg.focus('[data-kdate="d1"]'); await pg.keyboard.press("Tab"); await pg.waitForTimeout(100); const kt = await pg.locator("#gtip").innerText();
  ok(/Freight cut-off/.test(kt) && /Spring sale\s+May 3 to May 7/.test(kt) && /to confirm/.test(kt) && await n(pg, ".ovdate.tbc") === 1, "keyboard focus shows both names of a shared day (" + kt.replace(/\n+/g, " | ") + ")");
  await pg.evaluate(() => document.activeElement.blur()); await pg.mouse.click(5, 500);

  /* 2. zoom */
  await click(pg, '[data-ozoom="0"]');
  ok(await range(pg) === "Jan 1, 2027 to Dec 31, 2027" && (await attrs(pg, '.ovrow[data-oproj="BOOK2"] [data-ophase]', "ophase")).length === 4 && (await attrs(pg, "[data-ogate]", "ogate")).join() === "g1,g2,g3,h1,h3", "Whole year shows every phase, and the gates of that year");
  ok(await n(pg, '[data-kdate="d5"]') === 1, "and the key dates of that year"); ok(await n(pg, '[data-kdate="d00"].past') === 1, "earlier ones included, faded");
  ok(await n(pg, ".wload tr:first-child th[scope=col]") === 53, "with one cell per week");
  await shot(pg, "overall-desktop-year");
  await click(pg, '[data-ozoom="3"]'); ok(await range(pg) === "Jul 1, 2027 to Sep 30, 2027" && await pressed(pg) === "Q3" && await n(pg, ".ovp .gline") === 0 && /Ended Mar 19/.test(await pg.locator('.ovrow[data-oproj="SWEAT"]').innerText()), "Q3: its own dates, no today line, and a note where a project has nothing");
  ex = await edge(); ok((await attrs(pg, ".ovdate", "kdate")).join() === "l3" && ex < 8, "in any range: Q3 starts with the date that runs into it, and the ones that end before it are left out");
  await click(pg, '[data-oyear="1"]'); ok(await range(pg) === "Jul 1, 2028 to Sep 30, 2028", "the arrows change the year");
  await click(pg, '[data-ozoom="now"]'); ok(await range(pg) === "Jan 25, 2027 to May 10, 2027", "and This quarter and next goes back");

  /* 3. weekly load */
  ok((await pg.locator(".wload tr th.p").allInnerTexts()).slice(1).join() === "Florencia,Luciana,Lucia,Arron,Jo", "one row per person, in the agreed order");
  let c = await cell(pg, "Luciana", "2027-02-15"); ok(c === "34 / 30 h over [c3]", "26 h plus 2 of 5 workdays of a 20 h task: over, in red and in words; done, on hold, on-hold project and parent tasks are left out (" + c + ")");
  c = await cell(pg, "Luciana", "2027-02-22"); ok(c === "12 / 30 h []", "the other 3 workdays fall in the next week, the weekend gets none (" + c + ")");
  ok(await cell(pg, "Lucia", "2027-02-15") === "22 / 25 h [c1]" && await cell(pg, "Lucia", "2027-02-22") === "25 / 25 h [c1]", "80 to 100% is light green, 100% is not over");
  ok(await cell(pg, "Florencia", "2027-02-08") === "5 / 30 h []", "overdue work counts in the current week");
  ok(await cell(pg, "Arron", "2027-02-15") === "10 h no cap []" && await cell(pg, "Jo", "2027-02-15") === "9 h no cap []", "Arron and Jo: plain hours with no cap and no colour, even with a cap saved");
  await pg.evaluate(() => window.__remoteEdit("tasks", "jo", Object.assign({}, task("jo"), { hrs: 90 }))); await pg.waitForTimeout(300);
  ok(await cell(pg, "Jo", "2027-02-15") === "90 h no cap []", "and never red, however many hours");
  await pg.evaluate(() => window.__remoteEdit("people", "Arron", { cap: "" })); await pg.waitForTimeout(300);
  ok(await cell(pg, "Arron", "2027-02-15") === "10 h no cap []" && !/set usual hours/.test(await pg.locator(".wload").innerText()), "nor asked to set usual hours");
  ok(await pg.evaluate(() => { const w = ["2027-02-10", "2027-02-11", "2027-02-12", "2027-02-15", "2027-02-16", "2027-02-17", "2027-02-18", "2027-02-19"], m = loadMap(w); return Math.abs(w.slice(3).reduce((s, d) => s + m.Luciana[d], 0) - 34) < 1e-9; }), "same numbers as Team load");
  ok(await cell(pg, "Luciana", "2027-02-01") === "none", "past weeks have no numbers to click");
  await pg.evaluate(() => window.__remoteEdit("people", "Florencia", { cap: "" })); await pg.waitForTimeout(300);
  c = await cell(pg, "Florencia", "2027-02-08"); ok(c === "5 h set usual hours [c0]", "no usual hours: grey, with the hint (" + c + ")");

  /* 4. the week's tasks */
  await click(pg, "#wk-Luciana-2027-02-15");
  const panel = await pg.locator("#wkPanel").innerText();
  ok((await attrs(pg, "[data-wktask]", "wktask")).join() === "kid,two", "the panel lists that person's tasks that week and no others");
  ok(/Luciana, Feb 15 to Feb 19/.test(panel) && /4 h over/.test(panel) && /Ad tests\s+26 h\s+Sweat Equity/.test(panel) && /Audience report\s+8 h\s+Book 2/.test(panel), "with project, hours that week and how much is over (" + panel.replace(/\n+/g, " | ") + ")");
  ok(await pg.locator('[data-wktask="two"] a').getAttribute("href") === "#task=two", "each has a #task= link");
  await pg.locator(".sec", { hasText: "Weekly load" }).scrollIntoViewIfNeeded(); await shot(pg, "overall-desktop-week");
  await pg.click('[data-wktask="two"] a'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => S.drawer === "two" && S.view === "schedule"), "which opens the task over the same view"); await pg.evaluate(() => closeDrawer()); await pg.waitForTimeout(100);
  await click(pg, "[data-wkclose]"); ok(await n(pg, "#wkPanel") === 0 && await pg.evaluate(() => document.activeElement.id === "wk-Luciana-2027-02-15"), "Close puts the panel away and goes back to the cell");
  await click(pg, "#wk-Jo-2027-02-15"); ok(/90 h planned\. No daily cap/.test(await pg.locator("#wkPanel").innerText()) && !/h over/.test(await pg.locator("#wkPanel").innerText()) && (await attrs(pg, "[data-wktask]", "wktask")).join() === "jo", "Jo's week still lists the tasks");
  await click(pg, "#wk-Florencia-2027-02-08"); ok(/5 h planned/.test(await pg.locator("#wkPanel").innerText()) && !/h over/.test(await pg.locator("#wkPanel").innerText()) && await n(pg, '#wkPanel [data-view="load"]') === 1, "with no usual hours the panel points to Team load");

  /* 5. a row opens the project, on the current phase */
  await click(pg, '.ovrow[data-oproj="BOOK2"] .ovtrack');
  const zoomOf = () => pg.locator('[data-pzoom][aria-pressed="true"]').innerText();
  ok(/^Book 2/.test(await pg.locator(".projhead").innerText()) && await n(pg, "#gscroll") === 1 && await pg.locator('[data-sproj="BOOK2"]').getAttribute("aria-pressed") === "true", "clicking a row opens that project's view");
  ok(await zoomOf() === "Q1 Setup", "it opens on the current phase"); const tp = await today(); ok(tp.red && tp.w === 3 && tp.text === "Today" && tp.over && tp.top && tp.n === 1, "the project view has the same red Today line and label " + JSON.stringify(tp)); await shot(pg, "project-desktop");
  ok(await n(pg, "[data-crit]") === 1 && await n(pg, "[data-gedit]") === 1 && await n(pg, "[data-newms]") === 1 && await n(pg, "[data-showmenu]") === 1, "Critical path, Edit timeline, + Milestone and Show are still there");
  await click(pg, '[data-sproj="IGP"]'); ok(await zoomOf() === "Offer", "with no current phase it opens on the next one");
  await click(pg, '[data-pzoom="i3"]'); await click(pg, '[data-sproj="BOOK2"]'); await click(pg, '[data-pzoom="all"]'); await click(pg, '[data-sproj="IGP"]');
  ok(await zoomOf() === "Launch", "the last zoom is kept per project");
  await pg.reload(); await ready(pg); ok(await zoomOf() === "Launch", "also after a reload"); await click(pg, '[data-sproj="BOOK2"]'); ok(await zoomOf() === "Whole plan", "Whole plan is remembered too");
  await click(pg, '[data-sproj=""]'); await pg.focus('.ovname button[data-oproj="SWEAT"]'); await pg.keyboard.press("Enter"); await pg.waitForTimeout(150);
  ok(/^Sweat Equity/.test(await pg.locator(".projhead").innerText()), "a row opens with the keyboard too");
  await click(pg, '[data-zoom="70"]'); await pg.reload(); await ready(pg); ok(await pg.locator('[data-zoom="70"]').getAttribute("aria-pressed") === "true", "S, M or L is remembered as well");
  ok(!pg.errs.length, "no page errors" + (pg.errs.length ? ": " + pg.errs[0] : "")); await pg.context().close();

  /* 6. end of the year: the zoom buttons already belong to the next one */
  pg = await open("arron", "2026-12-30T12:00:00");
  ok(await range(pg) === "Dec 14, 2026 to Mar 30, 2027" && await n(pg, ".ovp .gline") === 1, "on Dec 30 Now runs into the next year");
  await click(pg, '[data-ozoom="1"]'); ok(await range(pg) === "Jan 1, 2027 to Mar 31, 2027", "and Q1 means the coming one");
  ok(!pg.errs.length, "no page errors (December)"); await pg.context().close();

  /* 7. phone */
  pg = await open("florencia", NOW, devices["iPhone 13"]);
  const fit = async what => { const r = await pg.evaluate(() => ({ page: document.documentElement.scrollWidth <= innerWidth + 1, small: [...document.querySelectorAll("#view .btn, .sprojs button, [data-wk]")].filter(e => e.getClientRects().length && e.getBoundingClientRect().height < 34).map(e => e.textContent) })); ok(r.page && !r.small.length, what + ": no page overflow, buttons 34px+ " + JSON.stringify(r)); };
  await fit("phone, Overall"); await shot(pg, "overall-phone", true);
  await pg.locator('[data-kdate="d1"]').scrollIntoViewIfNeeded(); await pg.tap('[data-kdate="d1"]'); await pg.waitForTimeout(150);
  ok(/Course launch/.test(await pg.locator("#gtip").innerText()) && await pg.evaluate(() => { const r = document.getElementById("gtip").getBoundingClientRect(); return r.left >= 0 && r.right <= innerWidth && !curProj(); }), "phone: tapping a line shows its name"); await shot(pg, "overall-phone-keydate"); await pg.evaluate(() => { document.activeElement.blur(); hideTip(); });
  ok(await pg.evaluate(() => [...document.querySelectorAll("[data-ovscroll]")].every(g => { const nm = g.querySelector(".ovrow[data-oproj] .ovname, tr:nth-child(2) th.p"), x = nm.getBoundingClientRect().left, was = g.scrollLeft; g.scrollLeft = 200; const good = g.scrollWidth > g.clientWidth + 100 && g.scrollLeft === 200 && Math.abs(nm.getBoundingClientRect().left - x) < 2 && g.getBoundingClientRect().right <= innerWidth; g.scrollLeft = was; return good; })), "phone: both charts scroll inside their box and the names stay in place");
  ok(await pg.evaluate(() => { const g = document.querySelector(".wload").parentElement, t = document.querySelector("th.now").getBoundingClientRect(); return t.left >= document.querySelector(".wload th.p").getBoundingClientRect().right - 1 && t.right <= g.getBoundingClientRect().right + 1; }), "phone: it starts at this week");
  await pg.locator("#wk-Luciana-2027-02-15").scrollIntoViewIfNeeded(); const sx = await pg.evaluate(() => document.querySelector(".wload").parentElement.scrollLeft);
  await pg.tap("#wk-Luciana-2027-02-15"); await pg.waitForTimeout(200);
  ok(await n(pg, "#wkPanel") === 1 && Math.abs(sx - await pg.evaluate(() => document.querySelector(".wload").parentElement.scrollLeft)) < 2, "phone: tapping a week opens its tasks without moving the table"); await fit("phone, a week open"); await shot(pg, "overall-phone-week");
  await pg.tap('.ovname button[data-oproj="BOOK2"]'); await pg.waitForTimeout(200); await fit("phone, project"); await shot(pg, "project-phone");
  ok(!pg.errs.length, "no page errors (phone)"); await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed"); process.exitCode = fails ? 1 : 0;
});
