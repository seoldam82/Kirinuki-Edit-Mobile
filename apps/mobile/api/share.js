import { randomBytes, randomUUID } from "node:crypto";
import { userOf } from "../lib/auth.js";
import { fs } from "../lib/admin.js";
import { copy, remove, newKey, ownKey, getUrl } from "../lib/r2.js";
const CODE = /^[A-Za-z0-9]{10,16}$/;
const newCode = () => randomBytes(9).toString("base64").replace(/[^A-Za-z0-9]/g, "").slice(0, 12).padEnd(12, "x");
const snapKey = code => `etc/s${code}/${randomUUID()}`;
const assetsOf = d => [d.previewAsset, d.presetPack?.id, ...(d.fonts || []).map(f => f.id), ...(d.presetFiles || []).map(f => f.id)].filter(Boolean);
async function mapAssets(d, to) {
  const m = new Map();
  for (const id of assetsOf(d)) if (!m.has(id)) { const k = to(id); await copy(id, k); m.set(id, k); }
  const r = id => m.get(id) || null;
  return {
    previewAsset: d.previewAsset ? r(d.previewAsset) : null,
    presetPack: d.presetPack?.id ? { ...d.presetPack, id: r(d.presetPack.id) } : null,
    fonts: (d.fonts || []).filter(f => f.id).map(f => ({ name: f.name, size: f.size || 0, id: r(f.id) })),
    presetFiles: (d.presetFiles || []).filter(f => f.id).map(f => ({ name: f.name, ...(f.note ? { note: f.note } : {}), id: r(f.id) })),
  };
}
async function drop(db, code) {
  const ref = db.doc(`shares/${code}`), s = await ref.get();
  if (!s.exists) return;
  await Promise.all(assetsOf(s.data()).map(k => remove(k).catch(() => {})));
  await ref.delete();
}
export default async function handler(req, res) {
  res.setHeader("cache-control", "no-store");
  const db = fs(), b = req.body || {};
  if (req.method === "GET") {
    const code = String(req.query.code || "");
    if (!CODE.test(code)) return res.status(404).json({ error: "not_found" });
    const s = await db.doc(`shares/${code}`).get();
    if (!s.exists) return res.status(404).json({ error: "not_found" });
    const d = s.data();
    return res.json({ name: d.name, summary: d.summary || "", pack: !!d.presetPack, preview: d.previewAsset ? await getUrl(d.previewAsset) : null });
  }
  const u = await userOf(req); if (!u) return res.status(401).end();
  const uid = u.sub, mine = db.doc(`users/${uid}`);
  if (req.method === "POST" && b.sid) {
    const ref = mine.collection("presets").doc(String(b.sid)), s = await ref.get();
    if (!s.exists) return res.status(404).json({ error: "not_found" });
    const d = s.data();
    if (d.status !== "done" || !d.presetId) return res.status(400).json({ error: "not_ready" });
    if (assetsOf(d).some(id => !ownKey(uid, id))) return res.status(400).json({ error: "bad_asset" });
    if (d.share?.code && !b.renew) {
      const old = await db.doc(`shares/${d.share.code}`).get();
      if (old.exists && old.data().ver === d.updatedAt) return res.json({ code: d.share.code });
    }
    const code = d.share?.code && CODE.test(d.share.code) ? d.share.code : newCode();
    await drop(db, code);
    const a = await mapAssets(d, () => snapKey(code));
    await db.doc(`shares/${code}`).set({ kind: "preset", owner: uid, sid: s.id, name: d.name || "프리셋", summary: d.summary || "",
      presetId: d.presetId, foundFonts: d.foundFonts || [], ...a, ver: d.updatedAt || 0, createdAt: Date.now() });
    await ref.update({ share: { code, at: Date.now() } });
    return res.json({ code });
  }
  if (req.method === "POST" && b.code) {
    const code = String(b.code);
    if (!CODE.test(code)) return res.status(404).json({ error: "not_found" });
    const s = await db.doc(`shares/${code}`).get();
    if (!s.exists) return res.status(404).json({ error: "not_found" });
    const d = s.data();
    if (d.owner === uid) return res.status(400).json({ error: "own" });
    const have = await mine.collection("presets").where("sharedFrom", "==", code).limit(1).get();
    if (!have.empty) return res.json({ sid: have.docs[0].id, again: true });
    const a = await mapAssets(d, id => newKey(uid, id.startsWith("pv/") ? "pv" : "ref"));
    const sid = Date.now().toString(36) + randomBytes(3).toString("hex"), now = Date.now();
    await mine.collection("presets").doc(sid).set({ name: d.name, summary: d.summary, presetId: d.presetId, foundFonts: d.foundFonts || [],
      ...a, prompt: "", refs: [], status: "done", statusText: "공유받은 프리셋", sharedFrom: code, createdAt: now, updatedAt: now });
    return res.json({ sid });
  }
  if (req.method === "DELETE") {
    const ref = mine.collection("presets").doc(String(b.sid || req.query.sid || "")), s = await ref.get();
    if (!s.exists) return res.status(404).json({ error: "not_found" });
    const code = s.data().share?.code;
    if (code) { const sh = await db.doc(`shares/${code}`).get(); if (sh.exists && sh.data().owner === uid) await drop(db, code); }
    const { FieldValue } = await import("firebase-admin/firestore");
    await ref.update({ share: FieldValue.delete() });
    return res.json({ ok: true });
  }
  res.status(405).end();
}
