/* Team Hub notification rules, shared by index.html (<script src="/notify-core.js">, window.NotifyCore)
   and later by the Netlify sender (import core from "../../notify-core.js").
   Pure functions only: no page, no network, nothing is sent from here. Test: node tests/notify-core.test.mjs */
(function (root, make) {
  const api = make();
  if (typeof module === "object" && module.exports) module.exports = api; else root.NotifyCore = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  "use strict";

  /* ---------- rules ---------- */
  const INSTANT = ["nudge", "flag", "mention", "assign", "approval"];
  const DIGEST = ["comment", "update", "decision", "dm"];
  const ALWAYS = ["nudge", "flag"]; /* these and anything urgent go out even while emails are paused */

  /* "instant" | "digest" | "hub". A type we don't know stays in the Hub, so it can never email anyone by surprise. */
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
    if (d === "hub") return false;
    if (!isPaused(senderMeta)) return true;
    return d === "instant" && (!!n.urgent || ALWAYS.includes(n.type));
  }

  /* ---------- summary settings (meta/sender) ---------- */
  const WEEK = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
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
  const daysBetween = (a, b) => Math.round((utc(b) - utc(a)) / 86400000);
  function fmtAt(at, tz) {
    if (!at || isNaN(new Date(at))) return "";
    const p = {}; new Intl.DateTimeFormat("en-US", { timeZone: tz, hour: "numeric", minute: "2-digit", hour12: true }).formatToParts(new Date(at)).forEach(x => { p[x.type] = x.value; });
    return fmtDay(dayIn(at, tz)) + ", " + p.hour + ":" + p.minute + " " + p.dayPeriod.toLowerCase();
  }
  /* the most recent summary day before today, e.g. the last Monday or Thursday */
  function lastDigestDay(now, meta) {
    const s = digestSettings(meta); let d = dayIn(now, s.digestTz);
    do d = addDays(d, -1); while (!s.digestDays.includes(WEEK[utc(d).getUTCDay()]));
    return d;
  }

  /* ---------- text ---------- */
  const esc = s => String(s == null ? "" : s).replace(/[&<>"']/g, c => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const oneLine = s => String(s == null ? "" : s).replace(/\s+/g, " ").trim();
  const clip = (s, n) => { const a = Array.from(oneLine(s)); return a.length > n ? a.slice(0, n - 1).join("").trim() + "…" : a.join(""); };
  const many = (n, one, more) => n + " " + (n === 1 ? one : more);
  /* the Hub opens on a tab with #tab; it has no link to a single task yet */
  const link = (hubUrl, tab) => String(hubUrl || "").replace(/\/+$/, "") + "/" + (tab ? "#" + tab : "");

  /* ---------- email layout: tables and inline styles only, for Gmail and Outlook ---------- */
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
  const itemRow = it => '<tr><td style="' + FONT + WRAP + "padding:10px 20px;border-top:1px solid " + C.line + ';"><div style="font-size:15px;line-height:21px;color:' + C.ink + ';">' +
    '<a href="' + esc(it.url) + '" target="_blank" style="color:' + C.ink + ';text-decoration:none;">' + esc(it.what) + "</a></div>" +
    '<div style="font-size:13px;line-height:19px;color:' + (it.bad ? C.bad : C.muted) + ';">' + esc(it.meta) + ' &nbsp;<a href="' + esc(it.url) + '" target="_blank" style="color:' + C.accent + ';text-decoration:underline;white-space:nowrap;">' + esc(it.open) + "</a></div></td></tr>";

  /* Gmail cuts off long emails, so each section shows this many and says how many more are in the Hub */
  const MAX_ITEMS = 15;
  const asList = x => Array.isArray(x) ? x : Object.values(x || {});

  /* One person's summary. since: an ISO time, or "YYYY-MM-DD" for the start of that day.
     Optional: tz (default Toronto) and holds, the project ids on hold (meta/projects.hold). A task that has subtasks
     is left out and its subtasks count instead, as on the Hub's Today tab. */
  function buildDigest(o) {
    const tz = tzOk(o.tz) ? o.tz : DEFAULTS.digestTz, now = o.now == null ? new Date() : new Date(o.now), today = dayIn(now, tz), person = o.person, holds = o.holds || [];
    const dayOnly = /^\d{4}-\d{2}-\d{2}$/.test(o.since || ""), sinceMs = o.since && !dayOnly ? new Date(o.since).getTime() : NaN;
    const fresh = n => { const at = new Date(n.at).getTime(); if (isNaN(at)) return false; return dayOnly ? dayIn(at, tz) >= o.since : isNaN(sinceMs) || at > sinceMs; };
    const mine = asList(o.notices).filter(n => n && n.to === person && !n.read && deliveryOf(n) === "digest" && fresh(n)).sort((a, b) => new Date(b.at) - new Date(a.at));
    const all = asList(o.tasks).filter(Boolean), parents = new Set(all.map(t => t.parent).filter(Boolean));
    const open = all.filter(t => t.owner === person && t.end && t.status !== "Done" && t.status !== "On hold" && !holds.includes(t.client) && !parents.has(t.id)).sort((a, b) => a.end < b.end ? -1 : a.end > b.end ? 1 : 0);

    const notice = n => ({ what: clip(n.text, 300), meta: oneLine(n.from || "Team Hub") + " · " + fmtAt(n.at, tz), url: link(o.hubUrl, "messages"), open: "Open in the Hub" });
    const due = t => ({ what: clip(t.item || "Untitled task", 300), meta: "You · due " + (t.end === today ? "today" : fmtDay(t.end)) + (t.prio === "High" ? " · High priority" : ""), url: link(o.hubUrl, "today"), open: "Open in the Hub" });
    const late = t => { const d = daysBetween(t.end, today); return Object.assign(due(t), { meta: "You · was due " + fmtDay(t.end) + " · " + many(d, "day", "days") + " late", bad: true }); };
    const sections = [
      { key: "comments", title: "Comments", items: mine.filter(n => n.type === "comment").map(notice), label: n => many(n, "comment", "comments") },
      { key: "updates", title: "Task changes", items: mine.filter(n => n.type === "update").map(notice), label: n => many(n, "task change", "task changes") },
      { key: "decisions", title: "Decisions", items: mine.filter(n => n.type === "decision").map(notice), label: n => many(n, "decision", "decisions") },
      { key: "chat", title: "Unread chat", items: mine.filter(n => n.type === "dm").map(notice), label: n => many(n, "unread message", "unread messages") },
      { key: "due", title: "Due this week", items: open.filter(t => t.end >= today && t.end <= addDays(today, 7)).map(due), label: n => n + " due this week" },
      { key: "late", title: "Late", items: open.filter(t => t.end < today).map(late), label: n => n + " late" }
    ];
    const counts = {}; sections.forEach(s => { counts[s.key] = s.items.length; });
    const full = sections.filter(s => s.items.length);
    if (!full.length) return { skip: true, subject: "", html: "", text: "", counts };

    const line = full.map(s => s.label(s.items.length)).join(" · "), subject = "Team Hub summary: " + line;
    const more = s => s.items.length > MAX_ITEMS ? "and " + (s.items.length - MAX_ITEMS) + " more in the Hub" : "";
    const rows = '<tr><td style="' + FONT + WRAP + 'padding:20px 20px 16px;"><div style="font-size:20px;line-height:26px;font-weight:bold;color:' + C.ink + ';">Hi ' + esc(person) + ', here is your summary</div><div style="font-size:15px;line-height:22px;color:' + C.muted + ';padding-top:4px;">' + full.map(s => '<span style="white-space:nowrap;">' + esc(s.label(s.items.length)) + "</span>").join(" · ") + "</div></td></tr>" +
      full.map(s => '<tr><td style="' + FONT + "background-color:" + C.soft + ";border-top:1px solid " + C.line + ";padding:12px 20px;font-size:16px;line-height:22px;font-weight:bold;color:" + (s.key === "late" ? C.bad : C.accent) + ';">' + esc(s.title) + " (" + s.items.length + ")</td></tr>" +
        s.items.slice(0, MAX_ITEMS).map(itemRow).join("") +
        (more(s) ? '<tr><td style="' + FONT + "border-top:1px solid " + C.line + ";padding:10px 20px;font-size:13px;line-height:19px;color:" + C.muted + ';">' + more(s) + "</td></tr>" : "")).join("");
    const text = "Hi " + person + ", here is your Team Hub summary\n" + line + "\n" +
      full.map(s => "\n" + s.title.toUpperCase() + " (" + s.items.length + ")\n" + s.items.slice(0, MAX_ITEMS).map(it => "- " + it.what + "\n  " + it.meta + "\n  " + it.url).join("\n") + (more(s) ? "\n" + more(s) : "") + "\n").join("") +
      "\nOpen the Team Hub: " + link(o.hubUrl) + "\n\nSent from the EECOH Team Hub.\n";
    return { skip: false, subject, html: shell(subject, line, rows, o.hubUrl), text, counts };
  }

  /* One email for one notice that goes right away. Optional last argument: { tz }. */
  const LEAD = { nudge: "Someone is waiting on you", flag: "New flag", mention: "You were mentioned", assign: "New task for you", approval: "Needs your review", comment: "New comment", update: "Task change", decision: "Decision", dm: "New message" };
  function buildInstant(n, task, hubUrl, o) {
    const tz = o && tzOk(o.tz) ? o.tz : DEFAULTS.digestTz, lead = LEAD[n.type] || "Team Hub notice", what = String(n.text || "").replace(/^URGENT: /, "").trim(), from = oneLine(n.from || "Team Hub"), when = fmtAt(n.at, tz);
    const subject = (n.urgent ? "Urgent: " : "Team Hub: ") + lead + (task && task.item ? " · " + clip(task.item, 80) : "");
    const url = link(hubUrl, n.type === "approval" ? "approvals" : n.type === "flag" ? "flags" : "messages"), meta = from + (when ? " · " + when : "");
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

  return { deliveryOf, shouldSend, isPaused, buildDigest, buildInstant, digestSettings, lastDigestDay, WEEK };
});
