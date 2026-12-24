/* Notification rules, summary and instant emails (notify-core.js): node tests/notify-core.test.mjs */
import core from "../notify-core.js";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const { deliveryOf, shouldSend, buildDigest, buildInstant, digestSettings, lastDigestDay, nextEdition } = core;
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
const HUB = "https://eecoh-team-hub.netlify.app", NOW = "2026-12-24T14:00:00Z" /* Thu 9:00 am in Toronto */, SINCE = "2026-12-21T13:00:00Z";

/* 1. rules */
const want = { nudge: "instant", flag: "instant", mention: "digest", assign: "digest", approval: "hub", comment: "digest", update: "digest", decision: "digest", dm: "digest", feedback: "hub" };
Object.keys(want).forEach(t => ok(deliveryOf({ type: t }) === want[t], t + " → " + want[t]));
ok(Object.keys(want).every(t => deliveryOf({ type: t, urgent: true }) === "instant"), "anything marked Urgent → instant, also a mention");
ok(deliveryOf({ type: "update", hubOnly: true }) === "hub", "\"added you as a follower\" (hubOnly) → hub");
ok(deliveryOf({ type: "update", text: "Lucia added you as a follower of X" }) === "digest", "the text alone doesn't decide it, only hubOnly does");
ok(deliveryOf({ type: "something new" }) === "hub" && deliveryOf(null) === "hub", "an unknown type stays in the Hub");

/* 2. pause */
const P = { emails: "paused" }, ON = { emails: "on" };
ok(Object.keys(want).every(t => shouldSend({ type: t }, ON) === (want[t] !== "hub") && shouldSend({ type: t }, undefined) === (want[t] !== "hub")), "emails on (or no setting): instant and summary notices go, Hub-only never");
ok(["mention", "assign"].every(t => deliveryOf({ type: t }) !== "instant" && shouldSend({ type: t }, ON) && !shouldSend({ type: t }, P) && shouldSend({ type: t, urgent: true }, P)), "mentions and new tasks go in the summary, never right away, and wait while paused");
ok(!shouldSend({ type: "approval" }, ON) && !shouldSend({ type: "approval" }, P), "approvals never go by email");
ok(["nudge", "flag"].every(t => shouldSend({ type: t }, P)) && shouldSend({ type: "comment", urgent: true }, P) && shouldSend({ type: "dm", urgent: true }, P), "paused: nudges, flags and Urgent still go");
ok(["comment", "update", "decision", "dm"].every(t => !shouldSend({ type: t }, P)), "paused: nothing goes out in a summary");
ok(!shouldSend({ type: "update", hubOnly: true }, ON), "a Hub-only follower notice never goes");

/* 3. summary */
const n = (id, type, text, x) => Object.assign({ id, to: "Lucia", type, text, from: "Jo", at: "2026-12-22T15:30:00Z", read: false, emailed: false }, x);
const t = (id, item, end, x) => Object.assign({ id, item, owner: "Lucia", status: "Not started", prio: "Medium", end }, x);
const dig = (notices, tasks, x) => buildDigest(Object.assign({ person: "Lucia", notices, tasks, since: SINCE, now: NOW, hubUrl: HUB }, x));
const empty = dig([], []);
ok(empty.skip === true && Object.values(empty.counts).every(c => c === 0), "nothing to report → skip");
ok(dig([n("a", "approval", "x"), n("b", "feedback", "x"), n("c", "update", "x", { hubOnly: true }), n("d", "comment", "x", { urgent: true }), n("e", "comment", "x", { read: true }), n("f", "comment", "x", { to: "Jo" }), n("g", "comment", "x", { at: "2026-12-20T10:00:00Z" })],
  [t("1", "x", "2026-12-24", { status: "Done" }), t("2", "x", "2026-12-24", { status: "On hold" }), t("3", "x", "2026-12-24", { owner: "Jo" }), t("4", "x", "2027-01-20"), t("5", "x", ""), t("6", "x", "2026-12-24", { client: "HELD" })], { holds: ["HELD"] }).skip,
  "instant, Hub-only, urgent, read, older and other people's notices, and done, on-hold (task or project), other people's, far-off and undated tasks don't count");

