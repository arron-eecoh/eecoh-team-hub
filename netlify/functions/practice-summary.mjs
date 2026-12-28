/* "Run practice summary now" in the Hub's "New sender" panel: records everyone's practice summary, sends nothing. Refuses unless the new sender is on Practice run.
   Only NOTIFY_ADMINS (index.html) can call it, signed in to the Hub. POST with the user's Supabase access token: Authorization: Bearer <token>. */
import { runPracticeSummary } from "../lib/notify-run.mjs";
const ALLOWED = { "arron@eecoh.ca": "Arron", "lucia@eecoh.ca": "Lucia", "joanna@eecoh.ca": "Jo", "florencia@eecoh.ca": "Florencia" };
const json = (o, status) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
export default async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const env = process.env, token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Not set up yet" }, 503);
  let user = null;
  if (token) try {
    const u = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + token } });
    user = u.ok ? await u.json() : null;
  } catch (e) { return json({ error: "Couldn't check who you are. Try again in a minute." }, 502); }
  const email = String((user && user.email) || "").toLowerCase(), by = Object.hasOwn(ALLOWED, email) ? ALLOWED[email] : "";
  if (!by) return json({ error: "Only Arron, Lucia, Jo and Florencia can run this" }, 403);
  const r = await runPracticeSummary(env, { by });
  console.log("practice-summary", JSON.stringify(r)); /* counts and errors only, never message text */
  return json(r, r.refused ? 409 : r.ok ? 200 : 502);
};
