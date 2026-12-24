/* Notification rules, summary and instant emails (notify-core.js): node tests/notify-core.test.mjs */
import core from "../notify-core.js";
import { readFileSync } from "node:fs";
import vm from "node:vm";
const { deliveryOf, shouldSend, buildDigest, buildInstant, digestSettings, lastDigestDay } = core;
let fails = 0; const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
const HUB = "https://eecoh-team-hub.netlify.app", NOW = "2026-12-24T14:00:00Z" /* Thu 9:00 am in Toronto */, SINCE = "2026-12-21T13:00:00Z";

/* 1. rules */
const want = { nudge: "instant", flag: "instant", mention: "instant", assign: "instant", approval: "instant", comment: "digest", update: "digest", decision: "digest", dm: "digest", feedback: "hub" };
Object.keys(want).forEach(t => ok(deliveryOf({ type: t }) === want[t], t + " → " + want[t]));
ok(Object.keys(want).every(t => deliveryOf({ type: t, urgent: true }) === "instant"), "anything marked Urgent → instant");
ok(deliveryOf({ type: "update", hubOnly: true }) === "hub", "\"added you as a follower\" (hubOnly) → hub");
ok(deliveryOf({ type: "update", text: "Lucia added you as a follower of X" }) === "digest", "the text alone doesn't decide it, only hubOnly does");
ok(deliveryOf({ type: "something new" }) === "hub" && deliveryOf(null) === "hub", "an unknown type stays in the Hub");

/* 2. pause */
const P = { emails: "paused" }, ON = { emails: "on" };
ok(Object.keys(want).every(t => shouldSend({ type: t }, ON) === (want[t] !== "hub") && shouldSend({ type: t }, undefined) === (want[t] !== "hub")), "emails on (or no setting): instant and summary notices go, Hub-only never");
ok(["mention", "assign", "approval"].every(t => !shouldSend({ type: t }, P)), "paused: mentions, new tasks and approvals wait");
ok(["nudge", "flag"].every(t => shouldSend({ type: t }, P)) && shouldSend({ type: "comment", urgent: true }, P) && shouldSend({ type: "dm", urgent: true }, P), "paused: nudges, flags and Urgent still go");
ok(["comment", "update", "decision", "dm"].every(t => !shouldSend({ type: t }, P)), "paused: nothing goes out in a summary");
ok(!shouldSend({ type: "update", hubOnly: true }, ON), "a Hub-only follower notice never goes");

/* 3. summary */
const n = (id, type, text, x) => Object.assign({ id, to: "Lucia", type, text, from: "Jo", at: "2026-12-22T15:30:00Z", read: false, emailed: false }, x);
const t = (id, item, end, x) => Object.assign({ id, item, owner: "Lucia", status: "Not started", prio: "Medium", end }, x);
const dig = (notices, tasks, x) => buildDigest(Object.assign({ person: "Lucia", notices, tasks, since: SINCE, now: NOW, hubUrl: HUB }, x));
const empty = dig([], []);
ok(empty.skip === true && Object.values(empty.counts).every(c => c === 0), "nothing to report → skip");
ok(dig([n("a", "mention", "x"), n("b", "feedback", "x"), n("c", "update", "x", { hubOnly: true }), n("d", "comment", "x", { urgent: true }), n("e", "comment", "x", { read: true }), n("f", "comment", "x", { to: "Jo" }), n("g", "comment", "x", { at: "2026-12-20T10:00:00Z" })],
  [t("1", "x", "2026-12-24", { status: "Done" }), t("2", "x", "2026-12-24", { status: "On hold" }), t("3", "x", "2026-12-24", { owner: "Jo" }), t("4", "x", "2027-01-20"), t("5", "x", ""), t("6", "x", "2026-12-24", { client: "HELD" })], { holds: ["HELD"] }).skip,
  "instant, Hub-only, urgent, read, older and other people's notices, and done, on-hold (task or project), other people's, far-off and undated tasks don't count");

const full = dig([n("a", "comment", "Jo commented on \"Newsletter\": looks good"), n("b", "comment", "second"), n("c", "comment", "<script>alert(1)</script> & \"quotes\""), n("d", "update", "Jo closed \"Cover\""), n("e", "update", "Jo moved \"Proofs\""), n("f", "decision", "Approved and applied: move launch"), n("g", "dm", "Jo: are you in?"), n("h", "comment", "old read one", { read: true }), n("i", "comment", "for Jo", { to: "Jo" })],
  [t("1", "Due today", "2026-12-24"), t("2", "Due in seven", "2026-12-31"), t("3", "Due in eight", "2027-01-01"), t("4", "Late one", "2026-12-22"), t("5", "Finished", "2026-12-22", { status: "Done" }), t("6", "Paused one", "2026-12-22", { status: "On hold" }), t("7", "Jo's task", "2026-12-22", { owner: "Jo" }), t("8", "Big task", "2026-12-26"), t("9", "Its subtask", "2026-12-26", { parent: "8" })]);
