import { userOf } from "../lib/auth.js";
import { fs } from "../lib/admin.js";
import { remove } from "../lib/r2.js";
export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  if (req.method !== "DELETE") return res.status(405).end();
  const u = await userOf(req); if (!u) return res.status(401).end();
  const db = fs(), ref = db.doc(`users/${u.sub}/presets/${String((req.body || {}).sid || "")}`), s = await ref.get();
  if (!s.exists) return res.status(404).json({ error: "not_found" });
  const code = s.data().share?.code;
  if (code && /^[A-Za-z0-9]{10,16}$/.test(code)) {
    const sh = await db.doc(`shares/${code}`).get();
    if (sh.exists && sh.data().owner === u.sub) {
      const x = sh.data();
      await Promise.all([x.previewAsset, x.presetPack?.id, ...(x.fonts || []).map(f => f.id), ...(x.presetFiles || []).map(f => f.id)].filter(Boolean).map(k => remove(k).catch(() => {})));
      await sh.ref.delete();
    }
  }
  const { FieldValue } = await import("firebase-admin/firestore");
  await ref.update({ share: FieldValue.delete() });
  res.json({ ok: true });
}
