import { check } from "../lib/r2.js";
import { uidOf } from "../lib/auth.js";
export default async function handler(req, res) {
  if (!(await uidOf(req))) return res.status(401).end();
  const e = process.env, has = k => !!e[k];
  const env = Object.fromEntries(["FIREBASE_PROJECT_ID", "KIRINUKI_TOOLS_URL", "R2_ACCOUNT_ID", "R2_ACCESS_KEY_ID", "R2_SECRET_ACCESS_KEY", "R2_BUCKET", "FIREBASE_SERVICE_ACCOUNT"].map(k => [k, has(k)]));
  let r2 = "skipped";
  if (env.R2_ACCOUNT_ID && env.R2_ACCESS_KEY_ID && env.R2_SECRET_ACCESS_KEY && env.R2_BUCKET) {
    try { await check(); r2 = "ok"; } catch (x) { r2 = x?.name || "error"; }
  }
  res.setHeader("cache-control", "no-store");
  res.status(200).json({ env, r2 });
}
