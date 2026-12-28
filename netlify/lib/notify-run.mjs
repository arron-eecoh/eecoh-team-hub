/* The new sender: instant emails, the summary, and hours for the tracker sheets. HANDOFF.md, "New sender".
   meta/sender.newSender: "off" (default) does nothing; "practice" works everything out and only records it; "live" really sends.
   Practice writes to meta/notifyPractice, notifyRuns and time/<Name>/practice and nowhere else, and can only reach our database: see guard().
   Test: node tests/notify-run.test.mjs */
import core from "../../notify-core.js";
import { googleToken } from "./reports-sync.mjs";

/* Live stays off until Arron's setup is done. Turning this on is a small change of its own, with a review. */
export const LIVE_ENABLED = false;

const HUB_URL = "https://eecoh-team-hub.netlify.app";
const TEAM = ["Florencia", "Lucia", "Luciana", "Arron", "Jo"];
const DEFAULT_HOLD = ["IGPCo."]; /* same as index.html: on hold until meta/projects exists */
const KEEP_DAYS = 14, HOUR = 3600000, DAY = 24 * HOUR;
/* a notice can reach the database a little after its own time, so each run looks back and skips what it already handled */
const LOOK_BACK = { practice: HOUR, live: DAY };
const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const msg = e => String((e && e.message) || e).slice(0, 300);
const has = (env, ...k) => k.every(x => env[x]);

/* ---------- pure helpers ---------- */
/* the wall clock in a time zone, right on both sides of a clock change */
export function clock(at, tz) {
  const p = {}; new Intl.DateTimeFormat("en-US", { timeZone: tz, hourCycle: "h23", weekday: "short", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit" }).formatToParts(new Date(at)).forEach(x => { p[x.type] = x.value; });
  return { day: p.year + "-" + p.month + "-" + p.day, weekday: p.weekday, hour: +p.hour };
}
/* "2026-12-01" as D/M/YYYY → "1/12/2026" */
export function fmtDate(iso, format) {
  const [y, m, d] = iso.split("-"), t = { YYYY: y, YY: y.slice(2), MMMM: MONTHS[m - 1], MMM: MONTHS[m - 1].slice(0, 3), MM: m, M: String(+m), DD: d, D: String(+d) };
  return String(format || "D/M/YYYY").replace(/YYYY|YY|MMMM|MMM|MM|M|DD|D/g, k => t[k]);
}
export const toSync = e => !!e && e.synced !== true && !e.running && !e.deleted;
/* columns A to I of the trackers: task, client, work type, one-off or recurring, start, finish, minutes, date, notes */
export const trackerRow = (e, dateFormat) => [e.task || "", e.client || "", e.workType || "", e.recurring || "One-off", e.start, e.finish, Number(e.minutes) || 0, fmtDate(e.date, dateFormat), e.notes || ""];
/* entries → one block per month tab, oldest first */
export function hoursByTab(entries, dateFormat) {
  const tabs = {};
  entries.slice().sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start)).forEach(e => {
    const tab = MONTHS[e.date.slice(5, 7) - 1], t = tabs[tab] = tabs[tab] || { tab, rows: [], entryIds: [] };
    t.rows.push(trackerRow(e, dateFormat)); t.entryIds.push(e.id);
  });
  return Object.values(tabs);
}
const PRACTICE_COL = /^time\/[^/]+\/practice$/;
const practiceMayWrite = r => r.col === "notifyRuns" || (r.col === "meta" && r.id === "notifyPractice") || PRACTICE_COL.test(r.col);
/* in practice every request goes through here: anything but our own table, or a write outside the practice data, stops the run */
function guard(env, f) {
  return async (url, init = {}) => {
    const u = new URL(url), q = u.searchParams, method = init.method || "GET";
    if (!url.startsWith(env.SUPABASE_URL + "/rest/v1/docs")) throw new Error("Practice run: blocked a request to " + u.host);
    if (method === "POST" && ![].concat(JSON.parse(init.body)).every(practiceMayWrite)) throw new Error("Practice run: blocked a write outside the practice data");
    if (method === "DELETE" && !((q.get("col") === "eq.notifyRuns" || /^eq\.time\/[^/]+\/practice$/.test(q.get("col") || "")) && /^lt\./.test(q.get("data->>at") || ""))) throw new Error("Practice run: blocked a delete");
    if (!["GET", "POST", "DELETE"].includes(method)) throw new Error("Practice run: blocked " + method);
    return f(url, init);
  };
}

