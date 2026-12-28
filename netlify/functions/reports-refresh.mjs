/* "Refresh now" in the Hub's Reporting tab: the Shopify step only, never Clarity (it allows about 10 calls a day). Only Arron, Lucia, Jo and Florencia can call it, signed in to the Hub.
   POST with the user's Supabase access token: Authorization: Bearer <token>. */
import { runSync } from "../lib/reports-sync.mjs";
const ALLOWED = ["arron@eecoh.ca", "lucia@eecoh.ca", "joanna@eecoh.ca", "florencia@eecoh.ca"];
const json = (o, status) => new Response(JSON.stringify(o), { status, headers: { "content-type": "application/json" } });
export default async (req) => {
  if (req.method !== "POST") return json({ error: "Use POST" }, 405);
  const env = process.env, token = (req.headers.get("authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token || !env.SUPABASE_URL || !env.SUPABASE_SERVICE_ROLE_KEY) return json({ error: "Not set up yet" }, 503);
  const u = await fetch(env.SUPABASE_URL + "/auth/v1/user", { headers: { apikey: env.SUPABASE_SERVICE_ROLE_KEY, authorization: "Bearer " + token } });
  const user = u.ok ? await u.json() : null;
  if (!user || !ALLOWED.includes(String(user.email || "").toLowerCase())) return json({ error: "Only Arron, Lucia, Jo and Florencia can refresh" }, 403);
  const r = await runSync(env, { by: user.email });
  return json(r, r.ok ? 200 : 502);
};
