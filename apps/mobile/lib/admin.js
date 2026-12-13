import { initializeApp, getApps, cert } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { createHash } from "node:crypto";
export function fs() {
  if (!getApps().length) initializeApp({ credential: cert(JSON.parse(process.env.FIREBASE_SERVICE_ACCOUNT || "{}")) });
  return getFirestore();
}
export const keyHash = k => createHash("sha256").update(k).digest("hex");
export async function fire({ routineId, routineToken }, text) {
  const f = await fetch(`https://api.anthropic.com/v1/claude_code/routines/${routineId}/fire`, {
    method: "POST",
    headers: { authorization: `Bearer ${routineToken}`, "anthropic-version": "2023-06-01", "content-type": "application/json" },
    body: JSON.stringify({ text }),
  });
  return f.status;
}
