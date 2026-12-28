/* The new sender, with a fake Supabase and a fake Google, no real network: node tests/notify-run.test.mjs */
import { runNotify, runPracticeSummary, clock, fmtDate, mime, LIVE_ENABLED } from "../netlify/lib/notify-run.mjs";
import fn from "../netlify/functions/notify-run.mjs";
import button from "../netlify/functions/practice-summary.mjs";
import { readFileSync } from "node:fs";
import { generateKeyPairSync } from "node:crypto";

let fails = 0;
const ok = (c, m) => { if (!c) fails++; console.log((c ? "  ok   " : "  FAIL ") + m); };
const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
const ENV = { SUPABASE_URL: "https://db.example", SUPABASE_SERVICE_ROLE_KEY: "service" };
const GOOGLE = { GOOGLE_SERVICE_ACCOUNT_JSON: JSON.stringify({ client_email: "hub@x.iam.gserviceaccount.com", private_key: privateKey.export({ type: "pkcs8", format: "pem" }) }), NOTIFY_SEND_AS: "hub@example.com" };
const TEAM = ["Florencia", "Lucia", "Luciana", "Arron", "Jo"], copy = x => JSON.parse(JSON.stringify(x));

/* enough of PostgREST for the queries the sender makes; an unknown filter fails the test */
function world(rows, o = {}) {
  const w = { rows: copy(rows), calls: [], mails: [], sheets: [], tokens: [], broken: o.broken || (() => false) };
  const val = (r, k) => k.startsWith("data->>") ? (r.data[k.slice(7)] == null ? null : String(r.data[k.slice(7)])) : r[k];
  const test = (r, k, e) => { const i = e.indexOf("."), op = e.slice(0, i), x = e.slice(i + 1), v = val(r, k);
    if (op === "eq") return v === x; if (op === "gte") return v != null && v >= x; if (op === "lt") return v != null && v < x; if (op === "neq") return v != null && v !== x;
    if (op === "is") return v == null; if (op === "in") return x.slice(1, -1).split(",").map(s => s.replace(/"/g, "")).includes(v); throw new Error("filter " + e); };
  w.fetch = async (url, init = {}) => {
    const u = new URL(url), m = init.method || "GET"; w.calls.push({ m, url: decodeURIComponent(url), body: init.body });
    const res = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });
    if (w.broken(m, decodeURIComponent(url.replace(/\+/g, " ")), init.body)) return res({ error: { message: "broken" } }, 500);
    if (u.host === "oauth2.googleapis.com") { w.tokens.push(JSON.parse(Buffer.from(new URLSearchParams(init.body).get("assertion").split(".")[1], "base64url"))); return res({ access_token: "tok" }); }
    if (u.host === "gmail.googleapis.com") { w.mails.push(Buffer.from(JSON.parse(init.body).raw, "base64url").toString()); return res({ id: "m" }); }
    if (u.host === "sheets.googleapis.com") { w.sheets.push({ url: decodeURIComponent(url), values: JSON.parse(init.body).values }); return res({}); }
    if (u.origin !== ENV.SUPABASE_URL) throw new Error("real network: " + url);
    const q = [...u.searchParams].filter(([k]) => !["select", "order", "limit", "offset"].includes(k));
    const match = r => q.every(([k, e]) => k === "or" ? e.slice(1, -1).split(",").some(p => { const c = /^(data->>\w+)\.(.*)$/.exec(p); return test(r, c[1], c[2]); }) : test(r, k, e));
    if (m === "POST") { for (const n of JSON.parse(init.body)) { const i = w.rows.findIndex(r => r.col === n.col && r.id === n.id); if (i >= 0) w.rows[i] = copy(n); else w.rows.push(copy(n)); } return res(null, 201); }
    if (m === "DELETE") { w.rows = w.rows.filter(r => !match(r)); return res(null, 204); }
    const off = +u.searchParams.get("offset") || 0; return res(copy(w.rows.filter(match).slice(off, off + 1000)));
  };
  w.run = (iso, x = {}) => runNotify(Object.assign({}, ENV, x.env), { fetch: w.fetch, now: new Date(iso), log: s => { w.log = s; }, ...(x.live ? { liveEnabled: true } : {}) });
  w.get = (col, id) => (w.rows.find(r => r.col === col && r.id === id) || {}).data;
  w.runs = () => w.rows.filter(r => r.col === "notifyRuns").map(r => r.data).sort((a, b) => a.at < b.at ? -1 : 1);
  w.state = () => w.get("meta", "notifyPractice") || {};
  return w;
}
const sender = x => ({ col: "meta", id: "sender", data: Object.assign({ emails: "on", mode: "trial", lastRun: "2026-12-20T10:00:00.000Z", note: "ok", lastDigest: { Lucia: "2026-01-01" }, newSender: "practice", newSenderAt: "2026-12-20T00:00:00.000Z" }, x) });
const people = TEAM.map(p => ({ col: "people", id: p, data: { email: p.toLowerCase() + "@example.com" } }));
const note = (id, to, type, at, x) => ({ col: "notify", id, data: Object.assign({ to, type, taskId: "", text: "Jo: hello " + id, from: "Jo", at, read: false, emailed: false }, x) });
const task = (id, owner, end, x) => ({ col: "tasks", id, data: Object.assign({ item: "Task " + id, owner, end, status: "Not started", client: "BM-26-000" }, x) });
const hour = (id, p, date, x) => ({ col: "time/" + p + "/entries", id, data: Object.assign({ person: p, task: "Work " + id, client: "TWWS", workType: "Build", recurring: "Recurring", start: "09:05", finish: "10:35", minutes: 90, date, notes: "n " + id, synced: false }, x) });
const trackers = { col: "meta", id: "trackers", data: { Florencia: { sheetId: "FLO", dateFormat: "D/M/YYYY" }, Lucia: { sheetId: "LUC", dateFormat: "YYYY-MM-DD" } } };
const base = (...r) => [sender(), trackers, ...people, ...r];
/* Mon Dec 21 2026, 8:00 in Toronto is 13:00 UTC */
const MON8 = "2026-12-21T13:00:00.000Z", TUE = "2026-12-22T15:00:00.000Z", MIXED = [note("n1", "Jo", "nudge", "2026-12-21T12:55:00.000Z"), note("n2", "Lucia", "comment", "2026-12-19T10:00:00.000Z"), task("t1", "Lucia", "2026-12-23"), hour("h1", "Florencia", "2026-12-01")];

/* 1. off */
for (const v of [undefined, "off", "banana"]) { const w = world(base(...MIXED)); w.rows[0].data.newSender = v; const s0 = JSON.stringify(w.rows), r = await w.run(MON8);
  ok(r.ok && r.mode === "off" && w.calls.length === 1 && w.calls[0].m === "GET" && JSON.stringify(w.rows) === s0, "newSender " + v + ": reads the switch and does nothing else"); }

/* 2. practice: records, sends nothing, touches nothing of the current sender's */
{ const w = world(base(...MIXED)), mine = r => r.col === "notifyRuns" || r.id === "notifyPractice" || /\/practice$/.test(r.col), s0 = JSON.stringify(w.rows);
  const r = await w.run(MON8, { env: GOOGLE }); await w.run("2026-12-21T13:15:00.000Z", { env: GOOGLE });
  ok(r.ok && r.instant === 1 && r.digests === 1 && r.hours === 1, "one practice run finds the nudge, the summary and the hours: " + JSON.stringify(r));
  ok(w.calls.every(c => c.url.startsWith(ENV.SUPABASE_URL + "/rest/v1/docs")) && !w.mails.length && !w.sheets.length && !w.tokens.length, "practice never contacts Gmail, Sheets or Google sign-in, even with the keys set");
  ok(JSON.stringify(w.rows.filter(x => !mine(x))) === s0, "notices, time entries, meta/sender and everything else are exactly as before");
  const d = w.runs()[0]; ok(w.runs().length === 1 && d.mode === "practice" && d.at === MON8 && d.instant[0].to === "Jo" && d.instant[0].noticeIds[0] === "n1" && /someone|waiting|nudge/i.test(d.instant[0].subject) && d.digests.length === 5 && d.errors.length === 0, "the run is recorded once, with who, subject and notice ids; a run with nothing new writes no record");
  ok(w.state().lastRunAt === "2026-12-21T13:15:00.000Z" && w.state().lastDigest.Lucia === MON8 && !w.state().lastDigest.Jo, "last run and last summary are kept in meta/notifyPractice");
  ok(!JSON.stringify(w.runs()).includes("Work h1") && w.get("time/Florencia/practice", "r" + Date.parse(MON8).toString(36)).hours[0].rows.length === 1, "tracker rows stay under time/<Name>/, the shared record only has the count"); }

/* 3. instant */
{ const N = [note("old", "Jo", "nudge", "2026-12-19T10:00:00.000Z"), note("a", "Jo", "nudge", "2026-12-22T14:50:00.000Z"), note("b", "Lucia", "flag", "2026-12-22T14:51:00.000Z", { delivery: "instant" }), note("c", "Lucia", "comment", "2026-12-22T14:52:00.000Z"), note("d", "Luciana", "comment", "2026-12-22T14:53:00.000Z", { urgent: true }), note("e", "Jo", "mention", "2026-12-22T14:54:00.000Z"), note("f", "Jo", "approval", "2026-12-22T14:55:00.000Z"), note("g", "Nobody", "nudge", "2026-12-22T14:55:00.000Z")];
  const ids = w => w.runs().flatMap(r => r.instant.flatMap(i => i.noticeIds)).sort().join();
  const w = world(base(...N)); await w.run(TUE); ok(ids(w) === "a,b,d", "only nudges, flags and Urgent count as instant, and an old one isn't picked up: " + ids(w));
  w.rows.push(note("late", "Jo", "nudge", "2026-12-22T14:58:00.000Z"), note("h", "Jo", "nudge", "2026-12-22T15:10:00.000Z")); await w.run("2026-12-22T15:15:00.000Z"); await w.run("2026-12-22T15:30:00.000Z");
  ok(ids(w) === "a,b,d,h,late", "later runs add only new ones, once each, including one that was saved a little late");
  const p = world(base(...N)); p.rows[0].data.emails = "paused"; await p.run(TUE); ok(ids(p) === "a,b,d", "paused: urgent, nudges and flags still go");
  const s = world(base(...N)); s.rows[0].data.newSenderAt = "2026-12-22T14:52:30.000Z"; await s.run(TUE); ok(ids(s) === "d", "nothing from before it was switched on"); }

/* 4. summary: when */
{ const T = [task("t1", "Lucia", "2027-01-01"), task("t2", "Lucia", "2026-11-03"), task("t3", "Lucia", "2026-03-10")], sums = w => w.runs().filter(r => r.digests.some(d => d.to === "Lucia" && !d.skipped)).map(r => r.at);
  const every = async (w, from, days) => { for (let t = Date.parse(from), n = days * 96; n--; t += 9e5) await w.run(new Date(t).toISOString()); };
  const a = world(base(...T)); await every(a, "2026-12-21T00:00:00Z", 7);
  ok(sums(a).join() === "2026-12-21T13:00:00.000Z,2026-12-24T13:00:00.000Z", "a week of runs: Monday and Thursday at 8:00 Toronto, once each");
  /* clocks go back Sun Nov 1 2026 and forward Sun Mar 8 2026 */
  const f = world(base(...T)); f.rows[0].data.newSenderAt = "2026-01-01"; await every(f, "2026-10-29T00:00:00Z", 5); ok(sums(f).join() === "2026-10-29T12:00:00.000Z,2026-11-02T13:00:00.000Z", "still 8:00 across the autumn clock change");
  const m = world(base(...T)); m.rows[0].data.newSenderAt = "2026-01-01"; await every(m, "2026-03-05T00:00:00Z", 5); ok(sums(m).join() === "2026-03-05T13:00:00.000Z,2026-03-09T12:00:00.000Z", "still 8:00 across the spring clock change");
  const c = world(base(...T)); Object.assign(c.rows[0].data, { digestDays: ["Tue"], digestHour: 10, digestTz: "America/Argentina/Buenos_Aires" }); await every(c, "2026-12-21T00:00:00Z", 3); ok(sums(c).join() === "2026-12-22T13:00:00.000Z", "changed days, hour and time zone are followed");
  const e = world(base(...T)); await e.run(MON8); ok(e.runs()[0].digests.filter(d => d.skipped === "nothing new").length === 4 && e.runs()[0].digests.length === 5, "people with nothing to report are recorded as skipped");
  ok(clock("2026-12-21T04:59:00Z", "America/Toronto").day === "2026-12-20" && clock("2026-12-21T05:00:00Z", "America/Toronto").hour === 0, "midnight belongs to the right day"); }

/* 5. summary: since the previous one, and after a pause */
{ const w = world(base(note("x1", "Lucia", "comment", "2026-12-18T10:00:00.000Z"))); await w.run(MON8);
  w.rows.push(note("x2", "Lucia", "comment", "2026-12-22T10:00:00.000Z", { emailed: true, emailSkipped: "paused" }), note("x3", "Lucia", "comment", "2026-12-22T11:00:00.000Z", { read: true }));
  w.rows[0].data.emails = "paused"; await w.run("2026-12-24T13:00:00.000Z"); w.rows[0].data.emails = "on";
  w.rows.push(note("x4", "Lucia", "dm", "2026-12-27T11:00:00.000Z")); await w.run("2026-12-28T13:00:00.000Z");
  const d = w.runs().map(r => r.digests.find(x => x.to === "Lucia"));
  ok(d[0].noticeIds.join() === "x1" && d[1].skipped === "paused" && d[2].noticeIds.sort().join() === "x2,x4" && d[2].since === MON8, "no summary while paused; the next one has everything still unread since the last one that went out");
  const p = world(base(note("y1", "Lucia", "comment", "2026-12-10T10:00:00.000Z"))); Object.assign(p.rows[0].data, { emails: "paused", emailsAt: "2026-12-09T15:00:00.000Z" }); await p.run(MON8); p.rows[0].data.emails = "on"; await p.run("2026-12-24T13:00:00.000Z");
  ok((p.runs()[1].digests.find(x => x.to === "Lucia").noticeIds || []).join() === "y1", "also when the pause began before the first practice run"); }

/* 6. hours */
{ const w = world(base(hour("a", "Florencia", "2026-12-01"), hour("b", "Florencia", "2026-11-30", { recurring: "One-off", minutes: 45, start: "08:00", finish: "08:45", notes: "" }), hour("c", "Lucia", "2026-12-15"),
    hour("run", "Florencia", "2026-12-02", { running: true, synced: "running" }), hour("del", "Florencia", "2026-12-02", { deleted: true, synced: "removed" }), hour("syn", "Florencia", "2026-12-02", { synced: true }), hour("blk", "Florencia", "2026-12-02", { deleted: true, blocked: "late", synced: "blocked" })));
  await w.run(TUE); const id = "r" + Date.parse(TUE).toString(36), F = w.get("time/Florencia/practice", id).hours;
  ok(F.length === 2 && F[0].tab === "November" && F[1].tab === "December", "one block per month tab, and running, removed, blocked and synced entries are left out");
  ok(JSON.stringify(F[1].rows) === JSON.stringify([["Work a", "TWWS", "Build", "Recurring", "09:05", "10:35", 90, "1/12/2026", "n a"]]) && JSON.stringify(F[0].rows[0]) === JSON.stringify(["Work b", "TWWS", "Build", "One-off", "08:00", "08:45", 45, "30/11/2026", ""]), "columns A to I in order, date as D/M/YYYY");
  ok(w.get("time/Lucia/practice", id).hours[0].rows[0][7] === "2026-12-15" && fmtDate("2026-12-01", "MM/DD/YY") === "12/01/26" && fmtDate("2026-12-01", "MMM D, YYYY") === "Dec 1, 2026", "each person's own date format");
  w.rows.push(hour("new", "Florencia", "2026-12-22")); await w.run("2026-12-22T15:15:00.000Z"); await w.run("2026-12-22T15:30:00.000Z");
  ok(w.runs().length === 2 && w.runs()[1].hours.length === 1 && w.runs()[1].hours[0].rows === 1, "an entry is recorded once, although practice never marks it as synced"); }

/* 7. clean-up after 14 days */
{ const R = (id, at) => ({ col: "notifyRuns", id, data: { at, mode: "practice", instant: [], digests: [], hours: [], errors: [] } }), w = world(base(R("r1", "2026-12-08T14:59:00.000Z"), R("r2", "2026-12-08T15:01:00.000Z"), { col: "time/Jo/practice", id: "p1", data: { at: "2026-12-01T00:00:00.000Z", hours: [] } }, { col: "time/Jo/practice", id: "done", data: { entryIds: ["z"] } }));
  await w.run(TUE); ok(!w.get("notifyRuns", "r1") && w.get("notifyRuns", "r2") && !w.get("time/Jo/practice", "p1") && w.get("time/Jo/practice", "done"), "runs and private rows older than 14 days are deleted, newer ones stay"); }

/* 8. problems */
{ const w = world(base(hour("a", "Florencia", "2026-12-01"), hour("j", "Jo", "2026-12-01"), hour("l", "Lucia", "2026-12-01"), note("n1", "Jo", "nudge", "2026-12-22T14:55:00.000Z")), { broken: (m, url) => url.includes("time/Florencia/entries") });
  const r = await w.run(TUE); await w.run("2026-12-22T15:15:00.000Z"); const e = w.state().lastError;
  ok(!r.ok && r.instant === 1 && w.runs()[0].hours.map(h => h.person).join() === "Lucia", "one person's problem doesn't stop the others");
  ok(/Florencia, hours: Supabase read 500/.test(e.text) && /Jo, hours: no tracker sheet/.test(e.text) && e.at === "2026-12-22T15:15:00.000Z" && w.runs()[0].errors.length === 2, "problems are kept in lastError and in the run");
  ok(w.runs().length === 1, "the same problem isn't recorded again every 15 minutes");
  w.broken = () => false; w.rows.push(note("n2", "Jo", "nudge", "2026-12-22T15:20:00.000Z")); w.rows = w.rows.filter(x => x.id !== "j"); await w.run("2026-12-22T15:30:00.000Z"); ok(w.state().lastError.at === "2026-12-22T15:15:00.000Z" && w.runs()[1].hours[0].person === "Florencia", "once it's fixed the hours are picked up, and the last error keeps its time");
  const x = world(base(note("n1", "Jo", "nudge", "2026-12-22T14:55:00.000Z")), { broken: (m, url) => /col=eq\.notify&/.test(url) }); await x.run(TUE); x.broken = () => false; await x.run("2026-12-22T15:15:00.000Z"); ok(x.runs().flatMap(q => q.instant).length === 1, "a notice missed because the read failed is picked up by the next run");
  const y = world(base(task("t1", "Lucia", "2026-12-23")), { broken: (m, url) => /col=eq\.tasks/.test(url) }); await y.run(MON8); y.broken = () => false; await y.run("2026-12-21T13:15:00.000Z"); ok(y.runs().some(q => q.digests.some(d => d.to === "Lucia" && d.subject)), "a summary that failed at 8:00 is tried again at 8:15");
  const z = world(base()); z.broken = () => true; ok(!(await z.run(TUE)).ok, "with the database down the run reports it and doesn't crash");
  const many = world(base(...Array.from({ length: 1500 }, (_, i) => hour("m" + i, "Lucia", "2026-12-01")))); await many.run(TUE); ok(many.runs()[0].hours[0].rows === 1500, "more than 1000 rows are all read"); }

/* 9. live is locked */
{ ok(LIVE_ENABLED === false, "LIVE_ENABLED is false in this branch");
  for (const [name, env, live] of [["without LIVE_ENABLED, even with the keys", GOOGLE, false], ["without the Google key", { NOTIFY_SEND_AS: "x@example.com" }, true], ["without NOTIFY_SEND_AS", { GOOGLE_SERVICE_ACCOUNT_JSON: "{}" }, true]]) {
    const w = world(base(...MIXED)); w.rows[0].data.newSender = "live"; const s0 = JSON.stringify(w.rows), r = await w.run(MON8, { env, live });
    ok(!r.ok && w.log === "live needs Arron's setup" && w.calls.length === 1 && JSON.stringify(w.rows) === s0, "live refuses " + name); } }

/* 10. the live path, with a fake Google */
{ const L = () => { const w = world(base(note("n1", "Jo", "nudge", "2026-12-21T12:55:00.000Z", { taskId: "t1" }), note("n0", "Jo", "nudge", "2026-12-21T12:50:00.000Z", { emailed: true }), note("n2", "Lucia", "comment", "2026-12-19T10:00:00.000Z"), note("n3", "Lucia", "approval", "2026-12-19T10:00:00.000Z"), task("t1", "Lucia", "2026-12-23", { item: "Café ☕ für alle, a rather long task name to fold" }), hour("h1", "Florencia", "2026-12-01", { task: "=1+1" }))); w.rows[0].data.newSender = "live"; return w; }, G = { env: GOOGLE, live: true };
  const w = L(), r = await w.run(MON8, G); await w.run("2026-12-21T13:15:00.000Z", G);
  const [m1, m2] = w.mails, subj = m => m.match(/Subject: ([\s\S]*?)\r\nMIME/)[1].split("\r\n ").map(x => Buffer.from(x.slice(10, -2), "base64").toString()).join("");
  ok(r.ok && w.mails.length === 2 && /^From: EECOH Team Hub <hub@example\.com>\r\nTo: jo@example\.com\r\n/.test(m1) && /To: lucia@example\.com/.test(m2), "sends the nudge and the summary once, from NOTIFY_SEND_AS to the right people " + JSON.stringify(r.errors));
  ok(subj(m1) === w.runs()[0].instant[0].subject && /Café ☕/.test(subj(m1)) && m1.split("\r\n").every(l => l.length <= 78) && /text\/plain[\s\S]*text\/html/.test(m1), "accents and emoji survive, lines stay short, plain text and HTML are both there");
  ok(w.tokens.some(t => t.sub === "hub@example.com" && /gmail\.send$/.test(t.scope)) && w.tokens.some(t => !t.sub && /\/spreadsheets$/.test(t.scope)), "Gmail acts as NOTIFY_SEND_AS, Sheets as the service account itself");
  ok(w.get("notify", "n1").emailed === true && w.get("notify", "n1").emailedAt === MON8 && w.get("notify", "n2").emailed === true && w.get("notify", "n3").emailed === false && w.get("notify", "n1").text === "Jo: hello n1", "sent notices are marked emailed, Hub-only ones aren't, other fields stay");
  ok(w.sheets.length === 1 && w.sheets[0].url.includes("/FLO/values/'December'!A:I:append?valueInputOption=RAW") && w.sheets[0].values[0][0] === "=1+1" && w.get("time/Florencia/entries", "h1").synced === true && w.get("time/Florencia/entries", "h1").syncedAt === MON8, "hours are added once to the month tab as plain text and marked synced");
  const s = w.get("meta", "sender"); ok(s.emails === "on" && s.note === "ok" && s.lastRun === "2026-12-21T13:15:00.000Z" && s.lastDigest.Lucia === MON8 && !w.get("meta", "notifyPractice"), "meta/sender is merged, and the practice data isn't touched");
  const g = L(); g.broken = (m, u) => u.includes("gmail"); const gr = await g.run(MON8, G); g.broken = () => false; const g0 = g.get("notify", "n1").emailed; await g.run("2026-12-21T13:15:00.000Z", G);
  ok(!gr.ok && g0 === false && g.mails.length === 2 && g.get("notify", "n1").emailed === true, "a send that fails isn't marked, and goes out with the next run");
  const k = L(); k.broken = (m, u, b) => m === "POST" && /"synced":true|"emailed":true/.test(b || ""); await k.run(MON8, G); k.broken = () => false; await k.run("2026-12-21T13:15:00.000Z", G);
  ok(k.mails.length === 2 && k.sheets.length === 1 && k.get("time/Florencia/entries", "h1").synced === true, "if marking fails after sending, nothing goes out twice");
  let bad = ""; try { mime({ from: "a@b.c", to: "x@y.z\r\nBcc: q@q.q", subject: "s", text: "", html: "" }); } catch (e) { bad = e.message; } ok(bad === "Bad email address", "an address can't add email headers"); }

/* 11. paused: practice records what the pause holds back, live doesn't even work it out */
const HELD = [note("p1", "Lucia", "comment", "2026-12-19T10:00:00.000Z"), note("p2", "Lucia", "update", "2026-12-19T11:00:00.000Z"), note("p3", "Lucia", "comment", "2026-12-19T12:00:00.000Z", { read: true }), task("t1", "Lucia", "2026-12-23"), task("t2", "Lucia", "2026-12-18")];
{ const on = world(base(...HELD)), w = world(base(...HELD)); w.rows[0].data.emails = "paused"; await on.run(MON8); await w.run(MON8, { env: GOOGLE });
  const d = w.runs()[0].digests, l = d.find(x => x.to === "Lucia"), same = on.runs()[0].digests.find(x => x.to === "Lucia");
  ok(l.skipped === "paused" && l.subject && JSON.stringify(Object.assign({}, l, { skipped: "" })) === JSON.stringify(same) && same.noticeIds.join() === "p1,p2", "paused practice records the same summary as when not paused, marked paused: " + JSON.stringify(l));
  ok(Object.values(l.counts).reduce((a, b) => a + b, 0) === 4 && l.counts.late === 1 && l.counts.due === 1, "with the right counts: 1 late, 1 due, a comment and a change");
  ok(d.length === 5 && d.every(x => x.skipped === "paused") && d.filter(x => x.subject).length === 1 && !w.state().lastDigest.Lucia && !w.runs()[0].errors.length && !w.mails.length && !w.tokens.length, "everyone is marked paused, it doesn't count as sent, and nothing leaves");
  await w.run("2026-12-21T13:15:00.000Z"); ok(w.runs().length === 1, "recorded once, not every 15 minutes");
  const v = world(base(...HELD)); Object.assign(v.rows[0].data, { newSender: "live", emails: "paused" }); await v.run(MON8, { env: GOOGLE, live: true }); const vd = v.runs()[0].digests;
  ok(!v.mails.length && vd.length === 5 && vd.every(x => x.skipped === "paused" && !x.subject && !Object.keys(x.counts).length && !x.noticeIds), "live while paused: no summary, as before"); }

/* 12. "Run practice summary now" */
{ const press = async (w, email, x = {}) => {
    const keep = { f: globalThis.fetch, l: console.log, e: Object.assign({}, process.env) }; w.auth = [];
    globalThis.fetch = async (url, init) => { if (url !== ENV.SUPABASE_URL + "/auth/v1/user") return w.fetch(url, init); w.auth.push(init.headers.authorization); return { ok: !!email, status: email ? 200 : 401, json: async () => ({ email }) }; };
    console.log = () => {}; Object.assign(process.env, ENV, GOOGLE);
    try { const r = await button(new Request("https://hub.example/.netlify/functions/practice-summary", Object.assign({ method: "POST", headers: { authorization: "Bearer user-session" } }, x))); return { status: r.status, body: await r.json() }; }
    finally { globalThis.fetch = keep.f; console.log = keep.l; for (const k of Object.keys(Object.assign({}, ENV, GOOGLE))) if (k in keep.e) process.env[k] = keep.e[k]; else delete process.env[k]; } };
  const now = Date.now(), ago = h => new Date(now - h * 36e5).toISOString(), own = () => [note("b1", "Lucia", "comment", ago(1)), note("b2", "Lucia", "comment", ago(30 * 24)), task("t1", "Jo", "2020-01-01")];
  for (const [email, by] of [["arron@eecoh.ca", "Arron"], ["Lucia@eecoh.ca", "Lucia"], ["joanna@eecoh.ca", "Jo"], ["florencia@eecoh.ca", "Florencia"]]) {
    const w = world(base(...own())), s0 = JSON.stringify(w.rows), r = await press(w, email), n = w.runs()[0];
    ok(r.status === 200 && r.body.digests === 2 && w.auth[0] === "Bearer user-session" && w.runs().length === 1 && n.manual === true && n.by === by && n.digests.length === 5 && n.digests.find(d => d.to === "Lucia").noticeIds.join() === "b1", by + " can run it, and everyone's summary is recorded");
    ok(JSON.stringify(w.rows.filter(x => x.col !== "notifyRuns")) === s0 && w.calls.every(c => c.url.startsWith(ENV.SUPABASE_URL + "/rest/v1/docs")) && !w.mails.length && !w.sheets.length && !w.tokens.length, by + ": only the run is saved; no Gmail, Sheets or Google sign-in even with the keys set"); }
  for (const email of ["luciana@eecoh.ca", "someone@example.com", "constructor", ""]) { const w = world(base(...own())), r = await press(w, email); ok(r.status === 403 && !w.calls.length, (email || "an expired session") + " is refused, and the database isn't touched"); }
  { const w = world(base()), a = await press(w, "arron@eecoh.ca", { headers: {} }), b = await press(w, "arron@eecoh.ca", { method: "GET" }); ok(a.status === 403 && b.status === 405 && !w.calls.length && !w.auth.length, "without a session, or not as a POST, it's refused"); }
  for (const v of [undefined, "off", "live"]) { const w = world(base(...own())); w.rows[0].data.newSender = v; const s0 = JSON.stringify(w.rows), r = await press(w, "arron@eecoh.ca"); ok(r.status === 409 && /Practice run/.test(r.body.error) && JSON.stringify(w.rows) === s0 && w.calls.every(c => c.m === "GET"), "newSender " + v + ": refused, nothing written"); }

  const go = (w, iso) => runPracticeSummary(ENV, { fetch: w.fetch, now: new Date(iso), by: "Jo" }), of = (r, p) => r.digests.find(d => d.to === p), WED = "2026-12-23T15:00:00.000Z";
  const rows = () => base(...HELD, note("q1", "Lucia", "comment", "2026-12-22T10:00:00.000Z"), note("q0", "Jo", "comment", "2026-12-20T10:00:00.000Z"), note("q2", "Jo", "comment", "2026-12-22T10:00:00.000Z"));
  const w = world(rows().filter(x => x.id !== "q0")); await w.run(MON8); const s1 = JSON.stringify(w.state()); w.rows.push(note("q0", "Jo", "comment", "2026-12-20T10:00:00.000Z")); await go(w, WED); await go(w, "2026-12-23T15:01:00.000Z");
  const m = w.runs().filter(r => r.manual);
  ok(m.length === 2 && m.every(r => of(r, "Lucia").since === MON8 && of(r, "Lucia").noticeIds.join() === "q1" && of(r, "Jo").since === "2026-12-21" && of(r, "Jo").noticeIds.join() === "q2"), "it counts from the last practice summary, or else the last Monday or Thursday, every time it's pressed");
  ok(JSON.stringify(w.state()) === s1, "meta/notifyPractice doesn't change");
  const plain = world(rows()), both = world(rows()); for (const x of [plain, both]) { await x.run(MON8); if (x === both) { await go(x, WED); await go(x, "2026-12-24T12:59:00.000Z"); } await x.run("2026-12-24T13:00:00.000Z"); }
  ok(JSON.stringify(plain.runs()) === JSON.stringify(both.runs().filter(r => !r.manual)) && JSON.stringify(plain.state()) === JSON.stringify(both.state()), "the scheduled summaries are identical with and without it");
  const p = world(rows()); p.rows[0].data.emails = "paused"; await go(p, WED); ok(of(p.runs()[0], "Lucia").skipped === "paused" && of(p.runs()[0], "Lucia").subject && of(p.runs()[0], "Lucia").noticeIds.join() === "q1", "while paused it's marked paused too");
  const x = world(rows(), { broken: (m, url) => /col=eq\.tasks/.test(url) }), xr = await go(x, WED); ok(!xr.ok && /500/.test(xr.error) && !x.runs().length, "if the database fails it says so and records nothing"); }

/* 13. the schedule */
{ const toml = readFileSync(new URL("../netlify.toml", import.meta.url), "utf8"), save = process.env.SUPABASE_URL; delete process.env.SUPABASE_URL;
  ok(/\[functions\."notify-run"\]\s+schedule = "\*\/15 \* \* \* \*"/.test(toml), "netlify.toml runs it every 15 minutes");
  const log = console.log; console.log = () => {}; const r = await fn(); console.log = log; if (save) process.env.SUPABASE_URL = save; ok(r.status === 500 && /key missing/.test(await r.text()), "without the Supabase key the function says so"); }

console.log(fails ? fails + " failed" : "all passed"); process.exit(fails ? 1 : 0);
