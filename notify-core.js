/* Team Hub notification rules, shared by index.html (<script src="/notify-core.js">, window.NotifyCore)
   and later by the Netlify sender (import core from "../../notify-core.js").
   Pure functions only: no page, no network, nothing is sent from here. Test: node tests/notify-core.test.mjs */
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api; else root.NotifyCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ---------- rules ---------- */
  const INSTANT = ["nudge", "flag"]; /* plus anything urgent; they go out even while emails are paused */
  const DIGEST = ["comment", "mention", "dm", "update", "decision", "assign"];

  /* "instant" | "digest" | "hub". Approvals and Hub feedback stay in the Hub, and so does any type we don't know, so it can never email anyone by surprise. */
  function deliveryOf(n) {
    if (!n) return "hub";
    if (n.urgent) return "instant";
    if (n.hubOnly) return "hub";
    return INSTANT.includes(n.type) ? "instant" : DIGEST.includes(n.type) ? "digest" : "hub";
  }
  const isPaused = meta => !!(meta && meta.emails === "paused");
  /* may this notice leave by email (right away or inside a summary) with the current meta/sender? */
  function shouldSend(n, senderMeta) {
    const d = deliveryOf(n);
    return d === "instant" || (d === "digest" && !isPaused(senderMeta));
  }

  /* ---------- summary settings (meta/sender) ---------- */
  const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
  const LONG = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
  const DEFAULTS = { digestDays: ["Mon", "Thu"], digestHour: 8, digestTz: "America/Toronto" };
  const tzOk = tz => { try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); return !!tz && typeof tz === "string"; } catch (e) { return false; } };
  /* the saved settings with defaults for anything missing or unusable */
  function digestSettings(meta) {
    const m = meta || {}, days = Array.isArray(m.digestDays) ? WEEK.filter(d => m.digestDays.includes(d)) : [];
    return {
      digestDays: days.length ? days : DEFAULTS.digestDays.slice(),
      digestHour: Number.isInteger(m.digestHour) && m.digestHour >= 0 && m.digestHour <= 23 ? m.digestHour : DEFAULTS.digestHour,
      digestTz: tzOk(m.digestTz) ? m.digestTz : DEFAULTS.digestTz,
      lastDigest: m.lastDigest && typeof m.lastDigest === "object" ? m.lastDigest : {}
    };
  }

  /* ---------- dates: days are "YYYY-MM-DD" strings in the summary's time zone ---------- */
  function dayIn(at, tz) {
    const p = {}; new Intl.DateTimeFormat("en-US", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit" }).formatToParts(new Date(at)).forEach(x => { p[x.type] = x.value; });
    return p.year + "-" + p.month + "-" + p.day;
  }
  const utc = day => { const a = day.split("-").map(Number); return new Date(Date.UTC(a[0], a[1] - 1, a[2])); };
  const addDays = (day, n) => { const d = utc(day); d.setUTCDate(d.getUTCDate() + n); return d.toISOString().slice(0, 10); };
  const fmtDay = day => { const d = utc(day); return WEEK[d.getUTCDay()] + " " + MONTHS[d.getUTCMonth()] + " " + d.getUTCDate(); };
  const shortDay = day => fmtDay(day).slice(4); /* "Dec 21" */
  const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);
  function fmtAt(at, tz) {
    if (!at || isNaN(new Date(at))) return "";
    const p = {}; new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(at)).forEach(x => { p[x.type] = x.value; });
    return fmtDay(dayIn(at, tz)) + ", " + p.hour + ":" + p.minute + " " + p.dayPeriod.toLowerCase();
  }
  /* the most recent summary day before today, e.g. the last Monday or Thursday. edition: the day being previewed, whose own weekday is passed over */
  function lastDigestDay(now, meta, edition) {
    const s = digestSettings(meta), days = s.digestDays.length > 1 ? s.digestDays.filter(x => x !== edition) : s.digestDays; let d = dayIn(now, s.digestTz);
    do d = addDays(d, -1); while (!days.includes(WEEK[utc(d).getUTCDay()]));
    return d;
  }
  /* the weekday of the next summary, today included */
  function nextEdition(now, meta) {
    const s = digestSettings(meta); let d = dayIn(now, s.digestTz);
    while (!s.digestDays.includes(WEEK[utc(d).getUTCDay()])) d = addDays(d, 1);
    return WEEK[utc(d).getUTCDay()];
  }

  /* ---------- text ---------- */
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const oneLine = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const clip = (s, n) => { const a = Array.from(oneLine(s)); return a.length > n ? a.slice(0, n - 1).join("").trim() + "…" : a.join(""); };
  const clip2 = (s, n) => { const c = Array.from(s); return c.length > n ? c.slice(0, n - 1).join("") + "…" : s; }; /* keeps the spaces at the ends */
  const many = (n, one, more) => n + " " + (n === 1 ? one : more);
  /* links the Hub opens: #task=<id>, #chat=<person>, #feedback (the form) and a tab, such as #messages */
  const link = (hubUrl, tab) => String(hubUrl || "").replace(/\/+$/, "") + "/" + (tab ? "#" + tab : "");
  const taskLink = (hubUrl, id) => link(hubUrl, "task=" + encodeURIComponent(id)), chatLink = (hubUrl, p) => link(hubUrl, "chat=" + encodeURIComponent(p));

  /* ---------- instant email layout: tables and inline styles only, for Gmail and Outlook ---------- */
  const C = { bg: "#EEF1EE", card: "#FFFFFF", soft: "#F6F8F6", ink: "#16211C", muted: "#5E6B64", line: "#D9E0DB", accent: "#0F5C4C", bad: "#B0392A", badSoft: "#F7DEDA" };
  const FONT = "font-family:'Segoe UI',Helvetica,Arial,sans-serif;";
  const TABLE = '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0" style="border-collapse:collapse;';
  const WRAP = "word-break:break-word;overflow-wrap:anywhere;";
  function shell(title, preheader, rows, hubUrl) {
    return '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>' + esc(title) + "</title></head>" +
      '<body style="margin:0;padding:0;background-color:' + C.bg + ';">' +
      '<div style="display:none;max-height:0;overflow:hidden;">' + esc(preheader) + "</div>" +
      TABLE + "background-color:" + C.bg + ';"><tr><td align="center" style="padding:16px 8px;">' +
      '<!--[if mso]><table role="presentation" width="600" cellpadding="0" cellspacing="0" border="0"><tr><td><![endif]-->' +
      TABLE + "max-width:600px;background-color:" + C.card + ";border:1px solid " + C.line + ';">' +
      '<tr><td style="' + FONT + "background-color:" + C.accent + ';color:#FFFFFF;padding:16px 20px;font-size:14px;line-height:20px;font-weight:bold;">EECOH Team Hub</td></tr>' +
      rows +
      '<tr><td align="center" style="padding:24px 20px;"><table role="presentation" cellpadding="0" cellspacing="0" border="0"><tr><td align="center" bgcolor="' + C.accent + '" style="background-color:' + C.accent + ';border-radius:8px;">' +
      '<a href="' + esc(link(hubUrl)) + '" target="_blank" style="' + FONT + "display:inline-block;padding:14px 28px;font-size:16px;line-height:20px;font-weight:bold;color:#FFFFFF;text-decoration:none;border:1px solid " + C.accent + ';border-radius:8px;">Open the Team Hub</a></td></tr></table></td></tr>' +
      '<tr><td style="' + FONT + "border-top:1px solid " + C.line + ";background-color:" + C.soft + ";padding:12px 20px;font-size:12px;line-height:18px;color:" + C.muted + ';">Sent from the EECOH Team Hub.</td></tr>' +
      "</table><!--[if mso]></td></tr></table><![endif]--></td></tr></table></body></html>";
  }
  /* ---------- the summary: design model in docs/summary-email-mockup.html ---------- */
  const MAX_ITEMS = 6;
  const asList = x => Array.isArray(x) ? x : Object.values(x || {});
  const nick = p => p === "Florencia" ? "Flor" : oneLine(p || "Team Hub");
  const SERIF = "font-family:Fraunces,Georgia,serif;", NUM = ["No", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten"];
  const word = n => NUM[n] || String(n), low = s => s.charAt(0).toLowerCase() + s.slice(1), upFirst = s => s.charAt(0).toUpperCase() + s.slice(1);
  /* a link that looks like the text around it; one per text line, because Outlook can't link a whole card */
  const a = (url, color, html) => '<a href="' + esc(url) + '" target="_blank" style="color:' + color + ';text-decoration:none;">' + html + "</a>";
  function ago(at, now) {
    const m = Math.max(0, Math.round((now - new Date(at)) / 60000));
    return m < 60 ? Math.max(1, m) + " min ago" : m < 1440 ? Math.round(m / 60) + " h ago" : many(Math.round(m / 1440), "day", "days") + " ago";
  }
  /* what a comment notice says: `Lucia commented on "Task" (you follow it): text`, or `Lucia approved "Request": text` */
  function readComment(n, task) {
    const s = String(n.text || ""), name = task && task.item ? '"' + task.item + '"' : "", i = name ? s.indexOf(name) : -1;
    const m = i >= 0 ? /^( \(you follow it\))?: ([\s\S]*)$/.exec(s.slice(i + name.length)) : null, r = m ? [0, s.slice(0, i), task.item, m[1], m[2]] : /^([^"]*)"([\s\S]*?)"( \(you follow it\))?: ([\s\S]*)$/.exec(s);
    if (!r) return { title: task && task.item ? task.item : "Comment", follow: false, said: s };
    const verb = r[1].replace(/^\S+ /, "").trim();
    return { title: (verb === "commented on" ? "" : upFirst(verb) + " ") + r[2], follow: !!r[3], said: r[4] };
  }
  /* what a mention says: `Lucia on "Task": text`, `Lucia in team chat: text` or `Lucia in a one-on-one chat: text` */
  function readMention(n, task) {
    const s = String(n.text || ""), m = / in (team chat|a one-on-one chat): ([\s\S]*)$/.exec(s), at = m ? s.slice(0, m.index) : "";
    if (m && !/\s/.test(at)) return { chat: m[1] === "team chat" ? "team" : "dm", said: m[2] };
    return Object.assign({ chat: "" }, readComment(Object.assign({}, n, { text: s.replace(/^(\S+) on "/, '$1 commented on "') }), task));
  }
  const PILL = { APPROVED: ["#5CC2A6", "#0B1713"], DECLINED: ["#E07A5F", "#1E0D07"], "CHANGES ASKED": ["#E8C27A", "#1F1606"], MOVED: ["#2A3D35", "#C9DDD4"], "YOURS NOW": ["#E8C27A", "#1F1606"], UPDATED: ["#2A3D35", "#C9DDD4"] };
  /* a change notice as { pill, before, name, after }; name is shown in bold */
  function readChange(n, person) {
    const s = oneLine(n.text), who = nick(n.from);
    if (n.type === "decision") {
      const d = s.startsWith("Approved and applied: ") ? ["APPROVED", "approved ", 22] : s.startsWith("Declined: ") ? ["DECLINED", "declined ", 10] : s.startsWith(n.from + " asked for changes: ") ? ["CHANGES ASKED", "asked for changes on ", (n.from + " asked for changes: ").length] : null;
      if (!d) return { pill: "UPDATED", before: s, name: "", after: "" };
      const rest = s.slice(d[2]), i = rest.lastIndexOf(" (" + n.from + ": "), said = i > 0 && rest.endsWith(")");
      return { pill: d[0], before: who + " " + d[1], name: said ? rest.slice(0, i) : rest, after: said ? ': "' + rest.slice(i + n.from.length + 4, -1) + '"' : "" };
    }
    const m = /^([^"]*)"(.*)"([^"]*)$/.exec(s); if (!m) return { pill: "UPDATED", before: s, name: "", after: "" };
    if (n.type === "assign") return { pill: "YOURS NOW", before: who + " gave you ", name: m[2], after: m[3] };
    if (/ reassigned $/.test(m[1]) && m[3].endsWith(" to " + person)) return { pill: "YOURS NOW", before: who + " gave you ", name: m[2], after: "" };
    return { pill: / moved $/.test(m[1]) ? "MOVED" : "UPDATED", before: m[1].startsWith(n.from + " ") ? who + m[1].slice(n.from.length) : m[1], name: m[2], after: m[3].replace(/^ to (.+) to (.+)$/, " to $1 – $2") };
  }

  /* One person's summary. since: when the last one went out, an ISO time or "YYYY-MM-DD" (the start of that day).
     Optional: tz (default Toronto); holds, the project ids on hold (meta/projects.hold); clients, the project list
     (meta/clients.list, for names); days, the summary days for the last line; edition, "Mon".."Sun", to preview another
     day's title. A task with subtasks is left out and its subtasks count instead, as on the Hub's Today tab. */
  function buildDigest(o) {
    const tz = tzOk(o.tz) ? o.tz : DEFAULTS.digestTz, now = o.now == null ? new Date() : new Date(o.now), today = dayIn(now, tz), person = o.person, holds = o.holds || [], hub = o.hubUrl;
    const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(o.since || ""), sinceMs = o.since && !dayOnly ? new Date(o.since).getTime() : NaN, sinceDay = dayOnly ? o.since : isNaN(sinceMs) ? "" : dayIn(sinceMs, tz);
    const fresh = n => { const at = new Date(n.at).getTime(); if (isNaN(at)) return false; return dayOnly ? dayIn(at, tz) >= o.since : isNaN(sinceMs) || at > sinceMs; };
    const found = asList(o.notices).filter(n => n && n.to === person && !n.read && deliveryOf(n) === "digest" && fresh(n)).sort((x, y) => new Date(y.at) - new Date(x.at));
    /* a one-on-one message that also tags the person makes two notices: the chat one counts, read or not */
    const chats = new Set(asList(o.notices).filter(n => n && n.to === person && n.type === "dm").map(n => n.from + ": " + String(n.text || "").replace(/^URGENT: /, "").slice(String(n.from).length + 2)));
    const mine = found.filter(n => { if (n.type !== "mention") return true; const m = readMention(n); return m.chat !== "dm" || !chats.has(n.from + ": " + m.said); });
    const all = asList(o.tasks).filter(Boolean), byId = {}, parents = new Set(); all.forEach(t => { byId[t.id] = t; if (t.parent) parents.add(t.parent); });
    const open = all.filter(t => t.owner === person && t.end && t.status !== "Done" && t.status !== "On hold" && !holds.includes(t.client) && !parents.has(t.id)).sort((x, y) => x.end < y.end ? -1 : x.end > y.end ? 1 : 0);
    const until = addDays(today, 7), late = open.filter(t => t.end < today), due = open.filter(t => t.end >= today && t.end < until);
    const talk = mine.filter(n => ["comment", "mention", "dm"].includes(n.type)), changes = mine.filter(n => ["update", "decision", "assign"].includes(n.type)), of = k => mine.filter(n => n.type === k).length;
    const counts = { late: late.length, due: due.length, comments: of("comment"), mentions: of("mention"), chat: of("dm"), updates: of("update"), decisions: of("decision"), assigned: of("assign") };
    if (!late.length && !due.length && !mine.length) return { skip: true, subject: "", html: "", text: "", counts };

    /* words */
    const ed = WEEK.includes(o.edition) ? WEEK.indexOf(o.edition) : utc(today).getUTCDay(), dayName = LONG[ed], name = nick(person), next = "before next " + LONG[utc(until).getUTCDay()];
    const title = (dayName === "Monday" ? "Your week ahead, " : dayName === "Thursday" ? "Before the weekend, " : "Your week, ") + name;
    const L = late.length, D = due.length, isAre = n => n === 1 ? "is" : "are", tasksAre = n => word(n) + " " + (n === 1 ? "task is" : "tasks are");
    const talkTxt = [counts.comments && low(word(counts.comments)) + (counts.comments === 1 ? " comment" : " comments"), counts.mentions && low(word(counts.mentions)) + (counts.mentions === 1 ? " mention" : " mentions"), counts.chat && low(word(counts.chat)) + (counts.chat === 1 ? " unread message" : " unread messages"), changes.length && low(word(changes.length)) + (changes.length === 1 ? " change" : " changes")].filter(Boolean);
    const lede = L && D ? tasksAre(L) + " late and " + low(word(D)) + " " + isAre(D) + " due " + next + ". Start with the late " + (L === 1 ? "one." : "ones.")
      : L ? tasksAre(L) + " late. Start with " + (L === 1 ? "that one." : "those.")
      : D ? "Nothing is late. " + tasksAre(D) + " due " + next + "."
      : "Nothing is late or due this week. You have " + (talkTxt.length > 1 ? talkTxt.slice(0, -1).join(", ") + " and " : "") + talkTxt[talkTxt.length - 1] + " to catch up on.";
    const note = "This summary only shows what changed or stayed unread " + (sinceDay ? "since the last one (" + LONG[utc(sinceDay).getUTCDay()] + ", " + shortDay(sinceDay) + ")" : "recently") + ". Check the Hub too, in case something didn't make it in here.";
    const lead = L || D ? [L && L + " late", D && D + " due"] : talk.length ? [counts.comments && many(counts.comments, "comment", "comments"), counts.mentions && many(counts.mentions, "mention", "mentions"), counts.chat && many(counts.chat, "message", "messages")] : [many(changes.length, "change", "changes")];
    const subject = lead.filter(Boolean).join(", ") + " · Your " + dayName + " summary";
    const plateSub = L && D ? "Late first, then what's due " + next + "." : L ? "What's already late." : "What's due " + next + ".";
    const kinds = [counts.comments && "comments from the team on your tasks", counts.mentions && "messages that mention you", counts.chat && "chat you haven't read"].filter(Boolean);
    const talkSub = upFirst(kinds.length > 1 ? kinds.slice(0, -1).join(", ") + ", and " + kinds[kinds.length - 1] : kinds[0] || "") + ".";
    const changeSub = "Decisions and changes to your tasks" + (sinceDay ? " since " + (daysBetween(sinceDay, today) < 7 ? LONG[utc(sinceDay).getUTCDay()] : shortDay(sinceDay)) : "") + ".";
    const days = (o.days && o.days.length ? o.days : DEFAULTS.digestDays).map(d => LONG[WEEK.indexOf(d)] + "s"), foot = (days.length > 1 ? days.slice(0, -1).join(", ") + " and " : "") + days[days.length - 1] + " · nothing new, no email";
    const more = list => list.length > MAX_ITEMS ? "and " + (list.length - MAX_ITEMS) + " more in the Hub" : "";

    /* items */
    const project = id => { const c = asList(o.clients).find(x => x && x.id === id); return c ? c.name : ""; };
    const about = t => { const dep = t.dep && byId[t.dep]; return [oneLine(t.group) || project(t.client), +t.hrs > 0 ? +t.hrs + " h planned" : "", t.status === "Waiting on Arron" ? "waiting on Arron" : dep && dep.status !== "Done" ? 'waiting on "' + clip(dep.item, 80) + '"' : ""].filter(Boolean).join(" · "); };
    const lates = late.slice(0, MAX_ITEMS).map(t => ({ top: "Late · was due " + fmtDay(t.end), name: clip(t.item || "Untitled task", 160), sub: about(t), url: taskLink(hub, t.id) }));
    const dues = due.slice(0, MAX_ITEMS).map(t => ({ day: t.end === today ? "Today" : WEEK[utc(t.end).getUTCDay()] + " " + utc(t.end).getUTCDate(), name: clip(t.item || "Untitled task", 160), url: taskLink(hub, t.id) }));
    const said = talk.slice(0, MAX_ITEMS).map(n => {
      const from = nick(n.from);
      if (n.type === "dm") { const p = n.from + ": ", s = String(n.text || ""); return { from, sub: "Chat · " + ago(n.at, now), color: "#E8C27A", said: clip(s.startsWith(p) ? s.slice(p.length) : s, 200), url: chatLink(hub, n.from) }; }
      const c = n.type === "mention" ? readMention(n, byId[n.taskId]) : readComment(n, byId[n.taskId]);
      if (c.chat) return { from, sub: (c.chat === "team" ? "Team chat · " : "Chat · ") + ago(n.at, now), color: "#E8C27A", said: clip(c.said, 200), url: c.chat === "team" ? link(hub, "messages") : chatLink(hub, n.from) };
      return { from, sub: clip(c.title, 100) + (c.follow ? " (you follow it)" : ""), color: c.follow ? "#A9C9BC" : "#5CC2A6", said: clip(c.said, 200), url: n.taskId ? taskLink(hub, n.taskId) : link(hub, n.type === "mention" ? "messages" : "approvals") };
    });
    const changed = changes.slice(0, MAX_ITEMS).map(n => { const c = readChange(n, person); return { pill: c.pill, before: clip2(c.before, 200), name: clip2(c.name, 200), after: clip2(c.after, 200), url: n.taskId ? taskLink(hub, n.taskId) : link(hub, "approvals") }; });

    /* html: cards are table cells, so the ones in a row are always the same height */
    const grid = (cells, first) => '<tr><td class="pad' + (first ? "" : " next") + '" style="padding:12px 20px 0;"><table role="presentation" class="sp" width="100%" cellpadding="0" cellspacing="0" style="border-collapse:separate;border-spacing:12px 0;"><tr>' + cells.join("") + "</tr></table></td></tr>";
    const heading = (t, sub, top) => '<tr><td class="pad" style="padding:' + top + 'px 32px 6px;"><div style="' + SERIF + 'font-size:28px;line-height:34px;font-weight:800;color:#FFFFFF;">' + t + '</div><div style="font-size:15px;color:#B7C6BE;margin-top:4px;">' + esc(sub) + "</div></td></tr>";
    const tiles = [[L, "late", "#E07A5F", "#F2B8A8"], [D, "due this week", "#E8C27A", "#E8C27A"], [talk.length, "comments & chat", "#5CC2A6", "#8FD9C4"], [changes.length, changes.length === 1 ? "change" : "changes", "#A9C9BC", "#C9DDD4"]].filter(x => x[0]);
    const tile = x => '<td class="col" width="' + Math.floor(100 / tiles.length) + '%" valign="top" style="background:#16251F;border-radius:14px;padding:16px;border-top:4px solid ' + x[2] + ';"><div style="' + SERIF + 'font-size:34px;font-weight:800;color:#FFFFFF;line-height:36px;">' + x[0] + '</div><div style="font-size:13px;color:' + x[3] + ';font-weight:700;">' + esc(x[1]) + "</div></td>";
    const plateW = L && D ? "50%" : "100%", hubMore = (list, url, color, style) => more(list) ? '<div style="font-size:14px;' + style + '">' + a(url, color, "<b>" + more(list) + "</b>") + "</div>" : "";
    const lateCard = '<td class="col" width="' + plateW + '" valign="top" style="background:#E07A5F;border-radius:16px;padding:20px;">' + lates.map((t, i) => '<div' + (i ? ' style="margin-top:16px;"' : "") + '><div style="font-size:12px;font-weight:700;color:#4A1E12;letter-spacing:1px;text-transform:uppercase;">' + esc(t.top) + '</div><div style="' + SERIF + 'font-size:21px;line-height:26px;font-weight:800;color:#1E0D07;margin-top:6px;">' + a(t.url, "#1E0D07", esc(t.name)) + "</div>" + (t.sub ? '<div style="font-size:14px;color:#3A160C;margin-top:6px;">' + a(t.url, "#3A160C", esc(t.sub)) + "</div>" : "") + "</div>").join("") + hubMore(late, link(hub, "today"), "#1E0D07", "margin-top:16px;") + "</td>";
    const dueCard = '<td class="col" width="' + plateW + '" valign="top" style="background:#E8C27A;border-radius:16px;padding:20px;"><div><div style="font-size:12px;font-weight:700;color:#4A3610;letter-spacing:1px;text-transform:uppercase;">Due this week</div><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="margin-top:6px;">' + dues.map(t => '<tr><td style="padding:4px 0;font-size:15px;color:#1F1606;">' + a(t.url, "#1F1606", "<b>" + esc(t.day) + "</b> &nbsp;" + esc(t.name)) + "</td></tr>").join("") + "</table>" + hubMore(due, link(hub, "today"), "#1F1606", "margin-top:6px;") + "</div></td>";
    const saidW = said.length < 3 ? Math.floor(100 / said.length) : 33;
    const card = c => '<td class="col" width="' + saidW + '%" valign="top" style="background:#16251F;border-radius:16px;padding:18px;border-top:5px solid ' + c.color + ';"><div><div style="' + SERIF + 'font-size:18px;font-weight:800;color:#FFFFFF;">' + a(c.url, "#FFFFFF", esc(c.from)) + '</div><div style="font-size:13px;font-weight:700;color:' + c.color + ';margin-top:2px;">' + a(c.url, c.color, esc(c.sub)) + '</div><div style="font-size:14px;line-height:21px;color:#C9D6CF;margin-top:8px;">' + a(c.url, "#C9D6CF", "&quot;" + esc(c.said) + "&quot;") + "</div></div></td>";
    let cards = ""; for (let i = 0; i < said.length; i += 3) { const r = said.slice(i, i + 3).map(card); while (i && r.length < 3) r.push('<td class="gap" width="33%"></td>'); cards += grid(r, !i); }
    const change = (c, last) => '<tr><td style="padding:16px 18px;' + (last ? "" : "border-bottom:1px solid #22352D;") + '"><span style="display:inline-block;background:' + PILL[c.pill][0] + ";color:" + PILL[c.pill][1] + ';font-size:11px;font-weight:800;padding:4px 10px;border-radius:99px;margin-right:10px;">' + c.pill + '</span><span style="font-size:15px;color:#E7EEEA;">' + a(c.url, "#E7EEEA", esc(c.before) + (c.name ? "<b>" + esc(c.name) + "</b>" : "") + esc(c.after)) + "</span></td></tr>";
    const html = '<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>' + esc(subject) + "</title>" +
      '<!--[if !mso]><!--><link href="https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9..144,700;9..144,800&amp;family=Inter:wght@400;600;700&amp;display=swap" rel="stylesheet"><!--<![endif]-->' +
      "<style>@media (max-width: 620px) { .col { display: block !important; width: 100% !important; box-sizing: border-box; margin-top: 12px !important; } .gap { display: none !important; } .sp { border-spacing: 0 !important; } .h1 { font-size: 30px !important; line-height: 36px !important; } .pad { padding-left: 20px !important; padding-right: 20px !important; } .next { padding-top: 0 !important; } }</style></head>" +
      '<body style="margin:0;padding:0;background:#0B1713;"><div style="display:none;max-height:0;overflow:hidden;">' + esc(lede) + "</div>" +
      '<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#0B1713;"><tr><td align="center" style="padding:0;"><table role="presentation" width="640" cellpadding="0" cellspacing="0" style="width:100%;max-width:640px;font-family:Inter,Segoe UI,Helvetica,Arial,sans-serif;color:#E7EEEA;word-break:break-word;overflow-wrap:anywhere;">' +
      '<tr><td class="pad" style="padding:40px 32px 8px;"><div style="font-size:12px;letter-spacing:2px;text-transform:uppercase;color:#5CC2A6;font-weight:700;">EECOH Team Hub · ' + dayName + ' summary</div><div class="h1" style="font-family:Fraunces,Georgia,\'Times New Roman\',serif;font-size:40px;line-height:46px;font-weight:800;color:#FFFFFF;margin-top:10px;">' + esc(title) + '</div><div style="font-size:16px;line-height:24px;color:#B7C6BE;margin-top:8px;">' + esc(lede) + '</div><div style="font-size:13px;line-height:20px;color:#8FD9C4;margin-top:14px;background:#12221C;border-radius:10px;padding:10px 14px;">' + esc(note) + "</div></td></tr>" +
      grid(tiles.map(tile), true).replace("padding:12px 20px 0;", "padding:22px 20px 8px;") +
      (L || D ? heading("On your plate", plateSub, 30) + grid([L ? lateCard : "", D ? dueCard : ""], true) : "") +
      (said.length ? heading("What the team said", talkSub, 34) + cards + (more(talk) ? '<tr><td class="pad" style="padding:12px 32px 0;font-size:14px;color:#8FD9C4;">' + a(link(hub, "messages"), "#8FD9C4", more(talk)) + "</td></tr>" : "") : "") +
      (changed.length ? heading("What changed", changeSub, 34) + '<tr><td class="pad" style="padding:12px 32px 0;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#16251F;border-radius:16px;">' + changed.map((c, i) => change(c, i === changed.length - 1 && !more(changes))).join("") + (more(changes) ? '<tr><td style="padding:16px 18px;font-size:14px;color:#8FD9C4;">' + a(link(hub, "messages"), "#8FD9C4", more(changes)) + "</td></tr>" : "") + "</table></td></tr>" : "") +
      '<tr><td class="pad" align="center" style="padding:36px 32px 10px;"><a href="' + esc(link(hub)) + '" target="_blank" style="display:inline-block;background:#5CC2A6;color:#0B1713;text-decoration:none;font-size:17px;font-weight:800;padding:16px 36px;border-radius:999px;">Open the Team Hub</a></td></tr>' +
      '<tr><td class="pad" style="padding:30px 32px 44px;"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#16251F;border-radius:16px;border-top:5px solid #E8C27A;"><tr><td style="padding:20px 22px;"><div style="' + SERIF + 'font-size:20px;font-weight:800;color:#FFFFFF;">Something to fix or improve?</div><div style="font-size:14px;line-height:21px;color:#C9D6CF;margin-top:6px;">Tell us if something in the Hub isn\'t working, or could work better.</div><a href="' + esc(link(hub, "feedback")) + '" target="_blank" style="display:inline-block;margin-top:14px;background:transparent;color:#E8C27A;border:2px solid #E8C27A;text-decoration:none;font-size:15px;font-weight:800;padding:10px 22px;border-radius:999px;">Send Hub feedback</a></td></tr></table><div style="font-size:12px;color:#8A9A92;margin-top:18px;text-align:center;">' + esc(foot) + "</div></td></tr></table></td></tr></table></body></html>";

    /* the same content as plain text */
    const block = (t, sub, lines, m) => "\n" + t.toUpperCase() + "\n" + sub + "\n\n" + lines.join("\n") + (m ? "\n" + m : "") + "\n";
    const text = "EECOH Team Hub · " + dayName + " summary\n" + title + "\n\n" + lede + "\n\n" + note + "\n\n" + tiles.map(x => x[0] + " " + x[1]).join(" · ") + "\n" +
      (L || D ? block("On your plate", plateSub, lates.map(t => "- " + t.name + "\n  " + t.top + (t.sub ? " · " + t.sub : "") + "\n  " + t.url).concat(more(late) ? [more(late) + " (late)"] : [], dues.map(t => "- " + t.day + ": " + t.name + "\n  " + t.url)), more(due)) : "") +
      (said.length ? block("What the team said", talkSub, said.map(c => "- " + c.from + ", " + c.sub + ': "' + c.said + '"\n  ' + c.url), more(talk)) : "") +
      (changed.length ? block("What changed", changeSub, changed.map(c => "- " + c.pill + ": " + c.before + c.name + c.after + "\n  " + c.url), more(changes)) : "") +
      "\nOpen the Team Hub: " + link(hub) + "\n\nSomething to fix or improve?\nTell us if something in the Hub isn't working, or could work better.\nSend Hub feedback: " + link(hub, "feedback") + "\n\n" + foot + "\n";
    return { skip: false, subject, html, text, counts };
  }

  /* One email for one notice that goes right away. Optional last argument: { tz }. */
  const LEAD = { nudge: "Someone is waiting on you", flag: "New flag", mention: "You were mentioned", assign: "New task for you", approval: "Needs your review", comment: "New comment", update: "Task change", decision: "Decision", dm: "New message" };
  function buildInstant(n, task, hubUrl, o) {
    const tz = o && tzOk(o.tz) ? o.tz : DEFAULTS.digestTz, lead = LEAD[n.type] || "Team Hub notice", what = String(n.text || "").replace(/^URGENT: /, "").trim(), from = oneLine(n.from || "Team Hub"), when = fmtAt(n.at, tz);
    const subject = (n.urgent ? "Urgent: " : "Team Hub: ") + lead + (task && task.item ? " · " + clip(task.item, 80) : "");
    const url = n.taskId ? taskLink(hubUrl, n.taskId) : n.type === "dm" || / in a one-on-one chat: /.test(n.text || "") ? chatLink(hubUrl, n.from) : link(hubUrl, n.type === "approval" || n.type === "decision" ? "approvals" : n.type === "flag" ? "flags" : "messages"), meta = from + (when ? " · " + when : "");
    const rows = '<tr><td style="' + FONT + WRAP + 'padding:20px;">' +
      (n.urgent ? '<div style="padding-bottom:10px;"><span style="display:inline-block;background-color:' + C.badSoft + ";color:" + C.bad + ';font-size:13px;line-height:18px;font-weight:bold;padding:3px 10px;border-radius:4px;">Urgent</span></div>' : "") +
      '<div style="font-size:20px;line-height:26px;font-weight:bold;color:' + C.ink + ';">' + esc(lead) + "</div>" +
      '<div style="font-size:13px;line-height:19px;color:' + C.muted + ';padding-top:2px;">' + esc(meta) + "</div>" +
      '<div style="font-size:16px;line-height:24px;color:' + C.ink + ';padding-top:14px;">' + esc(what).replace(/\r?\n/g, "<br>") + "</div>" +
      '<div style="font-size:13px;line-height:19px;padding-top:8px;"><a href="' + esc(url) + '" target="_blank" style="color:' + C.accent + ';text-decoration:underline;">Open in the Hub</a></div></td></tr>' +
      (task ? '<tr><td style="' + FONT + WRAP + "background-color:" + C.soft + ";border-top:1px solid " + C.line + ";border-bottom:1px solid " + C.line + ";padding:12px 20px;font-size:14px;line-height:20px;color:" + C.ink + ';"><b>Task:</b> ' + esc(task.item) + (task.end ? "<br><b>Due:</b> " + esc(fmtDay(task.end)) : "") + (task.owner ? "<br><b>Owner:</b> " + esc(task.owner) : "") + "</td></tr>" : "");
    const text = (n.urgent ? "URGENT\n" : "") + lead + "\n" + meta + "\n\n" + what + "\n" + (task ? "\nTask: " + oneLine(task.item) + (task.end ? "\nDue: " + fmtDay(task.end) : "") + (task.owner ? "\nOwner: " + task.owner : "") + "\n" : "") + "\nOpen in the Hub: " + url + "\n\nSent from the EECOH Team Hub.\n";
    return { subject, html: shell(subject, clip(what, 120), rows, hubUrl), text };
  }

  return { deliveryOf, shouldSend, isPaused, buildDigest, buildInstant, digestSettings, lastDigestDay, nextEdition, taskLink, WEEK };
});
