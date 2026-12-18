/* Daily: refresh the Hub's Reporting data (Shopify, Meta Ads, stock tracker) at 5:00 am Toronto time. */
import { runSync } from "../lib/reports-sync.mjs";
export default async () => {
  const r = await runSync(process.env, { by: "daily job" });
  console.log("reports-sync", JSON.stringify(r));
  return new Response(JSON.stringify(r), { status: r.ok ? 200 : 500, headers: { "content-type": "application/json" } });
};
export const config = { schedule: "0 10 * * *" };
