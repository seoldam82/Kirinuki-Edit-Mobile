const UA = { "User-Agent": "Mozilla/5.0" };
const MAX = 61200;
async function get(u) { const r = await fetch(u, { headers: UA }); if (!r.ok) throw new Error(`upstream ${r.status}`); return r.json(); }
const kst = s => Date.parse(s.replace(" ", "T") + "+09:00") / 1000;
async function startOf(no) {
  const d = (await get(`https://api.chzzk.naver.com/service/v2/videos/${no}`)).content;
  if (!d?.liveOpenDate) return null;
  let t = kst(d.liveOpenDate);
  for (const o of [d.prevVideo, d.nextVideo]) if (o && d.livePv && o.livePv === d.livePv && Math.abs((o.duration || 0) - MAX) <= 1) t += o.duration;
  return t;
}
export async function findVod({ platform, channel, main, times }) {
  if (platform !== "chzzk" || main?.platform !== "chzzk") return { ok: false, why: "SOOP은 아직 이름으로 찾지 못합니다 · 다시보기 링크로 넣어 주세요" };
  const S = await startOf(main.vod);
  if (S == null) return { ok: false, why: "메인 다시보기의 방송 시각을 몰라 찾을 수 없습니다" };
  const walls = (times?.length ? times : [0]).map(t => S + t), lo = Math.min(...walls), hi = Math.max(...walls);
  const list = (await get(`https://api.chzzk.naver.com/service/v1/channels/${encodeURIComponent(channel)}/videos?sortType=LATEST&pagingType=PAGE&page=0&size=30&videoType=REPLAY`)).content?.data || [];
  const cand = list.filter(v => { const pub = kst(v.publishDate || "1970-01-01 00:00:00"); return pub >= lo - 3600 && pub - (v.duration || 0) <= hi + 86400 && String(v.videoNo) !== String(main.vod); });
  let best = null;
  await Promise.all(cand.slice(0, 8).map(async v => {
    const st = await startOf(v.videoNo).catch(() => null); if (st == null) return;
    const hit = walls.filter(w => w >= st && w <= st + (v.duration || 0)).length;
    if (hit && (!best || hit > best.hit)) best = { hit, v, st };
  }));
  if (!best) return { ok: false, why: "이 채널에서 같은 시간대 다시보기를 찾지 못했습니다" };
  return { ok: true, vod: String(best.v.videoNo), title: best.v.videoTitle || "", covers: best.hit, of: walls.length, meta: +(S - best.st).toFixed(3) };
}
