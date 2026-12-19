import { randomBytes } from "node:crypto";
import { uidOf } from "../lib/auth.js";
import { fs, keyHash, fire } from "../lib/admin.js";
import { seal, routineOf } from "../lib/seal.js";
export default async function handler(req, res) {
  const uid = await uidOf(req); if (!uid) return res.status(401).end();
  res.setHeader("cache-control", "no-store");
  const db = fs(), ref = db.doc(`secrets/${uid}`), cur = (await ref.get()).data() || {};
  if (req.method === "GET") return res.json({ routine: !!(cur.routineId && cur.routineToken), key: !!cur.keyHash, broken: !!cur.broken, seenAt: cur.seenAt || 0, env: cur.env || null });
  if (req.method !== "POST") return res.status(405).end();
  const b = req.body || {};
  if (b.test) {
    let r; try { r = await routineOf(ref, cur); } catch { return res.status(500).json({ ok: false, code: "server key" }); }
    if (!r) return res.json({ ok: false, code: "setup" });
    const code = await fire(r, "웹 대시보드 연결 확인 (ping)");
    if (code === 200 || code === 429) { await ref.set({ broken: false }, { merge: true }); return res.json({ ok: true, rateLimited: code === 429 }); }
    if ([401, 403, 404, 410].includes(code)) await ref.set({ broken: true }, { merge: true });
    return res.json({ ok: false, code });
  }
  if (b.newKey) {
    const key = "kek_" + randomBytes(24).toString("base64url"), h = keyHash(key);
    if (cur.keyHash) await db.doc(`agentKeys/${cur.keyHash}`).delete();
    await db.doc(`agentKeys/${h}`).set({ uid, at: Date.now() });
    await ref.set({ keyHash: h }, { merge: true });
    return res.json({ key });
  }
  const id = String(b.routineId || "").trim(), tok = String(b.routineToken || "").trim();
  if (!/^trig_\w{8,64}$/.test(id)) return res.status(400).json({ error: "routineId" });
  if (!/^\S{20,400}$/.test(tok)) return res.status(400).json({ error: "routineToken" });
  let sealedTok; try { sealedTok = seal(tok); } catch { return res.status(500).json({ error: "server key missing" }); }
  await ref.set({ routineId: id, routineToken: sealedTok, broken: false, at: Date.now() }, { merge: true });
  return res.json({ ok: true });
}