/* ---------- Supabase ---------- */
function store(env, f) {
  const base = env.SUPABASE_URL + "/rest/v1/docs", auth = { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + env.SUPABASE_SERVICE_ROLE_KEY };
  const check = async (r, what) => { if (!r.ok) throw new Error("Supabase " + what + " " + r.status + ": " + (await r.text()).slice(0, 200)); return r; };
  const db = {
    async list(where) {
      const out = [];
      for (;;) {
        const r = await check(await f(base + "?" + new URLSearchParams(Object.assign({ select: "col,id,data", order: "col,id", limit: "1000", offset: String(out.length) }, where)), { headers: auth }), "read");
        const page = await r.json(); out.push(...page);
        if (page.length < 1000) return out.map(x => Object.assign({}, x.data, { id: x.id }));
      }
    },
    /* one request, so it's saved whole or not at all */
    async save(rows) { if (rows.length) await check(await f(base, { method: "POST", headers: Object.assign({ "content-type": "application/json", prefer: "resolution=merge-duplicates,return=minimal" }, auth), body: JSON.stringify(rows) }), "save"); },
    /* reads the newest copy first and changes only the given fields */
    async patch(col, ids, change) {
      const docs = await db.list({ col: "eq." + col, id: "in.(" + ids.map(i => '"' + i + '"').join(",") + ")" });
      await db.save(docs.map(d => { const id = d.id, data = Object.assign({}, d, change); delete data.id; return { col, id, data }; }));
    },
    async prune(col, before) { await check(await f(base + "?" + new URLSearchParams({ col: "eq." + col, "data->>at": "lt." + before }), { method: "DELETE", headers: Object.assign({ prefer: "return=minimal" }, auth) }), "clean-up"); }
  };
  return db;
}

/* ---------- Google (live only) ---------- */
const b64 = s => Buffer.from(s, "utf8").toString("base64");
const wrap = s => s.replace(/.{76}/g, "$&\r\n");
/* subjects can hold accents and emoji: encoded in short pieces, never cutting a character */
const header = s => { const out = []; let cur = ""; for (const c of String(s).replace(/[\r\n]+/g, " ")) { if (Buffer.byteLength(cur + c) > 42) { out.push(cur); cur = ""; } cur += c; } out.push(cur); return out.map(x => "=?UTF-8?B?" + b64(x) + "?=").join("\r\n "); };
export function mime({ from, to, subject, text, html }) {
  if (/[\r\n]/.test(from + to)) throw new Error("Bad email address");
  const b = "hub_" + Date.now().toString(36) + Math.random().toString(36).slice(2), part = (type, body) => "--" + b + "\r\nContent-Type: " + type + "; charset=UTF-8\r\nContent-Transfer-Encoding: base64\r\n\r\n" + wrap(b64(body)) + "\r\n";
  return "From: EECOH Team Hub <" + from + ">\r\nTo: " + to + "\r\nSubject: " + header(subject) + "\r\nMIME-Version: 1.0\r\nContent-Type: multipart/alternative; boundary=\"" + b + "\"\r\n\r\n" + part("text/plain", text) + part("text/html", html) + "--" + b + "--\r\n";
}
function google(env, f) {
  const sa = JSON.parse(env.GOOGLE_SERVICE_ACCOUNT_JSON), tokens = {};
  const token = (scope, subject) => tokens[scope] = tokens[scope] || googleToken(sa, f, { scope, subject });
  const post = async (what, url, scope, subject, body) => {
    const r = await f(url, { method: "POST", headers: { authorization: "Bearer " + await token(scope, subject), "content-type": "application/json" }, body: JSON.stringify(body) });
    if (!r.ok) { const j = await r.json().catch(() => ({})); throw new Error(what + " " + r.status + ": " + ((j.error && j.error.message) || "").slice(0, 200)); }
  };
  return {
    send: (to, mail) => post("Gmail", "https://gmail.googleapis.com/gmail/v1/users/me/messages/send", "https://www.googleapis.com/auth/gmail.send", env.NOTIFY_SEND_AS, { raw: Buffer.from(mime(Object.assign({ from: env.NOTIFY_SEND_AS, to }, mail))).toString("base64url") }),
    /* RAW: dates stay the text we wrote, and a task that starts with "=" can't become a formula */
    append: (sheetId, tab, rows) => post("Google Sheets", "https://sheets.googleapis.com/v4/spreadsheets/" + encodeURIComponent(sheetId) + "/values/" + encodeURIComponent("'" + tab + "'!A:I") + ":append?valueInputOption=RAW&insertDataOption=INSERT_ROWS", "https://www.googleapis.com/auth/spreadsheets", undefined, { values: rows })
  };
}

