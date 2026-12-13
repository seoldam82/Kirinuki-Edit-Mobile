import { uidOf } from "../lib/auth.js";
import { findVod } from "../lib/findvod.js";
export default async function handler(req, res) {
  if (req.method !== "POST") return res.status(405).end();
  if (!(await uidOf(req))) return res.status(401).end();
  try { res.setHeader("cache-control", "no-store"); return res.status(200).json(await findVod(req.body || {})); }
  catch (e) { return res.status(502).json({ ok: false, why: "다시보기 목록을 불러오지 못했습니다" }); }
}
