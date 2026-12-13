import { prune } from "../lib/prune.js";
export default async function handler(req, res) {
  const key = process.env.CRON_SECRET;
  if (!key || req.headers.authorization !== `Bearer ${key}`) return res.status(401).end();
  try { return res.json(await prune({ dry: req.query?.dry === "1" })); }
  catch (e) { return res.status(500).json({ error: String(e.message || e).slice(0, 200) }); }
}
