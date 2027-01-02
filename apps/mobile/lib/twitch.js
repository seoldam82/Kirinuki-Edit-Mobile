const GQL = "https://gql.twitch.tv/gql", CID = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const N_CH = 8, N_VOD = 20, MAX_VOD = 100;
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

export async function twSearch({ q }) {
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

export async function twVods({ channel, page = 0 }) {
  page = Math.max(0, page | 0);
  if (!LOGIN.test(String(channel)) || N_VOD * page >= MAX_VOD) return { vods: [], more: false };
  const n = Math.min(MAX_VOD, N_VOD * (page + 1)), u = (await users([String(channel)], n))[0];
  if (!u) return { vods: [], more: false };
  return { vods: (u.videos?.edges || []).map(e => vod(e.node)).slice(N_VOD * page), more: !!u.videos?.pageInfo?.hasNextPage && n < MAX_VOD };
}

export const twImg = u => { try { const x = new URL(u); return x.protocol === "https:" && x.hostname === "static-cdn.jtvnw.net"; } catch { return false; } };

export async function twImages({ urls }) {
  const out = {};
  await Promise.all((urls || []).slice(0, 40).map(async u => {
    if (!twImg(u)) return;
    try {
      const r = await fetch(u, { headers: { "User-Agent": "Mozilla/5.0" } });
      if (!r.ok || !twImg(r.url || u)) return;
      const b = new Uint8Array(await r.arrayBuffer());
      if (!b.length || b.length > 60_000) return;
      let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
      out[u] = `data:${r.headers.get("content-type") || "image/jpeg"};base64,${btoa(s)}`;
    } catch {}
  }));
  return { images: out };
}
