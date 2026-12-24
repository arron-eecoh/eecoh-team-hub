/* Every 15 minutes (netlify.toml): the new sender. Off or practice run, see netlify/lib/notify-run.mjs and HANDOFF.md, "New sender". */
import { runNotify } from "../lib/notify-run.mjs";
export default async () => {
  const r = await runNotify(process.env);
  console.log("notify-run", JSON.stringify(r)); /* counts and errors only, never message text */
  return new Response(JSON.stringify(r), { status: r.ok ? 200 : 500, headers: { "content-type": "application/json" } });
};
