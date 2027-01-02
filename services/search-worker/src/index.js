const UA = { "User-Agent": "Mozilla/5.0" };
const N_CH = 8, N_VOD = 20;

async function get(url) {
  const r = await fetch(url, { headers: UA });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  return r.json();
}

async function chzzkVods(cid, page = 0) {
  const c = (await get(`https://api.chzzk.naver.com/service/v1/channels/${cid}/videos?sortType=LATEST&pagingType=PAGE&page=${page}&size=${N_VOD}`)).content;
  const vods = (c.data || []).map(v => ({ no: v.videoNo, title: v.videoTitle || "", date: (v.publishDate || "").slice(0, 10),
    dur: v.duration ?? null, thumbUrl: v.thumbnailImageUrl || null }));
  return { vods, more: (page + 1) * N_VOD < (c.totalCount || 0) };
}

async function soopVods(uid, page = 1) {
  const d = await get(`https://chapi.sooplive.co.kr/api/${encodeURIComponent(uid)}/vods/review?page=${page}&per_page=${N_VOD}&orderby=reg_date`);
  const vods = (d.data || []).map(v => {
    const ms = (v.ucc || {}).total_file_duration;
    let t = (v.ucc || {}).thumb || null; if (t && t.startsWith("//")) t = "https:" + t;
    return { no: v.title_no, title: v.title_name || "", date: (v.reg_date || "").slice(0, 10),
      dur: typeof ms === "number" ? Math.round(ms / 1000) : null, thumbUrl: t };
  });
  const m = d.meta || {};
  return { vods, more: (m.current_page || page) < (m.last_page || 0) };
}

const GQL = "https://gql.twitch.tv/gql", CID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const MAX_VOD = 100;
const SUGGEST = "2749d8bc89a2ddd37518e23742a4287becd3064c40465d8b57317cabd0efe096";
const USERS = `query($logins: [String!]!, $n: Int!) { users(logins: $logins) { id login displayName followers { totalCount } profileImageURL(width: 70) roles { isPartner } videos(first: $n, type: ARCHIVE, sort: TIME) { edges { node { id title publishedAt lengthSeconds previewThumbnailURL(width: 192, height: 108) } } pageInfo { hasNextPage } } } }`;
const LOGIN = /^[A-Za-z0-9_]{2,25}$/;

async function gql(body) {
  const r = await fetch(GQL, { method: "POST", headers: { "Client-ID": CID, "Content-Type": "application/json", "User-Agent": "Mozilla/5.0" }, body: JSON.stringify(body) });
  if (!r.ok) throw new Error(`upstream ${r.status}`);
  const j = await r.json();
  if (j.errors?.length) throw new Error(j.errors[0].message || "upstream");
  return j.data || {};
}

const kdate = s => { const t = Date.parse(s); return Number.isFinite(t) ? new Date(t + 9 * 3600e3).toISOString().slice(0, 10) : ""; };
const vod = v => ({ no: v.id, title: v.title || "", date: kdate(v.publishedAt), dur: v.lengthSeconds ?? null,
  thumbUrl: v.previewThumbnailURL && !v.previewThumbnailURL.includes("404_processing") ? v.previewThumbnailURL : null });
const users = async (logins, n) => ((await gql({ query: USERS, variables: { logins, n } })).users || []).filter(Boolean);

