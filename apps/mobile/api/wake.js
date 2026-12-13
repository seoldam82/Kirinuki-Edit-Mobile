import { uidOf } from "../lib/auth.js";
import { fs, fire } from "../lib/admin.js";
import { routineOf } from "../lib/seal.js";
import { seen } from "../lib/prune.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const uid = await uidOf(req); if (!uid) return res.status(401).end();
  const { rid, kind = "" } = req.body || {};
  if (!/^[\w-]{1,64}$/.test(rid || "")) return res.status(400).json({ error: "rid" });
  const db = fs(); await seen(uid).catch(() => {});
  if (!(await db.doc(`users/${uid}/requests/${rid}`).get()).exists) return res.status(404).json({ error: "no request" });
  const sref = db.doc(`secrets/${uid}`), s = (await sref.get()).data() || {};
  if (!s.routineId || !s.routineToken || !s.keyHash) return res.status(412).json({ error: "setup" });
  let r; try { r = await routineOf(sref, s); } catch { return res.status(500).json({ error: "server key" }); }
  await db.doc(`queue/${uid}_${rid}`).set({ uid, rid, kind: String(kind).slice(0, 32), at: Date.now() });
  const code = await fire(r, `웹 대시보드 요청 처리: rid=${rid} (${kind})`);
  if (code === 200 || code === 429) return res.status(200).json({ queued: true, fired: code === 200 });
  if ([401, 403, 404, 410].includes(code)) { await db.doc(`secrets/${uid}`).set({ broken: true }, { merge: true }); return res.status(424).json({ error: "routine " + code }); }
  return res.status(502).json({ error: "fire " + code });
}