ok(full.subject === "Team Hub summary: 3 comments · 2 task changes · 1 decision · 1 unread message · 3 due this week · 1 late", "subject and counts: " + full.subject);
ok(JSON.stringify(full.counts) === JSON.stringify({ comments: 3, updates: 2, decisions: 1, chat: 1, due: 3, late: 1 }), "counts per section");
ok(["Comments", "Task changes", "Decisions", "Unread chat", "Due this week", "Late"].map(s => full.html.indexOf(">" + s + " (")).every((x, i, a) => x > 0 && (!i || x > a[i - 1])), "sections in the agreed order");
ok(/Due today/.test(full.html) && /Due in seven/.test(full.html) && /Late one/.test(full.html) && /2 days late/.test(full.html), "due (today to 7 days) and late tasks are in, with how late");
ok(["Due in eight", "Finished", "Paused one", "Jo's task", "Jo&#39;s task", "old read one", "for Jo", "Big task"].every(x => !full.html.includes(x) && !full.text.includes(x)) && /Its subtask/.test(full.html), "done, on hold, read, other people's items are out; a task with subtasks shows its subtask instead");
ok(!/<script/i.test(full.html) && full.html.includes("&lt;script&gt;alert(1)&lt;/script&gt; &amp; &quot;quotes&quot;"), "a <script> in a comment is escaped");
ok(/Jo · Tue Dec 22, 10:30 am/.test(full.html), "each notice says who and when, in Toronto time");
ok(full.html.includes(HUB + "/#messages") && full.html.includes(HUB + "/#today") && />Open the Team Hub<\/a>/.test(full.html), "items link to the Hub, and there is one big button");
ok(full.text.includes("COMMENTS (3)") && full.text.includes("LATE (1)") && full.text.includes("Open the Team Hub: " + HUB) && !/<\/?(td|div|a|table)\b/.test(full.text), "there is a plain-text version with the same sections");
ok(dig([n("a", "comment", "x")], []).subject === "Team Hub summary: 1 comment" && !/Task changes|Late/.test(dig([n("a", "comment", "x")], []).html), "empty sections are left out, one item is singular");
const evil = dig([n("a", "comment", "x", { from: "<img src=x onerror=1>" })], [t("1", "<b>bold</b>", "2026-12-24")], { person: "Lucia", hubUrl: 'https://x.test/"><script>' });
ok(!/<img|<b>bold|<script/i.test(evil.html), "sender names, task names and the link are escaped too");
const lots = dig(Array.from({ length: 40 }, (_, i) => n("m" + i, "comment", "Comment " + i + " " + "long ".repeat(200))), []);
ok(lots.counts.comments === 40 && /and 25 more in the Hub/.test(lots.html) && /and 25 more in the Hub/.test(lots.text) && lots.html.length < 100000, "a long list stays under Gmail's size limit and says how many more (" + Math.round(lots.html.length / 1024) + " KB)");
/* dates near midnight and "since" as a day */
ok(dig([], [t("1", "x", "2026-12-24")], { now: "2026-12-25T03:00:00Z" }).counts.late === 0, "at 10 pm in Toronto, today's task isn't late yet");
ok(dig([n("a", "comment", "x", { at: "2026-12-21T05:30:00Z" })], [], { since: "2026-12-21" }).counts.comments === 1 && dig([n("a", "comment", "x", { at: "2026-12-21T04:30:00Z" })], [], { since: "2026-12-21" }).skip, "since as a day starts at midnight in Toronto");
ok(dig({ a: n("a", "comment", "x") }, { 1: t("1", "x", "2026-12-24") }).counts.due === 1, "also takes notices and tasks as maps");

/* 4. instant */
const ins = buildInstant(n("a", "mention", "URGENT: Jo in team chat: <script>x</script> call me", { urgent: true }), t("1", "Send\r\nBcc: x@y.z <b>", "2026-12-24"), HUB);
ok(/>Urgent<\/span>/.test(ins.html) && /^Urgent: /.test(ins.subject) && /^URGENT\n/.test(ins.text) && !/URGENT: /.test(ins.html), "urgent instant email shows the Urgent tag once");
ok(!/<script|<b>\s*$/i.test(ins.html) && ins.html.includes("&lt;script&gt;") && !/[\r\n]/.test(ins.subject), "it is escaped, and the subject is one line");
const plain = buildInstant(n("a", "assign", "Jo gave you \"X\""), null, HUB);
ok(!/>Urgent</.test(plain.html) && plain.subject === "Team Hub: New task for you" && plain.text.includes(HUB), "a normal one has no tag and works without a task: " + plain.subject);

/* 5. email rules for Gmail and Outlook */
[["summary", full.html], ["instant", ins.html]].forEach(([k, h]) => ok(!/<(img|script|style|link|iframe|form)\b|class=|url\(|\bon\w+=/i.test(h) && /max-width:600px/.test(h) && /<table role="presentation"/.test(h) && /name="viewport"/.test(h), k + ": tables with inline styles, 600px at most, no images, scripts or outside files"));

/* 6. settings */
const D = digestSettings(undefined);
ok(D.digestDays.join() === "Mon,Thu" && D.digestHour === 8 && D.digestTz === "America/Toronto" && Object.keys(D.lastDigest).length === 0, "default settings: Mon and Thu, 8 am, Toronto");
const bad = digestSettings({ digestDays: "Mon", digestHour: null, digestTz: "Mars/Base" });
ok(bad.digestDays.join() === "Mon,Thu" && bad.digestHour === 8 && bad.digestTz === "America/Toronto", "unusable values fall back to the defaults");
ok(digestSettings({ digestHour: 0 }).digestHour === 0, "midnight is a valid hour");
ok(lastDigestDay(NOW) === "2026-12-21" && lastDigestDay("2026-12-26T14:00:00Z") === "2026-12-24" && lastDigestDay(NOW, { digestDays: ["Fri"] }) === "2026-12-18", "last summary day: the Monday or Thursday before today, following the settings");

/* 7. loads as a plain <script>, and stays pure */
const src = readFileSync(new URL("../notify-core.js", import.meta.url), "utf8"), ctx = vm.createContext({ Intl });
vm.runInContext(src, ctx);
ok(typeof ctx.NotifyCore.buildDigest === "function", "as a <script> it sets window.NotifyCore");
ok(!/\b(document|window|fetch|XMLHttpRequest|localStorage|process)\s*[.(]/.test(src.replace(/\/\*[\s\S]*?\*\//g, "")), "no page, storage or network access in the module");
console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
