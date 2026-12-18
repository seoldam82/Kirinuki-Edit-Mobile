import { getAuth } from "firebase-admin/auth";
import { fs } from "./admin.js";
import { listAll, remove, prefixes } from "./r2.js";
const DAY = 864e5, IDLE = 30 * DAY;
const keep = () => new Set(String(process.env.KEEP_EMAILS || "").split(",").map(x => x.trim().toLowerCase()).filter(Boolean));
const t = v => { const n = typeof v === "number" ? v : Date.parse(v || ""); return Number.isFinite(n) ? n : 0; };
export async function seen(uid) { await fs().doc(`secrets/${uid}`).set({ seenAt: Date.now() }, { merge: true }); }
export async function wipe(uid) {
  const db = fs();
  const objs = (await Promise.all(prefixes(uid).map(listAll))).flat();
  for (let i = 0; i < objs.length; i += 20) await Promise.all(objs.slice(i, i + 20).map(o => remove(o.key).catch(() => {})));
  const sh = await db.collection("shares").where("owner", "==", uid).get();
  for (const d of sh.docs) { const x = d.data();
    await Promise.all([x.previewAsset, x.presetPack?.id, ...(x.fonts || []).map(f => f.id), ...(x.presetFiles || []).map(f => f.id)].filter(Boolean).map(k => remove(k).catch(() => {})));
    await d.ref.delete(); }
  await db.recursiveDelete(db.doc(`users/${uid}`));
  for (const c of ["agentKeys", "queue"]) {
    const s = await db.collection(c).where("uid", "==", uid).get();
    await Promise.all(s.docs.map(d => d.ref.delete()));
  }
  await db.doc(`secrets/${uid}`).delete();
  await db.doc(`wiped/${uid}`).set({ at: Date.now() });
  await getAuth().deleteUser(uid).catch(e => { if (e?.code !== "auth/user-not-found") throw e; });
  return objs.length;
}
export async function prune({ dry = false } = {}) {
  fs();
  const now = Date.now(), K = keep(), out = { users: 0, kept: 0, idle: [], wiped: 0, files: 0, failed: 0, dry };
  let page;
  do {
    page = await getAuth().listUsers(1000, page?.pageToken);
    for (const u of page.users) {
      out.users++;
      if (u.email && u.emailVerified && K.has(u.email.toLowerCase())) { out.kept++; continue; }
      const sec = (await fs().doc(`secrets/${u.uid}`).get()).data() || {};
      const last = Math.max(t(u.metadata.lastRefreshTime), t(u.metadata.lastSignInTime), t(u.metadata.creationTime), t(sec.seenAt));
      if (now - last < IDLE) continue;
      out.idle.push({ uid: u.uid, days: Math.floor((now - last) / DAY) });
      if (dry) continue;
      try { out.files += await wipe(u.uid); out.wiped++; } catch { out.failed++; }
    }
  } while (page.pageToken);
  return out;
}
