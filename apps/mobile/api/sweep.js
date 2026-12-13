import { uidOf } from "../lib/auth.js";
import { sweep } from "../lib/sweep.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const uid = await uidOf(req); if (!uid) return res.status(401).end();
  try { return res.json(await sweep(uid, { quick: req.query?.quick === "1" })); }
  catch (e) { return res.status(500).json({ error: String(e.message || e).slice(0, 200) }); }
}