/* ---------- one run ---------- */
/* liveEnabled is only passed by the test; the function itself always runs with LIVE_ENABLED */
export async function runNotify(env, { fetch: f = fetch, now = new Date(), liveEnabled = LIVE_ENABLED, log = console.log } = {}) {
  if (!has(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")) return { ok: false, error: "Supabase key missing (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)" };
  let sender;
  try { sender = (await store(env, guard(env, f)).list({ col: "eq.meta", id: "eq.sender" }))[0] || {}; } catch (e) { return { ok: false, error: msg(e) }; }
  const mode = sender.newSender;
  if (mode !== "practice" && mode !== "live") return { ok: true, mode: "off" };
  if (mode === "live" && !(liveEnabled === true && has(env, "GOOGLE_SERVICE_ACCOUNT_JSON", "NOTIFY_SEND_AS"))) { log("live needs Arron's setup"); return { ok: false, mode, error: "live needs Arron's setup" }; }
  try { return await run(env, { f, now, sender, live: mode === "live" }); } catch (e) { return { ok: false, mode, error: msg(e) }; }
}

/* one person's summary since a moment (ISO time) or a day, and the notices in it */
function summaryFor(p, { notices, tasks, since, now, meta, set }) {
  const mine = notices.filter(n => n.to === p && new Date(n.at).getTime() <= now.getTime()), sinceMs = /^\d{4}-\d{2}-\d{2}$/.test(since) ? null : new Date(since).getTime();
  const mail = core.buildDigest({ person: p, notices: mine, tasks, since, now, hubUrl: HUB_URL, tz: set.digestTz, holds: meta.projects && Array.isArray(meta.projects.hold) ? meta.projects.hold : DEFAULT_HOLD, clients: (meta.clients && meta.clients.list) || [], days: set.digestDays });
  const noticeIds = mine.filter(n => !n.read && core.deliveryOf(n) === "digest" && (sinceMs == null ? clock(n.at, set.digestTz).day >= since : new Date(n.at).getTime() > sinceMs)).map(n => n.id);
  return { mail, noticeIds };
}

/* "Run practice summary now" in the Hub: everyone's summary right away, practice mode only. It saves one notifyRuns doc and nothing else,
   so the scheduled summaries (lastDigest, digestDay, digestSince) carry on as if it never ran. */
export async function runPracticeSummary(env, { fetch: f = fetch, now = new Date(), by = "" } = {}) {
  if (!has(env, "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY")) return { ok: false, error: "Supabase key missing (SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)" };
  try {
    const db = store(env, guard(env, f)), meta = {}; (await db.list({ col: "eq.meta", id: "in.(sender,projects,clients,notifyPractice)" })).forEach(d => { meta[d.id] = d; });
    const sender = meta.sender || {}, mode = sender.newSender === "live" ? "live" : sender.newSender === "practice" ? "practice" : "off";
    if (mode !== "practice") return { ok: false, refused: true, mode, error: "This only works while the new sender is on Practice run" };
    const at = now.toISOString(), set = core.digestSettings(sender), paused = core.isPaused(sender), last = (meta.notifyPractice || {}).lastDigest || {}, sinceOf = p => last[p] || core.lastDigestDay(now, sender);
    const oldest = Math.min(...TEAM.map(p => new Date(sinceOf(p)).getTime() - DAY));
    const [notices, tasks] = await Promise.all([db.list({ col: "eq.notify", "data->>at": "gte." + new Date(oldest).toISOString() }), db.list({ col: "eq.tasks" })]);
    const out = { at, mode, manual: true, by, instant: [], digests: [], hours: [], errors: [] };
    for (const p of TEAM) try {
      const since = sinceOf(p), { mail, noticeIds } = summaryFor(p, { notices, tasks, since, now, meta, set });
      out.digests.push(mail.skip ? { to: p, subject: "", counts: mail.counts, skipped: paused ? "paused" : "nothing new" } : { to: p, subject: mail.subject, counts: mail.counts, skipped: paused ? "paused" : "", since, noticeIds });
    } catch (e) { out.errors.push(p + ", summary: " + msg(e)); }
    await db.save([{ col: "notifyRuns", id: "m" + now.getTime().toString(36), data: out }]);
    return { ok: !out.errors.length, mode, paused, digests: out.digests.filter(d => d.subject).length, errors: out.errors };
  } catch (e) { return { ok: false, error: msg(e) }; }
}

async function run(env, { f, now, sender, live }) {
  const mode = live ? "live" : "practice", stateId = live ? "notifyLive" : "notifyPractice", db = store(env, live ? f : guard(env, f)), goog = live ? google(env, f) : null;
  const at = now.toISOString(), ms = now.getTime(), runId = "r" + ms.toString(36), errors = [];
  const meta = {}; (await db.list({ col: "eq.meta", id: "in.(trackers,projects,clients," + stateId + ")" })).forEach(d => { meta[d.id] = d; });
  const people = {}; (await db.list({ col: "eq.people" })).forEach(p => { people[p.id] = p; });
  const prev = meta[stateId] || {}, state = Object.assign({}, prev, { lastDigest: Object.assign({}, prev.lastDigest), digestDay: Object.assign({}, prev.digestDay), digestSince: Object.assign({}, prev.digestSince) }); delete state.id;
  const out = { at, mode, instant: [], digests: [], hours: [] }, extra = []; /* extra: private rows, saved with the run */
  const step = async (what, fn) => { try { return await fn(); } catch (e) { errors.push(what + ": " + msg(e)); return null; } };
  const address = p => (people[p] && people[p].email) || "";
  const needAddress = p => { if (address(p)) return; if (live) throw new Error("no email address in People"); const t = p + ": no email address in People, so a live run couldn't send this"; if (!errors.includes(t)) errors.push(t); };
  const saveState = () => db.save([{ col: "meta", id: stateId, data: state }]);

  /* what's due now */
  const set = core.digestSettings(sender), local = clock(now, set.digestTz), paused = core.isPaused(sender);
  const due = set.digestDays.includes(local.weekday) && local.hour === set.digestHour ? TEAM.filter(p => state.digestDay[p] !== local.day) : [];
  /* no summary yet: count from the summary day before, or from the start of a pause that's still on */
  const pausedDay = paused && sender.emailsAt ? clock(sender.emailsAt, set.digestTz).day : "", lastDay = core.lastDigestDay(now, sender), first = pausedDay && pausedDay < lastDay ? pausedDay : lastDay;
  const sinceOf = p => state.lastDigest[p] || state.digestSince[p] || first;
  /* never older than the moment it was switched on, so an old backlog can't go out */
  const from = Math.max(new Date(sender.newSenderAt || 0).getTime() || 0, state.lastInstantAt ? new Date(live ? at : state.lastInstantAt).getTime() - LOOK_BACK[mode] : ms - 15 * 60000);
  const oldest = Math.min(from, ...due.map(p => new Date(sinceOf(p)).getTime() - DAY));
  const notices = await step("Notices", () => db.list({ col: "eq.notify", "data->>at": "gte." + new Date(oldest).toISOString() }));

  /* right away */
  const seen = new Set(state.recentIds || []);
  const fresh = (notices || []).filter(n => TEAM.includes(n.to) && (n.delivery || core.deliveryOf(n)) === "instant" && core.shouldSend(Object.assign({}, n, { delivery: undefined }), sender) && new Date(n.at).getTime() >= from && !seen.has(n.id) && !(live && n.emailed === true)).sort((a, b) => new Date(a.at) - new Date(b.at));
  const tasks = notices && (due.length || fresh.length) ? await step("Tasks", () => db.list({ col: "eq.tasks" })) : [];
  if (!(notices && tasks)) state.lastInstantAt = state.lastInstantAt || new Date(from + LOOK_BACK.practice).toISOString(); /* first run and it failed: the next one starts from the same moment */
  else {
    for (const p of TEAM) for (const n of fresh.filter(x => x.to === p)) await step(p + ", instant email", async () => {
      const mail = core.buildInstant(n, n.taskId ? tasks.find(t => t.id === n.taskId) : null, HUB_URL, { tz: set.digestTz });
      needAddress(p);
      if (live) await goog.send(address(p), mail);
      seen.add(n.id); out.instant.push({ to: p, subject: mail.subject, noticeIds: [n.id], type: n.type, urgent: !!n.urgent });
      if (live) await markTwice(db, "notify", [n.id], { emailed: true, emailedAt: at });
    });
    state.lastInstantAt = at;
    state.recentIds = [...new Set([...(state.recentIds || []).filter(id => { const n = notices.find(x => x.id === id); return n && new Date(n.at).getTime() >= ms - LOOK_BACK[mode]; }), ...fresh.filter(n => seen.has(n.id)).map(n => n.id)])];

    /* summary */
    for (const p of due) await step(p + ", summary", async () => {
      const since = sinceOf(p), skip = (why, extra) => { out.digests.push(Object.assign({ to: p, subject: "", counts: {}, skipped: why }, extra)); state.digestDay[p] = local.day; if (!state.lastDigest[p]) state.digestSince[p] = since; };
      if (paused && live) return skip("paused");
      const { mail, noticeIds } = summaryFor(p, { notices, tasks, since, now, meta, set });
      /* practice shows what the pause holds back; it still counts as not sent, so the next summary has it all */
      if (paused) return skip("paused", mail.skip ? { counts: mail.counts } : { subject: mail.subject, counts: mail.counts, since, noticeIds });
      if (mail.skip) return skip("nothing new", { counts: mail.counts });
      needAddress(p);
      if (live) {
        /* noted before sending, so a problem while saving can't send it again 15 minutes later */
        state.digestDay[p] = local.day; await saveState();
        try { await goog.send(address(p), mail); } catch (e) { delete state.digestDay[p]; await saveState(); throw e; }
      }
      state.digestDay[p] = local.day; state.lastDigest[p] = at; delete state.digestSince[p];
      out.digests.push({ to: p, subject: mail.subject, counts: mail.counts, skipped: "", since, noticeIds });
      if (live && noticeIds.length) await markTwice(db, "notify", noticeIds, { emailed: true, emailedAt: at });
    });
  }

  /* hours */
  const trackers = meta.trackers || {};
  for (const p of TEAM) await step(p + ", hours", async () => {
    const col = "time/" + p + "/entries", pcol = "time/" + p + "/practice";
    /* rows that reached the sheet but couldn't be marked last time: mark them, never add them again */
    const stuck = (live && state.unmarked && state.unmarked[p]) || [];
    if (stuck.length) { await db.patch(col, stuck, { synced: true, syncedAt: at }); delete state.unmarked[p]; }
    const open = (await db.list({ col: "eq." + col, or: "(data->>synced.is.null,data->>synced.neq.true)" })).filter(e => toSync(e) && !stuck.includes(e.id));
    /* nothing gets marked as synced in practice, so what was already recorded is kept here */
    const done = live ? [] : ((await db.list({ col: "eq." + pcol, id: "eq.done" }))[0] || {}).entryIds || [];
    const todo = open.filter(e => !done.includes(e.id)); if (!todo.length) return;
    const good = todo.filter(e => /^\d{4}-\d{2}-\d{2}$/.test(e.date || "") && e.start && e.finish);
    if (good.length < todo.length) errors.push(p + ", hours: " + (todo.length - good.length) + " without a date, start or finish time, left out");
    const t = trackers[p] || {}; if (good.length && !t.sheetId) throw new Error("no tracker sheet in meta/trackers (" + good.length + " waiting)");
    const tabs = hoursByTab(good, t.dateFormat); if (!tabs.length) return;
    if (live) for (const x of tabs) {
      await goog.append(t.sheetId, x.tab, x.rows);
      out.hours.push({ person: p, tab: x.tab, rows: x.rows.length });
      try { await markTwice(db, col, x.entryIds, { synced: true, syncedAt: at }); } catch (e) { state.unmarked = Object.assign({}, state.unmarked, { [p]: ((state.unmarked || {})[p] || []).concat(x.entryIds) }); throw e; }
    } else {
      /* only that person and Arron may read their hours, and the database enforces it for time/<Name>/…: the shared run gets the count, the rows stay there */
      tabs.forEach(x => out.hours.push({ person: p, tab: x.tab, rows: x.rows.length }));
      const openIds = open.map(e => e.id);
      extra.push({ col: pcol, id: runId, data: { at, hours: tabs } }, { col: pcol, id: "done", data: { entryIds: done.filter(id => openIds.includes(id)).concat(tabs.flatMap(x => x.entryIds)) } });
    }
  });

  /* clean-up, then save everything together */
  const before = new Date(ms - KEEP_DAYS * DAY).toISOString();
  await step("Clean-up", async () => { await db.prune("notifyRuns", before); if (!live) for (const p of TEAM) await db.prune("time/" + p + "/practice", before); });
  state.lastRunAt = at;
  const text = errors.join("\n"), old = prev.lastError || {};
  if (errors.length) state.lastError = { at, text };
  /* the same problem every 15 minutes is one line, not 96 a day */
  const news = out.instant.length || out.digests.length || out.hours.length || (errors.length && old.text !== text);
  await db.save((news ? [{ col: "notifyRuns", id: runId, data: Object.assign(out, { errors }) }] : []).concat(extra, [{ col: "meta", id: stateId, data: state }]));
  if (live) await db.patch("meta", ["sender"], { lastRun: at, lastDigest: Object.assign({}, sender.lastDigest, state.lastDigest) });
  return { ok: !errors.length, mode, instant: out.instant.length, digests: out.digests.filter(d => !d.skipped).length, hours: out.hours.reduce((n, h) => n + h.rows, 0), errors };
}
/* after something really went out: one more try before giving up on the mark */
async function markTwice(db, col, ids, change) { try { await db.patch(col, ids, change); } catch (e) { await db.patch(col, ids, change); } }
