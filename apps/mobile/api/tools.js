import { uidOf } from "../lib/auth.js";
import { twSearch, twVods, twImages, twImg } from "../lib/twitch.js";
const ALLOWED = new Set(["search", "vods", "images", "findvod"]);
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  if (!(await uidOf(req))) return res.status(401).end();
  const { name, args } = req.body || {};
  if (!ALLOWED.has(name)) return res.status(400).json({ error: "unknown tool" });
  const own = args?.platform === "twitch" ? { search: twSearch, vods: twVods }[name] : name === "images" && args?.urls?.length && args.urls.every(twImg) ? twImages : null;
  if (own) {
    res.setHeader("cache-control", "no-store");
    try { return res.status(200).json(await own(args)); } catch { return res.status(502).json({ error: "upstream" }); }
  }
  const url = process.env.KIRINUKI_TOOLS_URL;
  if (!url) return res.status(500).json({ error: "KIRINUKI_TOOLS_URL not set" });
  const r = await fetch(url, { method: "POST", headers: { "content-type": "application/json" },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args || {} } }) });
  const j = await r.json().catch(() => null);
  const out = j?.result;
  if (!out || out.isError) return res.status(502).json({ error: out?.content?.[0]?.text || "upstream" });
  res.setHeader("cache-control", "no-store");
  return res.status(200).json(out.structuredContent ?? JSON.parse(out.content[0].text));
}
