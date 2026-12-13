import { userOf } from "../lib/auth.js";
import { planOf } from "../lib/plan.js";
import { usedOf, filesOf } from "../lib/quota.js";
import { seen } from "../lib/prune.js";
import { fs } from "../lib/admin.js";
export default async function handler(req, res) {
  const u = await userOf(req); if (!u) return res.status(401).end();
  res.setHeader("cache-control", "no-store");
  if ((await fs().doc(`wiped/${u.sub}`).get().catch(() => null))?.exists) return res.status(401).json({ error: "wiped" });
  await seen(u.sub).catch(() => {});
  const plan = planOf(u.email, u.email_verified === true);
  if (req.query?.files) { const r = await filesOf(u.sub); return res.json({ ...plan, ...r }); }
  res.json({ ...plan, used: await usedOf(u.sub).catch(() => null) });
}
