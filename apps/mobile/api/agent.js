import { fs, keyHash } from "../lib/admin.js";
import { getAuth } from "firebase-admin/auth";
import { planOf } from "../lib/plan.js";
import { putUrl, getUrl, newKey, ownKey } from "../lib/r2.js";
const AGENT_MAX = 1024 ** 3;
import { reserve, removeCounted, full, usedOf } from "../lib/quota.js";
import { sweep } from "../lib/sweep.js";
const okPath = p => typeof p === "string" && /^[\w-]+(\/[\w.@-]+)*$/.test(p) && !p.includes("..");
const snap = d => ({ id: d.id, exists: d.exists, data: d.exists ? d.data() : null });
const fail = (res, e) => e?.code === 8 || /RESOURCE_EXHAUSTED|quota exceeded/i.test(String(e?.message || e))
  ? res.status(503).json({ error: "Firestore quota exceeded" })
  : res.status(500).json({ error: String(e?.message || e).slice(0, 300) });
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  const key = (req.headers.authorization || "").replace(/^Bearer /, "");
  if (!/^kek_[\w-]{20,}$/.test(key)) return res.status(401).end();
  const db = fs();
  let k;
  try { k = await db.doc(`agentKeys/${keyHash(key)}`).get(); } catch (e) { return fail(res, e); }
  if (!k.exists) return res.status(401).end();
  const uid = k.data().uid, root = `users/${uid}/`, b = req.body || {};
  const mine = id => ownKey(uid, id);
  try {
    switch (b.op) {
      case "whoami": {
        await db.doc(`secrets/${uid}`).set({ seenAt: Date.now() }, { merge: true });
        const u = await getAuth().getUser(uid).catch(() => null);
        return res.json({ uid, ...planOf(u?.email, !!u?.emailVerified), used: await usedOf(uid).catch(() => null) });
      }
      case "env": {
        const ENV = ["npm", "torch", "whisper", "models", "fonts", "u2net"];
        const missing = Array.isArray(b.missing) ? ENV.filter(c => b.missing.includes(c)) : ENV;
        const env = { ok: !missing.length, missing, at: Date.now() };
        await db.doc(`secrets/${uid}`).set({ env, seenAt: env.at }, { merge: true });
        return res.json({ ok: true, env });
      }
      case "get": if (!okPath(b.path)) break; return res.json(snap(await db.doc(root + b.path).get()));
      case "set": if (!okPath(b.path)) break; await db.doc(root + b.path).set(b.data || {}, { merge: !!b.merge }); return res.json({ ok: true });
      case "update": if (!okPath(b.path)) break; await db.doc(root + b.path).update(b.data || {}); return res.json({ ok: true });
      case "delete": if (!okPath(b.path)) break; await db.doc(root + b.path).delete(); return res.json({ ok: true });
      case "list": {
        if (!okPath(b.path)) break;
        let q = db.collection(root + b.path);
        if (b.orderBy) q = q.orderBy(b.orderBy, b.desc ? "desc" : "asc");
        return res.json({ docs: (await q.limit(Math.min(+b.limit || 50, 500)).get()).docs.map(snap) });
      }
      case "queue": {
        await db.doc(`secrets/${uid}`).set({ seenAt: Date.now() }, { merge: true });
        const docs = (await db.collection("queue").where("uid", "==", uid).limit(50).get()).docs.map(snap);
        return res.json({ docs: docs.sort((a, c) => a.data.at - c.data.at) });
      }
      case "dequeue": if (!/^[\w-]{1,64}$/.test(b.rid || "")) break; await db.doc(`queue/${uid}_${b.rid}`).delete(); return res.json({ ok: true });
      case "putUrl": {
        if (!Number.isInteger(b.size) || b.size <= 0 || b.size > AGENT_MAX) break;
        const u = await getAuth().getUser(uid).catch(() => null), q = await reserve(uid, b.size, planOf(u?.email, !!u?.emailVerified).limits.bytes);
        if (!q.ok) return res.status(507).json(full(q));
        const id = newKey(uid, b.kind); return res.json({ id, putUrl: await putUrl(id, String(b.type || "application/octet-stream").slice(0, 100), b.size) });
      }
      case "getUrl": if (!mine(b.id)) break; return res.json({ url: await getUrl(b.id, b.name ? String(b.name).slice(0, 120) : undefined) });
      case "sweep": return res.json(await sweep(uid, { force: !!b.force, dry: !!b.dry, quick: !!b.quick }));
      case "removeFile": if (!mine(b.id)) break; await removeCounted(uid, b.id); return res.json({ ok: true });
      case "highlight": {
        const { scoreHighlight } = await import("../lib/highlight.js");
        return res.json(await scoreHighlight(b));
      }
    }
    return res.status(400).json({ error: "bad op or path" });
  } catch (e) { return fail(res, e); }
}
