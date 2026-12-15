import { prune } from "../lib/prune.js";
import { revive } from "../lib/revive.js";
export default async function handler(req, res) {
  const key = process.env.CRON_SECRET;
  if (!key || req.headers.authorization !== `Bearer ${key}`) return res.status(401).end();
  try { const dry = req.query?.dry === "1", rv = await revive({ dry }).catch(e => ({ error: String(e.message || e).slice(0, 120) })); return res.json({ ...(await prune({ dry })), revive: rv }); }
  catch (e) { return res.status(500).json({ error: String(e.message || e).slice(0, 200) }); }
}
