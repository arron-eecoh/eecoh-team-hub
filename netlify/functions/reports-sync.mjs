/* Daily: refresh the Hub's Shopify numbers in Reporting and save yesterday's Clarity numbers (landing page), 10:00 UTC (5:00 am Toronto, 6:00 in summer).
   Meta and the stock tracker come from the daily Claude task, not from here. */
import { runSync } from "../lib/reports-sync.mjs";
export default async () => {
  const r = await runSync(process.env, { by: "daily job", clarity: true });
  console.log("reports-sync", JSON.stringify(r));
  return new Response(JSON.stringify(r), { status: r.ok ? 200 : 500, headers: { "content-type": "application/json" } });
};
export const config = { schedule: "0 10 * * *" };
