import { userOf } from "../lib/auth.js";
import { planOf } from "../lib/plan.js";
import { putUrl, newKey, ownKey, MAX_UPLOAD } from "../lib/r2.js";
import { reserve, removeCounted, full } from "../lib/quota.js";
export default async function handler(req, res) {
  const u = await userOf(req), uid = u?.sub; if (!uid) return res.status(401).end();
  if (req.method === "POST") {
    const { type = "application/octet-stream", size, kind } = req.body || {};
    if (!Number.isInteger(size) || size <= 0) return res.status(400).json({ error: "size" });
    if (size > MAX_UPLOAD) return res.status(413).json({ error: "too large" });
    const r = await reserve(uid, size, planOf(u.email, u.email_verified === true).limits.bytes);
    if (!r.ok) return res.status(507).json(full(r));
    const id = newKey(uid, kind);
    return res.status(200).json({ id, putUrl: await putUrl(id, String(type).slice(0, 100), size) });
  }
  if (req.method === "DELETE") {
    const id = String(req.query.id || "");
    if (!ownKey(uid, id)) return res.status(404).end();
    await removeCounted(uid, id); return res.status(204).end();
  }
  return res.status(405).end();
}
