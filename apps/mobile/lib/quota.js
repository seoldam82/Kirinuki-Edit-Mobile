import { FieldValue } from "firebase-admin/firestore";
import { fs } from "./admin.js";
import { listAll, prefixes, sizeOf, remove } from "./r2.js";
import { refsOf } from "./sweep.js";
export async function usage(uid) {
  return (await Promise.all(prefixes(uid).map(listAll))).flat().reduce((a, o) => a + o.size, 0);
}
export async function reserve(uid, size, quota) {
  const ref = fs().doc(`secrets/${uid}`);
  let used = (await ref.get()).data()?.usedBytes;
  if (typeof used !== "number" || used + size > quota) {
    used = await usage(uid);
    if (used + size > quota) { await ref.set({ usedBytes: used }, { merge: true }); return { ok: false, used, quota }; }
    await ref.set({ usedBytes: used + size }, { merge: true });
  } else await ref.update({ usedBytes: FieldValue.increment(size) });
  return { ok: true, used: used + size, quota };
}
export async function removeCounted(uid, key) {
  const size = await sizeOf(key);
  await remove(key);
  if (size) await fs().doc(`secrets/${uid}`).set({ usedBytes: FieldValue.increment(-size) }, { merge: true });
}
export async function filesOf(uid) {
  const where = new Map(), [lists] = await Promise.all([Promise.all(prefixes(uid).map(listAll)), refsOf(fs(), uid, where)]);
  const files = lists.flat().map(o => ({ ...o, doc: where.get(o.key) || null })), used = files.reduce((a, o) => a + o.size, 0);
  await fs().doc(`secrets/${uid}`).set({ usedBytes: used }, { merge: true });
  return { files, used };
}
export async function usedOf(uid) {
  const used = (await fs().doc(`secrets/${uid}`).get()).data()?.usedBytes;
  return typeof used === "number" ? Math.max(0, used) : usage(uid);
}
export const full = (r, kb = 1024 ** 3) => ({ error: "quota", used: r.used, quota: r.quota,
  message: `저장 공간이 부족합니다 (${(r.used / kb).toFixed(2)} / ${(r.quota / kb).toFixed(0)} GB) · 완료한 프로젝트나 다 본 추출을 지워 주세요` });
