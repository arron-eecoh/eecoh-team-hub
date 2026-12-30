# EECOH Team Hub: handoff for Claude Code

## What it is
The EECOH Team Hub task app (tasks, Gantt, board, calendar, milestones, approvals, hours, chat), moved off claude.ai so the team can sign in without Claude accounts.

- Live app: https://eecoh-team-hub.netlify.app (Netlify project `eecoh-team-hub`, team `arron-sc-arik`, site id 55f99fb9-9139-4f61-94c4-c0aa9e3d0eee)
- Repo: `arron-eecoh/eecoh-team-hub` (branch `main`, no build step, publish dir = repo root; push to main deploys in about 30 s)
- Database: Supabase project `eecoh-team-hub`, id `dbehrnapvfopqyxucidz`, region sa-east-1, org EECOH Living
- Old hub (being retired): https://claude.ai/artifact/KJYXBSqqvsSjD4xBuSTAk4

## How the code is built
- `index.html` is the original claude.ai artifact hub, nearly unchanged. It still calls `window.claude.use("db" | "user" | "room" | "mcp")`.
- `shim.js` supplies that API on top of Supabase:
  - Sign-in screen (tap name, then password) using Supabase email/password auth. Session persists per device.
  - `db`: an in-memory mirror of the `public.docs` table with Firestore-style `collection().onSnapshot / orderBy / limit / add` and `doc().set / delete / onSnapshot`. Live updates via Supabase Realtime `postgres_changes` on one channel. After each SUBSCRIBED it does one catch-up load, at most once a minute; reconnects back off 3s, 6s, 12s … 60s. Coming back to the app or back online does nothing if the channel is still joined. Log, comments and notify load only the newest 300 / 600 / 400 (what the screens show). With `INCREMENTAL_SYNC` on (needs `supabase/migrations/20261202_docs_updated_at.sql`), catch-ups fetch only rows changed since the last sync, with a full reload at most every 30 minutes. Test: `node tests/shim-live.test.js`.
  - `user`: `id()` returns the person's name (Arron, Lucia, Florencia, Luciana, Jo). `isOwner()` and `canEdit()` are true for Arron only.
  - `room`: presence via a Supabase Realtime presence channel.
  - `mcp`: returns null. In-page Gmail sends and Sheet backup/restore are off; the scheduled sender does both.
  - Account panel: anyone changes their own password (`auth.updateUser`). Arron and Lucia can reset a teammate's password through edge function `admin-reset`.
- `supabase.js` is the supabase-js 2.45.4 UMD bundle (served locally, no CDN). `sw.js` is network-first with an offline fallback. `manifest.webmanifest` and the icons make it installable. `netlify.toml` sets no-cache.

## Database
One table: `public.docs (col text, id text, data jsonb, updated_at, updated_by, primary key (col, id))`.
- `col` is the collection path, e.g. `tasks`, `meta`, `time/Lucia/entries`. `id` is the doc id. `data` is the document.
- RLS: any signed-in team member can read and write. Anonymous users get nothing.
- Realtime publication includes `docs`, with replica identity full.
- Collections: people, tasks, milestones, requests, notify, comments, ideas, flags, dates, colors, log, meta (clients, trackers, needed, sender, notifyPractice, backup, changes), notifyRuns, reports, changes, time/<Name>/entries, time/<Name>/practice.

