import w from "./src/index.js";
const env = { PATH_KEY: "k" }; let id = 0;
const call = async (method, params) => (await (await w.fetch(new Request("https://x/k/mcp", { method: "POST", body: JSON.stringify({ jsonrpc: "2.0", id: ++id, method, params }) }), env)).json());
console.log((await call("initialize", {})).result.serverInfo.name, (await call("tools/list")).result.tools.length, "tools");
for (const [p, q] of [["chzzk", "게임"], ["soop", "게임"], ["twitch", "game"]]) {
  const t = Date.now(); const r = (await call("tools/call", { name: "search", arguments: { platform: p, q } })).result;
  const d = r.structuredContent; if (!d) { console.log(p, "ERR", r.content[0].text); continue; }
  console.log(p, d.channels.length, "ch", d.channels.reduce((a, c) => a + c.vods.length, 0), "vods", Date.now() - t, "ms");
  const im = (await call("tools/call", { name: "images", arguments: { urls: [d.channels[0].imgUrl, d.channels[0].vods[0]?.thumbUrl].filter(Boolean) } })).result.structuredContent;
  console.log(p, "images", Object.values(im.images).map(s => Math.round(s.length / 1024) + "KB").join(" "));
  const v = (await call("tools/call", { name: "vods", arguments: { platform: p, channel: d.channels[0].id, page: 1 } })).result.structuredContent;
  console.log(p, "page1", v.vods.length, v.more);
}
