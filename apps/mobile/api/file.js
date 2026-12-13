import { uidOf } from "../lib/auth.js";
import { getUrl, ownKey } from "../lib/r2.js";
export default async function handler(req, res) {
  const uid = await uidOf(req), id = String(req.query.id || "");
  if (!uid) return res.status(401).end();
  if (!ownKey(uid, id)) return res.status(404).end();
  const dl = String(req.query.dl || "").slice(0, 120);
  res.setHeader("cache-control", dl ? "no-store" : "private, max-age=300");
  res.redirect(302, await getUrl(id, dl || undefined));
}