Edge function `admin-reset` (verify_jwt off; it checks the caller's token itself): POST `{email, password}`. Only arron@eecoh.ca and lucia@eecoh.ca may call it, and only for the five team emails.

## Logins
Five Supabase auth users: arron@, lucia@, florencia@, luciana@, joanna@ (all eecoh.ca). Initial passwords were given to Arron in chat. Users can change their own.

## Hub feedback (added Nov 11, 2026)
- A Feedback button sits at the bottom right of every screen, including on top of an open task or dialog. It records where the person was (view, open task or dialog, phone or computer) with their note.
- Notes live in the `feedback` collection: kind (dislike, idea, like, bug), text, weight 1 to 3, by, at, status (new, planned, done, declined), votes ("me too"), where, panel, taskId, device, reply.
- The Feedback tab lists them by area. Arron and Lucia set a status and an optional note back. "Copy batch for Claude" copies every Next batch note as a brief to paste into Claude Code. "Mark batch done" closes the batch and messages each author.

## Approvals (rules in `classify()` in index.html; updated Dec 7, 2026, Arron OK by email)
- Leads are Arron, Lucia and Jo (`LEADS`). Only leads set priorities.
- Teammates who aren't leads: moving, reassigning or deleting a High or Medium task needs one approval from a lead (not the person asking). Low goes straight through.
- Leads change a task's dates, owner and priority, and delete tasks of any priority (subtasks with it), directly with no request. Delete still asks "Click again to delete" and shows Undo. One switch controls this: `LEADS_ACT_DIRECTLY` (set to false to send leads' changes for approval again).
- Unchanged for everyone: moving or deleting a main milestone is a team vote, a sub-milestone needs one approval, and ideas go to a team vote unless a lead approved them to the parking lot.
- Restoring deleted tasks: every delete writes a full copy of each deleted task (and its subtasks) into its History log entry (`deleted: [{id, data}]`, plus `relinked` for tasks whose "waits on" link was cleared). In History and backup, leads see **Restore** on that entry; it puts the tasks back exactly as they were and relinks them. The button disappears once the tasks exist again. Only the newest 300 log entries are loaded, so very old deletes drop out of reach.
- Test: `node tests/browser/approvals.test.js`.

## Hours and dashboards (added Nov 11, 2026)
- The team logs hours in the hub instead of the tracker sheets. Entries live in `time/<Name>/entries`.
- Two ways to log: a timer (started from a task or the Hours tab, one at a time, shown in a strip under the tabs) or a typed-in window with a start and end time. Nothing is pre-filled from planned hours. Entries cannot overlap, cannot be in the future, and cannot exceed 10 hours.
- Hard limit: the team cannot log time more than 7 days after the work (`LOG_LIMIT_DAYS`). A blocked attempt is stored with `blocked: "late"`, `deleted: true`, `synced: "blocked"`, is not counted, and shows on Arron's dashboard under "Hit the limit". Arron is exempt and can add it for them.
- The tracker sheets stay the record: in live mode the sender copies each entry into the person's sheet.
- Each entry records `method` (timer, timer-fixed, manual), `createdAt`, and `breakMin`. A running timer has `running: true` and `synced: "running"`. Removing an entry keeps it with `deleted: true` (and `synced: "removed"` if it never reached a tracker), so Arron still sees it.
- Privacy is enforced in the database, not only the screen: RLS on `public.docs` uses `hub_can(col)`, so rows under `time/<Name>/...` are readable and writable only by that person and Arron (migration `private_time_entries`). The sender uses the service role and is unaffected.
- Dashboards tab (Arron only), first dashboard "Team hours": totals against capacity, day-by-day grid, share of hours from a timer, a "worth a look" list (typed in and exactly the planned hours, logged 2+ days late, 5+ hours with no break, timer end typed in, day far over daily hours, removed entries), planned against logged, by client, by work type, and repeated work in the last 60 days.

## Email sender
- Old task "EECOH Team Hub sender" (trig_01BxjGzVNtWvAZRrNpDYxqaz) still runs against the old claude.ai hub. Leave it until switch day, because the team still works there.
- New task "EECOH Team Hub sender (Supabase)" (trig_0117duC4BvTch5JhhUoMQymP), same schedule, reads and writes `public.docs`. It is PAUSED: it was created from Claude Code, which could not attach connectors. It needs Supabase, Gmail, Google Sheets and Zapier added in claude.ai (or recreate it there with the same prompt), then enable it.
- On/off switch for the Team Hub emails (added Dec 16, 2026): `meta/sender.emails` is "on" (default when missing) or "paused", with `emailsBy` and `emailsAt`. Arron, Lucia, Jo and Florencia (`NOTIFY_ADMINS`) flip it in History and backup ("Email and tracker sender" panel); everyone else sees the status. While paused, `queueNotify` still saves every notice (bell and Messages unchanged) but with `emailed: true, emailSkipped: "paused"`, and `sendNow` does nothing, so the sender finds nothing to send. Pausing also marks every waiting `emailed: false` notice the same way, in one `setMany` write together with the switch. Turning it back on resends nothing; only new notices get `emailed: false`. The hub merges its three fields into `meta/sender`; the sender must also merge (not overwrite) when it writes `lastRun`, `mode` and `note`, or the switch is lost. Test: `node tests/browser/pause-emails.test.js`.
- `meta/sender.mode` controls what it does. "trial" (current): only notification emails from the new hub, plus a morning line to Arron and Lucia about new feedback. "live": also the full digest, time trackers and Sheet backup.

