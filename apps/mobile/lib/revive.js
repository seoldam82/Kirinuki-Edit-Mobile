import { fs, fire } from "./admin.js";
import { routineOf } from "./seal.js";
const MIN = 6e4, STALE = 15 * MIN, AGAIN = 60 * MIN;
export async function revive({ dry = false, uid: only = null } = {}) {
  const db = fs(), now = Date.now(), out = { checked: 0, stale: 0, fired: 0, cleared: 0, dry };
  const q = only ? await db.collection("queue").where("uid", "==", only).get() : await db.collection("queue").get();
  const byUid = new Map();
  for (const d of q.docs) {
    const x = d.data(); out.checked++;
    const r = (await db.doc(`users/${x.uid}/requests/${x.rid}`).get()).data();
    if (!r || r.state === "done" || r.state === "error") { if (!dry) await d.ref.delete().catch(() => {}); out.cleared++; continue; }
    const quiet = now - Math.max(r.updatedAt || 0, x.at || 0, r.createdAt || 0);
    if (quiet < STALE || now - (x.revivedAt || 0) < AGAIN) continue;
    out.stale++; if (!byUid.has(x.uid)) byUid.set(x.uid, []); byUid.get(x.uid).push(d);
  }
  for (const [uid, ds] of byUid) {
    const sref = db.doc(`secrets/${uid}`), s = (await sref.get()).data() || {};
    if (!s.routineId || !s.routineToken || s.broken || dry) continue;
    let r; try { r = await routineOf(sref, s); } catch { continue; }
    const x = ds[0].data();
    const code = await fire(r, `웹 대시보드 요청 처리: rid=${x.rid} (${x.kind || ""}) · 이어서`).catch(() => 0);
    if (code === 200) out.fired++;
    await Promise.all(ds.map(d => d.ref.update({ revivedAt: now, reviveCode: code }).catch(() => {})));
  }
  return out;
}