const T = [t("l1", "Set the category", "2026-12-22", { group: "GST setup", hrs: 1, dep: "d9" }), t("d1", "Due today", "2026-12-24"), t("d2", "Due in six", "2026-12-30", { client: "C1" }), t("x1", "Due in seven", "2026-12-31"), t("x2", "Finished", "2026-12-22", { status: "Done" }), t("x3", "Paused one", "2026-12-22", { status: "On hold" }), t("d9", "The tax number", "2026-12-22", { owner: "Jo" }), t("x4", "Big task", "2026-12-26"), t("d3", "Its subtask", "2026-12-26", { parent: "x4" }), t("a/b 1", "Cover", "")];
const full = dig([n("a", "comment", "Jo commented on \"Cover\": looks good", { taskId: "a/b 1" }), n("b", "comment", "Luciana commented on \"Ad set\" (you follow it): first 3 are up", { taskId: "gone", from: "Luciana" }), n("c", "dm", "Jo: can we talk?", { at: "2026-12-24T11:00:00Z" }), n("d", "update", "Jo moved \"Say \"hi\" page\" to Jan 6 to Jan 8", { taskId: "u1" }), n("e", "update", "Jo reassigned \"Envoy\" from Arron to Lucia", { taskId: "u2" }), n("f", "update", "Jo closed \"Proofs\"", { taskId: "u3" }),
  n("g", "decision", "Approved and applied: Book 2 to Feb 22 (Arron: nice)", { from: "Arron" }), n("h", "decision", "Declined: Move launch", { from: "Arron" }), n("i", "decision", "Arron asked for changes: New dates (Arron: too soon)", { from: "Arron" }), n("j", "comment", "Arron approved \"Big plan\": go on", { from: "Arron" }), n("z", "comment", "old read one", { read: true }), n("y", "comment", "for Jo", { to: "Jo" })], T, { clients: [{ id: "C1", name: "Nanci B" }] });
const has = (...x) => x.every(y => full.html.includes(y)), txt = (...x) => x.every(y => full.text.includes(y));
ok(JSON.stringify(full.counts) === JSON.stringify({ late: 1, due: 3, comments: 3, mentions: 0, chat: 1, updates: 3, decisions: 3, assigned: 0 }), "counts: " + JSON.stringify(full.counts));
ok(full.subject === "1 late, 3 due · Your Thursday summary", "subject leads with late and due: " + full.subject);
ok(has("EECOH Team Hub · Thursday summary", ">Before the weekend, Lucia<", "One task is late and three are due before next Thursday. Start with the late one."), "Thursday: header, title and a sentence that starts with what's late");
const mon = dig([n("a", "comment", "Jo commented on \"Cover\": ok")], [], { now: "2026-12-28T14:00:00Z", since: "2026-12-24T13:00:00Z", person: "Lucia" });
ok(mon.skip, "a notice from before the last summary isn't repeated");
const three = ["a", "b", "c"].map(i => n(i, "comment", "Jo commented on \"Cover\": ok " + i, { to: "Florencia", at: "2026-12-26T15:00:00Z" }));
const flor = dig(three, [], { now: "2026-12-28T14:00:00Z", since: "2026-12-24T13:00:00Z", person: "Florencia" });
ok(flor.subject === "3 comments · Your Monday summary" && flor.html.includes(">Your week ahead, Flor<") && flor.html.includes("Monday summary</div>"), "Monday: \"Your week ahead\", and with nothing late or due the subject says 3 comments");
ok(flor.html.includes("since the last one (Thursday, Dec 24). Check the Hub too, in case something didn&#39;t make it in here.") && has("since the last one (Monday, Dec 21)") && dig([], T, { since: "2026-12-17" }).html.includes("(Thursday, Dec 17)"), "the note names the previous summary's day and date");
ok(!/On your plate|What changed|>late<|due this week<|>changes?</.test(flor.html) && !/ON YOUR PLATE|WHAT CHANGED/.test(flor.text) && (flor.html.match(/border-top:4px/g) || []).length === 1, "empty sections and number tiles are hidden");
ok(!/What the team said|What changed|class="col" width="50%"/.test(dig([], [t("1", "x", "2026-12-24")]).html), "only something due: one full-width card");
const subj = (ns, ts) => dig(ns, ts || []).subject.split(" · ")[0];
ok(subj([], [T[0]]) === "1 late" && subj([], [t("1", "x", "2026-12-24")]) === "1 due" && subj([n("a", "comment", "x"), n("b", "dm", "Jo: x"), n("c", "update", "x")]) === "1 comment, 1 message" && subj([n("c", "update", "x"), n("d", "decision", "x")]) === "2 changes", "other subjects: late only, due only, comments and chat, changes");
ok(has("Late · was due Tue Dec 22", "GST setup · 1 h planned · waiting on &quot;The tax number&quot;", "<b>Today</b> &nbsp;Due today", "<b>Wed 30</b> &nbsp;Due in six", "Its subtask"), "late card and due card: dates, project, hours and what it waits on");
ok(["Due in seven", "Finished", "Paused one", "Big task", "old read one", "for Jo"].every(x => !full.html.includes(x) && !full.text.includes(x)), "beyond 7 days, done, on hold, read, other people's items and parent tasks are out");
ok(has(">Cover<", "&quot;looks good&quot;", ">Ad set (you follow it)<", "&quot;first 3 are up&quot;", "Chat · 3 h ago", "&quot;can we talk?&quot;", ">Approved Big plan<"), "comments and chat: who, which task, how long ago and the words");
ok(["APPROVED: Arron approved Book 2 to Feb 22: \"nice\"", "DECLINED: Arron declined Move launch", "CHANGES ASKED: Arron asked for changes on New dates: \"too soon\"", "MOVED: Jo moved Say \"hi\" page to Jan 6 – Jan 8", "YOURS NOW: Jo gave you Envoy", "UPDATED: Jo closed Proofs"].every(x => txt(x)) && has("<b>Say &quot;hi&quot; page</b> to Jan 6 – Jan 8", ">CHANGES ASKED</span>"), "the six pills, with the task name in bold");