## Status (Nov 11, 2026)
- Done: schema, data import (69 tasks, 17 dates, people, meta, log), auth users, app, Account panel, Netlify site, repo, feedback feature, new sender prompt.
- The imported copy is stale: 57 of 58 open tasks are past their due date. Re-copy or re-plan before the team sees it.

## Remaining steps before the team switches
1. Arron signs in on the live app and checks the tasks load and the status shows Live.
2. Add connectors to the new sender task and enable it (trial mode).
3. Trial: team uses the new hub and sends feedback. Old hub stays the source of truth.
4. Switch day: re-copy data from the old hub (read every collection with the ArtifactData tool from a claude.ai or Cowork chat, upsert into `public.docs`, keeping the `feedback` collection), set `meta/sender.mode` to "live", delete the old sender task, and repoint the `eecoh-team-hub` chat skill at Supabase.
5. Welcome message to the team in English and Spanish: link, how to sign in, how to install on a phone, the Account and Feedback buttons.
6. Leave the old hub read-only for a week, then retire it.

## Notes
- The repo was public when last checked. Consider making it private. Netlify keeps deploying either way.
- Supabase advisor: leaked-password protection is off (optional to enable).
- Free Supabase projects pause after 7 days with no activity. Daily use and the sender keep it awake.

## Reporting tab (Dec 18, 2026)
- Tab "Reporting" (`vReports` in index.html). First dashboard: TWWS Profit & Stock, in Arron's format (answer first, key numbers against a target, full weeks only, comments on each chart). Email, Website and ChatGPT tabs are placeholders.
- Data: one record, `reports/twws` in `public.docs`, with two writers. Each one changes only its own fields and keeps the rest (merge, never replace):

  | Writer | When | Fields |
  |---|---|---|
  | Netlify job `reports-sync.mjs` (Shopify step), and "Refresh now" (`reports-refresh.mjs`) | Daily at 10:00 UTC (5:00 am Toronto, 6:00 in summer), or on click | `weeks` (sales by week and country), `sold` (all-time by country), `shopify` (onHand, committed, available, price), `status.shopify`, `updatedAt`, `by`, `source` |
  | Daily Claude task (not in this repo) | 5:23 am Toronto | `ads` (Meta spend and purchases by week), `sheet` (stock tracker Summary numbers), `status.meta`, `status.sheet` (note "Daily Claude task"), `book`, `bookRates`, `claudeSync` |