async function twSearch({ q }) {
  q = String(q || "").trim();
  const m = q.match(/twitch\.tv\/([A-Za-z0-9_]{2,25})\/?(?:[?#]|$)/i); if (m) q = m[1];
  const exact = LOGIN.test(q) ? q.toLowerCase() : null;
  const sug = await gql({ operationName: "SearchTray_SearchSuggestions", variables: { queryFragment: q, requestID: "ke", withOfflineChannelContent: true, includeIsDJ: false },
    extensions: { persistedQuery: { version: 1, sha256Hash: SUGGEST } } }).catch(e => { if (!exact) throw e; return null; });
  const logins = [...new Set([exact, ...(sug?.searchSuggestions?.edges || []).map(e => e?.node?.content?.login)].filter(x => x && LOGIN.test(x)))].slice(0, N_CH + 4);
  if (!logins.length) return { platform: "twitch", channels: [] };
  const us = await users(logins, N_VOD);
  us.sort((a, b) => (b.followers?.totalCount || 0) - (a.followers?.totalCount || 0));
  const top = us.slice(0, N_CH), own = us.find(u => u.login === exact);
  if (own && !top.includes(own)) top[N_CH - 1] = own;
  return { platform: "twitch", channels: top.map(u => {
    const vods = (u.videos?.edges || []).map(e => vod(e.node)), nm = u.displayName || u.login;
    return { id: u.login, name: nm.toLowerCase() === u.login ? nm : `${nm} (${u.login})`, followers: u.followers?.totalCount ?? null, verified: !!u.roles?.isPartner,
      imgUrl: u.profileImageURL || null, vods, more: !!u.videos?.pageInfo?.hasNextPage, last: vods[0]?.date || null, count: vods.length };
  }) };
}

async function twVods({ channel, page = 0 }) {
  page = Math.max(0, page | 0);
  if (!LOGIN.test(String(channel)) || N_VOD * page >= MAX_VOD) return { vods: [], more: false };
  const n = Math.min(MAX_VOD, N_VOD * (page + 1)), u = (await users([String(channel)], n))[0];
  if (!u) return { vods: [], more: false };
  return { vods: (u.videos?.edges || []).map(e => vod(e.node)).slice(N_VOD * page), more: !!u.videos?.pageInfo?.hasNextPage && n < MAX_VOD };
}

async function search({ platform, q }) {
  if (platform === "twitch") return twSearch({ q });
  let chans;
  if (platform === "chzzk") {
    const d = await get("https://api.chzzk.naver.com/service/v1/search/channels?" + new URLSearchParams({ keyword: q, offset: 0, size: N_CH }));
    chans = d.content.data.map(x => x.channel).map(ch => ({ id: ch.channelId, name: ch.channelName, followers: ch.followerCount ?? null,
      verified: !!ch.verifiedMark, imgUrl: ch.channelImageUrl || null }));
  } else {
    const d = await get("https://sch.sooplive.co.kr/api.php?" + new URLSearchParams({ m: "bjSearch", v: "3.0", szKeyword: q, nListCnt: N_CH }));
    chans = (d.DATA || []).map(x => {
      let img = x.station_logo || null; if (img && img.startsWith("//")) img = "https:" + img;
      return { id: x.user_id, name: x.user_nick || x.user_id, followers: +(x.favorite_cnt || 0), verified: false, imgUrl: img };
    });
  }
  const lists = await Promise.all(chans.map(c => vods({ platform, channel: c.id, page: 0 }).catch(() => ({ vods: [], more: false }))));
  return { platform, channels: chans.map((c, i) => ({ ...c, vods: lists[i].vods, more: lists[i].more,
    last: lists[i].vods[0]?.date || null, count: lists[i].vods.length })) };
}

function vods({ platform, channel, page = 0 }) {
  if (platform === "twitch") return twVods({ channel, page });
  return platform === "chzzk" ? chzzkVods(channel, page) : soopVods(channel, page + 1);
}

const IMG_HOSTS = ["pstatic.net", "akamaized.net", "sooplive.co.kr", "sooplive.com", "afreecatv.com", "jtvnw.net"];
const imgOk = u => { try { const x = new URL(u); return x.protocol === "https:" && IMG_HOSTS.some(h => x.hostname === h || x.hostname.endsWith("." + h)); } catch { return false; } };

async function images({ urls, kind }) {
  const out = {};
  await Promise.all((urls || []).slice(0, 40).map(async u => {
    if (!imgOk(u)) return;
    try {
      let r = null;
      const host = new URL(u).hostname, t = host.startsWith("nng-phinf") ? (kind === "avatar" ? "f60_60" : "f160_90")
        : host.startsWith("video-phinf") ? "w160" : null;
      if (t) { const x = new URL(u); x.searchParams.set("type", t); r = await fetch(x, { headers: UA }); }
      if (!r || !r.ok) r = await fetch(u, { headers: UA });
      if (!r.ok || !imgOk(r.url || u)) return;
      let b = new Uint8Array(await r.arrayBuffer());
      if (b.length > 60_000) {
        const [w, h] = kind === "avatar" ? [96, 96] : [192, 108];
        r = await fetch("https://wsrv.nl/?" + new URLSearchParams({ url: u, w, h, fit: "cover", output: "jpg", q: 72 }), { headers: UA });
        if (!r.ok) return;
        b = new Uint8Array(await r.arrayBuffer());
        if (b.length > 60_000) return;
      }
      let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      out[u] = `data:${r.headers.get("content-type") || "image/jpeg"};base64,${btoa(s)}`;
    } catch {}
  }));
  return { images: out };
}

const MAX = 61200;
const kst = s => Date.parse(s.replace(" ", "T") + "+09:00") / 1000;
async function startOf(no) {
  const d = (await get(`https://api.chzzk.naver.com/service/v2/videos/${no}`)).content;
  if (!d?.liveOpenDate) return null;
  let t = kst(d.liveOpenDate);
  for (const o of [d.prevVideo, d.nextVideo]) if (o && d.livePv && o.livePv === d.livePv && Math.abs((o.duration || 0) - MAX) <= 1) t += o.duration;
  return t;
}
async function findVod({ platform, channel, main, times }) {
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

const PLAT = { type: "string", enum: ["chzzk", "soop", "twitch"] };
const TOOLS = [
  { name: "findvod", description: "Find the replay of a channel that covers the given times of a main replay.", fn: findVod,
    inputSchema: { type: "object", properties: { platform: PLAT, channel: { type: "string" }, main: { type: "object" }, times: { type: "array", items: { type: "number" } } }, required: ["platform", "channel", "main"] } },
  { name: "search", description: "Find channels by nickname with each channel's latest replays.", fn: search,
    inputSchema: { type: "object", properties: { platform: PLAT, q: { type: "string" } }, required: ["platform", "q"] } },
  { name: "vods", description: "One page of a channel's replays (page 0 = latest).", fn: vods,
    inputSchema: { type: "object", properties: { platform: PLAT, channel: { type: "string" }, page: { type: "integer" } }, required: ["platform", "channel"] } },
  { name: "images", description: "Fetch up to 40 picture URLs as data URIs.", fn: images,
    inputSchema: { type: "object", properties: { urls: { type: "array", items: { type: "string" } }, kind: { type: "string", enum: ["avatar", "thumb"] } }, required: ["urls"] } },
];

async function rpc(m) {
  const ok = result => ({ jsonrpc: "2.0", id: m.id, result });
  switch (m.method) {
    case "initialize":
      return ok({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} },
        serverInfo: { name: "kirinuki-tools", version: "1.0.0" } });
    case "ping": return ok({});
    case "tools/list": return ok({ tools: TOOLS.map(({ fn, ...t }) => t) });
    case "tools/call": {
      const t = TOOLS.find(x => x.name === m.params?.name);
      if (!t) return { jsonrpc: "2.0", id: m.id, error: { code: -32602, message: "unknown tool" } };
      try {
        const data = await t.fn(m.params.arguments || {});
        return ok({ content: [{ type: "text", text: JSON.stringify(data) }], structuredContent: data });
      } catch (e) {
        return ok({ content: [{ type: "text", text: String(e.message || e) }], isError: true });
      }
    }
    default:
      return m.id === undefined ? null : { jsonrpc: "2.0", id: m.id, error: { code: -32601, message: "method not found" } };
  }
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    if (!env.PATH_KEY || url.pathname !== `/${env.PATH_KEY}/mcp`) return new Response("not found", { status: 404 });
    if (req.method === "GET") return new Response(null, { status: 405, headers: { Allow: "POST" } });
    if (req.method === "DELETE") return new Response(null, { status: 200 });
    if (req.method !== "POST") return new Response(null, { status: 405 });
    let body; try { body = await req.json(); } catch { return new Response("bad json", { status: 400 }); }
    const msgs = Array.isArray(body) ? body : [body];
    const res = (await Promise.all(msgs.map(rpc))).filter(Boolean);
    if (!res.length) return new Response(null, { status: 202 });
    return Response.json(Array.isArray(body) ? res : res[0]);
  },
};
