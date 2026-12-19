import { createDecipheriv, createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import { HL } from "./hl.enc.js";
let mod = null;
async function load() {
  if (mod) return mod;
  const k = (process.env.HL_KEY || "").trim();
  if (k.length < 32) throw Object.assign(new Error("HL_KEY not set"), { code: "no_key" });
  const b = Buffer.from(HL.slice(3), "base64url");
  const d = createDecipheriv("aes-256-gcm", createHash("sha256").update(k).digest(), b.subarray(0, 12));
  d.setAuthTag(b.subarray(12, 28));
  const src = Buffer.concat([d.update(b.subarray(28)), d.final()]);
  mod = await import("data:text/javascript;base64," + src.toString("base64"));
  return mod;
}
export async function scoreHighlight(body) {
  const input = typeof body?.gz === "string"
    ? JSON.parse(gunzipSync(Buffer.from(body.gz, "base64"), { maxOutputLength: 256 * 1024 ** 2 }).toString("utf8"))
    : body?.data;
  if (!input || !Array.isArray(input.chats)) throw Object.assign(new Error("bad highlight input"), { code: "bad_input" });
  return (await load()).score(input);
}