- Shopify: app "EECOH Hub reporting". Netlify variables `SHOPIFY_CLIENT_ID`, `SHOPIFY_CLIENT_SECRET`, `SHOPIFY_STORE_DOMAIN` (the `….myshopify.com` one), plus `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. There's no permanent token: every run gets a fresh one with the client credentials grant (`POST https://<store>/admin/oauth/access_token`, lasts about 24 h). It's never saved or logged, and secrets are removed from error notes. `SHOPIFY_ADMIN_TOKEN` is used only if it's set and the client id and secret aren't both there.
- Scopes the query needs: `read_reports` (sales; Shopify also asks for Level 2 protected customer data access), `read_products` and `read_inventory` (price and stock).
- `status.shopify`: `ok`; `waiting` ("Waiting for key: …"); `error` ("Shopify said: …", "Couldn't reach Shopify: …" or "Missing Shopify scope: …"). When it isn't ok, the last numbers stay.
- Meta and Google: this job has no keys for them and never calls them. `googleToken` stays in `netlify/lib/reports-sync.mjs` only because the new sender imports it.
- The job reads the record right before saving, so the Claude task's numbers aren't lost if both run close together. It isn't a lock: two saves in the same instant can still overwrite each other. The Claude task should also read right before it saves.
- "Refresh now" runs the Shopify step only, for Arron, Lucia, Jo and Florencia (checked in the Hub and in the function). The tab's source line shows two parts: "Shopify: updated <time>" and "Meta and stock tracker: daily Claude task, <time>" (the older of the two times).
- Fixed costs: `meta/reportCosts` (`values`, `by`, `at`), edited by Arron, Lucia and Jo in "Cost settings". Defaults come from Arron's claude.ai dashboard (Dec 6). The profit formulas are estimates from those costs and need Arron's check.
- Tests: `node tests/reports-sync.test.mjs` and `node tests/browser/reporting.test.js [repo folder] [screenshots folder]` (uses `reports-sample.json`, a real Dec 18 snapshot).

### Landing page (Clarity) (Dec 28, 2026)
- Clarity only gives out the last 1 to 3 days, so the history starts with the first daily run after this is on `main` and `CLARITY_API_TOKEN` is set in Netlify. A day that's missed can't be recovered.
- Step "clarity" in `reports-sync.mjs` (`runSync(env, { clarity: true })`), run by the daily job only. "Refresh now" never calls Clarity. It runs side by side with Shopify; if one fails, the other is still saved.
- Request: `GET https://www.clarity.ms/export-data/api/v1/project-live-insights?numOfDays=1`, `Authorization: Bearer <token>`. About 10 calls a day are allowed. One per run; a second only after a connection or 5xx error; none if that day is already saved. The token is never saved or logged.
- Record `reports/clarity` (written by this job only, always merged): `days: { "YYYY-MM-DD": { sessions, users, pagesPerSession, scrollDepth, engagementSeconds, deadClicks, rageClicks, quickBacks } }`, `status { state, at, note }` (ok, waiting, error), and `raw` (the same metrics per day as Clarity sent them, numbers only, so a day can be recalculated). A number Clarity didn't send is null, not 0.
- The answer covers the last 24 hours, about 5 am to 5 am Toronto, and is saved under the day before the run.
- **Check on the first run, against Clarity's own dashboard.** The field names were not tested with a real answer (no token and no access to Microsoft's docs page from the session that built this). `normalizeClarity` reads: Traffic `totalSessionCount` (kept as is; bots are in `raw`), `distinctUserCount` / `distantUserCount`, `pagesPerSessionPercentage`; ScrollDepth `averageScrollDepth`; EngagementTime `activeTime`; DeadClickCount, RageClickCount and QuickbackClick `subTotal`. `activeTime` is treated as the **average seconds per session**; some sources say it's a total. If it is a total, divide by sessions there and rebuild the days from `raw`.
- Card: weekly sessions and engagement (average per session, weighted by sessions), last 12 full weeks. A week needs all 7 days; one with a missing day is left as a gap and named under the chart.

### Change log (Dec 28, 2026)
- Collection `changes`: `{ date (YYYY-MM-DD), kind: "ad" | "price" | "landing" | "other", title, note, by, at }`. Card "Change log" in Reporting. Anyone signed in adds; people edit and delete their own, `NOTIFY_ADMINS` any. This is checked on the screen only: the database lets any signed-in team member write to `changes`, like the other shared collections. Edits keep the original `by` and `at`; who edited is in History.
- Every chart made with `svgChart` draws its own markers (`changeMarks`): a dashed line in the week (Monday to Sunday) of each change. A change in the current week shows once that week is on the charts. The Ads / Price / Landing / Other buttons are both the legend and the filter, remembered per device (`chgHide`).
- Written by the job, on the daily run and on "Refresh now", with `by: "daily job"`:
  - the first entry (Landing v1_67, Dec 17), once. `meta/changes.seeded` remembers it, so deleting it doesn't bring it back.
  - "Price $A → $B" when Shopify's book price differs from `reports/twws.shopify.price`. The date is the day it was noticed, so a change made on a Sunday can land in the next week: correct the date with Edit. If it can't be saved, the old price stays in the record and the next run tries again.
