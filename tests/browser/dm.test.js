/* One-on-one chats in Messages, in a real browser against an in-memory database: node tests/browser/dm.test.js (needs Playwright).
   Each page has its own copy of the database, so rows written by one person are handed to the other page. */
const { chromium, devices } = require("playwright");
const http = require("http"), fs = require("fs"), path = require("path");
const ROOT = process.argv[2] || path.join(__dirname, "..", ".."), FAKE = path.join(__dirname, "fake-supabase.js");
const iso = d => d.toISOString().slice(0, 10);
const ago = m => new Date(Date.now() - m * 60000).toISOString();
const BASE = [
  { col: "tasks", id: "t1", data: { item: "Write the newsletter", owner: "Lucia", status: "Not started", prio: "Medium", start: iso(new Date()), end: iso(new Date()), hrs: 1, dep: "", notes: "", group: "", project: "", client: "", parent: "", order: 1 } },
  { col: "comments", id: "c1", data: { target: "chat", by: "Arron", text: "Morning team, quick one: who has the printer?", at: ago(60), mentions: [] } },
  { col: "comments", id: "c2", data: { target: "t1", by: "Arron", text: "Draft by Friday please", at: ago(50), mentions: [] } },
  { col: "notify", id: "n1", data: { to: "Lucia", type: "mention", text: "Arron mentioned you", from: "Arron", at: ago(40), read: false, emailed: false } }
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
  const open = async (who, rows, ctxOpts) => {
    const ctx = await b.newContext(ctxOpts || { viewport: { width: 1300, height: 900 } });
    const pg = await ctx.newPage(); pg.errs = []; pg.on("pageerror", e => pg.errs.push(e.message));
    await pg.addInitScript(([w, r]) => { window.__ME = w; window.__ROWS = JSON.parse(r); try { localStorage.clear(); } catch (e) {} }, [who, JSON.stringify(rows)]);
    await pg.goto(url); await pg.waitForTimeout(1200); await pg.evaluate(() => go("messages")); await pg.waitForTimeout(200); return pg;
  };
  const rowsOf = pg => pg.evaluate(() => JSON.parse(JSON.stringify(window.__ROWS)));
  const chatHTML = pg => pg.evaluate(() => document.getElementById("chatlist").innerHTML);
  const chatText = pg => pg.evaluate(() => document.getElementById("chatlist").innerText);
  const badge = pg => pg.evaluate(() => { const el = [...document.querySelectorAll("#tabs button, #tabs a")].find(x => /Messages/.test(x.textContent)); return el ? el.textContent.replace(/\D/g, "") : ""; });
  const dmCount = (pg, p) => pg.evaluate(p => { const el = document.querySelector('[data-conv="' + p + '"] .dmn'); return el ? el.textContent : ""; }, p);
  const send = async (pg, text) => { await pg.fill("#chatlist ~ .chatfoot textarea", text); await pg.click("#chatlist ~ .chatfoot button[type=submit]"); await pg.waitForTimeout(400); };
  const KEY = "dm:Florencia|Lucia";

  /* 1. Florencia sends Lucia a one-on-one message */
  const flo = await open("florencia@eecoh.ca", BASE);
  const teamBefore = await chatHTML(flo);
  const convs = await flo.evaluate(() => [...document.querySelectorAll("[data-conv]")].map(x => x.dataset.conv || "Team chat"));
  ok(convs[0] === "Team chat" && JSON.stringify(convs.slice(1).sort()) === JSON.stringify(["Arron", "Jo", "Lucia", "Luciana"]), "conversation list: Team chat plus one per teammate, not yourself (" + convs.join(", ") + ")");
  ok(await flo.evaluate(() => document.querySelector('[data-conv=""]').classList.contains("on")), "Team chat is the default view");
  await flo.click('[data-conv="Lucia"]'); await flo.waitForTimeout(200);
  ok(await flo.evaluate(k => document.getElementById("chatlist").dataset.chat === k && !!document.querySelector('[data-compose="' + k + '"]'), KEY), "clicking Lucia opens that chat in the same box, with its own composer");
  ok(!/printer/.test(await chatText(flo)), "the one-on-one chat doesn't show team chat messages");
  await send(flo, "Hey Lucia, can you look at my draft later?");
  ok(/look at my draft/.test(await chatText(flo)), "Florencia sees her message in the chat with Lucia");
  const saved = await flo.evaluate(() => Object.values(S.comments).find(c => /look at my draft/.test(c.text)));
  ok(saved && saved.target === KEY, "stored in comments with target " + KEY + " (got " + (saved && saved.target) + ")");
  const note = await flo.evaluate(() => Object.values(S.notify).find(n => n.type === "dm"));
  ok(note && note.to === "Lucia" && note.from === "Florencia" && !note.read, "a \"dm\" notification goes to Lucia");
  ok(await flo.evaluate(() => !S.log.some(l => /Lucia a message/.test(l.label || l.what || l.msg || JSON.stringify(l)))), "the message isn't written to the team's change history");
  await flo.click('[data-conv=""]'); await flo.waitForTimeout(200);
  ok(!/look at my draft/.test(await chatText(flo)), "the message is not in the team chat");
  ok(await chatHTML(flo) === teamBefore, "the team chat looks exactly the same as before");
  const vt = await flo.evaluate(() => document.getElementById("view").innerText);
  ok(!/look at my draft/.test(vt), "not in Latest task comments or anywhere else on the team view");
  ok(await flo.evaluate(() => cCount("t1") === 1 && tasks().every(t => cCount(t.id) === Object.values(S.comments).filter(c => c.target === t.id).length)), "task comment counts are unchanged");

  /* 2. Lucia: badge unchanged, 1 unread next to Florencia, opening clears it */
  const luBefore = await open("lucia@eecoh.ca", BASE);
  const badgeBefore = await badge(luBefore); await luBefore.close();
  const lu = await open("lucia@eecoh.ca", await rowsOf(flo));
  ok(badgeBefore === "1" && await badge(lu) === "1", "Lucia's red Messages badge doesn't change (" + badgeBefore + " → " + await badge(lu) + ")");
  ok(await lu.evaluate(() => unread().length === 1 && !unread().some(n => n.type === "dm")), "the dm isn't counted as unread inbox mail");
  ok(!/look at my draft/.test(await lu.evaluate(() => document.getElementById("view").innerText)), "the message isn't in Lucia's inbox or team chat");
  ok(await dmCount(lu, "Florencia") === "1", "Florencia's conversation shows 1 unread");
  ok(await dmCount(lu, "Arron") === "", "other conversations show no count");
  await lu.click('[data-conv="Florencia"]'); await lu.waitForTimeout(500);
  ok(/look at my draft/.test(await chatText(lu)), "opening it shows Florencia's message");
  ok(await dmCount(lu, "Florencia") === "" && await lu.evaluate(() => unreadDm("Florencia").length === 0), "opening it clears the count (marked read)");
  ok(await badge(lu) === "1", "the red badge is still 1");

  /* 3. Lucia replies (with an @mention) and Florencia sees it */
  const before = (await rowsOf(lu)).length;
  await send(lu, "Sure! @Jo might want to see it too");
  const fresh = (await rowsOf(lu)).slice(before);
  ok(fresh.some(r => r.col === "notify" && r.data.to === "Jo" && r.data.type === "mention"), "@mention in a one-on-one chat notifies Jo as today");
  ok(fresh.some(r => r.col === "notify" && r.data.to === "Florencia" && r.data.type === "dm"), "the reply notifies Florencia with a dm");
  for (const r of fresh) await flo.evaluate(r => window.__remoteEdit(r.col, r.id, r.data), r);
  await flo.waitForTimeout(400);
  ok(await dmCount(flo, "Lucia") === "1", "Florencia sees 1 unread next to Lucia");
  await flo.click('[data-conv="Lucia"]'); await flo.waitForTimeout(500);
  ok(/might want to see it too/.test(await chatText(flo)), "Florencia sees Lucia's reply in their chat");
  ok(await dmCount(flo, "Lucia") === "", "and the count clears");

  /* 4. a team chat message still shows only in the team chat */
  await lu.click('[data-conv=""]'); await lu.waitForTimeout(200);
  await send(lu, "Team: the printer is fixed");
  ok(/printer is fixed/.test(await chatText(lu)), "team chat message shows in the team chat");
  const tc = await lu.evaluate(() => Object.values(S.comments).find(c => /printer is fixed/.test(c.text)));
  ok(tc && tc.target === "chat", "stored with target chat as before");
  await lu.click('[data-conv="Florencia"]'); await lu.waitForTimeout(200);
  ok(!/printer is fixed/.test(await chatText(lu)), "and not in the one-on-one chat");
  ok(flo.errs.length === 0 && lu.errs.length === 0, "no page errors" + (flo.errs.concat(lu.errs).length ? ": " + flo.errs.concat(lu.errs)[0] : ""));
  await lu.close();

  /* 5. phone width */
  const ph = await open("lucia@eecoh.ca", await rowsOf(flo), Object.assign({}, devices["iPhone 13"]));
  const side = async () => ph.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
  ok(!(await side()), "iPhone 13: Messages has no sideways scroll");
  const fit = await ph.evaluate(() => [...document.querySelectorAll("[data-conv]")].every(x => x.getBoundingClientRect().right <= innerWidth));
  ok(fit, "iPhone 13: every conversation button fits on screen");
  await ph.click('[data-conv="Florencia"]'); await ph.waitForTimeout(300);
  ok(!(await side()), "iPhone 13: an open one-on-one chat has no sideways scroll");
  ok(ph.errs.length === 0, "no page errors (phone)" + (ph.errs.length ? ": " + ph.errs[0] : ""));
  if (process.env.SHOTS) await ph.screenshot({ path: process.env.SHOTS + "/phone-dm.png" });
  await b.close(); srv.close();
  if (fails) process.exitCode = 1;
});