/* mentions and new tasks */
const mt = dig([n("a", "mention", "Jo on \"Cover\": @Lucia is \"this\" ok?", { taskId: "a/b 1" }), n("b", "mention", "Jo in team chat: @Lucia lunch?"), n("c", "mention", "Jo in a one-on-one chat: @Lucia see this"), n("d", "dm", "Jo: @Lucia see this"), n("e", "mention", "Jo in a one-on-one chat: @Lucia already read"), n("f", "dm", "Jo: @Lucia already read", { read: true }),
  n("g", "assign", "Jo gave you \"Check Envoy\", due Fri Jan 8", { taskId: "e1" })], T.slice(0, 0).concat(T.filter(x => x.id === "a/b 1")));
const at = (r, words) => { const i = r.html.indexOf(words); return r.html.slice(r.html.lastIndexOf('href="', i) + 6).split('"')[0]; };
ok(mt.html.includes(">Cover<") && mt.html.includes("&quot;@Lucia is &quot;this&quot; ok?&quot;") && at(mt, "is &quot;this") === HUB + "/#task=a%2Fb%201", "a mention on a task is a card under \"What the team said\" that opens the task");
ok(/>Team chat · \d+ (h|days?) ago</.test(mt.html) && at(mt, "lunch?") === HUB + "/#messages", "a mention in team chat says so and opens Messages");
ok(mt.counts.mentions === 2 && mt.counts.chat === 1 && (mt.html.match(/see this/g) || []).length === 1 && !mt.html.includes("already read"), "a one-on-one message that tags you shows once, and not at all once the chat is read");
ok(mt.text.includes("YOURS NOW: Jo gave you Check Envoy, due Fri Jan 8") && mt.html.includes("<b>Check Envoy</b>, due Fri Jan 8") && at(mt, "Check Envoy") === HUB + "/#task=e1", "a new task is a YOURS NOW row under \"What changed\" that opens the task");
ok(mt.subject === "2 mentions, 1 message · Your Thursday summary" && mt.html.includes("Messages that mention you, and chat you haven&#39;t read."), "the subject and the line under the title name mentions: " + mt.subject);

