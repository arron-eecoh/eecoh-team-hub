/* Dec 9 feedback batch in a real browser against an in-memory database: node tests/browser/feedback-dec9.test.js (needs Playwright).
   Ideas form clears + several Best fit, projects archive / "+ New project" / "Project" wording, new day after midnight,
   Messages type chips + one-request Mark all read, "Apply now" for a lead's old request, Schedule view/edit mode + out-of-sequence fixes. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10), day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const task = (item, o) => Object.assign({ item, owner: "Lucia", status: "Not started", prio: "Medium", start: day(0), end: day(0), hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 }, o);
const now = () => new Date().toISOString();
const ROWS = [
  { col: "meta", id: "clients", data: { list: [{ id: "TWWS", name: "The Warmth We Share" }, { id: "OLD", name: "Old project", archived: true }, { id: "ADMIN", name: "Admin" }] } },
  { col: "tasks", id: "a", data: task("A very long task name that used to be cut off in the timeline so nobody could read it", { client: "TWWS", start: day(0), end: day(4), owner: "Arron" }) },
  { col: "tasks", id: "b", data: task("Second step", { client: "TWWS", start: day(1), end: day(1), dep: "a", owner: "Arron" }) },
  { col: "tasks", id: "old", data: task("Task on an archived project", { client: "OLD" }) },
  { col: "requests", id: "r1", data: { title: "Reassigned Second step", from: "Arron", at: now(), level: "lucia", status: "pending", reviewers: ["Lucia", "Jo"], votes: {}, closesAt: day(2),
      lines: ['"Second step": Arron → Florencia'], patches: [{ path: "tasks/b", fields: { owner: "Florencia" }, prev: { owner: "Arron" }, item: "Second step" }] } }
].concat(["assign", "mention", "mention", "approval", "flag", "feedback", "feedback"].map((type, i) => ({ col: "notify", id: "n" + i, data: { to: "Arron", type, text: type + " " + i, from: "Lucia", at: now(), read: false } })));

const srv = http.createServer((req, res) => {
  let p = decodeURIComponent(req.url.split("?")[0]); if (p === "/") p = "/index.html";
  if (p === "/supabase.js") { res.writeHead(200, { "content-type": "text/javascript" }); return res.end(fs.readFileSync(FAKE)); }
  const f = path.join(ROOT, p); if (p === "/sw.js" || !fs.existsSync(f)) { res.writeHead(404); return res.end(); }
  res.writeHead(200, { "content-type": p.endsWith(".js") ? "text/javascript" : "text/html" }); res.end(fs.readFileSync(f));
}).listen(0, async () => {
  const url = "http://127.0.0.1:" + srv.address().port + "/";
  let fails = 0;
  const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
  const b = await chromium.launch();
  const open = async (who, vp) => {
    const pg = await b.newPage({ viewport: vp || { width: 1300, height: 900 } }); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(ROWS)]);
    await pg.goto(url); await pg.waitForTimeout(1200); return pg;
  };
  const text = pg => pg.evaluate(() => document.getElementById("view").innerText);

  let pg = await open("arron@eecoh.ca");

  /* 1. Ideas: form clears after adding, several Best fit people */
  await pg.evaluate(() => go("ideas")); await pg.waitForTimeout(200);
  await pg.fill("#iTitle", "Gift guide"); await pg.fill("#iDesc", "Holiday page");
  await pg.check('input[name=iSkill][value="Lucia"]'); await pg.check('input[name=iSkill][value="Luciana"]');
  await pg.click('#ideaForm [type=submit]'); await pg.waitForTimeout(400);
  const idea = await pg.evaluate(() => Object.values(S.ideas).find(i => i.title === "Gift guide"));
  ok(idea && idea.skill === "Lucia, Luciana", "an idea can have more than one Best fit (" + (idea && idea.skill) + ")");
  ok(await pg.evaluate(() => document.getElementById("iTitle").value === "" && document.getElementById("iDesc").value === "" && !document.querySelector("input[name=iSkill]:checked")), "the Ideas form is empty again after adding");
  ok(/Lucia/.test(await text(pg)) && /Luciana/.test(await text(pg)), "both names show on the idea");

  /* 2. Projects: archived ones hidden from pickers, "+ New project" in the task panel, Project wording */
  await pg.evaluate(() => openTask("a")); await pg.waitForTimeout(300);
  const opts = await pg.evaluate(() => [...document.querySelectorAll("#tClient option")].map(o => o.textContent));
  ok(!opts.some(o => /Old project/.test(o)), "an archived project isn't offered for a new choice");
  ok(opts.some(o => /New project/.test(o)), "the task's Project list has + New project…");
  ok(await pg.evaluate(() => /Project/.test(document.querySelector('label[for="tClient"]').textContent)), "the field is called Project, not Client");
  await pg.selectOption("#tClient", "__new"); await pg.waitForTimeout(150);
  await pg.fill("#qpId", "GIFT"); await pg.fill("#qpName", "Gift guide 2026"); await pg.click("[data-qpadd]"); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => clients().some(c => c.id === "GIFT") && document.getElementById("tClient").value === "GIFT"), "a new project is added from the task panel and picked");
  await pg.evaluate(() => closeDrawer && closeDrawer()); await pg.waitForTimeout(150);
  await pg.evaluate(() => openTask("old")); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => document.getElementById("tClient").value === "OLD"), "a task on an archived project keeps it");
  await pg.evaluate(() => closeDrawer && closeDrawer()); await pg.waitForTimeout(150);
  await pg.evaluate(() => archiveProject("ADMIN", true)); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => clients().find(c => c.id === "ADMIN").archived === true), "a lead archives a project (nothing is deleted)");
  const pj = await pg.evaluate(() => document.getElementById("modalRoot").innerText);
  ok(/Archived \(2\)/i.test(pj) && /Restore/.test(pj), "Projects shows an Archived list with Restore" + (/Archived/.test(pj) ? "" : ": " + pj.slice(0, 200)));

  /* 3. a new day after midnight: Today moves without reloading */
  const was = await pg.evaluate(() => { REAL_TODAY = "2000-01-03"; TODAY = "2000-01-03"; checkDay(); return TODAY; });
  ok(was !== "2000-01-03" && was >= new Date(Date.now() - 864e5 * 3).toISOString().slice(0, 10), "after midnight the Hub moves Today on its own (" + was + ")");

  /* 4. Messages: chips by type, Mark all read is one request */
  await pg.evaluate(() => { closeModal(); go("messages"); }); await pg.waitForTimeout(200);
  const chipTxt = await pg.evaluate(() => [...document.querySelectorAll("[data-ikind]")].map(x => x.textContent));
  ok(["Important", "Tasks", "Mentions", "Approvals", "Flags & nudges", "Hub updates"].every(k => chipTxt.some(c => c.startsWith(k))), "Messages has type chips: " + chipTxt.join(" | "));
  await pg.click('[data-ikind="mentions"]'); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => document.querySelectorAll("#view [data-readn]").length === 2 || /mention 1/.test(document.getElementById("view").innerText) && !/assign 0/.test(document.getElementById("view").innerText)), "the Mentions chip shows only mentions");
  await pg.click("[data-readall]"); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => unread().filter(n => n.type === "mention").length === 0 && unread().some(n => n.type === "assign")), "Mark all read on a chip clears only that type");
  await pg.click('[data-ikind="all"]'); await pg.waitForTimeout(200);
  const before = await pg.evaluate(() => window.__UPSERTS || 0);
  await pg.click("[data-readall]"); await pg.waitForTimeout(300);
  const after = await pg.evaluate(() => window.__UPSERTS || 0);
  ok(await pg.evaluate(() => unread().length === 0), "Mark all read clears the Important list");
  ok(after - before === 1, "and it's one save for all of them, not one per message (" + (after - before) + ")");
  ok(await pg.evaluate(() => unreadUpdates().length === 2), "Hub updates stay unread until you open that chip");

  /* 5. a lead's old approval request: Apply now */
  await pg.evaluate(() => go("approvals")); await pg.waitForTimeout(200);
  ok(await pg.locator('[data-applyown="r1"]').count() === 1, "Arron sees Apply now on his old request");
  await pg.click('[data-applyown="r1"]'); await pg.waitForTimeout(500);
  ok(await pg.evaluate(() => task("b").owner === "Florencia" && S.requests.r1.status === "approved"), "Apply now reassigns the task and closes the request");

  /* 6. Schedule: view mode by default, Edit timeline to drag, long names, out-of-sequence fixes */
  await pg.evaluate(() => { S.sched = "gantt"; S.sproj = "TWWS"; go("schedule"); }); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => !!document.querySelector(".gantt.view")) && /Edit timeline/.test(await text(pg)), "the timeline opens in view mode with an Edit timeline button");
  const bar = pg.locator('[data-bar="a"]'), bb = await bar.boundingBox(), startA = await pg.evaluate(() => task("a").start);
  await pg.mouse.move(bb.x + 20, bb.y + 10); await pg.mouse.down(); await pg.mouse.move(bb.x + 200, bb.y + 10, { steps: 6 }); await pg.mouse.up(); await pg.waitForTimeout(300);
  ok(await pg.evaluate(s => task("a").start === s, startA), "dragging a bar in view mode doesn't move it");
  await pg.evaluate(() => { closeDrawer && closeDrawer(); }); await pg.waitForTimeout(150);
  await pg.click("[data-gedit]"); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => !!document.querySelector(".gantt.edit") && !!document.querySelector("[data-link]")), "Edit timeline turns on dragging and the link dots");
  const bb2 = await pg.locator('[data-bar="a"]').boundingBox();
  await pg.mouse.move(bb2.x + 20, bb2.y + 10); await pg.mouse.down(); await pg.mouse.move(bb2.x + 20 + 46 * 2, bb2.y + 10, { steps: 6 }); await pg.mouse.up(); await pg.waitForTimeout(400);
  if (await pg.locator('[data-fol="same"]').count()) { await pg.click('[data-fol="same"]'); await pg.waitForTimeout(400); }
  ok(await pg.evaluate(s => task("a").start !== s, startA), "in edit mode dragging moves it");
  ok(await pg.evaluate(() => getComputedStyle(document.querySelector(".gantt")).getPropertyValue("--lw").trim() === "230px"), "the names column has its fixed width");
  ok(await pg.locator("[data-lw]").count() === 0, "the Names S/M/L buttons are gone (fixed width)");
  ok(await pg.evaluate(() => { const el = document.querySelector(".glabel"); return el && !!document.querySelector('[data-lane="none"] [data-bar="a"]'); }), "a task with no milestone sits in the No milestone lane");
  await pg.hover('[data-bar="a"]'); await pg.waitForTimeout(100); ok(/so nobody could read it/.test(await pg.locator("#gtip").innerText()), "hovering a bar shows its full name"); await pg.mouse.move(5, 5);
  await pg.evaluate(() => saveTask("b", { start: task("a").start, end: task("a").start }, "make it out of sequence")); await pg.waitForTimeout(300);
  let t = await text(pg);
  ok(/1 task starts before the task it depends on finishes/.test(t), "the timeline lists tasks that are out of sequence");
  await pg.click('.oosbar [data-moveday="b"]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => !seqIssue(task("b"))), "one tap on Start it … fixes it");
  ok(pg.errs.length === 0, "no page errors (Arron)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 7. phone: name column stays narrow */
  pg = await open("lucia@eecoh.ca", { width: 390, height: 844 });
  await pg.evaluate(() => { S.sched = "gantt"; S.sproj = "TWWS"; go("schedule"); }); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => getComputedStyle(document.querySelector(".gantt")).getPropertyValue("--lw").trim() === "160px"), "on a phone the name column stays 160px");
  ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "no sideways page scroll on a phone");
  ok(pg.errs.length === 0, "no page errors (phone)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed");
});