- Tests: `node tests/reports-sync.test.mjs` (Clarity, price, first entry), `node tests/browser/report-changes.test.js [repo folder] [screenshots folder]` (both cards, markers, permissions, phone).

## Schedule by project (Dec 22, 2026, block 1 of the new Schedule view)
- Timeline: one button per project (not archived, with open tasks or open milestones), ordered by priority then name, plus **Overall** first. The choice is remembered per device (`sproj` in localStorage). Overall is described in the next section.
- Project view (same `vGantt()` engine): header (end date, next open gate with countdown, milestones on track), phase bands, one lane per main milestone in date order with its owner, then "No milestone". Gates are solid diamonds with a vertical line, other main milestones keep the outlined diamond, sub-milestones ("checkpoints") are rings. Zoom is "Whole plan" or one phase, fitted to the screen; a project with no phases keeps S/M/L. See the next section for the zoom it opens on. Hover or keyboard focus on a bar shows a summary.
- Data, all optional, no database change. A missing field means the earlier behaviour:
  - `meta/clients` list items: `prio` ("High" | "Medium" | "Low") and `phases: [{ id, name, color, start, end }]`. `color` is a `PALETTE` key; `applyColors()` publishes each as `--pal-<key>` for light and dark. Anything that writes this list must copy each item whole (`Object.assign({}, c)`), or these fields are lost.
  - `milestones`: `gate: true`, main milestones only (`isGate()`). Turned off is stored as `false`.
- Who edits: phases and priority (Projects panel, "Phases and priority") by Arron, Lucia, Jo and Florencia (`canPhases`), saved with one History line that says what changed, no approval. "Gate (Arron approves)" on the milestone form by Arron, Lucia and Jo only; it is a label, it does not start an approval. Approval rules for dates are unchanged.
- "On track" counts milestones that are on track, have all work done, or are done. One with no activities is not counted as on track.
- Bars take the colour of the phase they share the most days with, else the project colour; the left edge is the person.
- Removed: Names S/M/L, the Person/Project/Priority colour switch, By group, and the Project filter on the Timeline (the buttons replace it). Old saved `lw`, `colorBy` and `gby` values are ignored. Hide done and Hide on hold are in the "Show" menu, on by default.
- Test: `node tests/browser/schedule-projects.test.js [screenshots folder]`.

## Schedule, Overall (Dec 30, 2026, block 2)
- `vOverall()` replaces the old all-projects timeline; `vGantt()` is now only the project view. No database change.
- Zoom (`S.oz`, `ovRange()`): "Now" (default: the Monday two weeks before today to three months after it), or Whole year / Q1 to Q4 of the year between the arrows. From October to December that year is already the next one, where the plan continues; the left arrow goes back. Not remembered after a reload.
- Projects (`ovProjects`): same list and order as the buttons (`schedProjects()`). Bars are the phases; with no phases, one bar from the first to the last task or milestone date (done tasks included), in the project colour. Diamonds are gates only. On-hold projects are grey with a tag, here and on their button. A row opens the project.
- Key date lines (Florencia, Dec 30): every doc in `dates` (all Calendar types, team meetings included) that starts in the dates shown gets a line across the rows. One that started earlier but is not over yet (last day today or later, and not before the range) sits at the left edge, in any range; ended ones that started earlier are left out. Each line is in its Calendar colour, dashed while "to confirm", faded (`.past`) once its last day has passed (one that is still running stays at full strength; a shared line fades when all its dates are over). Only Overall draws key date lines; the project view has none. Same-day dates share one line. The name shows on hover, focus or tap (`dateTip`). The type filters on the Calendar do not apply here.
- Today line (`.gline`): red, 3px, with a "Today" label (`.todaylb`), in Overall and in the project view, so it does not look like a green launch line.
- Weekly load (`ovLoad`): order in `LOAD_ORDER`. Hours come from `loadMap()`, so they match Team load: `loadDays(t)` is the shared rule (done, on hold, parents and undated work add nothing; hours are spread over the workdays left from today on; overdue work counts today). Past weeks therefore show a dash. Capacity = `people/<name>.cap` × 5, also in the current week. Over 100% red with "over", 80 to 100% green, no cap grey with "set usual hours". Arron and Jo (`NO_CAP`) have no daily cap: plain hours with "no cap", no colour, even if a `cap` is saved. A cell opens that week's tasks (`S.wk`).
- Project view: opens on the current phase, else the next, else Whole plan (`pzoomOf`). The last zoom picked is kept per project in localStorage (`pz`: phase id, "all", or the S/M/L day width) and wins from then on.
- Gone with the old Overall: the timeline of every project at once with its filters, collapse/expand, and critical path across projects. Tasks with **no project** are no longer on any timeline; they are in All tasks, Board, Team load and Weekly load (fine with Florencia, Dec 30).
- Test: `node tests/browser/schedule-overall.test.js [screenshots folder]`.

