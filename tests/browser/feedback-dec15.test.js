/* Dec 15 batch in a real browser against an in-memory database: node tests/browser/feedback-dec15.test.js (needs Playwright).
   Clickable links (new tab), Messages full width with tabs, wide task panel on a computer, following tasks, the bell, follow from a spreadsheet import. */
const { chromium } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10), day = n => { const d = new Date(); d.setDate(d.getDate() + n); return iso(d); };
const task = (item, o) => Object.assign({ item, owner: "Lucia", status: "Not started", prio: "Medium", start: day(0), end: day(1), hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 }, o);
const at = m => new Date(Date.now() - m * 60000).toISOString();
const ROWS = [
  { col: "tasks", id: "a", data: task("Revise the Luma page", { owner: "Arron", watchers: ["Florencia"], notes: "Audit: https://docs.google.com/document/d/abc123/edit and www.lu.ma/sweat." }) },
  { col: "tasks", id: "b", data: task("Flor's own task", { owner: "Florencia" }) },
  { col: "ideas", id: "i1", data: { title: "Gift guide", desc: "See https://book.eecoh.ca/gift for the draft", status: "Raw", votes: [], by: "Lucia" } },
  { col: "comments", id: "c1", data: { target: "chat", by: "Luciana", text: "Here is the brief: https://drive.google.com/file/d/xyz/view. Thanks!", at: at(30) } },
  { col: "notify", id: "n1", data: { to: "Florencia", type: "mention", taskId: "a", text: "Arron on \"Revise the Luma page\": @Flor can you check https://lu.ma/x ?", from: "Arron", at: at(20), read: false } },
  { col: "notify", id: "n2", data: { to: "Florencia", type: "dm", taskId: "", text: "Lucia: quick question", from: "Lucia", at: at(10), read: false } },
  { col: "notify", id: "n3", data: { to: "Florencia", type: "approval", taskId: "", text: "Lucia is asking for your vote", from: "Lucia", at: at(5), read: false } },
  { col: "notify", id: "n4", data: { to: "Florencia", type: "feedback", taskId: "", text: "Hub update", from: "Arron", at: at(2), read: false } }
];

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
    const pg = await b.newPage({ viewport: vp || { width: 1400, height: 900 } }); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(ROWS)]);
    await pg.goto(url); await pg.waitForTimeout(1200); return pg;
  };
  const notesTo = (pg, who) => pg.evaluate(w => Object.values(S.notify).filter(n => n.to === w && !/^n\d$/.test(n.id)).map(n => n.type + ": " + n.text), who);

  let pg = await open("florencia@eecoh.ca");

  /* 1. the bell */
  ok(await pg.evaluate(() => document.getElementById("bellN").textContent === "3" && !document.getElementById("bellN").hidden), "the bell shows 3 unread (mention, message, approval; Hub updates stay out)");
  await pg.click("[data-bell]"); await pg.waitForTimeout(150);
  const rows = await pg.evaluate(() => [...document.querySelectorAll(".bprow")].map(x => x.textContent));
  ok(rows.length === 3 && /Needs your review/.test(rows[0]) && /Message/.test(rows[1]) && /Mentioned you/.test(rows[2]), "the bell lists them newest first with their type (" + rows.length + ")");
  await pg.click('[data-bellgo="n1"]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => S.drawer === "a" && S.notify.n1.read && !document.querySelector(".bellpanel")), "clicking a task notice opens the task, marks it read and closes the bell");
  await pg.evaluate(() => closeDrawer()); await pg.waitForTimeout(100);
  await pg.click("[data-bell]"); await pg.waitForTimeout(100);
  await pg.click('[data-bellgo="n2"]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => S.view === "messages" && S.msgMode === "chat" && S.chatWith === "Lucia"), "a one-on-one message opens that chat");
  await pg.click("[data-bell]"); await pg.waitForTimeout(100);
  await pg.mouse.click(700, 600); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => !document.querySelector(".bellpanel")), "clicking elsewhere closes the bell");
  await pg.click("[data-bell]"); await pg.waitForTimeout(100); await pg.keyboard.press("Escape"); await pg.waitForTimeout(100);
  ok(await pg.evaluate(() => !document.querySelector(".bellpanel")), "Escape closes the bell");
  await pg.click("[data-bell]"); await pg.waitForTimeout(100); await pg.click("[data-bellall]"); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => document.getElementById("bellN").hidden && !S.notify.n4.read), "Mark all read clears the bell (Hub updates are left for their own tab)");
  await pg.keyboard.press("Escape");

  /* 2. Messages: full width, tabs instead of a sidebar */
  await pg.evaluate(() => { S.msgMode = null; go("messages"); }); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => !document.querySelector("#view .grid2") && !!document.querySelector(".mtabs")), "Messages has no sidebar: one row of tabs and the content full width");
  const tabs = await pg.evaluate(() => [...document.querySelectorAll(".mtabs [role=tab]")].map(x => x.textContent.replace(/\d+$/, "")));
  ok(["Important", "Mentions", "Comments", "Tasks", "Approvals", "Flags & nudges", "Hub updates", "Task comments", "Team chat", "Lucia"].every(t => tabs.includes(t)), "tabs: " + tabs.join(" | "));
  await pg.click('[data-ikind="approvals"]'); await pg.waitForTimeout(150);
  const w = await pg.evaluate(() => document.querySelector("#view .panel").getBoundingClientRect().width);
  ok(w > 1000, "the inbox uses the full width (" + Math.round(w) + "px)");
  await pg.click('[data-conv=""]'); await pg.waitForTimeout(150);
  const cw = await pg.evaluate(() => document.querySelector(".chatbox").getBoundingClientRect().width);
  ok(cw > 1000, "the team chat uses the full width (" + Math.round(cw) + "px)");

  /* 3. links are clickable and open in a new tab */
  const a = await pg.evaluate(() => { const l = document.querySelector("#chatlist a.ulink"); return l && [l.getAttribute("href"), l.target, l.rel]; });
  ok(a && a[0] === "https://drive.google.com/file/d/xyz/view" && a[1] === "_blank" && /noopener/.test(a[2]), "a link in the chat is clickable, opens in a new tab, and the full stop after it isn't part of it");
  await pg.click("[data-mcomments]"); await pg.waitForTimeout(100);
  await pg.evaluate(() => go("ideas")); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => !!document.querySelector('#view a.ulink[href="https://book.eecoh.ca/gift"][target=_blank]')), "links in ideas are clickable");
  await pg.evaluate(() => openTask("a")); await pg.waitForTimeout(200);
  const nl = await pg.evaluate(() => [...document.querySelectorAll(".notelinks a")].map(x => x.getAttribute("href") + " " + x.target));
  ok(nl.length === 2 && nl[0] === "https://docs.google.com/document/d/abc123/edit _blank" && nl[1] === "https://www.lu.ma/sweat _blank", "links in a task's notes show as clickable links under the notes (" + nl.join(", ") + ")");
  ok(await pg.evaluate(() => linkify('<script>alert(1)</script> http://x.co/"onmouseover=1') .indexOf("<script") === -1 && !/href="[^"]*"onmouseover/.test(linkify('see http://x.co/"onmouseover=1'))), "links can't be used to inject code");

  /* 4. task panel: wide on a computer, size switch */
  const dw = await pg.evaluate(() => document.querySelector(".drawer").getBoundingClientRect().width);
  ok(dw > 1100, "on a computer the task opens wide (" + Math.round(dw) + "px)");
  ok(await pg.evaluate(() => getComputedStyle(document.querySelector(".dbody")).display === "grid"), "details on the left, subtasks and comments on the right");
  await pg.click("[data-dsize]"); await pg.waitForTimeout(150);
  const dw2 = await pg.evaluate(() => document.querySelector(".drawer").getBoundingClientRect().width);
  ok(dw2 <= 480, "Smaller panel brings back the side panel (" + Math.round(dw2) + "px)");
  await pg.click("[data-dsize]"); await pg.waitForTimeout(150);

  /* 5. following */
  ok(await pg.evaluate(() => /Following/.test(document.querySelector("[data-watch]").textContent)), "the task shows Flor is following it");
  await pg.click("[data-watch]"); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => !(task("a").watchers || []).includes("Florencia") && Object.keys(S.requests).length === 0), "Unfollow works right away, no approval");
  await pg.click("[data-watch]"); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => (task("a").watchers || []).includes("Florencia")), "Follow again");
  await pg.evaluate(() => closeDrawer());
  await pg.evaluate(() => openTask(null)); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.getElementById("tWatchWrap").hidden), "a new task for yourself doesn't ask about following");
  await pg.selectOption("#tOwner", "Lucia"); await pg.waitForTimeout(50);
  ok(await pg.evaluate(() => !document.getElementById("tWatchWrap").hidden && !document.getElementById("tWatch").checked), "a new task for someone else asks (unticked by default)");
  await pg.fill("#tItem", "Book the photographer"); await pg.check("#tWatch"); await pg.click('#taskForm [type=submit]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => { const t = tasks().find(x => x.item === "Book the photographer"); return t && t.owner === "Lucia" && JSON.stringify(t.watchers) === '["Florencia"]'; }), "ticking it makes Flor a follower of the new task");
  await pg.evaluate(() => openTask(null)); await pg.waitForTimeout(150);
  await pg.selectOption("#tOwner", "Lucia"); await pg.fill("#tItem", "Not followed"); await pg.click('#taskForm [type=submit]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => { const t = tasks().find(x => x.item === "Not followed"); return t && !(t.watchers || []).length; }), "leaving it unticked doesn't follow (so creating many tasks doesn't flood you)");

  /* 5b. Followers field: anyone adds anyone, on their own task too */
  await pg.evaluate(() => openTask("b")); await pg.waitForTimeout(200);
  const chips = await pg.evaluate(() => [...document.querySelectorAll("#tFolBox [data-person]")].filter(x => !x.hidden).map(x => x.dataset.person));
  ok(JSON.stringify(chips.sort()) === JSON.stringify(["Arron", "Jo", "Lucia", "Luciana"]), "on her own task Flor can pick followers (" + chips.join(", ") + ")");
  await pg.click('[data-addwatch="b"][data-p="Luciana"]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => JSON.stringify(task("b").watchers) === '["Luciana"]' && Object.keys(S.requests).length === 0), "adding Luciana saves right away, no approval");
  ok(await pg.evaluate(() => Object.values(S.notify).some(n => n.to === "Luciana" && n.type === "update" && /Florencia added you as a follower of "Flor's own task"/.test(n.text))), "Luciana is told she was added");
  ok(await pg.evaluate(() => document.querySelector('[data-addwatch="b"][data-p="Luciana"]').classList.contains("on")), "her chip shows as on");
  await pg.click('[data-addwatch="b"][data-p="Luciana"]'); await pg.waitForTimeout(300);
  ok(await pg.evaluate(() => !(task("b").watchers || []).length), "clicking again removes her");
  await pg.evaluate(() => closeDrawer());
  await pg.evaluate(() => openTask(null)); await pg.waitForTimeout(150);
  await pg.fill("#tItem", "My task, Luciana follows"); await pg.check('#tFolBox input[value="Luciana"]'); await pg.click('#taskForm [type=submit]'); await pg.waitForTimeout(400);
  ok(await pg.evaluate(() => { const t = tasks().find(x => x.item === "My task, Luciana follows"); return t && t.owner === "Florencia" && JSON.stringify(t.watchers) === '["Luciana"]'; }), "a new task of her own can have Luciana as follower");
  await pg.evaluate(() => openTask(null)); await pg.waitForTimeout(150);
  await pg.selectOption("#tOwner", "Lucia"); await pg.waitForTimeout(50);
  ok(await pg.evaluate(() => document.querySelector('#tFolBox [data-person="Lucia"]').hidden), "the owner isn't offered as a follower");
  await pg.evaluate(() => closeDrawer());

  /* 6. spreadsheet import: one choice for all, or tick some */
  await pg.evaluate(() => go("list")); await pg.waitForTimeout(150);
  await pg.click("[data-import]"); await pg.waitForTimeout(150);
  await pg.fill("#impText", ["Task\tOwner\tFollowers", "Order towels\tLucia\t", "Print waivers\tLuciana\tJo / Lufi / Nobody", "Pack the van\tArron\tLucia and Jo"].join("\n")); await pg.dispatchEvent("#impText", "input"); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.querySelectorAll("[data-impfol]").length === 3 && !!document.querySelector("[data-impfolall]")), "the import preview has one Follow all box plus one per row, no question per task");
  await pg.check("[data-impfolall]"); await pg.waitForTimeout(50); await pg.uncheck('[data-impfol="3"]'); await pg.waitForTimeout(50);
  ok(await pg.evaluate(() => !document.querySelector("[data-impfolall]").checked), "unticking one row clears Follow all");
  await pg.click("[data-impgo]"); await pg.waitForTimeout(400);
  const imp = await pg.evaluate(() => ["Order towels", "Print waivers", "Pack the van"].map(n => (tasks().find(t => t.item === n) || {}).watchers || []));
  ok(JSON.stringify(imp) === JSON.stringify([["Florencia"], ["Jo"], ["Florencia", "Lucia", "Jo"]]), "Flor follows only the ticked rows, plus the Followers column (owner left out, unknown names skipped) (" + JSON.stringify(imp) + ")");
  ok(pg.errs.length === 0, "no page errors (Flor)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 7. what followers and owners hear about (Lucia acts on Arron's task that Flor follows) */
  pg = await open("lucia@eecoh.ca");
  await pg.evaluate(() => { const ta = document.createElement("textarea"); ta.value = "Posted the new photos"; sendComment("a", ta); }); await pg.waitForTimeout(300);
  let fn = await notesTo(pg, "Florencia"), an = await notesTo(pg, "Arron");
  ok(fn.some(x => /^comment: Lucia commented on "Revise the Luma page" \(you follow it\)/.test(x)), "a comment reaches the follower");
  ok(an.some(x => /^comment: Lucia commented/.test(x)), "and the owner");
  await pg.evaluate(() => saveTask("a", { status: "In progress" }, "status")); await pg.waitForTimeout(300);
  fn = await notesTo(pg, "Florencia");
  ok(fn.some(x => x === 'update: Lucia changed "Revise the Luma page" to In progress'), "a status change reaches the follower");
  await pg.evaluate(() => saveTask("a", { owner: "Luciana" }, "reassign")); await pg.waitForTimeout(400);
  fn = await notesTo(pg, "Florencia"); an = await notesTo(pg, "Arron"); const ln = await notesTo(pg, "Luciana");
  ok(fn.some(x => /reassigned "Revise the Luma page" from Arron to Luciana/.test(x)) && an.some(x => /reassigned/.test(x)), "a reassignment reaches the follower and the previous owner");
  ok(ln.some(x => /^assign:/.test(x)) && !ln.some(x => /^update:/.test(x)), "the new owner gets the usual New task notice, not a second one");
  await pg.evaluate(() => saveTask("a", { status: "Done" }, "Closed")); await pg.waitForTimeout(500);
  fn = await notesTo(pg, "Florencia");
  ok(fn.some(x => x === 'update: Lucia closed "Revise the Luma page"'), "closing reaches the follower");
  await pg.evaluate(() => { const ta = document.createElement("textarea"); ta.value = "Done on my side"; sendComment("b", ta); }); await pg.waitForTimeout(300);
  fn = await notesTo(pg, "Florencia");
  ok(fn.some(x => /^comment: Lucia commented on "Flor's own task": Done on my side/.test(x)), "a comment on your own task reaches you");
  ok(!(await notesTo(pg, "Lucia")).length, "you never get notices for your own actions");
  ok(pg.errs.length === 0, "no page errors (Lucia)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await pg.close();

  /* 8. phone: task panel stays a full-width sheet, bell fits */
  pg = await open("florencia@eecoh.ca", { width: 390, height: 844 });
  await pg.evaluate(() => openTask("a")); await pg.waitForTimeout(200);
  ok(await pg.evaluate(() => { const r = document.querySelector(".drawer").getBoundingClientRect(); return r.width <= 390 && getComputedStyle(document.querySelector(".dbody")).display !== "grid" && getComputedStyle(document.querySelector("[data-dsize]")).display === "none"; }), "on a phone the task panel stays the phone sheet, no size switch");
  await pg.evaluate(() => closeDrawer()); await pg.click("[data-bell]"); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => { const r = document.querySelector(".bellpanel").getBoundingClientRect(); return r.left >= 0 && r.right <= window.innerWidth; }), "the bell panel fits on a phone");
  await pg.keyboard.press("Escape");
  await pg.evaluate(() => go("messages")); await pg.waitForTimeout(150);
  ok(await pg.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1), "Messages has no sideways scroll on a phone");
  ok(pg.errs.length === 0, "no page errors (phone)" + (pg.errs.length ? ": " + pg.errs[0] : ""));
  await b.close(); srv.close();
  console.log(fails ? fails + " failed" : "all passed");
});
