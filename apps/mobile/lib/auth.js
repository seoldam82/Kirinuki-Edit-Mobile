import { createRemoteJWKSet, jwtVerify } from "jose";
const JWKS = createRemoteJWKSet(new URL("https://www.googleapis.com/service_accounts/v1/jwk/securetoken@system.gserviceaccount.com"));
export async function userOf(req) {
  const pid = process.env.FIREBASE_PROJECT_ID;
  const h = req.headers.authorization || "", c = /(?:^|;\s*)kt=([^;]+)/.exec(req.headers.cookie || "");
  const tok = h.startsWith("Bearer ") ? h.slice(7) : c?.[1];
  if (!tok || !pid) return null;
  try {
    const { payload } = await jwtVerify(tok, JWKS, { issuer: `https://securetoken.google.com/${pid}`, audience: pid });
    return payload.sub ? payload : null;
  } catch { return null; }
}
export async function uidOf(req) { return (await userOf(req))?.sub || null; }