## Notifications (Dec 24, 2026, block 1: rules, summary, links and preview; nothing is sent by it)
- Rules live in `notify-core.js` (repo root, plain JS, no page and no network): `window.NotifyCore` in index.html, `import core from "../../notify-core.js"` in a Netlify function.
  - `deliveryOf(notice)` (Florencia's decision, Dec 24): **instant** = only `urgent`, nudge and flag. **digest** = comment, mention and dm ("What the team said"), update, decision and assign ("What changed", new tasks with the YOURS NOW pill). **hub** = approval, feedback, `hubOnly: true` ("added you as a follower") and any type it doesn't know. Anything marked Urgent is instant. A one-on-one message that also tags the person makes a dm and a mention notice; the summary shows it once, as chat.
  - `shouldSend(notice, senderMeta)`: instant always goes, also while paused; the summary is skipped while paused; Hub-only never goes.
  - `buildDigest({ person, notices, tasks, since, now, hubUrl, tz, holds, clients, days, edition })` → `{ skip, subject, html, text, counts }`. `since` is when the last summary went out (ISO time or a day) and is named in the note at the top. Pass `holds` (`meta/projects.hold`; when that doc is missing the Hub uses `["IGPCo."]`), or tasks in on-hold projects will be listed; `clients` (`meta/clients.list`) for project names; `days` (`digestDays`) for the last line. `edition` ("Mon", "Thu") is only for previews: it changes the day in the title. "Due this week" is today plus the next 6 days. A task with subtasks is left out and its subtasks count, as on Today.
  - `buildInstant(notice, task, hubUrl, { tz })` → `{ subject, html, text }`, still the earlier light design. `digestSettings(meta)` gives the saved settings with defaults.
- **Design model of the summary: `docs/summary-email-mockup.html`** (approved by Florencia, sample data). `buildDigest` uses its inline styles as they are, and `tests/notify-core.test.mjs` fails if one goes missing, so change the model and the code together. Titles: "Your week ahead" (Monday), "Before the weekend" (Thursday), "Your week" (any other day). At most 6 late, 6 due, 6 cards and 6 changes, then "and N more in the Hub"; empty tiles and sections are hidden. Cards in a row are cells of one table, which keeps them the same height. One difference: on phones the stacked cards are 12px apart (the model's rule for that gap has no effect in browsers). Fraunces and Inter come from Google Fonts where the mail app allows it, else Georgia and Segoe UI/Arial.
- The pills read the wording of the notices written in `commit()` and `castVote()` ("Lucia moved "X" to …", "Approved and applied: …"). If that wording changes, update `readChange` / `readComment`; text they don't recognise is shown whole as UPDATED.
- **Links into the Hub**: `#task=<id>` opens the task, `#chat=<Person>` the one-on-one chat, `#feedback` the feedback form, `#messages`, `#approvals` or any tab id that tab. The first three are kept through sign-in, run once the tasks are loaded (`openDeepLink`), and are then replaced by the current tab. A deleted task shows "This task no longer exists". With unsaved edits open, the link warns and stays. The Feedback tab's own address is now `#feedback-tab`. "Copy link" in the task panel copies the `#task=` link. Decision notices have no `taskId`, so they link to `#approvals`.
- `queueNotify` adds `delivery` (and `hubOnly` when set) to each new notice. `emailed`, `emailSkipped`, `emailUrgent` and `sendNow` are unchanged, so today's sender behaves as before. Older notices have no `delivery`: call `deliveryOf`, don't rely on the field.
- Settings in `meta/sender`, all optional: `digestDays` (["Mon","Thu"]), `digestHour` (8), `digestTz` ("America/Toronto"), edited by Arron, Lucia, Jo and Florencia (`NOTIFY_ADMINS`) in "Email and tracker sender"; `lastDigest` ({ person: ISO }) is for the sender to write and only shown. Everything that writes `meta/sender` must merge.
- Preview: same panel, opens in a window; "Summary" picks Monday or Thursday. Everyone sees their own; Arron, Lucia, Jo and Florencia (`NOTIFY_ADMINS`) can pick anyone, but one-on-one chat text between other people is replaced by "(private message…)". That is screen-level only, like the chats themselves. It renders in an iframe with an empty `sandbox`.
- Tests: `node tests/notify-core.test.mjs`, `node tests/browser/notify-preview.test.js [screenshots folder]` (also makes the side-by-side with the model), `node tests/browser/deep-links.test.js`.

- Who can do what: one list, `NOTIFY_ADMINS` in index.html, covers the pause switch, the summary settings and "pick anyone". Team rule: anything Arron and Lucia can see or do, Jo can too.

## New sender (Dec 24, 2026, block 2: PRACTICE RUN, sends nothing)
`netlify/functions/notify-run.mjs` (every 15 minutes, scheduled in `netlify.toml`) calls `netlify/lib/notify-run.mjs`. Netlify only runs scheduled functions on the published site, so it starts after a push to main. It uses `SUPABASE_URL` and `SUPABASE_SERVICE_ROLE_KEY`. Arron's current sender is untouched and keeps doing the real work.

**Modes**, in `meta/sender.newSender` (with `newSenderBy`, `newSenderAt`), switched in History and backup > "Email and tracker sender" by `NOTIFY_ADMINS`:
- `off` (default, also when missing or unknown): reads the switch and stops.
- `practice`: works everything out and records it. `guard()` stops any request that isn't to our own `docs` table and any write outside the practice data below.
- `live`: refuses with "live needs Arron's setup" unless `LIVE_ENABLED` (a constant in the lib, **false**) is true and `GOOGLE_SERVICE_ACCOUNT_JSON` and `NOTIFY_SEND_AS` are set. The Hub shows it disabled. The live code is only tested against a fake Google.

**What a run does**
- Instant: notices whose delivery is instant (`deliveryOf` when the field is missing), from the moment the sender was switched on. Each run looks back one hour and skips the ids it already handled, so a notice saved a little late isn't lost.
- Summary: during the hour `digestHour` in `digestTz` on `digestDays`, once per person per day; a failure at 8:00 is retried at 8:15, 8:30 and 8:45. It counts from that person's previous summary. Paused: live makes no summary; practice still builds it and records it with `skipped: "paused"`, its subject and counts, so the list shows "Would be skipped while paused · 4 items · Preview". Either way it doesn't count as sent: the first one after the pause has everything still unread since the last one that went out (or since the pause began).
- Hours: entries not synced, running or deleted become rows for `meta/trackers.<Name>.sheetId`, tab = English month name of the entry's date, columns A to I (task, client, work type, one-off or recurring, start, finish, minutes, date, notes). The date is text in `meta/trackers.<Name>.dateFormat` (default D/M/YYYY).
- "Run practice summary now" (`NOTIFY_ADMINS`, practice mode only): the Hub calls `netlify/functions/practice-summary.mjs`, which checks the signed-in email like `reports-refresh.mjs`, then `runPracticeSummary()` builds everyone's summary up to that moment. It counts from `lastDigest` in `meta/notifyPractice`, or else from the last summary day before today (Monday or Thursday); while paused it can therefore cover less than the scheduled one, which goes back to the start of the pause. It writes one `notifyRuns` doc (`manual: true`, `by`, id starting with "m") and nothing else, so the scheduled summaries don't change. Off or live: refused (409). Anyone else: 403. If `NOTIFY_ADMINS` changes, change `ALLOWED` in the function too.

**Practice data**, the only places it writes:
- `meta/notifyPractice`: `lastRunAt`, `lastInstantAt`, `lastDigest`, `lastError` ({ at, text }), plus `digestDay`, `digestSince` and `recentIds` for its own bookkeeping.
- `notifyRuns/<id>`: one doc per run with something to report: `{ at, mode, instant: [{ to, subject, noticeIds, type, urgent }], digests: [{ to, subject, counts, skipped, since, noticeIds }], hours: [{ person, tab, rows }], errors }`. `rows` is only the **number** of rows. The same error isn't recorded again on every run.
- `time/<Name>/practice/<run id>`: the rows themselves. Everyone on the team can read `notifyRuns`, but the database lets only that person and Arron read `time/<Name>/...`, so hours stay as private as in the Hours tab. `time/<Name>/practice/done` lists the entries already recorded.
- Runs and rows older than 14 days are deleted. `notify`, time entries and `meta/sender` are never written in practice.

**In the Hub**: "New sender" switch, last run, last error, "Run practice summary now", and the "Practice run" list with Preview and Show rows. Everyone sees their own lines, `NOTIFY_ADMINS` everyone's; Show rows works for your own hours, and for Arron everyone's. Previews are rebuilt from the notices of that run and the tasks as they are now.

**What Arron must set up**
1. A Google Cloud service account with the Gmail API and Google Sheets API on; its JSON key in Netlify as `GOOGLE_SERVICE_ACCOUNT_JSON`. Reporting doesn't use it any more (since Dec 24, 2026).
2. In Google Workspace admin, domain-wide delegation for that account's client ID with the scope `https://www.googleapis.com/auth/gmail.send` only. This lets the account send as anyone in the domain, so keep the key in Netlify only.
3. `NOTIFY_SEND_AS` in Netlify: the mailbox the emails come from.
4. Share every tracker sheet with the service account's email as editor.

**Before going live, check**
- Dates: the live run writes them as plain text (`valueInputOption=RAW`), and each sheet must be checked for how it reads them. Florencia's sheet shows 1/12/2026 read as Jan 12. Formulas that need a real date or time won't count text cells; if a sheet has those, change how that column is written first.
- Backlog of hours: the first live run adds **every** entry that isn't marked synced. If some are already in the sheets (typed by hand), mark those entries synced first, or they'll be there twice.
- Month tabs have no year: December 2026 and December 2027 go to the same "December" tab.
- The hourly backup Sheet and the morning feedback line to Arron and Lucia are done by the current sender only. Move them or agree to drop them.

**Switch-over, all on the same day**
1. Set the variables above in Netlify and share the sheets.
2. Set `LIVE_ENABLED = true` in a small reviewed change. In the same change: enable the Live button (`senderPanel`, `setNewSender`), remove `sendNow` from `queueNotify` in index.html, and update the texts that say "Preview only", "Trial mode" and, in Messages, that a mention goes "by email" right away.
3. Turn off Arron's scheduled task, then switch the new sender to Live. In that order: a gap of a few minutes is safe, both at once sends everything twice.
4. Watch `meta/notifyLive` (same shape as the practice state) and the next Monday or Thursday summary. Live marks notices `emailed`, entries `synced`, and merges `lastRun` and `lastDigest` into `meta/sender`. The first live summary counts from the last summary day, so it can repeat things the old sender already emailed.

Tests: `node tests/notify-run.test.mjs`, `node tests/browser/new-sender.test.js [screenshots folder]`. Bundle check: `npx esbuild netlify/functions/notify-run.mjs --bundle --platform=node --format=esm --outfile=/tmp/out.mjs`.
