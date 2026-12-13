import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
const key = () => {
  const k = process.env.SECRETS_KEY || "";
  if (k.length < 32) throw Object.assign(new Error("SECRETS_KEY not set"), { code: "no_key" });
  return createHash("sha256").update(k).digest();
};
export const sealed = v => typeof v === "string" && v.startsWith("v1:");
export function seal(plain) {
  const iv = randomBytes(12), c = createCipheriv("aes-256-gcm", key(), iv);
  const ct = Buffer.concat([c.update(String(plain), "utf8"), c.final()]);
  return "v1:" + Buffer.concat([iv, c.getAuthTag(), ct]).toString("base64url");
}
export function unseal(v) {
  if (!sealed(v)) return v;
  const b = Buffer.from(v.slice(3), "base64url"), d = createDecipheriv("aes-256-gcm", key(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  return Buffer.concat([d.update(b.subarray(28)), d.final()]).toString("utf8");
}
export async function routineOf(ref, data) {
  const tok = data.routineToken;
  if (!data.routineId || !tok) return null;
  if (!sealed(tok) && (process.env.SECRETS_KEY || "").length >= 32) await ref.set({ routineToken: seal(tok) }, { merge: true });
  return { routineId: data.routineId, routineToken: unseal(tok) };
}