/* links */
const near = (r, words) => { const i = r.html.indexOf(words); return r.html.slice(r.html.lastIndexOf('href="', i) + 6).split('"')[0]; };
ok(near(full, "Set the category") === HUB + "/#task=l1" && near(full, "Due today") === HUB + "/#task=d1", "late and due items link to their task");
ok(near(full, "looks good") === HUB + "/#task=a%2Fb%201" && near(full, "can we talk") === HUB + "/#chat=Jo", "comments link to the task (the id is encoded), chat to that person's chat");
ok(near(full, "Say &quot;hi&quot;") === HUB + "/#task=u1" && near(full, "Move launch") === HUB + "/#approvals" && near(full, "go on") === HUB + "/#approvals", "changes link to the task, or to Approvals when there is no task");
ok(near(full, "Send Hub feedback") === HUB + "/#feedback" && near(full, "Open the Team Hub") === HUB + "/", "Send Hub feedback opens the form, the big button opens the Hub");
ok([...full.html.matchAll(/<a href="([^"]*)"/g)].every(m => full.text.includes(m[1])), "the plain-text version has every one of those links");
ok(txt("ON YOUR PLATE", "WHAT THE TEAM SAID", "WHAT CHANGED", "1 late · 3 due this week · 4 comments & chat · 6 changes", "Something to fix or improve?", "Mondays and Thursdays · nothing new, no email") && !/<\/?(td|div|a|table|b)\b|&(amp|quot|nbsp);/.test(full.text), "and the same sections, without HTML");

/* caps */
const rep = (k, f) => Array.from({ length: k }, (_, i) => f(i)), lots = dig(rep(8, i => n("c" + i, "comment", "Jo commented on \"T\": word" + i + " " + "long ".repeat(200), { taskId: "q" })).concat(rep(9, i => n("u" + i, "update", "Jo closed \"Row" + i + "\""))), rep(10, i => t("l" + i, "Late" + i, "2026-12-20")).concat(rep(7, i => t("d" + i, "Due" + i, "2026-12-25"))));
const cnt = (r, re) => (r.html.match(re) || []).length;
ok(cnt(lots, /&quot;word\d/g) === 6 && cnt(lots, /<b>Row\d/g) === 6 && cnt(lots, />Late\d</g) === 6 && cnt(lots, /&nbsp;Due\d/g) === 6, "at most 6 cards, 6 changes, 6 late and 6 due");
ok(["and 2 more in the Hub", "and 3 more in the Hub", "and 4 more in the Hub", "and 1 more in the Hub"].every(x => lots.html.includes(x) && lots.text.includes(x)) && !full.html.includes("more in the Hub"), "then \"and N more in the Hub\", only when there are more");
ok(cnt(lots, /class="col" width="33%"/g) === 6 && cnt(lots, /class="gap"/g) === 0 && cnt(full, /class="gap"/g) === 2, "three cards a row, with empty space after the last one");
ok(lots.html.length < 100000, "a full email stays under Gmail's size limit (" + Math.round(lots.html.length / 1024) + " KB)");

/* escaping */
const evil = dig([n("a", "comment", "Jo commented on \"<i>T</i>\": <script>alert(1)</script> & \"quotes\"", { from: "<img src=x onerror=1>" }), n("b", "update", "Jo moved \"<script>x\" to <u>Jan"), n("c", "dm", "<svg onload=1>")], [t("\"><script>", "<b>bold</b>", "2026-12-24", { group: "<em>" }), t("2", "<b>late</b>", "2026-12-20", { group: "<em>" })], { hubUrl: 'https://x.test/"><script>' });
ok(!/<(img|script|svg|u|i|em)\b|<b>(bold|late)/i.test(evil.html) && evil.html.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;"), "names, tasks, projects, comments, ids and the link are all escaped");

/* dates near midnight and "since" as a day */
ok(dig([], [t("1", "x", "2026-12-24")], { now: "2026-12-25T03:00:00Z" }).counts.late === 0, "at 10 pm in Toronto, today's task isn't late yet");
ok(dig([n("a", "comment", "x", { at: "2026-12-21T05:30:00Z" })], [], { since: "2026-12-21" }).counts.comments === 1 && dig([n("a", "comment", "x", { at: "2026-12-21T04:30:00Z" })], [], { since: "2026-12-21" }).skip, "since as a day starts at midnight in Toronto");
ok(dig({ a: n("a", "comment", "x") }, { 1: t("1", "x", "2026-12-24") }).counts.due === 1, "also takes notices and tasks as maps");
ok(dig([], [T[0]], { edition: "Mon" }).html.includes("Your week ahead, Lucia") && dig([], [T[0]], { edition: "Wed" }).html.includes(">Your week, Lucia<"), "a preview can show another day's title; other days say \"Your week\"");

/* the approved model: every inline style in the mockup is in the email, unchanged */
const mock = readFileSync(new URL("../docs/summary-email-mockup.html", import.meta.url), "utf8"), styles = [...new Set([...mock.matchAll(/ style="([^"]*)"/g)].map(m => m[1].replace(/&amp;/g, "&").replace(/;$/, "")))];
const missing = styles.filter(x => !full.html.includes('style="' + x));
ok(styles.length > 35 && missing.length === 0, "all " + styles.length + " inline styles of docs/summary-email-mockup.html are used as they are" + (missing.length ? ": missing " + missing.join(" || ") : ""));
ok(["On your plate", "What the team said", "What changed", "Open the Team Hub", "Something to fix or improve?", "Send Hub feedback"].map(x => full.html.indexOf(">" + x + "<")).every((x, i, l) => x > 0 && (!i || x > l[i - 1])), "sections in the model's order");

/* 4. instant */
const ins = buildInstant(n("a", "mention", "URGENT: Jo in team chat: <script>x</script> call me", { urgent: true }), t("1", "Send\r\nBcc: x@y.z <b>", "2026-12-24"), HUB);
ok(/>Urgent<\/span>/.test(ins.html) && /^Urgent: /.test(ins.subject) && /^URGENT\n/.test(ins.text) && !/URGENT: /.test(ins.html), "urgent instant email shows the Urgent tag once");
ok(!/<script|<b>\s*$/i.test(ins.html) && ins.html.includes("&lt;script&gt;") && !/[\r\n]/.test(ins.subject), "it is escaped, and the subject is one line");
const plain = buildInstant(n("a", "assign", "Jo gave you \"X\""), null, HUB);
ok(!/>Urgent</.test(plain.html) && plain.subject === "Team Hub: New task for you" && plain.text.includes(HUB), "a normal one has no tag and works without a task: " + plain.subject);

/* 5. email rules for Gmail and Outlook */
const noMedia = h => !/<(img|script|iframe|form)\b|url\(|\bon\w+=/i.test(h) && /<table role="presentation"/.test(h) && /name="viewport"/.test(h);
ok(noMedia(full.html) && /max-width:640px/.test(full.html) && (full.html.match(/<link|https:\/\/fonts/g) || []).length === 2, "summary: tables with inline styles, 640px at most, no images or scripts, only the model's web font from outside");
ok(noMedia(ins.html) && !/<(style|link)\b|class=/.test(ins.html) && /max-width:600px/.test(ins.html), "instant: tables with inline styles, 600px at most, no images, scripts or outside files");
const il = x => near(buildInstant(n("a", x.type, x.text || "x", x), null, HUB), "Open in the Hub");
ok(il({ type: "nudge", taskId: "t 1" }) === HUB + "/#task=t%201" && il({ type: "flag" }) === HUB + "/#flags" && il({ type: "dm", urgent: true }) === HUB + "/#chat=Jo" && il({ type: "mention", urgent: true, text: "URGENT: Jo in a one-on-one chat: hi" }) === HUB + "/#chat=Jo" && il({ type: "mention", urgent: true }) === HUB + "/#messages", "instant emails link to the task, the chat, or the right tab");

/* 6. settings */
const D = digestSettings(undefined);
ok(D.digestDays.join() === "Mon,Thu" && D.digestHour === 8 && D.digestTz === "America/Toronto" && Object.keys(D.lastDigest).length === 0, "default settings: Mon and Thu, 8 am, Toronto");
const bad = digestSettings({ digestDays: "Mon", digestHour: null, digestTz: "Mars/Base" });
ok(bad.digestDays.join() === "Mon,Thu" && bad.digestHour === 8 && bad.digestTz === "America/Toronto", "unusable values fall back to the defaults");
ok(digestSettings({ digestHour: 0 }).digestHour === 0, "midnight is a valid hour");
ok(lastDigestDay(NOW) === "2026-12-21" && lastDigestDay("2026-12-26T14:00:00Z") === "2026-12-24" && lastDigestDay(NOW, { digestDays: ["Fri"] }) === "2026-12-18", "last summary day: the Monday or Thursday before today, following the settings");
ok(lastDigestDay(NOW, null, "Mon") === "2026-12-17" && nextEdition(NOW) === "Thu" && nextEdition("2026-12-25T14:00:00Z") === "Mon", "previewing Monday counts from the Thursday before; the next summary after a Friday is Monday's");

/* 7. loads as a plain <script>, and stays pure */
const src = readFileSync(new URL("../notify-core.js", import.meta.url), "utf8"), ctx = vm.createContext({ Intl });
vm.runInContext(src, ctx);
ok(typeof ctx.NotifyCore.buildDigest === "function", "as a <script> it sets window.NotifyCore");
ok(!/\b(document|window|fetch|XMLHttpRequest|localStorage|process)\s*[.(]/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "no page, storage or network access in the module");
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
