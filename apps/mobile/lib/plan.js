export const LIMITS = {
  standard: { open: 1, hlMax: 180, hl: 5, bytes: 1024 ** 3 },
  pro: { open: 5, hlMax: 600, hl: 10, bytes: 5 * 1024 ** 3 },
};
const pros = () => new Set(String(process.env.PRO_EMAILS || "").split(",").map(s => s.trim().toLowerCase()).filter(Boolean));
const gbs = () => new Map(String(process.env.QUOTA_GB || "").split(",").map(s => s.trim().toLowerCase().split(":"))
  .filter(([e, g]) => e && +g > 0).map(([e, g]) => [e, Math.round(+g * 1024 ** 3)]));
export function planOf(email, verified) {
  const e = verified && email ? String(email).toLowerCase() : "";
  const plan = e && pros().has(e) ? "pro" : "standard", bytes = e && gbs().get(e);
  return { plan, limits: bytes ? { ...LIMITS[plan], bytes } : LIMITS[plan] };
}
