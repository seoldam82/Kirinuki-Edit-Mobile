import { fs } from "./admin.js";
import { ownKey, listAll, remove, prefixes } from "./r2.js";
const HOUR = 3600e3, GRACE = 24 * HOUR, QUICK = HOUR / 2, EVERY = 12 * HOUR, LONGEST = 6 * HOUR;
export async function refsOf(db, uid, where = null, deep = true) {
  const refs = new Set(); let at = "";
  const add = v => {
    if (typeof v === "string") { if (ownKey(uid, v)) { refs.add(v); if (where && !where.has(v)) where.set(v, at); } }
    else if (Array.isArray(v)) v.forEach(add);
    else if (v && typeof v === "object") Object.values(v).forEach(add);
  };
  const walk = async ref => {
    await Promise.all((await ref.listCollections()).map(async c => {
      const docs = await c.listDocuments();
      for (let i = 0; i < docs.length; i += 100) {
        for (const d of await db.getAll(...docs.slice(i, i + 100))) if (d.exists) { at = d.ref.path.split("/").slice(2).join("/"); add(d.data()); }
      }
      if (deep) for (let i = 0; i < docs.length; i += 25) await Promise.all(docs.slice(i, i + 25).map(walk));
    }));
  };
  await walk(db.doc(`users/${uid}`));
  return refs;
}
function began(r, now) {
  const taken = (Array.isArray(r.log) ? r.log : []).filter(e => e?.state === "taken").map(e => e.at || 0);
  return Math.max(r.createdAt || 0, r.wokeAt || 0, ...taken) || now;
}

export async function sweep(uid, { force = false, dry = false, quick = false } = {}) {
  const db = fs(), sec = db.doc(`secrets/${uid}`), now = Date.now();
  const last = (await sec.get()).data()?.sweptAt || 0;
  if (!force && !quick && now - last < EVERY) return { skipped: true, sweptAt: last };
  let cut = now - GRACE, busy = 0;
  if (quick) {
    cut = now - QUICK;
    const reqs = await db.collection(`users/${uid}/requests`).get();
    for (const d of reqs.docs) { const r = d.data(); if (["done", "error", "pending", "canceled"].includes(r.state) || now - (r.updatedAt || r.createdAt || 0) > HOUR) continue; busy++; cut = Math.min(cut, Math.max(began(r, now), now - LONGEST) - QUICK); }
  }
  const refs = await refsOf(db, uid);
  const objs = (await Promise.all(prefixes(uid).map(listAll))).flat();
  const gone = objs.filter(o => !refs.has(o.key) && o.at < cut);
  let freed = 0, failed = 0;
  if (!dry) for (let i = 0; i < gone.length; i += 10) {
    await Promise.all(gone.slice(i, i + 10).map(o => remove(o.key).then(() => { freed += o.size; }, () => { failed++; })));
  }
  const total = objs.reduce((a, o) => a + o.size, 0);
  const kept = objs.filter(o => !refs.has(o.key)).length - gone.length;
  const out = { files: objs.length, refs: refs.size, orphans: gone.length, kept, busy, freed, failed, used: total - freed, dry };
  if (!dry) await sec.set({ sweptAt: now, usedBytes: out.used }, { merge: true });
  return out;
}
