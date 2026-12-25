const $ = id => document.getElementById(id);
const MiB = 1024 * 1024;
const LABEL = {queued:"대기", uploading:"업로드 중", working:"처리 중", preview:"미리보기", rendering:"렌더 중", done:"완료", error:"오류"};
let db = null, assets = null;
let PLAN = "standard", LIM = {open: 1, hlMax: 180, hl: 5}, USED = null;
let projects = [];
let highlights = [];
let curHl = null;
let presets = [];
let curPre = null;
let anaRetry = null;
let cur = null;
const newDraft = () => ({notes: [], caps: {}, spk: {}, chats: {}, kind: {}, split: {}, merge: {}, fb: {}, chatKind: {}});
let draft = newDraft();
const upLive = new Set();
const upStuck = p => p.up && !upLive.has(p.id) && (p.status === "error" || (p.status === "uploading" && Date.now() - (p.updatedAt || 0) > 5 * 60e3));
let srcMode = "file";

const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);
const fmt = s => { s = Math.max(0, +s || 0); const m = Math.floor(s / 60); return m + ":" + (s % 60).toFixed(1).padStart(4, "0"); };
const ago = t => { if (!t) return ""; const d = (Date.now() - t) / 1000;
  return d < 60 ? "방금" : d < 3600 ? Math.floor(d / 60) + "분 전" : d < 86400 ? Math.floor(d / 3600) + "시간 전" : new Date(t).toLocaleDateString("ko-KR"); };
function toast(msg) { const t = $("toast"); t.textContent = msg; t.hidden = false; clearTimeout(toast.h); toast.h = setTimeout(() => t.hidden = true, 2600); }
function el(tag, cls, text) { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }

function sheet({title, text = "", pre = null, input = null, ok = "확인", items = null, seg = null, val = null}) {
  return new Promise(res => {
    $("sh-title").textContent = title; $("sh-text").textContent = text;
    $("sh-list").hidden = !items; $("sh-list").replaceChildren(...(items || []).map(t => el("li", null, t)));
    const pick = [...(val || [])]; $("sh-seg").hidden = !seg;
    $("sh-seg").replaceChildren(...(seg || []).map((opts, gi) => { const row = el("div", "seg" + (opts.length === 3 ? " three" : ""));
      row.append(...opts.map(([v, t]) => { const b = el("button", null, t); b.type = "button"; b.setAttribute("aria-pressed", v === pick[gi]);
        b.onclick = () => { pick[gi] = v; for (const x of row.children) x.setAttribute("aria-pressed", x === b); }; return b; })); return row; }));
    $("sh-pre").hidden = pre == null; if (pre != null) $("sh-pre").textContent = pre;
    $("sh-input").hidden = input == null; if (input != null) { $("sh-input").value = input; setTimeout(() => $("sh-input").focus(), 50); }
    $("sh-ok").textContent = ok; $("sheet").hidden = false;
    const done = v => { $("sheet").hidden = true; $("sh-ok").onclick = $("sh-cancel").onclick = null; res(v); };
    $("sh-ok").onclick = async () => {
      if (pre != null) { try { await navigator.clipboard.writeText(pre); toast("복사했습니다"); } catch { getSelection().selectAllChildren($("sh-pre")); } }
      done(input != null ? $("sh-input").value : seg ? pick : true);
    };
    $("sh-cancel").onclick = () => done(null);
  });
}

function route() {
  const h = location.hash.slice(1);
  const pid = h.startsWith("p-") ? h.slice(2) : null;
  curPre = h.startsWith("s-") ? h.slice(2) : null;
  curHl = h.startsWith("h-") ? h.slice(2) : null;
  const view = pid ? "proj" : curPre ? "pre" : curHl ? "hd" : ["edit", "new", "ana", "presets", "hl", "model", "theme", "lang", "sess", "use", "set"].includes(h) ? h : "home";
  if (view === "new" && openProj()) { blockNew(); return; }
  for (const v of ["home", "edit", "new", "ana", "presets", "hl", "hd", "model", "theme", "lang", "sess", "use", "pre", "proj", "set"]) $("v-" + v).hidden = v !== view;
  const UP = {hl: "home", edit: "home", hd: "hl", new: "edit", ana: "edit", presets: "edit", model: "set", theme: "set", lang: "set", sess: "set", use: "set", set: "home", pre: "presets", proj: "edit"};
  const CRUMB = {hl: "하이라이트", hd: "하이라이트", edit: "편집", new: "편집 · 새 편집", ana: "편집 · 스타일 분석", presets: "편집 · 프리셋", model: tx("set") + " · " + tx("model"), theme: tx("set") + " · " + tx("theme"), lang: tx("set") + " · " + tx("lang"), sess: tx("set") + " · " + tx("sess"), use: tx("set") + " · " + tx("use"), set: tx("set"), pre: "편집 · 프리셋", proj: "편집"};
  if (view === "theme" || view === "lang") renderSettings();
  if (view === "use") renderUse();
  if (view === "sess") { renderSettings(); loadSess(); }
  if (view === "set") { $("gear").setAttribute("aria-current", "page"); $("p-actions").hidden = true; $("back").hidden = false; $("back").dataset.up = "home"; $("crumb").textContent = tx("set"); $("tabs").hidden = true; renderSettings(); loadSess();
    if (db && P.signIn && P.plan) P.plan().then(r => { applyPlan(r); if (!$("v-set").hidden) renderSettings(); }).catch(() => {});
    scrollTo(0, 0); return; }
  $("gear").removeAttribute("aria-current"); lastHash = location.hash || "#home";
  $("back").hidden = view === "home"; $("tabs").hidden = view === "home" || ["model", "theme", "lang", "sess"].includes(view);
  const tab = view === "hl" || view === "hd" ? "hl" : "edit";
  $("tabs").querySelectorAll("button").forEach(b => { if (b.dataset.go === tab) b.setAttribute("aria-current", "page"); else b.removeAttribute("aria-current"); }); $("back").dataset.up = UP[view] || "home"; $("crumb").textContent = CRUMB[view] || "";
  scrollTo(0, 0); requestAnimationFrame(toBot);
  $("p-actions").hidden = !pid;
  if (pid !== cur) { cur = pid; draft = newDraft(); vMode = "render"; wFor = null; selNote = null; lookFor = null; $("p-prompt").value = ""; if (tool) setTool(null); lockStart = null; lockUi(); $("p-video").removeAttribute("src"); $("p-proxy").removeAttribute("src"); }
  render();
}
addEventListener("hashchange", route);
document.querySelectorAll("#v-home [data-go], #v-edit [data-go], #v-set [data-go], #tabs [data-go]").forEach(b => b.onclick = () => location.hash = b.dataset.go);
$("back").onclick = () => { if (typeof hlVid !== "undefined") hlVid.pause(); location.hash = $("back").dataset.up; };
$("home-link").onclick = () => location.hash = "home"; $("home-link").onkeydown = e => { if (e.key === "Enter") location.hash = "home"; };
$("p-back").onclick = () => location.hash = "edit"; $("s-back").onclick = () => location.hash = "presets";

function nameList(box, items, key, prefix, empty) {
  box.replaceChildren();
  if (!items.length) { box.append(el("div", "none", empty)); return; }
  for (const p of items) {
    const b = el("button"); b.append(el("b", null, p[key] || "이름 없음"));
    const chip = el("span", "chip", LABEL[p.status] || p.status || "대기"); chip.dataset.s = p.status || "queued"; b.append(chip);
    b.onclick = () => location.hash = prefix + p.id; box.append(b);
  }
}
function projLive(p) {
  if (!["queued", "working", "rendering", undefined].includes(p.status)) return null;
  const r = jobs.filter(x => x.pid === p.id && x.kind !== "upscale-part" && x.kind !== "upscale").sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))[0];
  if (!r || BUSY.has(r.state)) return null;
  return r.state === "error" ? {status: "error", text: "오류: " + (r.error || r.progress || "")} : {status: "preview", text: r.progress || "완료"};
}
const projSt = p => projLive(p)?.status || p.status;
const projLabel = p => p.closed ? "완료" : projSt(p) === "done" ? "편집됨" : LABEL[projSt(p)] || projSt(p) || "대기";
const projS = p => p.closed ? "closed" : projSt(p) || "queued";
const openList = () => projects.filter(p => !p.closed);
const openProj = () => openList().length >= LIM.open ? openList()[0] : null;
function blockNew() {
  const p = openProj(); if (!p) return false;
  toast(LIM.open > 1 ? `미완료 프로젝트가 ${LIM.open}개입니다. 하나를 완료해야 새 프로젝트를 시작할 수 있습니다`
    : `'${p.title || "제목 없음"}'을(를) 완료해야 새 프로젝트를 시작할 수 있습니다`);
  location.replace(LIM.open > 1 ? "#edit" : "#p-" + p.id); return true;
}
function applyPlan(r) {
  if (r && r.limits) { PLAN = r.plan === "pro" ? "pro" : "standard"; LIM = {...LIM, ...r.limits}; }
  if (r && typeof r.used === "number") USED = r.used;
  $("pro").hidden = PLAN !== "pro";
  if (cur) { const p = projects.find(x => x.id === cur); if (p) ui4k(p); }
  render();
}
function projCards(box, items) {
  const sig = JSON.stringify(items.map(p => [p.id, p.title, p.posterAsset, projS(p), !!p.closed, p.updatedAt]));
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.replaceChildren();
  if (!items.length) { box.append(el("div", "none", "새 편집에서 원본을 올리거나 하이라이트에서 편집을 누르면 여기에 생깁니다.")); return; }
  for (const p of items) {
    const b = el("button", "pc"), ph = el("div", "ph");
    if (p.posterAsset) { const im = el("img"); im.alt = ""; im.loading = "lazy"; im.src = blob(p.posterAsset); im.onerror = () => im.remove(); ph.append(im); }
    else ph.insertAdjacentHTML("beforeend", '<svg aria-hidden="true"><use href="#i-edit"/></svg>');
    const chip = el("span", "chip", projLabel(p)); chip.dataset.s = projS(p); ph.append(chip);
    b.append(ph, el("b", null, p.title || "이름 없음"), el("span", "when", ago(p.updatedAt)));
    b.onclick = () => location.hash = "p-" + p.id; box.append(b);
  }
}
function renderHome() {
  nameList($("home-presets"), presets, "name", "s-", "참고 영상을 올리고 분석을 시작하면 여기에 생깁니다.");
  $("pi-b").hidden = !db || !assets;
  projCards($("home-projects"), projects);
  $("home-hl-n").textContent = `추출 ${highlights.length}/${LIM.hl}개`; $("home-ed-n").textContent = `프로젝트 ${projects.length}개`;
  $("tile-pre").textContent = `${presets.length}개`;
}
function renderPre() {
  const s = presets.find(x => x.id === curPre);
  if (!s) { $("s-title").textContent = db ? "불러오는 중" : "연결 안 됨"; return; }
  $("s-title").textContent = s.name || "이름 없음";
  const chip = $("s-chip"); chip.textContent = LABEL[s.status] || s.status || "대기"; chip.dataset.s = s.status || "queued";
  $("s-text").textContent = s.statusText || ""; $("s-time").textContent = ago(s.updatedAt);
  $("s-prompt").textContent = [s.prompt, ...(s.more || []).map(m => "+ " + m.text)].filter(Boolean).join("\n") || "없음";
  const lines = a => (a || []).map((r, i) => `${i + 1}. ${r.name} · ${r.gone ? "지움" : r.link && !r.size ? "받는 중" : r.size < MiB ? (r.size / 1024).toFixed(0) + " KB" : (r.size / MiB).toFixed(1) + " MB"}`).join("\n");
  $("s-refs").textContent = lines(s.refs) || "없음";
  $("s-fonts").textContent = lines([...(s.fonts || []), ...(s.foundFonts || [])]) || "없음 (지시에 적힌 폰트는 Claude가 알아서 찾아 받습니다)";
  $("s-sum-box").hidden = !s.summary; $("s-sum").textContent = s.summary || "";
  paintPresetJson(s);
  const files = s.presetFiles || [], dl = $("s-dl");
  $("s-dl-box").hidden = !files.length;
  if (dl.dataset.sig !== JSON.stringify(files)) {
    dl.dataset.sig = JSON.stringify(files); dl.replaceChildren();
    for (const f of files) {
      const b = el("a"); b.href = "#"; b.append(el("b", null, f.name), el("span", null, f.note || "받기"));
      b.onclick = e => { e.preventDefault(); saveAsset(f); }; dl.append(b);
    }
  }
  const img = $("s-img"), want = s.previewAsset ? blob(s.previewAsset) : "";
  img.hidden = !want; if (want && img.getAttribute("src") !== want) img.src = want;
  $("s-again").disabled = ["working", "uploading", "queued"].includes(s.status);
  $("s-share").hidden = !P.canSave || s.status !== "done" || !s.presetId;
  $("v-pre").classList.toggle("locked", !!s.locked);
  const dn = $("s-done");
  if (!dn.classList.contains("busy")) {
    dn.hidden = !s.locked && (s.status !== "done" || BUILTIN.some(x => x[0] === s.presetId || x[0] === s.id));
    dn.disabled = !!s.locked; dn.textContent = s.locked ? "완료됨" : "완료";
  }
}

const blob = id => P.fileUrl(id);
const presetJson = new Map();
async function untarFile(gz, want) {
  const b = new Uint8Array(await new Response(new Blob([gz]).stream().pipeThrough(new DecompressionStream("gzip"))).arrayBuffer()), dec = new TextDecoder();
  const str = (o, n) => dec.decode(b.subarray(o, o + n)).replace(/\0.*$/s, "");
  for (let o = 0; o + 512 <= b.length;) {
    const name = str(o, 100); if (!name) break;
    const pre = str(o + 345, 155), size = parseInt(str(o + 124, 12).trim() || "0", 8), full = (pre ? pre + "/" : "") + name;
    if (full.replace(/^\.\//, "") === want) return dec.decode(b.subarray(o + 512, o + 512 + size));
    o += 512 + Math.ceil(size / 512) * 512;
  }
  return null;
}
function loadPresetJson(id) {
  if (presetJson.has(id)) return presetJson.get(id);
  const job = (async () => {
    const r = await fetch(blob(id), {cache: "no-store"}); if (!r.ok) throw new Error("http_" + r.status);
    const t = await untarFile(await r.arrayBuffer(), "preset.json"); if (t == null) throw new Error("preset.json 없음");
    try { return JSON.stringify(JSON.parse(t), null, 2); } catch { return t; }
  })().then(text => ({text}), e => ({error: e.message || String(e)}));
  presetJson.set(id, job); job.then(v => { presetJson.set(id, v); if (presets.find(x => x.id === curPre)?.presetPack?.id === id) renderPre(); });
  return job;
}
function paintPresetJson(s) {
  const id = s.presetPack?.id, box = $("s-json-box"); box.hidden = !id; if (!id) return;
  const v = presetJson.get(id) || (loadPresetJson(id), null), st = v && !(v instanceof Promise) ? v : null;
  const pv = $("s-json-pv"), more = $("s-json-more"), btn = $("pj-b");
  btn.disabled = !st?.text;
  if (!st) { pv.textContent = "불러오는 중…"; more.textContent = ""; return; }
  if (st.error) { pv.textContent = "불러오지 못했습니다: " + st.error; more.textContent = ""; presetJson.delete(id); return; }
  const lines = st.text.split("\n"); pv.textContent = lines.slice(0, 8).join("\n");
  more.textContent = `눌러서 전체 보기 · ${lines.length}줄`;
}
$("pj-b").onclick = () => { const s = presets.find(x => x.id === curPre), v = s && presetJson.get(s.presetPack?.id); if (!v?.text) return;
  $("pj-pre").textContent = v.text; $("pj-pre").scrollTop = 0; infoModal("pj", true); };
$("pj-x").onclick = () => { infoModal("pj", false); $("pj-b").focus(); };
$("pj").addEventListener("click", e => { if (e.target === e.currentTarget) infoModal("pj", false); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("pj").hidden) infoModal("pj", false); });
$("pj-copy").onclick = () => copyText($("pj-pre").textContent);
const ICON = n => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
function renderProj() { paintPCollab();
  const p = projects.find(x => x.id === cur);
  if (!p) { $("p-title").textContent = db ? "불러오는 중" : "연결 안 됨"; return; }
  $("p-title").textContent = p.title || "제목 없음";
  const chip = $("p-chip"); chip.textContent = projLabel(p); chip.dataset.s = projS(p);
  $("p-text").textContent = projLive(p)?.text || p.statusText || ""; $("p-time").textContent = ago(p.updatedAt);
  const v = $("p-video"), want = p.previewAsset ? blob(p.previewAsset) : "";
  if (want && v.getAttribute("src") !== want) { v.src = want; if (p.posterAsset) v.poster = blob(p.posterAsset); }
  $("p-dl").disabled = rendering || !(p.finalAsset || p.previewAsset || (p.look && p.renderSrc?.length));
  const px = $("p-proxy"), pw = p.proxyAsset ? blob(p.proxyAsset) : "";
  if (pw && px.getAttribute("src") !== pw) px.src = pw;
  px.defaultPlaybackRate = px.playbackRate = p.speed || 1;
  applyLook(p);
  $("p-vtab").querySelector('[data-v="proxy"]').disabled = !p.proxyAsset;
  showStage(p);
  renderNotes(p); renderWords(p); renderLines(p); renderCapFb(p); renderPresetTab(p);
  const busy = ["working", "rendering", "uploading", "queued"].includes(projSt(p));
  $("p-reedit").disabled = $("p-render").disabled = busy || !!p.closed;
  $("p-done").disabled = busy || !!p.closed; $("p-done").textContent = p.closed ? "완료됨" : "완료";
  fbModeUi(p);
  $("p-resume").hidden = !upStuck(p);
  ui4k(p); uiPsave(p);
}
const runCaps = () => (jobs.find(j => j.ver?.caps) || {}).ver?.caps || [];
function uiPsave(p) {
  let b = $("p-psave");
  if (!b) { b = el("button", "ghost", "프리셋에 저장"); b.id = "p-psave"; b.type = "button"; b.style.marginTop = "8px"; $("p-preset-note").after(b); b.onclick = () => psave(); }
  const own = typeof p.preset === "string" && presets.some(x => x.presetId === p.preset && x.status === "done" && !x.locked) && !BUILTIN.some(x => x[0] === p.preset);
  const wait = jobs.some(j => j.kind === "presetsave" && j.pid === p.id && ["pending", "taken"].includes(j.state));
  b.hidden = !own || !runCaps().includes("presetsave");
  b.disabled = wait || !!p.closed || ["working", "rendering", "uploading", "queued"].includes(projSt(p));
  b.textContent = wait ? "프리셋에 저장하는 중" : "프리셋에 저장";
}
async function psave() {
  const p = p0(); if (!p || typeof p.preset !== "string") return;
  if (!await sheet({title: "프리셋에 저장", text: `이 프로젝트에서 바꾼 디자인(자막, 카드, 창 위치 등)을 '${presetName(p.preset)}' 프리셋에 저장합니다. 이 프리셋을 쓰는 다음 편집부터 적용됩니다.`, ok: "저장"})) return;
  try { const rid = uid(); await db.doc("requests/" + rid).set({kind: "presetsave", pid: p.id, preset: p.preset, state: "pending", createdAt: Date.now()}); await wake(rid, "presetsave"); }
  catch (e) { toast("보내지 못했습니다 · " + (e.code || e.message)); }
}
function k4Of(p) { const u = p.up4k; return u && u.from === p.finalAsset ? u : null; }
function ui4k(p) {
  const b = $("p-4k"), u = k4Of(p); b.hidden = PLAN !== "pro" || !!p.closed;
  const run = u && ["queued", "working"].includes(u.state);
  b.classList.toggle("run", !!run); b.classList.toggle("ok", !!u?.asset);
  b.textContent = run && u.total ? `4K ${Math.floor(100 * (u.done || 0) / u.total)}%` : "4K";
  b.setAttribute("aria-label", u?.asset ? "4K 다운로드" : run ? "4K 업스케일 중" : "4K 업스케일");
}
$("p-4k").onclick = async () => { const p = p0(); if (!p || PLAN !== "pro") return;
  const u = k4Of(p);
  if (u?.asset) { const ch = await sheet({title: "4K 영상", text: "다시 만들면 지금 4K 파일은 바로 지워집니다", seg: [[["save", "저장"], ["redo", "다시 만들기"]]], val: ["save"], ok: "확인"}); if (!ch) return;
    if (ch[0] === "save") return saveAsset({id: u.asset, name: (p.title || "render") + "_4k.mp4"}); }
  if (u && ["queued", "working"].includes(u.state)) return toast(u.total ? `4K 업스케일 중 · ${u.done || 0}/${u.total}프레임${u.eta != null ? ` · 약 ${Math.max(1, Math.round(u.eta / 60))}분 남음` : ""}` : "4K 업스케일 대기 중");
  if (u?.state === "sent" && !await sheet({title: "4K 영상", text: "4K 영상은 Claude 창으로 보냈습니다", ok: "다시 만들기"})) return;
  if (!p.finalAsset) return toast("세션 렌더본이 있어야 4K로 만들 수 있습니다");
  const d = $("p-video").duration, sh = P.name === "web" ? 3 : 1, est = isFinite(d) && d > 0 ? ` · 약 ${Math.max(1, Math.round(d * 30 * 2.9 / 60 / sh))}~${Math.max(1, Math.round(d * 60 * 2.9 / 60 / sh))}분${sh > 1 ? " (3곳 나눠 처리)" : ""}` : "";
  if (!u?.asset && u?.state !== "sent" && !await sheet({title: "AI 4K 업스케일", text: `렌더본을 AI로 2160p까지 키웁니다${est}`, ok: "시작"})) return;
  try {
    const olds = [...new Set([p.up4k?.asset, p.up4k?.old].filter(Boolean))];
    if (olds.length && !assets) return toast("이 화면에서는 이전 4K 파일을 지울 수 없습니다");
    for (const id of olds) { try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") throw e; } }
    if (olds.length) await db.doc("projects/" + p.id).update({up4k: null, updatedAt: Date.now()});
    const rid = uid(), N = P.name === "web" ? UP_SHARDS : 1, prids = Array.from({length: N - 1}, () => uid()), t0 = Date.now();
    await db.doc("requests/" + rid).set({pid: p.id, kind: "upscale", from: p.finalAsset, state: "pending", createdAt: t0, ...(prids.length ? {shards: N, parts: prids} : {})});
    for (const [k, r] of prids.entries()) await db.doc("requests/" + r).set({pid: p.id, kind: "upscale-part", from: p.finalAsset, parent: rid, shard: k + 1, of: N, state: "pending", createdAt: t0 + k + 1});
    await db.doc("projects/" + p.id).update({up4k: {state: "queued", from: p.finalAsset, rid, at: Date.now()}, updatedAt: Date.now()});
    await wake(rid, "upscale");
    for (const r of prids) await wake(r, "upscale-part");
  } catch (e) { toast("보내지 못했습니다: " + errText(e)); }
};
$("p-stat").onclick = () => $("p-stat").classList.toggle("open");
const RES = [[1080, "FHD 1080p"], [1440, "QHD 1440p"], [2160, "4K 2160p"]], SOFT = [[0, "보정 끔"], [1, "보정 약"], [2, "보정 강"]];
$("p-dl").onclick = async () => { const p = projects.find(x => x.id === cur); if (!p) return;
  const loc = !!(p.look && p.renderSrc?.length), k4 = k4Of(p)?.asset;
  if (!p.finalAsset && !loc) { if (!p.previewAsset) return toast("아직 렌더본이 없습니다"); return askFinal(p); }
  if (!loc && (!k4 || PLAN !== "pro")) return saveAsset({id: p.finalAsset, name: (p.title || "render") + ".mp4"});
  if (rendering) return toast("렌더 중입니다 · 끝나면 저장됩니다");
  let last = 1080, soft = 1; try { last = +localStorage.getItem("ke-res") || 1080; soft = +(localStorage.getItem("ke-soft") ?? 1); } catch {}
  const opts = (loc ? RES : RES.filter(([r]) => r === 1080 || r === 2160)).filter(([r]) => r < 2160 || PLAN === "pro");
  if (!opts.some(([r]) => r === last)) last = 1080;
  const ch = await sheet({title: "다운로드", text: k4 ? "4K는 AI 업스케일본을 저장합니다" : "", seg: loc ? [opts, SOFT] : [opts], val: [last, soft], ok: "저장"}); if (!ch) return;
  const r = ch[0]; soft = loc ? ch[1] : 0;
  try { localStorage.setItem("ke-res", r); if (loc) localStorage.setItem("ke-soft", soft); } catch {}
  const nm = (p.title || "render") + (r === 1080 ? "" : "_" + r + "p") + ".mp4";
  if (r === 2160 && k4) return saveAsset({id: k4, name: (p.title || "render") + "_4k.mp4"});
  if (r === 1080 && p.finalAsset) return saveAsset({id: p.finalAsset, name: nm});
  if (r === 1080 && p.previewAsset) return askFinal(p);
  toast(r + "p로 렌더한 뒤 저장합니다"); return renderOut(p, true, r, soft); };

async function askFinal(p) {
  const busy = ["queued", "working", "rendering"].includes(projS(p));
  const ch = await sheet({title: "다운로드", text: busy ? "작업이 끝난 뒤 최종본을 만들 수 있습니다" : "최종본(1080p)은 세션이 렌더한 뒤 저장할 수 있습니다", seg: [busy ? [["pv", "미리보기 저장"]] : [["final", "최종본 렌더"], ["pv", "미리보기 저장"]]], val: [busy ? "pv" : "final"], ok: "확인"}); if (!ch) return;
  if (ch[0] === "pv") return saveAsset({id: p.previewAsset, name: (p.title || "render") + "_preview.mp4"});
  try { await request(p.id, "render", {}); toast("최종본을 렌더합니다 · 끝나면 다시 눌러 저장하세요"); }
  catch (e) { toast("보내지 못했습니다: " + errText(e)); }
}

let lookFor = null;
function applyLook(p) {
  const L = p.look, sig = JSON.stringify(L || null);
  if (lookFor === sig) return; lookFor = sig;
  const img = $("c-frame"), win = $("c-win");
  document.querySelectorAll(".win.rep").forEach(d => d.remove());
  $("stage").classList.toggle("wide", !!L && (L.canvas || [1080, 1920])[0] > (L.canvas || [1080, 1920])[1]);
  if (!L) { img.hidden = true; Object.assign(win.style, {left: "0", top: "0", width: "100%", height: "100%"}); win.querySelector("video").style.objectFit = "contain"; return; }
  img.hidden = !L.frame; if (L.frame) img.src = blob(L.frame);
  const [x, y, w, h] = L.win; Object.assign(win.style, {left: x * 100 + "%", top: y * 100 + "%", width: w * 100 + "%", height: h * 100 + "%"});
  win.querySelector("video").style.objectFit = "cover";
  for (const [rx, ry] of L.rep || []) {
    const d = el("div", "win rep"), c = el("canvas"); d.append(c);
    Object.assign(d.style, {left: rx * 100 + "%", top: ry * 100 + "%", width: w * 100 + "%", height: h * 100 + "%"});
    win.after(d);
  }
  if (L.rep?.length) repLoop();
  if (L.font && !document.getElementById("look-font")) {
    const st = el("style"); st.id = "look-font"; st.textContent = `@font-face{font-family:"LookCap";src:url(${blob(L.font)}) format("woff");font-display:block}`; document.head.append(st);
  }
}
let repOn = false;
function repLoop() {
  if (repOn) return; repOn = true;
  const v = $("p-proxy");
  const tick = () => {
    const R = document.querySelectorAll(".win.rep canvas");
    if (!R.length) { repOn = false; return; }
    const vw = v.videoWidth, vh = v.videoHeight;
    if (vw) for (const c of R) {
      const r = c.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1), cw = Math.max(2, Math.round(r.width * k)), ch = Math.max(2, Math.round(r.height * k));
      if (c.width !== cw || c.height !== ch) { c.width = cw; c.height = ch; }
      const sc = Math.max(cw / vw, ch / vh), sw = cw / sc, sh = ch / sc;
      c.getContext("2d").drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, cw, ch);
    }
    v.requestVideoFrameCallback ? v.requestVideoFrameCallback(tick) : requestAnimationFrame(tick);
  };
  v.addEventListener("seeked", () => { if (repOn) { const R = document.querySelectorAll(".win.rep canvas"); if (R.length && v.videoWidth) for (const c of R) { const vw = v.videoWidth, vh = v.videoHeight, cw = c.width, ch = c.height, sc = Math.max(cw / vw, ch / vh), sw = cw / sc, sh = ch / sc; c.getContext("2d").drawImage(v, (vw - sw) / 2, (vh - sh) / 2, sw, sh, 0, 0, cw, ch); } } });
  if (v.readyState >= 2) tick(); else v.addEventListener("loadeddata", tick, {once: true});
}
let capMetric = null;
function fontMetric() {
  if (capMetric) return capMetric;
  const c = document.createElement("canvas").getContext("2d"); c.font = '100px "LookCap"';
  const m = c.measureText("Hg가"), a = m.fontBoundingBoxAscent || 80, d = m.fontBoundingBoxDescent || 20, r = {le: 100 / (a + d), asc: a / (a + d)};
  if (document.fonts?.check?.('100px "LookCap"')) capMetric = r;
  return r;
}
const mixW = (c, f) => "#" + [1, 3, 5].map(i => { const v = parseInt(c.substr(i, 2), 16); return Math.round(v + (255 - v) * f).toString(16).padStart(2, "0"); }).join("");
const capColor = (L, k, spk) => L.speakerColors?.[spk] || k.color || "#FFFFFF";
const stopsOf = (k, base, stops) => stops.map(([o, c]) => [o, c === "$color" ? base : c === "$light" ? mixW(base, k.light ?? 0.55) : c]);
function styleCap(p, kind, spk) {
  const ov = $("p-ov"), L = p.look, sv = $("cap-svg"), txt = ov.textContent; sv.replaceChildren();
  if (!L) { ov.className = "cap plain"; ov.style.top = "88%"; return; }
  ov.className = "cap hide"; if (!txt) return;
  const [W, H] = L.canvas || [1080, 1920]; sv.setAttribute("viewBox", `0 0 ${W} ${H}`);
  const k = L.kinds?.[kind] || L.kinds?.[L.kindMap?.[kind]] || L.kinds?.[L.defaultKind] || Object.values(L.kinds || {})[0];
  const {le, asc} = fontMetric(), c = document.createElement("canvas").getContext("2d");
  c.font = `${k.size * W * le}px "LookCap"`;
  const w = c.measureText(txt).width, maxW = (L.maxW || 0.926) * W;
  const size = (w > maxW ? k.size * maxW / w : k.size) * W, y = L.capY * H + size * (asc - 0.5);
  const NS = "http://www.w3.org/2000/svg";
  const t = (dx, a) => { const e = document.createElementNS(NS, "text"); e.textContent = txt;
    for (const [n, v] of Object.entries({x: W / 2 + dx, y: y + dx, "text-anchor": "middle", "font-family": '"LookCap"', "font-size": size * le, "stroke-linejoin": "round", "stroke-linecap": "round", ...a})) e.setAttribute(n, v);
    sv.append(e); };
  if (k.box) { const pad = k.box[0] * W, h = size; const r = document.createElementNS(NS, "rect");
    const bw = Math.min(w > maxW ? maxW : w, W) + 2 * pad;
    for (const [n, v] of Object.entries({x: W / 2 - bw / 2, y: L.capY * H - h / 2 - pad * 0.4, width: bw, height: h + pad * 0.8, fill: k.box[1]})) r.setAttribute(n, v); sv.append(r); }
  if (k.layers) {
    const base = capColor(L, k, spk);
    k.layers.forEach((l, n) => {
      if (l.stroke) return t(0, {fill: "none", stroke: l.stroke[1], "stroke-width": 2 * l.stroke[0] * W});
      const g = document.createElementNS(NS, "linearGradient"), cy = L.capY * H;
      for (const [a, v] of Object.entries({id: "capg" + n, gradientUnits: "userSpaceOnUse", x1: 0, x2: 0, y1: cy + l.grad[0] * size, y2: cy + l.grad[1] * size})) g.setAttribute(a, v);
      for (const [o, c] of stopsOf(k, base, l.grad[2])) { const s = document.createElementNS(NS, "stop"); s.setAttribute("offset", o); s.setAttribute("stop-color", c); g.append(s); }
      sv.append(g); t(0, {fill: "url(#capg" + n + ")"});
    });
    return;
  }
  const ow = k.stroke ? k.stroke[0] * W * 2 : 0;
  if (k.shadow) t(k.shadow[0] * W, {fill: k.shadow[1], ...(ow ? {stroke: k.shadow[1], "stroke-width": ow} : {})});
  if (ow) t(0, {fill: "none", stroke: k.stroke[1], "stroke-width": ow});
  t(0, {fill: k.fill});
}
document.fonts?.addEventListener?.("loadingdone", () => { capMetric = null; const ov = $("p-ov"); ov.textContent = ""; });

const LKMARK = /«(.+?)\|([A-Za-z]+)»/g;
const lkStrip = t => String(t).replace(LKMARK, "$1");
const lkHex = c => { const m = /^#?([0-9a-f]{6})$/i.exec(String(c).trim()); return m ? parseInt(m[1], 16) : null; };
const lkToHex = n => "#" + n.toString(16).padStart(6, "0").toUpperCase();
const lkLight = (c, f) => { const n = lkHex(c); if (n === null) return c; const m = v => Math.round(v + (255 - v) * f); return lkToHex((m((n >> 16) & 255) << 16) | (m((n >> 8) & 255) << 8) | m(n & 255)); };
const lkDark = (c, f) => { const n = lkHex(c); if (n === null) return c; return lkToHex((Math.floor(((n >> 16) & 255) * f) << 16) | (Math.floor(((n >> 8) & 255) * f) << 8) | Math.floor((n & 255) * f)); };
const lkLum = c => { const n = lkHex(c) ?? 0xffffff, ch = v => { v /= 255; return v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; }; return 0.2126 * ch((n >> 16) & 255) + 0.7152 * ch((n >> 8) & 255) + 0.0722 * ch(n & 255); };
let lkFontSig = null, lkMet = {};
function lkFonts(L) {
  const sig = JSON.stringify(L.fonts || {}); if (lkFontSig === sig) return; lkFontSig = sig; lkMet = {};
  document.getElementById("look-fonts")?.remove();
  const st = el("style"); st.id = "look-fonts";
  st.textContent = Object.entries(L.fonts || {}).filter(([, f]) => f.asset).map(([k, f]) => `@font-face{font-family:"LK_${k}";src:url(${blob(f.asset)});font-display:block}`).join("\n");
  document.head.append(st);
}
function lkFont(L, key) {
  const f = L.fonts?.[key] || L.fonts?.[L.kinds?.[L.defaultKind]?.font] || Object.values(L.fonts || {})[0] || {family: "sans-serif"};
  const k = L.fonts?.[key] ? key : Object.keys(L.fonts || {}).find(x => L.fonts[x] === f) || "x", fam = f.asset ? "LK_" + k : f.family;
  if (lkMet[fam]) return lkMet[fam];
  let le = f.lineToEm, asc = f.ascent;
  if (!le || !asc) { const c = document.createElement("canvas").getContext("2d"); c.font = `100px "${fam}"`; const m = c.measureText("Hg가"), a = m.fontBoundingBoxAscent || 80, d = m.fontBoundingBoxDescent || 20; le = le || 100 / (a + d); asc = asc || a / (a + d); }
  const r = {fam, le, asc}; if (document.fonts?.check?.(`100px "${fam}"`)) lkMet[fam] = r; return r;
}
const lkTW = (g, t, fam, px) => { g.font = `${px}px "${fam}"`; return g.measureText(t).width; };
function lkLookOf(k, L) {
  const A = L.accent;
  if (k.accentColor && A) { const c = k.accentColor, inner = lkLum(c) >= A.inner.threshold ? A.inner.light : A.inner.dark;
    return [{z: 2, stroke: {width: A.outer.width, color: lkDark(c, A.outer.darken)}}, {z: 3, fill: c}, {z: 4, stroke: {width: A.inner.width, color: inner}}, {z: 5, fill: c}]; }
  if (k.look) return k.look;
  const b = k.blur, out = [];
  if (k.shadow) out.push({z: 0, dx: k.shadow.offset, dy: k.shadow.offset, fill: k.shadow.color, stroke: k.outline ? {width: k.outline.width, color: k.shadow.color} : undefined, blur: b});
  if (k.glow) out.push({z: 1, fill: k.glow.color, stroke: k.glow});
  if (k.outline) out.push({z: 2, stroke: k.outline, blur: b});
  out.push({z: 3, fill: k.fill || "#FFFFFF"});
  return out;
}
function lkSpans(text, k, L) {
  const base = lkLookOf(k, L), out = []; let last = 0;
  for (const m of text.matchAll(LKMARK)) {
    if (m.index > last) out.push({t: text.slice(last, m.index), look: base, scale: 1});
    const name = m[2], kn = L.markKinds?.[name];
    if (kn && L.kinds?.[kn]) out.push({t: m[1], look: lkLookOf(L.kinds[kn], L), scale: 1, mark: true});
    else { const mc = L.markColors?.[name], color = typeof mc === "string" ? mc : mc?.fill;
      if (!color) out.push({t: m[1], look: base, scale: 1});
      else if (L.markStyle === "accent" && L.accent) out.push({t: m[1], look: lkLookOf({accentColor: color}, L), scale: L.accent.sizeScale ?? 1, mark: true});
      else { const edge = typeof mc === "object" ? mc.outline : undefined;
        out.push({t: m[1], scale: 1, mark: true, look: base.map(p => p.fill && !p.dx && !p.dy && !p.stroke ? {...p, fill: color} : edge && p.stroke && !p.fill && !p.dx ? {...p, stroke: {...p.stroke, color: edge}} : p)}); } }
    last = m.index + m[0].length;
  }
  if (last < text.length) out.push({t: text.slice(last), look: base, scale: 1});
  const gap = L.accent?.gapEm ?? 0;
  if (gap) out.forEach((sp, i) => { if (!sp.mark) return; if (i > 0) sp.dx = (sp.dx || 0) + gap; if (out[i + 1] && !out[i + 1].mark) out[i + 1].dx = (out[i + 1].dx || 0) + gap; });
  return out;
}
const lkC01 = u => Math.max(0, Math.min(1, u));
const lkKey = p => `${p.z}|${p.dx || 0}|${p.dy || 0}|${p.blur || 0}`;
function lkAnim(a, c, t) {
  const ms = (t - c.s) * 1000, left = (c.e - t) * 1000, r = {op: 1, sc: 1, rot: 0, rise: 0, vb: 0, sx: 0};
  if (!a) return r;
  if (a.type === "fade") { if (a.inMs) r.op = Math.min(r.op, lkC01(ms / a.inMs)); if (a.outMs) r.op = Math.min(r.op, lkC01(left / a.outMs)); }
  else if (a.type === "bounce") { const q = lkC01(ms / a.ms), env = (1 - q) * (1 - q), w = Math.cos(2 * Math.PI * (a.cycles ?? 1.5) * q); r.rise = a.dy * env * w; r.sc = 1 + a.scale * env * w; }
  else if (a.type === "shake") { const k = Math.floor((t - c.s) * 30 / (a.hold ?? 2)), rnd = j => { const v = Math.sin((k * 12.9898 + j * 78.233 + c.s * 37.719) * 1.0) * 43758.5453; return (v - Math.floor(v)) * 2 - 1; };
    r.rise = (a.ampY ?? a.amp) * rnd(1); r.sc = 1 + (a.scale ?? 0) * rnd(2); r.sx = (a.ampX ?? a.amp * 0.3) * rnd(3); }
  else if (a.type === "slide") { const e = 1 - Math.pow(1 - lkC01(ms / a.ms), 3); r.rise = a.dy * (1 - e); r.vb = (a.blur ?? 0) * (1 - e); r.op = Math.min(1, 0.35 + e); }
  else if (a.ms) { const up = a.upMs ?? a.ms * 0.6; r.sc = ms < up ? a.peak * lkC01(ms / up) : ms < a.ms ? a.peak + (1 - a.peak) * lkC01((ms - up) / (a.ms - up)) : 1;
    if (a.wobble) r.rot = -(ms < 120 ? -6 + 11 * ms / 120 : ms < 240 ? 5 - 8 * (ms - 120) / 120 : ms < 360 ? -3 + 3 * (ms - 240) / 120 : 0); }
  return r;
}
function lkCap(g, L, c, t) {
  if (!c || !c.text) return;
  const k = L.kinds[c.kind] || L.kinds[L.defaultKind] || Object.values(L.kinds)[0], W = L.canvas[0];
  const {fam, le, asc} = lkFont(L, k.font), raw = k.wrap ? k.wrap[0] + c.text + k.wrap[1] : c.text, maxTW = L.layout?.maxTextWidth || W * (L.maxW || 0.93);
  let size = c.size || k.size, lines = raw.split("\n");
  if (k.lines) {
    for (let s = size; s >= 20; s -= k.lines.shrinkStep || 5) {
      const ws = raw.split(" "), out = []; let cur = "";
      for (const w of ws) { const nx = cur ? cur + " " + w : w; if (cur && lkTW(g, lkStrip(nx), fam, s * le) > k.lines.maxWidth) { out.push(cur); cur = w; } else cur = nx; }
      if (cur) out.push(cur); if (out.length <= k.lines.maxLines) { lines = out; size = s; break; }
    }
  } else { const w0 = Math.max(...lines.map(l => lkTW(g, lkStrip(l), fam, size * le))); if (w0 > maxTW) size = Math.floor(size * maxTW / w0); }
  const css = size * le, x = c.x ?? k.x ?? W / 2, y = c.y ?? k.y ?? L.layout?.captionY ?? L.capY * L.canvas[1];
  const A = lkAnim(c.anim ?? k.anim, c, t);
  const base = c.color || k.color || (typeof k.fill === "string" ? k.fill : "#FFFFFF");
  const sub = col => col === "$color" ? base : col === "$dark" ? lkDark(base, 0.6) : col === "$light" ? lkLight(base, k.lightMix ?? 0.55) : col;
  const LS = lines.map(l => lkSpans(l, k, L)), passes = new Map();
  LS.flat().forEach(sp => sp.look.forEach(p => { if (!passes.has(lkKey(p))) passes.set(lkKey(p), p); }));
  const order = [...passes.values()].sort((p, q) => p.z - q.z), gap = k.lines?.lineGap ?? 1.0, n = lines.length;
  const baseY = i => size * (asc - 0.5) + (i - (n - 1) / 2) * size * gap;
  g.save();
  g.translate(x + A.sx, y + A.rise); if (A.rot) g.rotate(A.rot * Math.PI / 180); g.scale(A.sc, A.sc); g.globalAlpha = A.op;
  if (A.vb > 0.05) g.filter = `blur(${(A.vb * 0.5).toFixed(2)}px)`;
  g.textAlign = "left"; g.textBaseline = "alphabetic"; g.lineJoin = "round"; g.lineCap = "round";
  if (k.box) { const w = Math.min(Math.max(...lines.map(l => lkTW(g, lkStrip(l), fam, css))), maxTW), py = k.box.padY ?? k.box.pad;
    g.fillStyle = sub(k.box.color); g.beginPath(); g.roundRect ? g.roundRect(-w / 2 - k.box.pad, -size * n / 2 - py, w + 2 * k.box.pad, size * n + 2 * py, k.box.radius || 0) : g.rect(-w / 2 - k.box.pad, -size * n / 2 - py, w + 2 * k.box.pad, size * n + 2 * py); g.fill(); }
  const paint = p => { if (!p.fill) return null; if (typeof p.fill === "string") return sub(p.fill);
    const gr = g.createLinearGradient(0, p.fill.y0 * size, 0, p.fill.y1 * size); for (const [o, col] of p.fill.stops) gr.addColorStop(o, sub(col)); return gr; };
  for (const p of order) {
    const vf = A.vb > 0.05 ? `blur(${(A.vb * 0.5).toFixed(2)}px)` : "";
    g.filter = [vf, p.blur ? `blur(${p.blur * 0.5}px)` : ""].filter(Boolean).join(" ") || "none";
    LS.forEach((sps, li) => {
      const ws = sps.map(sp => lkTW(g, sp.t, fam, css * sp.scale) + (sp.dx ? css * sp.dx : 0)), tot = ws.reduce((a, b) => a + b, 0);
      let cx = -tot / 2 + (p.dx || 0); const yy = baseY(li) + (p.dy || 0);
      sps.forEach((sp, si) => {
        const own = sp.look.find(q => lkKey(q) === lkKey(p)); cx += sp.dx ? css * sp.dx : 0;
        if (own) { g.font = `${css * sp.scale}px "${fam}"`; const fl = paint(own);
          if (fl) { g.fillStyle = fl; g.fillText(sp.t, cx, yy); }
          if (own.stroke) { g.strokeStyle = sub(own.stroke.color); g.lineWidth = 2 * own.stroke.width; g.strokeText(sp.t, cx, yy); } }
        cx += ws[si] - (sp.dx ? css * sp.dx : 0);
      });
    });
  }
  g.restore();
  if (k.tag && c.spk && (c.kind || L.defaultKind) === L.defaultKind) {
    const T = k.tag, tf = lkFont(L, T.font), tcss = T.size * tf.le, tw = lkTW(g, c.spk, tf.fam, tcss), bh = T.size + 2 * T.padY, bw = tw + 2 * T.padX;
    const by = y + A.rise - size * n / 2 - (T.gap ?? 4) - bh;
    g.save(); g.globalAlpha = A.op; g.fillStyle = T.box; g.fillRect(T.x, by, bw, bh);
    g.font = `${tcss}px "${tf.fam}"`; g.fillStyle = T.fill; g.textAlign = "left"; g.textBaseline = "alphabetic"; g.fillText(c.spk, T.x + T.padX, by + T.padY + T.size * (tf.asc - 0.5) + T.size / 2); g.restore();
  }
}
const lkPopBack = (t, s, sec) => { const u = Math.min(1, Math.max(0, t - s) / sec), c = 2.2; return 0.6 + 0.4 * (1 + (c + 1) * Math.pow(u - 1, 3) + c * Math.pow(u - 1, 2)); };
const lkImgs = {};
function lkImg(id) { if (!id) return null; let i = lkImgs[id]; if (!i) { i = lkImgs[id] = new Image(); fetch(blob(id)).then(r => r.blob()).then(b => { i.src = URL.createObjectURL(b); }).catch(() => {}); } return i.complete && i.naturalWidth ? i : null; }
function lkChat(g, L, o, t) {
  const C = (o.kind !== "donation" && L.chatLooks?.[o.look || L.chatLook]) || L.chat; if (!C || !o.lines?.length) return;
  const f = lkFont(L, C.font || "body"), size = o.lines.length > 1 ? C.size2 : C.size1;
  const ws = o.lines.map(l => lkTW(g, l, f.fam, size)), tw = Math.max(...ws), Wd = C.textX + tw + C.padRight, maxW = o.maxW ?? C.maxWidth;
  let k = o.scale ?? C.scale ?? 1; if (Wd * k > maxW) k = maxW / Wd;
  k *= C.popSec ? lkPopBack(t, o.s, C.popSec) : Math.min(1, 0.7 + 0.3 * Math.max(0, t - o.s) / 0.14);
  const cx = o.x ?? L.canvas[0] / 2, cy = o.y ?? C.y, lh = size * (C.lineGap ?? 1.12), Hh = C.height, rr = (x, y, w, h, r) => { g.beginPath(); g.roundRect ? g.roundRect(x, y, w, h, r) : g.rect(x, y, w, h); g.fill(); };
  g.save(); g.translate(cx, cy); g.scale(k, k); g.translate(-Wd / 2, -Hh / 2);
  const B = C.bg, bi = B && lkImg(B.asset);
  if (bi) { const k2 = Hh / B.size[1], sw = bi.naturalWidth / B.size[0], L0 = B.slice[0], R0 = B.slice[1], M0 = B.size[0] - L0 - R0, bl = L0 * k2, br = R0 * k2;
    g.drawImage(bi, L0 * sw, 0, M0 * sw, bi.naturalHeight, bl - 1, 0, Math.max(0, Wd - bl - br) + 2, Hh);
    g.drawImage(bi, 0, 0, L0 * sw, bi.naturalHeight, 0, 0, bl, Hh);
    g.drawImage(bi, (B.size[0] - R0) * sw, 0, R0 * sw, bi.naturalHeight, Wd - br, 0, br, Hh); }
  else if (!B) { g.fillStyle = C.borderColor; rr(0, 0, Wd, Hh, C.radius);
    g.fillStyle = C.fill; rr(C.border, C.border, Wd - 2 * C.border, Hh - 2 * C.border, C.innerRadius ?? Math.max(0, C.radius - 14)); }
  const im = lkImg(C.icon?.asset); if (im) g.drawImage(im, C.icon.box[0], C.icon.box[1], C.icon.box[2], C.icon.box[3]);
  g.font = `${size}px "${f.fam}"`; g.fillStyle = C.textColor; g.textAlign = "left"; g.textBaseline = "alphabetic";
  const n = o.lines.length, ch = size / f.le, b0 = (lh - ch) / 2 + f.asc * ch, ts = C.textStroke;
  let top = Hh / 2 - lh * n / 2 + (C.textDy || 0);
  if (C.vAlign === "ink") { const ma = g.measureText(o.lines[0]), mz = g.measureText(o.lines[n - 1]); top = Hh / 2 - ((b0 - ma.actualBoundingBoxAscent) + ((n - 1) * lh + b0 + mz.actualBoundingBoxDescent)) / 2 + (C.textDy || 0); }
  o.lines.forEach((l, i) => { const x = C.textX + (C.textAlign === "center" ? (tw - ws[i]) / 2 : 0), y = top + i * lh + (lh - ch) / 2 + f.asc * ch;
    if (ts) { g.lineWidth = ts.width; g.strokeStyle = ts.color; g.lineJoin = "round"; g.strokeText(l, x, y); } g.fillText(l, x, y); });
  g.restore();
}
const SITS = new WeakMap();
function sitsOf(L) {
  if (!L) return []; if (SITS.has(L)) return SITS.get(L);
  const G = L.sit || [], chat = G.find(g => g.type === "chat");
  const don = [{name: "기본", chat: true}], out = G.flatMap(g => g.type !== "donation" ? [g] : chat ? [{...g, sits: don}] : []);
  if (chat && !out.some(g => g.type === "donation")) out.splice(out.indexOf(chat), 0, {type: "donation", name: "후원", sits: don});
  SITS.set(L, out); return out;
}
const sitKinds = (L, type) => sitsOf(L).find(g => g.type === type)?.sits || [];
const CARD = t => t === "chat" || t === "donation";
function lineType(p, ln) {
  const L = p.look, d = draft.kind[ln.id]; if (d) return d;
  const id = ln.id.startsWith("L") ? ln.id.slice(1) : null, ex = (id && L.lines?.[id]) || {};
  const sp = ln.spk ?? "", main = p.mainSpeaker || "", kind = ln.added ? L.defaultKind : ex.kind || ln.kind || L.defaultKind;
  if ((sp && main && sp !== main) || kind === "speaker") return {type: "speaker", kind: "speaker"};
  if (sitKinds(L, "etc").some(x => x.kind === kind)) return {type: "etc", kind};
  return {type: "speaker", kind: kind === "speaker" ? L.defaultKind : kind};
}
function lkPic(g, L, o, t) {
  const im = lkImg(o.asset); if (!im) return;
  const w = o.w * (o.pop === false ? 1 : Math.min(1, 0.7 + 0.3 * Math.max(0, t - o.s) / (L.imagePop || 0.14))), h = w * im.naturalHeight / im.naturalWidth;
  const tl = o.anchor === "topleft", x = tl ? o.x : o.x - w / 2, y = tl ? o.y : o.y - h / 2, b = o.border || 0;
  if (b) { g.fillStyle = "#fff"; g.fillRect(x - b, y - b, w + 2 * b, h + 2 * b); }
  g.drawImage(im, x, y, w, h);
}
function lkCapAt(p, t) {
  const L = p.look, ln = shownLines(p).find(l => t >= l.s && t < l.e); if (!ln) return null;
  const id = ln.id.startsWith("L") ? ln.id.slice(1) : null, ex = (id && L.lines?.[id]) || {}, ty = lineType(p, ln);
  if (ty.type === "chat") return null;
  const main = p.mainSpeaker || "", sp0 = draft.spk[ln.id] ?? ln.spk ?? "", txt = draft.caps[ln.id] ?? ln.text;
  const don = ty.type === "donation", sp = don ? (sp0 && sp0 !== main ? sp0 : "후원") : sp0;
  const pre = don ? (sp === (ln.spk ?? "") && ex.pre && !draft.kind[ln.id] ? ex.pre : `«${sp}|sky» | `) : "";
  const kind = don ? (L.kinds.speaker ? "speaker" : L.defaultKind) : ty.kind;
  const same = !draft.kind[ln.id];
  return {text: pre + txt, kind: L.kinds[kind] ? kind : L.defaultKind, s: ln.s, e: ln.e, spk: sp, color: ty.type === "speaker" ? L.speakerColors?.[main] || ex.color : undefined, anim: ln.added || !same ? undefined : ex.anim};
}
function lkChatsAt(p, t) {
  const L = p.look; if (!L.chat) return [];
  const ls = shownLines(p), by = id => ls.find(l => l.id === "L" + id);
  const own = ls.filter(l => t >= l.s && t < l.e && CARD(lineType(p, l).type)).map(l => ({lines: [draft.caps[l.id] ?? l.text], s: l.s, e: l.e, look: lineType(p, l).kind || undefined, ...(lineType(p, l).type === "donation" ? {kind: "donation"} : {})}));
  return [...(L.chats || []).map((c0, i) => { const ck = draft.chatKind?.[i]; if (ck && !CARD(ck.type)) return null; const c = ck ? {...c0, look: ck.kind || undefined, kind: ck.type === "donation" ? "donation" : undefined} : c0; const a = c.from == null ? null : by(c.from), s = a ? a.s : c.s; if (s == null) return null; const b = c.to == null ? null : by(c.to);
    const e = b && b.s > s ? b.s : c.e != null ? c.e : a ? a.e : s; return t >= s && t < e ? {...c, lines: draft.chats?.[i] ?? c.lines, s, e} : null; }).filter(Boolean), ...own];
}
function lkPaint(g, p, t) {
  const L = p.look; lkFonts(L);
  for (const o of L.images || []) if (t >= o.s && t < o.e) lkPic(g, L, o, t);
  for (const o of lkChatsAt(p, t)) lkChat(g, L, o, t);
  lkCap(g, L, lkCapAt(p, t), t);
}
function lkFrame(p) {
  const cv = $("cap-cv"), L = p.look, on = vMode === "proxy" && L?.v === 2; cv.hidden = !on; if (!on) return;
  const r = cv.getBoundingClientRect(), k = Math.min(2, devicePixelRatio || 1), cw = Math.max(2, Math.round(r.width * k)), ch = Math.max(2, Math.round(r.height * k));
  if (cv.width !== cw || cv.height !== ch) { cv.width = cw; cv.height = ch; }
  const g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cw, ch); g.setTransform(cw / L.canvas[0], 0, 0, ch / L.canvas[1], 0, 0);
  lkPaint(g, p, $("p-proxy").currentTime);
}
let vMode = "render";
const fromOut = (R, o) => { let acc = 0; for (const [a, b] of R) { if (o <= acc + (b - a)) return a + o - acc; acc += b - a; } return R.length ? R[R.length - 1][1] : 0; };
const plen = R => R.reduce((t, [a, b]) => t + b - a, 0);
function active() { return vMode === "proxy" ? $("p-proxy") : $("p-video"); }
function nowOut(p) {
  if (vMode !== "proxy") return $("p-video").currentTime || 0;
  const R = planOf(p), t = $("p-proxy").currentTime; const o = toOut(R, t);
  if (o != null) return o; let acc = 0; for (const [a, b] of R) { if (t < a) return acc; acc += b - a; } return acc;
}
function durOut(p) { return vMode === "proxy" ? plen(planOf(p)) : ($("p-video").duration || 0); }
function seekOut(p, o) { if (vMode === "proxy") $("p-proxy").currentTime = fromOut(planOf(p), o); else $("p-video").currentTime = o; }
function setMode(p, m) { if (m === "proxy" && !p.proxyAsset) return; if (m !== vMode) { $("p-video").pause(); $("p-proxy").pause(); } vMode = m; showStage(p); }
function showStage(p) {
  const proxy = vMode === "proxy" && !!p.proxyAsset;
  $("p-vtab").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.v === (proxy ? "proxy" : "render"))));
  $("comp").hidden = !proxy; $("p-badge").hidden = !proxy;
  $("p-video").hidden = proxy || !p.previewAsset;
  $("p-novideo").hidden = proxy || !!p.previewAsset;
}
$("p-vtab").onclick = e => { const b = e.target.closest("button"); const p = projects.find(x => x.id === cur); if (b && p && !b.disabled) setMode(p, b.dataset.v); };
function togglePlay() {
  const p = projects.find(x => x.id === cur), v = active(); if (!p) return;
  if (!v.paused) return v.pause();
  if (vMode === "proxy") { const R = planOf(p); if (!R.length) return; if (nowOut(p) >= plen(R) - 0.05) v.currentTime = R[0][0]; else if (toOut(R, v.currentTime) == null) v.currentTime = fromOut(R, nowOut(p)); }
  v.play().catch(() => {});
}
$("t-play").onclick = togglePlay;
$("stage").addEventListener("click", e => { if (!tool && !e.target.closest("#draw")) togglePlay(); });
$("t-seek").oninput = () => { const p = projects.find(x => x.id === cur); if (p) seekOut(p, $("t-seek").value / 1000 * durOut(p)); };
for (const id of ["p-video", "p-proxy"]) {
  $(id).addEventListener("pause", () => {
    document.querySelectorAll("#p-words .w.now, #p-caps .line.now").forEach(x => x.classList.remove("now"));
    const a = document.activeElement; if (a && a.closest && a.closest("#tp-cap")) a.blur();
  });
}
(function loop() {
  const p = projects.find(x => x.id === cur);
  if (p && !$("v-proj").hidden) {
    const v = active(), playing = !v.paused;
    $("t-play").innerHTML = ICON(playing ? "pause" : "play");
    if (vMode === "proxy" && p.words) {
      const R = planOf(p), t = v.currentTime;
      if (playing && R.length && !R.some(([a, b], j) => t >= a && (t < b - 0.03 || (R[j + 1] && R[j + 1][0] - b < 0.02)))) { const nx = R.find(([a]) => a > t); if (nx) v.currentTime = nx[0]; else if (t >= R[R.length - 1][1] - 0.03) v.pause(); }
      const L = shownLines(p).find(l => t >= l.s && t < l.e);
      const sp = L ? (draft.spk[L.id] ?? L.spk ?? "") : "", other = L && sp && p.mainSpeaker && sp !== p.mainSpeaker && !p.look?.speakerColors;
      const txt = L ? (other ? sp + " | " : "") + (draft.caps[L.id] ?? L.text) : "";
      if (p.look?.v === 2) { if ($("p-ov").textContent) { $("p-ov").textContent = ""; $("cap-svg").replaceChildren(); } }
      else if ($("p-ov").textContent !== txt) { $("p-ov").textContent = txt; styleCap(p, other ? "speaker" : L?.added ? null : L?.kind === "speaker" ? "line" : L?.kind, sp); }
      document.querySelectorAll("#p-words .w.now, #p-caps .line.now").forEach(x => x.classList.remove("now"));
      if (playing) {
        const i = p.words.findIndex(w => t >= w.s && t < w.e); if (i >= 0) document.querySelector(`#p-words .w[data-i="${i}"]`)?.classList.add("now");
        if (L) document.getElementById("cap-" + L.id)?.closest(".line")?.classList.add("now");
      }
    }
    const o = nowOut(p), d = durOut(p);
    if (document.activeElement !== $("t-seek")) $("t-seek").value = d ? Math.round(o / d * 1000) : 0;
    const tt = fmt(o) + " / " + fmt(d); if ($("t-time").textContent !== tt) $("t-time").textContent = tt;
    drawShapes(p, o);
    lkFrame(p);
    lockBar(p, d);
    const pt0 = $("p-proxy").currentTime, lk = (p.locks || []).some(l => !l.lost && (vMode === "proxy" ? spansOf(l).some(([a, b]) => pt0 >= a && pt0 <= b) : o >= l.s && o <= l.e));
    if ($("p-lockb").hidden === lk) $("p-lockb").hidden = !lk;
  }
  requestAnimationFrame(loop);
})();

let tool = null, stroke = null, selNote = null;
const KNAME = {spot: "스팟", area: "영역", line: "선", range: "구간"};
const allNotes = p => [...(p.notes || []).map((n, i) => ({...n, sent: true, idx: i})), ...draft.notes.map((n, i) => ({...n, idx: i}))];
function setTool(k) {
  tool = tool === k ? null : k;
  $("fb-tools").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.k === tool)));
  $("stage").classList.toggle("drawing", !!tool);
  if (tool) { $("p-video").pause(); $("p-proxy").pause(); }
}
$("fb-tools").onclick = e => { const b = e.target.closest("button"); if (!b) return;
  const p = projects.find(x => x.id === cur); if (!p) return;
  if (vMode === "render" && !p.previewAsset) return toast("렌더본이 생긴 뒤에 피드백을 남길 수 있습니다");
  setTool(b.dataset.k); };
let lockStart = null, fbMode = "shape", lockAv = {v: true, a: true};
function fbModeUi(p) {
  const closed = !!p?.closed;
  $("fb-mode").hidden = closed; $("fb-tools").hidden = closed || fbMode !== "shape"; $("fb-rtools").hidden = closed || fbMode !== "range";
  $("fb-mode").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.m === fbMode)));
}
$("fb-mode").onclick = e => { const b = e.target.closest("button"); if (!b) return; fbMode = b.dataset.m;
  if (tool) setTool(null); if (lockStart) { lockStart = null; lockUi(); } render(); };
function lockUi() {
  for (const b of $("fb-rtools").querySelectorAll("[data-k]")) { const on = lockStart?.k === b.dataset.k;
    b.setAttribute("aria-pressed", String(on)); b.lastChild.textContent = on ? "끝" : b.dataset.k === "memo" ? "메모" : "고정"; }
  for (const b of $("fb-rtools").querySelectorAll("[data-t]")) b.setAttribute("aria-pressed", String(lockAv[b.dataset.t]));
  $("t-locks").dataset.k = ""; }
$("fb-rtools").onclick = e => { const b = e.target.closest("button"); if (!b) return;
  if (b.dataset.t) { const t = b.dataset.t, o = t === "v" ? "a" : "v";
    if (lockAv[t] && !lockAv[o]) return toast("영상과 오디오 중 하나는 골라야 합니다");
    lockAv[t] = !lockAv[t]; return lockUi(); }
  const p = projects.find(x => x.id === cur); if (!p) return;
  if (vMode === "render" && !p.previewAsset) return toast("렌더본이 생긴 뒤에 피드백을 남길 수 있습니다");
  lockTap(p, b.dataset.k); };
const avOf = () => lockAv.v && lockAv.a ? "av" : lockAv.v ? "v" : "a";
const AVN = {v: "영상만", a: "오디오만"};
function srcOf(keep, a, b) {
  const R = []; let acc = 0;
  for (const [s, e] of keep || []) { const x = Math.max(a, acc), y = Math.min(b, acc + e - s);
    if (y > x) R.push([+(s + x - acc).toFixed(3), +(s + y - acc).toFixed(3)]); acc += e - s; }
  return R;
}
function lockSegs(p, d) {
  if (!d) return [];
  if (vMode !== "proxy") return (p.locks || []).filter(l => !l.lost).map(l => [l.s, l.e, l.av]);
  const R = planOf(p), out = [];
  for (const l of p.locks || []) { if (l.lost) continue;
    for (const [a, b] of spansOf(l)) { let acc = 0;
      for (const [x, y] of R) { const u = Math.max(a, x), v = Math.min(b, y); if (v > u) out.push([acc + u - x, acc + v - x, l.av]); acc += y - x; } } }
  return out;
}
function lockAt(p, v, d) {
  if (!d) return null;
  if (vMode !== "proxy") return v;
  let acc = 0; for (const [x, y] of planOf(p)) { if (v >= x && v <= y) return acc + v - x; acc += y - x; }
  return null;
}
function lockBar(p, d) {
  const S = lockSegs(p, d).map(([a, b, av]) => [Math.max(0, a / d * 100), Math.min(100, b / d * 100), av]).filter(([a, b]) => b > a);
  const ps = lockStart && lockStart.src === (vMode === "proxy") ? lockAt(p, lockStart.v, d) : null, pp = ps == null ? null : Math.min(100, Math.max(0, ps / d * 100));
  const on = vMode === "proxy" ? "edit" : "render", pc = x => Math.min(100, Math.max(0, x / d * 100));
  const M = d ? allNotes(p).filter(n => n.type === "range" && (n.on || "render") === on).map(n => [pc(n.t), pc(n.e)]) : [];
  const box = $("t-locks"), key = JSON.stringify([S, M, pp, lockStart?.k, memoLockOn() && memoGaps(p)], (k, x) => typeof x === "number" ? +x.toFixed(2) : x);
  if (box.dataset.k === key) return; box.dataset.k = key; box.replaceChildren();
  const seg = (a, b, c) => { const i = document.createElement("i"); if (c) i.className = c; i.style.left = a + "%"; i.style.width = Math.max(0, b - a) + "%"; box.append(i); };
  for (const [a, b, av] of S) seg(a, b, av === "v" ? "vo" : av === "a" ? "ao" : "");
  for (const [a, b] of M) seg(a, b, "memo");
  if (vMode !== "proxy" && memoLockOn()) for (const [a, b] of memoGaps(p)) seg(pc(a), pc(b), "plan");
  if (pp != null) { const i = document.createElement("i"); i.className = "pend" + (lockStart.k === "memo" ? " memo" : ""); i.style.left = pp + "%"; box.append(i); }
}
const spansOf = l => (l.src || []).map(r => Array.isArray(r) ? r : [r.a, r.b]);
function keepOut(keep, t, end) {
  let acc = 0, best = null;
  for (const [s, e] of keep || []) { if (t >= s && t <= e) return acc + t - s;
    if (!end && s > t && best == null) best = acc; if (end && e < t) best = acc + e - s; acc += e - s; }
  return best ?? (end ? acc : 0);
}
async function lockTap(p, k) {
  if (tool) setTool(null);
  const src = vMode === "proxy", v = +(src ? $("p-proxy").currentTime : nowOut(p)).toFixed(2), o = +nowOut(p).toFixed(2);
  if (lockStart && (lockStart.src !== src || lockStart.k !== k)) lockStart = null;
  if (lockStart == null) { lockStart = {src, v, o, k}; lockUi(); return toast("구간 끝으로 옮긴 뒤 끝을 누르세요"); }
  const a = Math.min(lockStart.v, v), b = Math.max(lockStart.v, v), oa = Math.min(lockStart.o, o), ob = Math.max(lockStart.o, o); lockStart = null; lockUi();
  if (b - a < 0.3) return toast("구간이 너무 짧습니다");
  if (k === "memo") {
    const n = {type: "range", on: src ? "edit" : "render", t: oa, e: ob};
    const text = await sheet({title: `${fmt(n.t)}–${fmt(n.e)} 구간 메모`, text: "이 구간에 대해 고칠 점을 적어 주세요.", input: "", ok: "추가"});
    if (text == null) return; draft.notes.push({...n, text: text.trim()}); return render();
  }
  const L = makeLock(p, a, b, src); if (!L) return toast("구간이 너무 짧습니다");
  const av = avOf(); if (av !== "av") L.av = av;
  if (await saveLocks(p, [...(p.locks || []), L])) toast(`${fmt(L.s)}–${fmt(L.e)} ${AVN[av] ? AVN[av] + " " : ""}고정 · ${p.locks.length}개`);
}
function makeLock(p, a, b, src) {
  if (src) {
    const R = planOf(p).map(([x, y]) => [Math.max(x, a), Math.min(y, b)]).filter(([x, y]) => y - x > 0.01).map(([x, y]) => [+x.toFixed(3), +y.toFixed(3)]);
    if (plen(R) < 0.3) return null;
    return {s: +keepOut(p.keep, R[0][0]).toFixed(2), e: +keepOut(p.keep, R[R.length - 1][1], true).toFixed(2), src: R.map(([a, b]) => ({a, b})), on: "edit", at: Date.now()};
  }
  if (b - a < 0.3) return null;
  return {s: +a.toFixed(2), e: +b.toFixed(2), src: srcOf(p.keep, a, b).map(([a, b]) => ({a, b})), at: Date.now()};
}
const memoLockOn = () => lsGet("ke-memolock", "0") === "1";
function memoGaps(p) {
  const keep = p.keep || [], D = plen(keep) || (cur === p.id ? $("p-video").duration || 0 : 0) || 0;
  const M = draft.notes.filter(n => n.type === "range");
  if (!M.length || !D) return [];
  const iv = [];
  for (const n of M) {
    if (!keep.length) { if ((n.on || "render") === "render" && n.e > n.t) iv.push([n.t, n.e]); continue; }
    for (const [a, b] of srcOf(n.on === "edit" ? planOf(p) : keep, n.t, n.e)) { const x = keepOut(keep, a), y = keepOut(keep, b, true); if (y > x) iv.push([x, y]); } }
  if (!iv.length) return [];
  iv.sort((u, v) => u[0] - v[0]);
  const G = []; let c = 0;
  for (const [x, y] of [...iv, [D, D]]) { if (x - c >= 0.3) G.push([c, Math.min(x, D)]); c = Math.max(c, y); }
  return G;
}
async function memoLock(p) {
  const old = (p.locks || []).filter(l => l.auto), base = (p.locks || []).filter(l => !l.auto);
  const add = [];
  for (const [a, b] of memoGaps(p)) { const L = makeLock(p, a, b, false); if (L) { if (!L.src.length) delete L.src; add.push({...L, auto: true, title: "메모 외"}); } }
  if (!add.length && !old.length) return 0;
  if (!await saveLocks(p, [...base, ...add])) throw new Error("고정을 저장하지 못했습니다");
  return add.length;
}
async function lockTitle(p, i) {
  const l = p.locks[i], v = await sheet({title: `${i + 1}번 고정 제목`, input: l.title || "", ok: "저장"});
  if (v == null) return; const t = v.trim();
  if (t === (l.title || "")) return;
  const L = {...l}; if (t) L.title = t; else delete L.title;
  if (await saveLocks(p, p.locks.map((x, j) => j === i ? L : x))) toast(t ? "제목을 바꿨습니다" : "제목을 지웠습니다");
}
async function saveLocks(p, locks) {
  locks = locks.sort((x, y) => x.s - y.s);
  try { await db.doc("projects/" + p.id).update({locks, updatedAt: Date.now()}); p.locks = locks; render(); return true; }
  catch (er) { toast("저장 못 함: " + (er.code || er.message)); return false; }
}
async function lockEdge(p, i, edge) {
  const l = p.locks[i], src = vMode === "proxy", v = src ? $("p-proxy").currentTime : nowOut(p);
  const S = spansOf(l), a0 = src ? (S[0]?.[0] ?? fromOut(p.keep || [], l.s)) : l.s, b0 = src ? (S[S.length - 1]?.[1] ?? fromOut(p.keep || [], l.e)) : l.e;
  const a = edge ? a0 : v, b = edge ? v : b0;
  if (b <= a) return toast(edge ? "끝이 시작보다 앞입니다" : "시작이 끝보다 뒤입니다");
  const L = makeLock(p, a, b, src); if (!L) return toast("구간이 너무 짧습니다");
  if (l.title) L.title = l.title; if (l.av) L.av = l.av;
  if (await saveLocks(p, p.locks.map((x, j) => j === i ? L : x))) toast(`${i + 1}번 고정 ${fmt(L.s)}–${fmt(L.e)}`);
}
const pt = e => { const r = $("draw").getBoundingClientRect(); return [+Math.min(1, Math.max(0, (e.clientX - r.left) / r.width)).toFixed(3), +Math.min(1, Math.max(0, (e.clientY - r.top) / r.height)).toFixed(3)]; };
$("draw").onpointerdown = e => { if (!tool) return; e.preventDefault(); $("draw").setPointerCapture(e.pointerId); stroke = {k: tool, pts: [pt(e)]}; drawShapes(null); };
$("draw").onpointermove = e => { if (!stroke || stroke.k === "spot") return; const q = pt(e), l = stroke.pts[stroke.pts.length - 1];
  if (Math.hypot(q[0] - l[0], (q[1] - l[1]) * 16 / 9) > 0.012) { stroke.pts.push(q); drawShapes(null); } };
$("draw").onpointerup = async () => {
  if (!stroke) return; const s = stroke; stroke = null;
  const len = s.pts.reduce((a, q, i) => i ? a + Math.hypot(q[0] - s.pts[i - 1][0], (q[1] - s.pts[i - 1][1]) * 16 / 9) : 0, 0);
  if (s.k !== "spot" && (s.pts.length < 3 || len < 0.06)) { drawShapes(null); return toast(s.k === "area" ? "손가락으로 영역을 둘러 그려 주세요" : "손가락으로 선을 그어 주세요"); }
  const p = projects.find(x => x.id === cur); if (!p) return;
  let pts = s.pts; if (pts.length > 60) { const k = pts.length / 60; pts = Array.from({length: 60}, (_, i) => s.pts[Math.floor(i * k)]).concat([s.pts[s.pts.length - 1]]); }
  const n = {type: s.k, on: vMode === "proxy" ? "edit" : "render", t: +nowOut(p).toFixed(2)};
  if (s.k === "spot") [n.x, n.y] = pts[0]; else n.pts = pts;
  setTool(null); draft.notes.push({...n, text: ""}); selNote = "d" + (draft.notes.length - 1); drawShapes(p, n.t);
  const text = await sheet({title: `${fmt(n.t)} ${KNAME[s.k]} 메모`, text: s.k === "line" ? "이 선으로 보여 주고 싶은 움직임이나 효과를 적어 주세요." : "이 부분에 대해 고칠 점을 적어 주세요.", input: "", ok: "추가"});
  if (text == null) draft.notes.pop(); else draft.notes[draft.notes.length - 1].text = text.trim();
  selNote = null; render();
};
function shapeEls(n, no, hot) {
  const g = document.createElementNS("http://www.w3.org/2000/svg", "g"), X = q => (q[0] * 900).toFixed(1) + "," + (q[1] * 1600).toFixed(1);
  const mk = (tag, a) => { const e = document.createElementNS("http://www.w3.org/2000/svg", tag); for (const k in a) e.setAttribute(k, a[k]); g.append(e); return e; };
  const c = "#BD7259", w = hot ? 9 : 6; let lx, ly;
  if (n.type === "area" && n.pts) { mk("polygon", {points: n.pts.map(X).join(" "), fill: "rgba(243,156,56,.18)", stroke: c, "stroke-width": w, "stroke-dasharray": "22 12", "stroke-linejoin": "round"}); [lx, ly] = n.pts[0]; }
  else if (n.type === "line" && n.pts) { mk("polyline", {points: n.pts.map(X).join(" "), fill: "none", stroke: c, "stroke-width": w + 2, "stroke-linecap": "round", "stroke-linejoin": "round", "marker-end": "url(#arrow)"}); [lx, ly] = n.pts[0]; }
  else { mk("circle", {cx: n.x * 900, cy: n.y * 1600, r: hot ? 22 : 17, fill: c, stroke: "#fff", "stroke-width": 5}); [lx, ly] = [n.x, n.y]; }
  if (no) { const tx = mk("text", {x: lx * 900 + 26, y: ly * 1600 - 22, fill: "#fff", "font-size": 46, "font-weight": 700, stroke: "#000", "stroke-width": 8, "paint-order": "stroke"}); tx.textContent = no; }
  return g;
}
function drawShapes(p, o) {
  const G = $("fb-g"); G.replaceChildren();
  if (stroke) { G.append(shapeEls(stroke.k === "spot" ? {type: "spot", x: stroke.pts[0][0], y: stroke.pts[0][1]} : {type: stroke.k, pts: stroke.pts}, "", true)); return; }
  p = p || projects.find(x => x.id === cur); if (!p) return;
  const on = vMode === "proxy" ? "edit" : "render";
  allNotes(p).forEach((n, k) => { const id = (n.sent ? "s" : "d") + n.idx;
    if (n.type !== "range" && (n.on || "render") === on && (Math.abs(o - n.t) < 0.6 || id === selNote)) G.append(shapeEls(n, String(k + 1), id === selNote)); });
}
function renderNotes(p) {
  const nl = $("p-notes"), all = allNotes(p), key = JSON.stringify([all, selNote, p.locks || [], fbMode]);
  if (nl.dataset.k === key) return; nl.dataset.k = key; nl.replaceChildren();
  const ll = $("p-locks"), lks = p.locks || [];
  ll.hidden = !lks.length; ll.replaceChildren();
  if (lks.length) ll.append(el("div", "lhead", `고정 구간 ${lks.length}개`));
  lks.forEach((l, i) => {
    const r = el("div", "fb lock" + (l.av === "a" ? " ao" : "")), ic = el("span", "k"); ic.innerHTML = ICON("lock");
    const tx = el("span", "tx"); if (l.title) tx.append(el("b", "lt", l.title + " ")); tx.append(el("span", "tc", `${i + 1} · ${fmt(l.s)}–${fmt(l.e)} `)); if (AVN[l.av]) tx.append(el("i", "av", AVN[l.av] + " ")); if (l.lost) tx.append(el("i", null, "컷에서 빠짐"));
    const bs = el("button", "edge", "시작"), be = el("button", "edge", "끝");
    bs.setAttribute("aria-label", `${i + 1}번 고정 시작을 지금 위치로`); be.setAttribute("aria-label", `${i + 1}번 고정 끝을 지금 위치로`);
    bs.onclick = e => { e.stopPropagation(); lockEdge(p, i, 0); }; be.onclick = e => { e.stopPropagation(); lockEdge(p, i, 1); };
    const tb = el("button"); tb.innerHTML = ICON("pen"); tb.setAttribute("aria-label", `${i + 1}번 고정 제목 바꾸기`);
    tb.onclick = e => { e.stopPropagation(); lockTitle(p, i); };
    const x = el("button"); x.innerHTML = ICON("x"); x.setAttribute("aria-label", "고정 해제");
    x.onclick = e => { e.stopPropagation(); saveLocks(p, lks.filter((_, j) => j !== i)); };
    r.onclick = () => { active().pause(); if (vMode === "proxy" && spansOf(l).length) $("p-proxy").currentTime = spansOf(l)[0][0]; else seekOut(p, l.s); };
    r.append(ic, tx, tb, bs, be, x); ll.append(r);
  });
  if (!all.length && !lks.length) nl.append(el("div", "small", fbMode === "range" ? "메모나 고정을 구간 시작과 끝에서 한 번씩 누르세요. 고정은 영상·오디오 중 고른 것만 AI가 바꾸지 않습니다." : "스팟·영역·선 중 하나를 고르고 화면을 누르거나 그리세요."));
  all.forEach((n, k) => {
    const id = (n.sent ? "s" : "d") + n.idx, r = el("div", "fb" + (n.type === "range" ? " memo" : "") + (id === selNote ? " sel" : ""));
    const ic = el("span", "k"); ic.innerHTML = ICON(n.type || "spot");
    const tx = el("span", "tx"); tx.append(el("span", "tc", `${k + 1} · ${fmt(n.t)}${n.type === "range" ? "–" + fmt(n.e) : ""}${n.on === "edit" ? " 수정본" : ""} `)); tx.append(n.text ? document.createTextNode(n.text) : el("i", null, "메모 없음"));
    if (n.sent) tx.append(el("i", null, " · 보냄"));
    const ed = el("button"); ed.innerHTML = ICON("pen"); ed.setAttribute("aria-label", "메모 고치기");
    ed.onclick = async e => { e.stopPropagation();
      const t = await sheet({title: `${k + 1}번 ${KNAME[n.type || "spot"]} 메모`, text: "", input: n.text || "", ok: "저장"}); if (t == null) return;
      if (n.sent) { const ns = structuredClone(p.notes); ns[n.idx].text = t.trim(); db.doc("projects/" + cur).update({notes: ns, updatedAt: Date.now()}).catch(er => toast("저장 못 함: " + (er.code || er.message))); }
      else draft.notes[n.idx].text = t.trim();
      render(); };
    r.append(ic, tx, ed);
    if (!n.sent) { const x = el("button"); x.innerHTML = ICON("x"); x.setAttribute("aria-label", "피드백 삭제");
      x.onclick = e => { e.stopPropagation(); draft.notes.splice(n.idx, 1); selNote = null; render(); }; r.append(x); }
    r.onclick = () => { selNote = selNote === id ? null : id; if (selNote) { const want = n.on === "edit" ? "proxy" : "render"; if (vMode !== want) setMode(p, want); active().pause(); seekOut(p, n.t); } render(); };
    nl.append(r);
  });
}

let pTab = "fb", pipShut = false, pipH = 0;
function pipCheck() {
  const w = $("pvw"), ph = $("pvw-ph"), on = w.classList.contains("pip");
  if (!on) { const st = $("stage").getBoundingClientRect(), tr = w.querySelector(".transport").getBoundingClientRect(); pipH = tr.bottom - st.top; }
  const top = (on ? ph : $("stage")).getBoundingClientRect().top;
  if (top > -pipH * 0.3) pipShut = false;
  const want = pTab === "cap" && !$("v-proj").hidden && !pipShut && !$("stage").hidden && pipH > 0 && top < -pipH * 0.6;
  if (want === on || w.classList.contains("out")) return;
  clearTimeout(pipT);
  if (want) { ph.style.height = pipH + "px"; ph.classList.add("on"); w.classList.remove("ctl"); w.classList.add("pip"); w.classList.toggle("wide", $("stage").classList.contains("wide")); return; }
  const end = () => { w.classList.remove("pip", "wide", "ctl", "out"); ph.classList.remove("on"); };
  if (matchMedia("(prefers-reduced-motion: reduce)").matches || $("v-proj").hidden) return end();
  w.classList.add("out"); w.addEventListener("animationend", end, {once: true}); setTimeout(() => { if (w.classList.contains("out")) end(); }, 400);
}
let pipT = null;
const pipCtl = show => { const w = $("pvw"); clearTimeout(pipT); w.classList.toggle("ctl", show);
  if (show) pipT = setTimeout(() => { const v = $("p-video").hidden ? $("p-proxy") : $("p-video"); if (!v.paused) w.classList.remove("ctl"); }, 3000); };
$("pvw").addEventListener("click", e => { const w = $("pvw"); if (!w.classList.contains("pip") || e.target.closest(".transport, .pip-x")) { if (w.classList.contains("pip")) pipCtl(true); return; }
  e.stopPropagation(); pipCtl(!w.classList.contains("ctl")); }, true);
$("t-seek").addEventListener("input", () => { if ($("pvw").classList.contains("pip")) pipCtl(true); });
addEventListener("scroll", () => requestAnimationFrame(pipCheck), {capture: true, passive: true});
const toBot = () => { const b = $("h-tobot"), d = document.documentElement; b.hidden = $("v-hl").hidden || d.scrollHeight - innerHeight - scrollY < 120; };
addEventListener("scroll", () => requestAnimationFrame(toBot), {passive: true}); addEventListener("resize", () => requestAnimationFrame(toBot));
new ResizeObserver(() => requestAnimationFrame(toBot)).observe(document.body);
$("h-tobot").onclick = () => scrollTo({top: document.documentElement.scrollHeight, behavior: "smooth"});
addEventListener("resize", () => requestAnimationFrame(pipCheck));
$("pip-x").onclick = e => { e.stopPropagation(); pipShut = true; pipCheck(); };
$("p-itabs").onclick = e => { const b = e.target.closest("button"); if (!b) return; pTab = b.dataset.t;
  $("p-itabs").querySelectorAll("button").forEach(x => x.setAttribute("aria-selected", String(x === b)));
  for (const t of ["fb", "cap", "prompt", "preset", "multi"]) $("tp-" + t).hidden = t !== pTab;
  b.scrollIntoView({block: "nearest", inline: "nearest", behavior: "smooth"}); if (pTab === "multi") paintPCollab(); pipCheck();
  if (pTab !== "fb" && tool) setTool(null); };

let wEd = {}, wFor = null, capTab = "all", saveT = null;
const effK = (p, i) => (i in wEd ? wEd[i] : (p.words[i].k ? 1 : 0));
function setWord(p, i, nk) { if (nk === (p.words[i].k ? 1 : 0)) delete wEd[i]; else wEd[i] = nk; }
function saveW() { clearTimeout(saveT); saveT = setTimeout(() => db.doc("projects/" + cur).update({wEdits: {...wEd}, updatedAt: Date.now()}).catch(e => toast("저장 못 함: " + (e.code || e.message))), 700); }
function planOf(p) {
  const W = p.words || [];
  if (!p.keep) return planWords(p);
  let R = p.keep.map(([a, b]) => [a, b]);
  const add = [], drop = [];
  for (const k in wEd) { const i = +k, w = W[i]; if (!w) continue;
    if (wEd[k]) add.push([Math.max(0, w.s - 0.10), w.e + 0.15]);
    else { const pv = W[i - 1], nx = W[i + 1]; drop.push([pv ? Math.max(pv.e, (pv.e + w.s) / 2) : Math.max(0, w.s - 0.30), nx ? Math.min(nx.s, (w.e + nx.s) / 2) : w.e + 0.45]); } }
  R = R.concat(add).sort((x, y) => x[0] - y[0]);
  const M = []; for (const r of R) { const l = M[M.length - 1]; if (l && r[0] <= l[1] + 0.05) l[1] = Math.max(l[1], r[1]); else M.push([...r]); }
  let out = M;
  for (const [a, b] of drop) out = out.flatMap(([x, y]) => b <= x || a >= y ? [[x, y]] : [[x, Math.min(y, a)], [Math.max(x, b), y]].filter(([u, v]) => v - u >= 0.1));
  return out.map(([a, b]) => [+a.toFixed(2), +b.toFixed(2)]);
}
function planWords(p) {
  const W = p.words || [], G = [];
  for (let i = 0; i < W.length; i++) {
    if (!effK(p, i)) continue;
    const g = G[G.length - 1];
    if (g && g.b === i - 1 && effK(p, i - 1) && W[i].s - W[i - 1].e <= 1.2) g.b = i; else G.push({a: i, b: i});
  }
  return G.map(({a, b}) => {
    const pv = W[a - 1], nx = W[b + 1];
    const pre = pv ? Math.max(0, Math.min(0.30, (W[a].s - pv.e) / 2)) : 0.30, post = nx ? Math.max(0, Math.min(0.45, (nx.s - W[b].e) / 2)) : 0.45;
    return [+Math.max(0, W[a].s - pre).toFixed(2), +(W[b].e + post).toFixed(2)];
  });
}
function linesOf(p) {
  const W = p.words || [], out = [], cov = new Set();
  for (const L of p.capLines || []) {
    const idx = []; for (let i = L.a; i <= L.b; i++) { cov.add(i); if (effK(p, i)) idx.push(i); }
    if (idx.length) out.push({id: "L" + L.id, s: W[idx[0]].s - 0.12, e: W[idx[idx.length - 1]].e, text: idx.length === L.b - L.a + 1 ? L.text : idx.map(i => W[i].w).join(" "), words: idx, kind: L.kind, spk: L.spk || p.mainSpeaker || ""});
  }
  let cur = null;
  for (let i = 0; i < W.length; i++) {
    if (cov.has(i) || !effK(p, i)) { cur = null; continue; }
    if (cur && cur.words[cur.words.length - 1] === i - 1 && (cur.text + " " + W[i].w).length <= 10 && W[i].s - W[i - 1].e < 0.6) { cur.words.push(i); cur.text += " " + W[i].w; cur.e = W[i].e; }
    else { cur = {id: "N" + i, s: W[i].s - 0.12, e: W[i].e, text: W[i].w, words: [i], added: true, spk: p.mainSpeaker || ""}; out.push(cur); }
  }
  out.sort((x, y) => x.s - y.s);
  out.forEach((l, k) => { const n = out[k + 1]; l.e = n && n.s - l.e < 0.6 ? n.s : l.e + 0.25; l.s = +l.s.toFixed(2); l.e = +l.e.toFixed(2); });
  return out;
}
function toOut(R, t) { let acc = 0; for (const [a, b] of R) { if (t >= a && t <= b) return acc + t - a; acc += b - a; } return null; }
function playSrc(p, s) { setMode(p, "proxy"); const v = $("p-proxy"); v.currentTime = s; v.play().catch(() => {}); }
function renderWords(p) {
  const box = $("p-words"); box.hidden = capTab !== "all";
  if (wFor !== cur) { wFor = cur; wEd = {...(p.wEdits || {})}; }
  const key = cur + ":" + (p.wordsAt || 0) + ":" + JSON.stringify(wEd);
  if (box.dataset.for === key) return; box.dataset.for = key; box.replaceChildren();
  const W = p.words || [];
  if (!W.length) { box.append(el("div", "small", "전사가 끝나면 여기에 낱말이 나옵니다. 낱말을 누르면 빼고, 빠진 낱말을 누르면 다시 넣습니다.")); return; }
  const R = planOf(p), rows = [];
  W.forEach((w, i) => { if (!rows.length || rows[rows.length - 1].g !== w.g) rows.push({g: w.g, idx: []}); rows[rows.length - 1].idx.push(i); });
  for (const {idx} of rows) {
    const row = el("div", "wrow"), w0 = W[idx[0]];
    const tc = el("button", "tc", fmt(w0.s)); tc.setAttribute("aria-label", "원본 " + fmt(w0.s) + "부터 듣기"); tc.onclick = () => playSrc(p, w0.s);
    const kept = idx.filter(i => effK(p, i)), o = kept.length ? toOut(R, W[kept[0]].s) : null;
    const ot = el("span", "ot" + (o == null ? " none" : ""), o == null ? "--:--:--" : fmt(o)); ot.title = "편집 시간";
    const bx = el("span", "rowbtns"), rm = el("button", null, "줄 빼기"), ad = el("button", null, "줄 넣기");
    rm.disabled = !kept.length; ad.disabled = kept.length === idx.length;
    rm.onclick = () => { idx.forEach(i => setWord(p, i, 0)); saveW(); render(); };
    ad.onclick = () => { idx.forEach(i => setWord(p, i, 1)); saveW(); setMode(p, "proxy"); render(); };
    bx.append(rm, ad); row.append(tc, ot, bx);
    const wb = el("div"); wb.style.cssText = "display:flex;flex-wrap:wrap;gap:6px;width:100%";
    for (const i of idx) {
      const w = W[i], k = effK(p, i), b = el("button", "w" + (k ? (w.k ? "" : " add") : " rm"), w.w); b.dataset.i = i;
      b.setAttribute("aria-pressed", k ? "true" : "false");
      b.onclick = () => { setWord(p, i, effK(p, i) ? 0 : 1); saveW(); setMode(p, "proxy"); render(); };
      wb.append(b);
    }
    row.append(wb); box.append(row);
  }
}
const KIND_NAME = {line: "기본", react: "리액션", shout: "외침", angry: "화남", cute: "귀여움", cutePink: "귀여움", hand: "속마음", handPink: "속마음", hook: "강조", lineSoft: "작게",
  narr: "설명", narration: "설명", sound: "효과음", context: "상황", talk: "대화", other: "다른 사람", laugh: "웃음", note: "메모", lyric: "가사", tag: "태그", credit: "출처", emph: "강조", speaker: "다른 사람"};
const SAMPLE = "가나다Abc";
function lkSample(p, sit, type) {
  const L = p.look, cv = el("canvas", "lksample"), W = L.canvas[0], H = 260; cv.width = W / 2; cv.height = H / 2;
  const draw = () => { const g = cv.getContext("2d"); g.setTransform(1, 0, 0, 1, 0, 0); g.clearRect(0, 0, cv.width, cv.height); g.setTransform(0.5, 0, 0, 0.5, 0, 0);
    if (sit.chat) { lkChat(g, L, {lines: [SAMPLE], s: -10, x: W / 2, y: H / 2, look: typeof sit.chat === "string" ? sit.chat : undefined}, 0); return; }
    const k = L.kinds[sit.kind]; if (!k) return;
    lkCap(g, L, {text: (type === "donation" ? "«후원|sky» | " : "") + SAMPLE, kind: sit.kind, s: -10, e: 10, x: W / 2, y: H / 2, spk: "", color: type === "speaker" ? L.speakerColors?.[p.mainSpeaker || ""] : undefined}, 0); };
  cv.lkDraw = draw; lkFonts(L); draw();
  Promise.all(Object.keys(L.fonts || {}).map(k => document.fonts.load(`100px "LK_${k}"`).catch(() => {}))).then(() => { lkMet = {}; draw(); });
  return cv;
}
function pickSit(p, type, curKind) {
  return new Promise(res => {
    const L = p.look, g = sitsOf(L).find(x => x.type === type); if (!g) return res(null);
    const ov = el("div", "kpick"), pane = el("div", "kpane"), head = el("div", "khead"), x = el("button", "kx", "닫기"), grid = el("div", "kgrid");
    head.append(el("b", null, g.name + " · 상황"), x); x.type = "button";
    const done = v => { ov.remove(); res(v); }; x.onclick = () => done(null); ov.onclick = e => { if (e.target === ov) done(null); };
    for (const s of g.sits) { const b = el("button", "ktile"); b.type = "button"; b.setAttribute("aria-pressed", String(s.kind === curKind));
      b.append(lkSample(p, s, type), el("span", null, s.name)); b.onclick = () => done(s); grid.append(b); }
    pane.append(head, grid); ov.append(pane); document.body.append(ov);
  });
}
function designSection(p) {
  const L = p.look, box = el("div", "kdesign"); if (L?.v !== 2 || !L.sit?.length) return box;
  box.append(el("h3", null, "자막 디자인"));
  for (const g of sitsOf(L)) { const sec = el("div", "kgroup"), grid = el("div", "kgrid"); sec.append(el("b", null, g.name));
    for (const s of g.sits) { const t = el("div", "ktile"); t.append(lkSample(p, s, g.type), el("span", null, s.name)); grid.append(t); }
    sec.append(grid); box.append(sec); }
  return box;
}
function chatRow(p, i, c, time) {
  const r = el("div", "line"), box = el("div", "lbox"), ctl = el("div", "kctl"), sel = el("select", "ktype"), sb = el("button", "ksit");
  const c0 = c.kind === "donation" ? {type: "donation", kind: null} : {type: "chat", kind: c.look || null}, now = () => draft.chatKind[i] || c0;
  sel.setAttribute("aria-label", "종류"); sb.type = "button"; sb.setAttribute("aria-label", "상황");
  for (const g of sitsOf(p.look).filter(g => g.type !== "title")) { const o = el("option", null, g.name); o.value = g.type; sel.append(o); }
  const nameOf = t => (sitKinds(p.look, t.type).find(s => (s.kind ?? (typeof s.chat === "string" ? s.chat : null)) === t.kind))?.name || (t.kind ? KIND_NAME[String(t.kind).replace(/\d+$/, "")] || t.kind : "기본");
  const mark = () => r.classList.toggle("changed", i in draft.chats || i in draft.chatKind);
  const sync = () => { const t = now(); sel.value = t.type; sb.textContent = nameOf(t); sb.disabled = sitKinds(p.look, t.type).length < 2; r.dataset.type = t.type; mark(); };
  const set = v => { if (v.type === c0.type && (v.kind || null) === c0.kind) delete draft.chatKind[i]; else draft.chatKind[i] = {...v, s: c.s, e: c.e}; sync(); };
  sel.onchange = () => { const was = now(), g = sitKinds(p.look, sel.value); set({type: sel.value, kind: sel.value === "chat" && was.type === "chat" ? was.kind : CARD(sel.value) ? null : (g[0]?.kind || null)}); };
  sb.onclick = async () => { const t = now(), x = await pickSit(p, t.type, t.kind); if (x) set({type: t.type, kind: x.kind || (typeof x.chat === "string" ? x.chat : null)}); };
  ctl.append(sel, sb);
  const cur = () => draft.chats[i] ?? c.lines, ins = c.lines.map((t, j) => { const n = el("input"); n.type = "text"; n.value = cur()[j] ?? t; n.setAttribute("aria-label", "채팅 " + (j + 1) + "줄");
    n.oninput = () => { const v = ins.map(x => x.value); if (v.join("\n") === c.lines.join("\n")) delete draft.chats[i]; else draft.chats[i] = v; mark(); }; return n; });
  box.append(ctl, ...ins); sync();
  const tc = el("span", "tc"); tc.append(el("span", null, time)); r.append(tc, box); return r;
}
function capView(p, L) {
  const W = p.words || [], out = [];
  for (let k = 0; k < L.length; k++) {
    const c = L[k], m = draft.merge[c.id], sp = draft.split[c.id];
    if (m) { const n = L[k + 1]; if (n && n.id === m.with) { out.push({...c, e: n.e, words: [...c.words, ...n.words], merged: n, text: m.text}); k++; continue; } delete draft.merge[c.id]; }
    if (sp && sp.j > 0 && sp.j < c.words.length) { out.push({...c, part: 1, e: +(W[c.words[sp.j]].s - 0.12).toFixed(2), text: sp.texts[0]}); out.push({...c, id: c.id + "#2", base: c.id, part: 2, s: +(W[c.words[sp.j]].s - 0.12).toFixed(2), text: sp.texts[1]}); continue; }
    if (sp) delete draft.split[c.id];
    out.push(c);
  }
  return out;
}
const shownLines = p => capView(p, linesOf(p)).map(c => c.part === 2 ? {...c, id: c.base} : c);
function splitAt(p, c, t, pos) {
  const W = p.words || [], ns = x => x.replace(/\s/g, "");
  if (c.words.length < 2) return toast("낱말이 하나뿐이라 나눌 수 없습니다");
  if (!ns(t.slice(0, pos)) || !ns(t.slice(pos))) return toast("나눌 자리에 커서를 두고 누르세요");
  const ws = c.words.map(i => ns(W[i].w).length || 1), tot = ws.reduce((x, y) => x + y, 0), r = ns(t.slice(0, pos)).length / ns(t).length;
  let j = 1, bd = 9, acc = 0;
  for (let q = 1; q < ws.length; q++) { acc += ws[q - 1]; const d = Math.abs(acc / tot - r); if (d < bd) { bd = d; j = q; } }
  draft.split[c.id] = {j, k: c.words[j - 1], texts: [t.slice(0, pos).trim(), t.slice(pos).trim()]}; delete draft.caps[c.id];
  $("p-caps").dataset.for = ""; render();
}
function swipe(r, go) {
  let x0 = 0, y0 = 0, dx = 0, on = false, live = false, pid = null;
  const reset = () => { r.classList.remove("drag"); r.style.transform = ""; on = live = false; dx = 0; };
  r.addEventListener("pointerdown", e => {
    const t = e.target; if (e.button || t.closest("button,select") || (t.matches("input,textarea") && (e.pointerType === "mouse" || document.activeElement === t))) return;
    x0 = e.clientX; y0 = e.clientY; on = true; live = false; pid = e.pointerId; });
  r.addEventListener("pointermove", e => {
    if (!on || e.pointerId !== pid) return; dx = e.clientX - x0; const dy = e.clientY - y0;
    if (!live) { if (Math.abs(dy) > 12 && Math.abs(dy) > Math.abs(dx)) return reset(); if (dx > 12 && dx > Math.abs(dy) * 1.5) { live = true; r.classList.add("drag"); try { r.setPointerCapture(pid); } catch {} } else return; }
    e.preventDefault(); r.style.transform = `translateX(${Math.max(0, Math.min(dx, 140))}px)`; });
  const up = () => { if (!on) return; const hit = live && dx > 80; if (live) { r.dataset.swiped = "1"; setTimeout(() => delete r.dataset.swiped, 300); } reset(); if (hit) go(); };
  r.addEventListener("pointerup", up); r.addEventListener("pointercancel", reset);
  r.addEventListener("click", e => { if (r.dataset.swiped) { e.preventDefault(); e.stopPropagation(); delete r.dataset.swiped; } }, true);
}
function setCapTab(t) { capTab = t; $("p-captab").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x.dataset.t === t))); render(); }
function openFb(p, c, time) {
  draft.fb[c.id] ??= {text: "", line: c.text, t: +time.toFixed(2)}; draft.fb[c.id].line = c.text;
  $("p-capfb").dataset.for = ""; setCapTab("fb");
  requestAnimationFrame(() => { const a = document.getElementById("capfb-" + c.id); if (a) { a.focus(); a.scrollIntoView({block: "center", behavior: "smooth"}); } });
}
function renderCapFb(p) {
  const box = $("p-capfb"), ids = Object.keys(draft.fb).sort((x, y) => draft.fb[x].t - draft.fb[y].t), n = Object.values(draft.fb).filter(v => v.text.trim()).length;
  $("p-captab").querySelector('[data-t="fb"]').textContent = "자막 피드백" + (ids.length ? " " + ids.length : "");
  box.hidden = capTab !== "fb";
  const key = cur + ":" + ids.join(","); if (box.dataset.for === key) return; box.dataset.for = key; box.replaceChildren();
  if (!ids.length) { box.append(el("div", "small", "편집 자막에서 줄을 오른쪽으로 밀면 그 줄의 피드백을 여기에 적을 수 있습니다.")); return; }
  for (const id of ids) {
    const v = draft.fb[id], r = el("div", "line capfb"), tc = el("span", "tc"), box2 = el("div", "lbox"), q = el("div", "fbq", v.line), ta = el("textarea"), x = el("button", "iconbtn");
    tc.append(el("span", null, fmt(v.t)));
    ta.id = "capfb-" + id; ta.value = v.text; ta.placeholder = "이 자막 피드백"; ta.rows = 2; ta.setAttribute("aria-label", "자막 피드백");
    ta.oninput = () => { v.text = ta.value; r.classList.toggle("changed", !!ta.value.trim()); }; r.classList.toggle("changed", !!v.text.trim());
    x.type = "button"; x.title = "지우기"; x.setAttribute("aria-label", "지우기"); x.innerHTML = '<svg aria-hidden="true"><use href="#i-x"/></svg>';
    x.onclick = () => { delete draft.fb[id]; box.dataset.for = ""; $("p-caps").dataset.for = ""; render(); };
    const top = el("div", "fbtop"); top.append(q, x); box2.append(top, ta); r.append(tc, box2); box.append(r);
  }
}
function renderLines(p) {
  const cl = $("p-caps"); cl.hidden = capTab !== "cut";
  const L = linesOf(p), R = planOf(p);
  const key = cur + ":" + (p.wordsAt || 0) + ":" + JSON.stringify(wEd) + ":" + JSON.stringify([Object.entries(draft.split).map(([k, v]) => k + v.j), Object.keys(draft.merge), Object.keys(draft.fb)]);
  if (cl.dataset.for === key) return; cl.dataset.for = key; cl.replaceChildren();
  if (!L.length) { cl.append(el("div", "small", "자막이 만들어지면 여기서 줄 단위로 고칠 수 있습니다.")); return; }
  const extras = lineExtras(p, L, R), V = capView(p, L);
  const ibtn = (icon, label, fn) => { const b = el("button", "iconbtn lact"); b.type = "button"; b.title = label; b.setAttribute("aria-label", label); b.innerHTML = `<svg aria-hidden="true"><use href="#${icon}"/></svg>`; b.onclick = fn; return b; };
  const redo = () => { cl.dataset.for = ""; render(); };
  V.forEach((c, vi) => {
    const id0 = c.base || c.id, sp0 = draft.split[id0], mg = draft.merge[c.id];
    const r = el("div", "line" + (c.added ? " new" : "") + (c.part ? " part" : "") + (c.merged ? " merged" : "")), inp = el("input"); inp.type = "text"; inp.id = "cap-" + c.id;
    const isText = !c.part && !c.merged;
    inp.value = isText ? (draft.caps[c.id] ?? c.text) : c.text;
    const mark = () => r.classList.toggle("changed", !!(c.part || c.merged) || c.id in draft.caps || c.id in draft.spk || c.id in draft.kind);
    inp.oninput = () => { if (c.part) sp0.texts[c.part - 1] = inp.value; else if (c.merged) mg.text = inp.value; else if (inp.value === c.text) delete draft.caps[c.id]; else draft.caps[c.id] = inp.value; mark(); };
    const o = toOut(R, Math.max(c.s, (R.find(([a, b]) => c.s + 0.12 >= a && c.s <= b) || [c.s])[0])) ?? 0;
    const tc = el("span", "tc"), tt = el("span", null, fmt(o)); tt.onclick = () => { setMode(p, "proxy"); const v = $("p-proxy"); v.pause(); v.currentTime = c.s + 0.12; }; tc.append(tt);
    if (c.part || c.merged) { if (c.part !== 2) tc.append(ibtn("i-undo", "되돌리기", () => { delete draft.split[id0]; delete draft.merge[c.id]; redo(); })); }
    else if (!c.added) {
      tc.append(ibtn("i-split", "나누기", () => splitAt(p, c, inp.value, inp.selectionStart ?? inp.value.length)));
      const n = V[vi + 1];
      if (n && !n.added && !n.part && !n.merged && n.id.startsWith("L")) tc.append(ibtn("i-merge", "아래 줄과 합치기", () => {
        draft.merge[c.id] = {with: n.id, text: ((draft.caps[c.id] ?? c.text) + " " + (draft.caps[n.id] ?? n.text)).trim()};
        for (const d of [draft.caps, draft.spk, draft.kind]) delete d[n.id]; delete draft.caps[c.id]; redo(); }));
    }
    const sp = el("input", "spk"); sp.type = "text"; sp.value = draft.spk[id0] ?? c.spk ?? ""; sp.placeholder = "화자"; sp.setAttribute("aria-label", "화자");
    sp.oninput = () => { if (sp.value === (c.spk ?? "")) delete draft.spk[id0]; else draft.spk[id0] = sp.value; mark(); };
    if (c.part === 2) sp.disabled = true;
    const box = el("div", "lbox");
    if (p.look?.v === 2 && c.part !== 2) {
      const ctl = el("div", "kctl"), ty = lineType(p, c), sel = el("select", "ktype"), sb = el("button", "ksit");
      sel.setAttribute("aria-label", "종류"); sb.type = "button"; sb.setAttribute("aria-label", "상황");
      for (const g of sitsOf(p.look).filter(g => g.type !== "title")) { const o = el("option", null, g.name); o.value = g.type; sel.append(o); }
      sel.value = ty.type;
      const nameOf = t => { const g = sitKinds(p.look, t.type); return (g.find(s => (s.kind ?? (typeof s.chat === "string" ? s.chat : null)) === t.kind) || (t.type === "donation" || t.type === "chat" ? g[0] : null))?.name || KIND_NAME[String(t.kind).replace(/\d+$/, "")] || t.kind; };
      const sync = () => { const t = lineType(p, c); sb.textContent = nameOf(t); sb.disabled = sitKinds(p.look, t.type).length < 2; sp.hidden = CARD(t.type);
        r.dataset.type = t.type; mark(); };
      const set = v => { const d0 = draft.kind[c.id]; delete draft.kind[c.id]; const o = lineType(p, c); if (d0) draft.kind[c.id] = d0; if (v.type === o.type && v.kind === o.kind) delete draft.kind[c.id]; else draft.kind[c.id] = v; sync(); };
      sel.onchange = () => { const g = sitKinds(p.look, sel.value), was = lineType(p, c);
        set({type: sel.value, kind: sel.value === was.type || (CARD(sel.value) && CARD(was.type)) ? was.kind : CARD(sel.value) ? null : (g[0]?.kind || null)}); };
      sb.onclick = async () => { const t = lineType(p, c), s = await pickSit(p, t.type, t.kind); if (s) set({type: t.type, kind: s.kind || (typeof s.chat === "string" ? s.chat : null)}); };
      ctl.append(sel, sb); box.append(ctl); sync();
    } else if (p.look?.v === 2) r.dataset.type = lineType(p, {...c, id: id0}).type;
    mark();
    if (c.id in draft.fb) r.classList.add("hasfb");
    const row2 = el("div", "lrow"); row2.append(sp, inp); box.append(row2);
    if (!c.part || c.part === 1) for (const x of extras.filter(x => x.at === id0 || (c.merged && x.at === c.merged.id))) cl.append(x.row());
    r.append(tc, box);
    const wrap = el("div", "swp"); wrap.append(r); swipe(r, () => openFb(p, c, o)); cl.append(wrap);
  });
  for (const x of extras.filter(x => !x.at)) cl.append(x.row());
}
function picRow(p, o, time) {
  const r = el("div", "line"), box = el("div", "lbox"), ctl = el("div", "kctl"), sel = el("select", "ktype"), sb = el("button", "ksit", "이미지");
  r.dataset.type = "chat"; sel.append(el("option", null, "채팅")); sel.disabled = true; sb.type = "button"; sb.disabled = true; ctl.append(sel, sb);
  const im = el("img", "lpic"); im.alt = "채팅 이미지"; im.src = blob(o.asset); box.append(ctl, im);
  const tc = el("span", "tc"); tc.append(el("span", null, time)); tc.onclick = () => { setMode(p, "proxy"); const v = $("p-proxy"); v.pause(); v.currentTime = o.s + 0.05; };
  r.append(tc, box); return r;
}
function lineExtras(p, L, R) {
  const Lk = p.look; if (Lk?.v !== 2) return [];
  const atOf = (id, s) => (id != null && L.some(l => l.id === "L" + id)) ? "L" + id : s == null ? null : L.find(l => l.s + 0.12 >= s - 0.05)?.id || null;
  const oOut = s => toOut(R, Math.max(s, (R.find(([a, b]) => s + 0.05 >= a && s <= b) || [s])[0])) ?? 0, tOut = s => fmt(oOut(s));
  const fbw = (r, c, t) => { if (c.id in draft.fb) r.classList.add("hasfb"); const w = el("div", "swp"); w.append(r); swipe(r, () => openFb(p, c, t)); return w; };
  const out = (Lk.chats || []).map((ch, i) => { const a = L.find(l => l.id === "L" + ch.from), s = a ? a.s + 0.12 : ch.s;
    return s == null ? null : {s, at: atOf(ch.from, s), row: () => fbw(chatRow(p, i, ch, tOut(s)), {id: "C" + i, text: (ch.kind === "donation" ? "후원: " : "채팅: ") + (draft.chats[i] ?? ch.lines).join(" / ")}, oOut(s))}; }).filter(Boolean);
  (Lk.images || []).forEach((o, j) => out.push({s: o.s, at: atOf(null, o.s), row: () => fbw(picRow(p, o, tOut(o.s)), {id: "I" + j, text: "채팅 이미지"}, oOut(o.s))}));
  return out.sort((a, b) => a.s - b.s);
}
$("p-captab").onclick = e => { const b = e.target.closest("button"); if (b) setCapTab(b.dataset.t); };

function render() { renderJobs(); if (!$("v-hl").hidden) renderHlList(); if (!$("v-hd").hidden) renderHl(); renderHome(); if (!$("v-proj").hidden) renderProj(); if (!$("v-pre").hidden) renderPre(); fillPresetSelect(); }
["n-preset", "hd-preset"].forEach(id => $(id).addEventListener("change", e => { e.target.dataset.touched = "1"; }));
const BUILTIN = [["none", "없음"], ["gibon-shorts-all", "기본 쇼츠"], ["dance-cs-shorts", "dance-cs-shorts (댄스)"], ["triptych-1080p", "삼분할 1080p (가로)"]];
const presetOptions = () => [...BUILTIN, ...presets.filter(s => s.status === "done" && s.presetId && !BUILTIN.some(b => b[0] === s.presetId)).map(s => [s.presetId, s.name])];
const bpBase = v => typeof v === "string" ? v : v?.base || "gibon-shorts-all";
const bpG = v => v && typeof v === "object" && v.bp === 2 ? structuredClone(v.chains || {}) : {};
const bpVal = (base, G, chs) => { const C = {};
  for (const c of chs || Object.keys(G).map(id => ({id}))) { const g = G[c.id]; if (g?.p?.length) C[c.id] = {p: [...g.p], out: !!g.out}; }
  const same = Object.values(C).every(g => g.p.length === 1 && g.p[0] === base);
  return Object.keys(C).length && !same ? {bp: 2, base, chains: C} : base; };
const bpKey = v => JSON.stringify(v);
const presetName = id => (presetOptions().find(o => o[0] === id) || [id, id])[1];
const CH_COL = ["#ff8c3a", "#4aa3ff", "#3ccf91", "#a07cff", "#ff6fb5", "#f2c230", "#e5534b", "#5fd3e0"];
const CH_L = i => String.fromCharCode(97 + i % 26);
const bpState = {};
function bpEditor(key, base, G0, chs, onChange, disabled, lead) {
  const opts = presetOptions(), st = bpState[key] ||= {pos: {}, extra: [], tx: 0, ty: 0, z: 0};
  const G = {}; for (const c of chs) G[c.id] = G0[c.id] ? {p: [...G0[c.id].p], out: !!G0[c.id].out} : {p: [], out: true};
  if (st.leadOf !== lead) { st.leadOf = lead; st.noLead = false; }
  if (lead && G.main && !G0.main && !st.noLead) G.main.p = [lead];
  const emit = () => { st.v = (st.v || 0) + 1; if (lead && G.main) st.noLead = G.main.p[0] !== lead; onChange(bpVal(base, G, chs)); };
  const col = c => CH_COL[chs.findIndex(x => x.id === c) % CH_COL.length];
  const seq = c => ["ch:" + c, ...G[c].p, ...(G[c].out ? ["__out"] : [])];
  const pids = [...new Set([...chs.flatMap(c => G[c.id].p), ...st.extra])];
  const W = 128, DX = 160, H0 = 30, PH = 16;
  const depth = {}; for (const c of chs) G[c.id].p.forEach((id, k) => { depth[id] = Math.max(depth[id] || 0, k + 1); });
  const maxD = Math.max(0, ...Object.values(depth)) + 1, colY = {};
  const place = (id, d) => { if (st.pos[id]) return; const y = colY[d] = (colY[d] ?? 8); st.pos[id] = {x: 8 + d * DX, y}; colY[d] = y + 74; };
  chs.forEach(c => place("ch:" + c.id, 0)); pids.forEach(id => place(id, depth[id] || 1));
  if (!st.pos.__out) st.pos.__out = {x: 8 + Math.max(maxD, 3) * DX, y: 8};
  const ins = id => chs.filter(c => seq(c.id).indexOf(id) > 0).map(c => c.id);
  const outs = id => chs.filter(c => { const q = seq(c.id), k = q.indexOf(id); return k >= 0 && k < q.length - 1; }).map(c => c.id);
  const wrap = el("div", "bpg-w"), cv = el("div", "bpg"), lay = el("div", "bpg-in"), svg = document.createElementNS("http://www.w3.org/2000/svg", "svg");
  svg.setAttribute("class", "bpg-wires"); lay.append(svg); cv.append(lay); wrap.append(cv);
  const nodes = {}, pinI = {}, pinO = {};
  const mkNode = id => {
    const isCh = id.startsWith("ch:"), isOut = id === "__out", c = isCh ? chs.find(x => "ch:" + x.id === id) : null, ci = c ? chs.indexOf(c) : -1;
    const n = el("div", "bpg-node" + (isOut ? " out" : isCh ? " ch" : "")); n.dataset.id = id;
    n.style.left = st.pos[id].x + "px"; n.style.top = st.pos[id].y + "px"; n.style.width = W + "px";
    if (isCh) n.style.setProperty("--cc", col(c.id));
    const h = el("div", "bpg-h"); h.append(el("span", "bpg-ic", isOut ? "◆" : isCh ? CH_L(ci) : "ƒ"), el("b", null, isOut ? "출력" : isCh ? c.name : presetName(id)));
    if (id === lead) h.append(el("span", "bpg-sub", "기존 프리셋"));
    if (!isCh && !isOut && !disabled) { const x = el("button", "bpg-x", "×"); x.type = "button"; x.setAttribute("aria-label", "블럭 빼기");
      x.onclick = e => { e.stopPropagation(); st.extra = st.extra.filter(v => v !== id); delete st.pos[id]; for (const k in G) G[k].p = G[k].p.filter(v => v !== id); emit(); }; h.append(x); }
    n.append(h);
    const I = isCh ? [] : ins(id), O = isOut ? [] : outs(id), rows = Math.max(I.length, O.length, 1), body = el("div", "bpg-pins");
    body.style.height = rows * PH + 6 + "px";
    const pin = (side, ch, k, list) => { const p = el("span", "bpg-pin on " + side); p.style.setProperty("--pc", col(ch)); p.style.top = 3 + k * PH + (rows - list.length) * PH / 2 + "px"; body.append(p); return p; };
    I.forEach((ch, k) => { (pinI[id] ||= {})[ch] = pin("l", ch, k, I); });
    O.forEach((ch, k) => { (pinO[id] ||= {})[ch] = pin("r", ch, k, O); });
    if (!isCh && !I.length) body.append(el("span", "bpg-hint", "연결 없음"));
    n.append(body); drag(n, id); lay.append(n); nodes[id] = n;
  };
  const scale = () => st.z || 1;
  const toast2 = t => toast(t);
  const connect = (S, T) => {
    if (S === "__out") return toast2("출력은 다음 요소에 연결할 수 없습니다");
    if (T.startsWith("ch:")) return toast2("채널 블럭 앞에는 연결할 수 없습니다");
    const cand = [];
    for (const c of chs) { const q = seq(c.id), k = q.indexOf(S); if (k < 0) continue;
      if (T !== "__out" && G[c.id].p.includes(T)) continue;
      const nx = q[k + 1] ?? null; if (nx === T) continue;
      cand.push([nx === null ? 0 : nx === "__out" ? 1 : 2, c.id, k]); }
    if (!cand.length) return toast2(S.startsWith("ch:") || ins(S).length ? "이미 연결돼 있거나 같은 블럭이 두 번 들어갑니다" : "이 프리셋에 먼저 채널을 연결하세요");
    cand.sort((a, b) => a[0] - b[0]); const [, c, k] = cand[0], g = G[c];
    if (T === "__out") { g.p = g.p.slice(0, k); g.out = true; } else g.p.splice(k, 0, T);
    for (const c2 of chs) { const q = seq(c2.id); for (let i = 1; i < q.length; i++) { const A = st.pos[q[i - 1]], B = st.pos[q[i]]; if (A && B && q[i] !== "__out" && B.x < A.x + DX - 8) B.x = A.x + DX; } }
    const mx = Math.max(...Object.entries(st.pos).filter(([k2]) => k2 !== "__out").map(([, p]) => p.x)); if (st.pos.__out.x < mx + DX) st.pos.__out.x = mx + DX;
    emit(); };
  const drag = (n, id) => n.onpointerdown = e => { if (e.target.closest("button") || disabled && false) return; e.stopPropagation(); n.setPointerCapture(e.pointerId);
    const sx = e.clientX, sy = e.clientY, o = {...st.pos[id]}, z = scale(); let moved = false, over = null;
    n.classList.add("drag");
    n.onpointermove = ev => { if (Math.hypot(ev.clientX - sx, ev.clientY - sy) > 4) moved = true;
      st.pos[id] = {x: o.x + (ev.clientX - sx) / z, y: o.y + (ev.clientY - sy) / z}; n.style.left = st.pos[id].x + "px"; n.style.top = st.pos[id].y + "px";
      const t = document.elementsFromPoint(ev.clientX, ev.clientY).map(x => x.closest?.(".bpg-node")).find(x => x && x !== n) || null;
      if (t !== over) { over?.classList.remove("drop"); over = t; over?.classList.add("drop"); } wires(); };
    n.onpointerup = n.onpointercancel = () => { n.onpointermove = n.onpointerup = n.onpointercancel = null; n.classList.remove("drag"); over?.classList.remove("drop");
      if (over && moved && !disabled) { st.pos[id] = o; n.style.left = o.x + "px"; n.style.top = o.y + "px"; wires(); connect(id, over.dataset.id); } }; };
  const at = (p, side) => { const r = p.getBoundingClientRect(), L = lay.getBoundingClientRect(), z = scale(); return {x: (r.left + (side === "r" ? r.width : 0) - L.left) / z + 2000, y: (r.top + r.height / 2 - L.top) / z + 2000}; };
  function wires() { svg.replaceChildren();
    for (const c of chs) { const q = seq(c.id);
      for (let k = 0; k < q.length - 1; k++) { const a = pinO[q[k]]?.[c.id], b = pinI[q[k + 1]]?.[c.id]; if (!a || !b) continue;
        const A = at(a, "r"), B = at(b, "l"), d = Math.max(40, Math.abs(B.x - A.x) / 2), D = `M${A.x} ${A.y} C${A.x + d} ${A.y} ${B.x - d} ${B.y} ${B.x} ${B.y}`;
        const p = document.createElementNS("http://www.w3.org/2000/svg", "path"); p.setAttribute("d", D); p.setAttribute("stroke", col(c.id)); p.setAttribute("stroke-width", 2.5); p.setAttribute("fill", "none");
        const hit = document.createElementNS("http://www.w3.org/2000/svg", "path"); hit.setAttribute("d", D); hit.setAttribute("class", "bpg-hit");
        if (!disabled) hit.onclick = () => { const g = G[c.id]; if (k >= g.p.length) g.out = false; else { g.p = g.p.slice(0, k); g.out = false; } emit(); };
        svg.append(p, hit); } } }
  const apply = () => { lay.style.transform = `translate(${st.tx}px,${st.ty}px) scale(${scale()})`; };
  chs.forEach(c => mkNode("ch:" + c.id)); pids.forEach(mkNode); mkNode("__out");
  const addAt = (v, x, y) => { st.extra.push(v); st.pos[v] = {x, y}; emit(); };
  const pickAt = (cx, cy) => { if (disabled) return; const L = lay.getBoundingClientRect(), z = scale(), gx = (cx - L.left) / z - W / 2, gy = (cy - L.top) / z - 12;
    const left = opts.filter(([v]) => v !== "none" && !pids.includes(v));
    const m = el("div", "bpg-mdl"), box = el("div", "bpg-mbox"); m.setAttribute("role", "dialog"); m.setAttribute("aria-modal", "true"); m.setAttribute("aria-label", "프리셋 추가");
    const close = () => { m.remove(); document.removeEventListener("keydown", esc); }, esc = e => { if (e.key === "Escape") close(); };
    box.append(el("b", null, "프리셋 추가")); const L2 = el("div", "bpg-mlist");
    if (!left.length) L2.append(el("span", "small", "더 넣을 프리셋이 없습니다"));
    for (const [v, t] of left) { const b = el("button", "ghost", t); b.type = "button"; b.onclick = () => { close(); addAt(v, gx, gy); }; L2.append(b); }
    const c = el("button", "ghost", "닫기"); c.type = "button"; c.onclick = close;
    box.append(L2, c); m.append(box); m.onclick = e => { if (e.target === m) close(); };
    document.addEventListener("keydown", esc); document.body.append(m); L2.querySelector("button")?.focus(); };
  cv.oncontextmenu = e => { if (e.target.closest(".bpg-node, .bpg-hit")) return; e.preventDefault(); if (e.pointerType !== "touch" && e.button === 2) pickAt(e.clientX, e.clientY); };
  const ptrs = new Map(); let pan = null, pinch = null, hold = null;
  const unhold = () => { if (hold) { clearTimeout(hold.t); hold = null; } };
  cv.onpointerdown = e => { if (e.target.closest(".bpg-node, .bpg-hit")) return; if (e.button === 2) return; cv.setPointerCapture(e.pointerId); ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY});
    unhold(); if (ptrs.size === 1) hold = {x: e.clientX, y: e.clientY, t: setTimeout(() => { const h = hold; hold = null; ptrs.clear(); pan = pinch = null; navigator.vibrate?.(15); pickAt(h.x, h.y); }, 550)};
    if (ptrs.size === 1) pan = {x: e.clientX, y: e.clientY, tx: st.tx, ty: st.ty};
    if (ptrs.size === 2) { const [a, b] = [...ptrs.values()]; pinch = {d: Math.hypot(a.x - b.x, a.y - b.y), z: scale()}; pan = null; } };
  cv.onpointermove = e => { if (!ptrs.has(e.pointerId)) return; ptrs.set(e.pointerId, {x: e.clientX, y: e.clientY}); if (hold && Math.hypot(e.clientX - hold.x, e.clientY - hold.y) > 8) unhold();
    if (pinch && ptrs.size === 2) { const [a, b] = [...ptrs.values()]; st.z = Math.min(1.6, Math.max(0.4, pinch.z * Math.hypot(a.x - b.x, a.y - b.y) / pinch.d)); apply(); }
    else if (pan) { st.tx = pan.tx + e.clientX - pan.x; st.ty = pan.ty + e.clientY - pan.y; apply(); } };
  cv.onpointerup = cv.onpointercancel = e => { unhold(); ptrs.delete(e.pointerId); if (ptrs.size < 2) pinch = null; if (!ptrs.size) pan = null; };
  cv.onwheel = e => { if (!e.ctrlKey) return; e.preventDefault(); st.z = Math.min(1.6, Math.max(0.4, scale() * (e.deltaY < 0 ? 1.1 : 0.9))); apply(); };
  const bar = el("div", "bpg-bar");
  const fit = el("button", "bpg-fit"); fit.type = "button"; fit.hidden = true;
  fit.onclick = () => { const xs = Object.values(st.pos), w = Math.max(...xs.map(p => p.x)) + W + 16, h = Math.max(...xs.map(p => p.y)) + 90;
    st.z = Math.min(1, Math.max(0.4, Math.min(cv.clientWidth / w, cv.clientHeight / h))); st.tx = st.ty = 0; apply(); };
  bar.append(fit, el("span", "small", disabled ? "" : "빈 곳을 꾹 눌러 추가 · 블럭을 다음 블럭 위에 놓으면 연결 · 선을 누르면 끊기"));
  wrap.append(bar);
  apply();
  requestAnimationFrame(() => { if (!st.z) fit.onclick(); wires(); });
  new ResizeObserver(() => wires()).observe(cv);
  return wrap;
}
const chainCount = v => Object.keys(bpG(v)).length;
function bpDetails(id, base, G, chs, onChange) {
  const box = $(id), sig = JSON.stringify([base, G, chs, presetOptions(), bpState[id]?.extra, bpState[id]?.v]); if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  const open = box.querySelector("details")?.open, n = chainCount(bpVal(base, G, chs)), d = el("details", "bp-d");
  d.open = !!open; d.append(el("summary", null, "프리셋 조합" + (n ? ` · 채널 ${n}개 조합` : ""))); d.append(bpEditor(id, base, G, chs, onChange));
  d.ontoggle = () => { if (d.open) d.querySelector(".bpg-fit")?.click(); }; box.replaceChildren(d);
}
let nG = {};
const nChs = () => [{id: "main", name: hlSrc ? "내 방송" : "편집본"}, ...(hlSrc?.members || []).map(m => ({id: m.id, name: m.name || `${PLAT[m.platform] || ""} ${m.vod || ""}`.trim()}))];
const pChs = p => [{id: "main", name: "편집본"}, ...(p.source?.collab || []).map(m => typeof m === "object" ? {id: m.id, name: m.name || m.vod || m.id} : {id: m, name: m})];
const bpSel = (sel, v) => { const b = bpBase(v); if ([...sel.options].some(o => o.value === b)) { sel.value = b; sel.dataset.touched = "1"; } };
const paintNBp = () => bpDetails("n-bp", $("n-preset").value, nG, nChs(), v => { bpSel($("n-preset"), v); nG = bpG(v); paintNBp(); });
$("n-preset").addEventListener("change", paintNBp);
function renderPresetTab(p) {
  const box = $("p-presets"), curP = p.preset || "gibon-shorts-all", pick = draft.preset || curP, opts = presetOptions(), cb = bpBase(curP), pb = bpBase(pick);
  if (!opts.some(o => o[0] === cb)) opts.push([cb, cb]);
  const sig = JSON.stringify([opts, curP, pick, !!p.closed, p.look?.v, (p.look?.sit || []).length, p.id, bpState.p?.extra, bpState.p?.v, pChs(p)]); if (box.dataset.sig === sig) return; box.dataset.sig = sig;
  const setPick = v => { draft.preset = bpKey(v) === bpKey(curP) ? undefined : v; renderPresetTab(p); };
  box.replaceChildren(...opts.map(([v, t]) => {
    const b = el("button"); b.type = "button"; b.disabled = !!p.closed; b.setAttribute("aria-pressed", String(v === pb));
    b.append(el("b", null, t), el("span", "small", v === cb ? "지금 프리셋" : BUILTIN.some(x => x[0] === v) ? "기본" : "분석한 프리셋"));
    b.onclick = () => setPick(bpVal(v, bpG(pick), pChs(p)));
    return b; }));
  const bp = el("div", "bp-wrap"); bp.append(bpEditor("p", pb, bpG(pick), pChs(p), setPick, !!p.closed, pb !== "none" ? pb : null));
  $("p-pbp").replaceChildren(bp); $("p-design").replaceChildren(designSection(p));
  $("p-preset-note").textContent = draft.preset ? "AI 재편집을 누르면 이 프리셋으로 다시 편집합니다." : "";
}
let pPTab = "one";
$("p-ptab").onclick = e => { const b = e.target.closest("button"); if (!b) return; pPTab = b.dataset.t;
  $("p-ptab").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  $("p-pone").hidden = pPTab !== "one"; $("p-pbp").hidden = pPTab !== "bp";
  if (pPTab === "bp") requestAnimationFrame(() => $("p-pbp").querySelector(".bpg-fit")?.click()); };
function fillPresetOpts() {
  const sel = $("n-preset"), keep = sel.value;
  const want = presetOptions();
  const hs = $("hd-preset"), hk = hs.value;
  if (hs.dataset.sig !== JSON.stringify(want)) { hs.dataset.sig = JSON.stringify(want); hs.replaceChildren();
    for (const [v, t] of want) { const o = el("option", null, t); o.value = v; hs.append(o); }
    hs.value = want.some(w => w[0] === hk) && hs.dataset.touched ? hk : "none"; }
  if (sel.dataset.sig === JSON.stringify(want)) return;
  sel.dataset.sig = JSON.stringify(want); sel.replaceChildren();
  for (const [v, t] of want) { const o = el("option", null, t); o.value = v; sel.append(o); }
  sel.value = want.some(w => w[0] === keep) && sel.dataset.touched ? keep : "none";
}
function fillPresetSelect() { fillPresetOpts(); paintNBp(); }

let jobs = [];
const BUSY = new Set(["pending", "taken", "uploading"]);
const UP_STALL = 3 * 6e4, upStalled = r => r.state === "uploading" && Date.now() - (r.updatedAt || r.createdAt || 0) > UP_STALL;
function upLog(rid, first, extra) {
  const log = [], ref = db.doc("requests/" + rid); let last = -1, wrote = 0;
  const w = (text, more, keep) => { const t = Date.now(); wrote = t; if (!keep) { log.push({at: t, text}); if (log.length > 60) log.shift(); }
    return ref.update({...(keep ? {} : {log: [...log]}), progress: text, updatedAt: t, ...(more || {})}).catch(() => {}); };
  log.push({at: Date.now(), text: first}); wrote = Date.now();
  let now = first, beat = 0, dead = false;
  const w2 = (text, more, keep) => { if (dead) return; if (more && more.state && more.state !== "uploading") { dead = true; clearInterval(beat); } return w(text, more, keep); };
  return {start: () => { beat = setInterval(() => { if (Date.now() - wrote > 2e4) w(now, null, true); }, 2e4); return ref.set({state: "uploading", progress: first, log: [...log], createdAt: wrote, updatedAt: wrote, ...extra}); }, w: w2,
    pct: (p, text) => { if (dead) return; now = text; const k = Math.min(10, Math.floor(p * 10)); if (k > last) { last = k; if (k > 0) return w(text); } }};
}
const JOB_KIND = r => r.kind === "highlight" ? (r.step === "download" ? "구간 파일 만들기" : "하이라이트 추출")
  : ({new: "첫 편집", reedit: "재편집", render: "렌더", preset: "스타일 분석", model: "모델", search: "검색", upscale: "4K 업스케일", presetsave: "프리셋에 저장"})[r.kind] || r.kind;
function jobTarget(r) {
  if (r.pid) { const p = projects.find(x => x.id === r.pid); return [p?.title || "프로젝트", "p-" + r.pid]; }
  if (r.sid) { const p = presets.find(x => x.id === r.sid); return [p?.name || "프리셋", "s-" + r.sid]; }
  if (r.hid) { const h = highlights.find(x => x.id === r.hid); return [h?.title || "하이라이트", "h-" + r.hid]; }
  if (r.kind === "search") return ["닉네임 검색", "hl"];
  if (r.kind === "model") return [(r.models || [r.model]).filter(Boolean).join(", ") || "모델", "model"];
  return ["", null];
}
const PALS = [["coral", ["#121417", "#2E333B", "#F5F6F8", "#FF7A5C"]], ["navy", ["#0D1220", "#26304A", "#F4F6FB", "#FFB547"]], ["rose", ["#141414", "#333333", "#F6F5F6", "#FF6B9A"]]];
const lsGet = (k, d) => { try { return localStorage.getItem(k) || d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, v); } catch {} };
let themeMode = lsGet("ke-mode", "dark"), themePal = lsGet("ke-pal", "coral"); if (!["coral", "navy", "rose"].includes(themePal)) themePal = "coral";
const darkQ = matchMedia("(prefers-color-scheme: dark)");
function applyTheme() {
  const r = document.documentElement, light = themeMode === "light" || (themeMode === "system" && !darkQ.matches);
  if (light) r.dataset.theme = "light"; else delete r.dataset.theme;
  if (themePal === "coral") delete r.dataset.pal; else r.dataset.pal = themePal;
}
darkQ.addEventListener?.("change", () => themeMode === "system" && applyTheme());
applyTheme();
const LANGS = [["ko", "🇰🇷 한국어"], ["en", "🇺🇸 English"], ["ja", "🇯🇵 日本語"]];
let lang = (() => { try { return localStorage.getItem("ke-lang") || "ko"; } catch { return "ko"; } })();
const UIL = {
  "Scheduled tasks": ["예약된 작업", "スケジュールタスク", 1], "New task": ["새 작업", "新しいタスク", 1], "Set up manually": ["수동으로 설정", "手動で設定", 1],
  "Name": ["이름", "名前", 1], "Instructions": ["지침", "指示", 1], "Environment": ["환경", "環境", 1], "Repository": ["저장소", "リポジトリ", 1],
  "Trigger": ["트리거", "トリガー", 1], "Schedule": ["일정", "スケジュール", 1], "Create scheduled task": ["예약된 작업 만들기", "スケジュールタスクを作成", 1],
  "Edit": ["편집", "編集", 1], "Generate token": ["토큰 생성", "トークンを生成", 1], "API access": ["API 액세스", "API アクセス", 1], "Network access": ["네트워크 액세스", "ネットワークアクセス", 1], "Full": ["전체", "フル"],
  "Manage environments": ["환경 관리", "環境の管理", 1], "Environment variables": ["환경 변수", "環境変数", 1],
  "Network secrets": ["네트워크 시크릿", "ネットワークシークレット"], "Add secret": ["시크릿 추가", "シークレットを追加"],
  "Allowed websites": ["허용된 웹사이트", "許可されたウェブサイト"], "Custom headers": ["사용자 지정 헤더", "カスタムヘッダー"],
  "Add": ["추가", "追加"], "Model": ["모델", "モデル"], "Setup script": ["설정 스크립트", "セットアップスクリプト"], "Save changes": ["변경 사항 저장", "変更を保存"], "Code": ["Code", "Code", 1],
};
const TX = {
  ko: {hlSet: "하이라이트", hlDel: "자동 삭제", hlDelSub: "마지막 수정 후 기간이 지난 추출과 파일을 지웁니다", hlDays: "기간", dayU: "일", edit: "편집", memoLock: "메모 외 구간 고정", memoLockSub: "AI 재편집 전에 구간 메모 밖을 고정", set: "설정", appSess: "Claude 앱 세션", app: "앱", theme: "테마", mode: "모드", palette: "색 조합", p_coral: "차콜 코랄", p_navy: "네이비 골드", p_rose: "그래파이트 로즈", m_system: "시스템", m_dark: "다크", m_light: "라이트", lang: "언어", acct: "계정", sess: "세션", model: "모델", modelSub: "전사 · 정렬", email: "로그인한 계정", use: "저장 공간", out: "로그아웃", in: "Google로 로그인",
    noAcct: "로그인하지 않았습니다", artAcct: "Claude 계정 (아티팩트)", artSess: "이 페이지는 Claude 앱 안에서 연결된 세션을 씁니다.",
    on: "연결됨", off: "연결 안 됨", app: "앱", chrome: "크롬", here: "이 화면", prev: "이전", next: "다음", close: "닫기", finish: "완료",
    copy: "복사", copied: "복사했습니다", pasteUrl: "크롬 주소창에 붙여넣기", checking: "확인 중", test: "연결 확인", testOk: "예약된 작업에 보냈습니다 · 1~2분 뒤 응답 시각이 바뀌면 정상", testBad: "예약된 작업을 찾지 못했습니다 · 다시 연결해 주세요", brokenTip: "예약된 작업이 없거나 토큰이 맞지 않습니다 · 1단계부터 다시 연결해 주세요", seen: "마지막 응답", notSeen: "아직 응답 없음", openApp: "Claude 앱에서 열기", openChrome: "크롬에서 열기", w1alt: "안 열리면", desk: "그래도 앱으로 넘어가면 링크를 길게 눌러 새 탭에서 열기 · 화면이 깨지면 크롬 ⋮ → 데스크톱 사이트",
    w1: "예약된 작업 열기", w1a: "Claude 앱 →", w1b: "탭 →", w1c: "→", w1d: "→",
    w1web: "크롬에서 열기", w2: "작업 내용 채우기", wName: "키리누키 웹", w2t: "트리거는 고르지 않아도 됩니다 (만들기가 안 눌리면", w2t2: "을 아무 시간으로)", w2c: "누르기",
    w3: "API 토큰", w3a: "만든 작업 →", w3b: "+ → API → Fire URL 복사 → 아래에 붙여넣기", w3c: "→ 토큰 복사 (한 번만 보임) → 아래에 붙여넣기",
    w3p1: "만든 작업 → 오른쪽 위 ⋮ →", w3p2: "나온 URL(…/fire)과 토큰 복사 → 아래에 붙여넣기 (토큰은 한 번만 보임)",
    w4: "토큰 (크롬)", w4a: "누르고 토큰 복사 (한 번만 보임) → 아래에 붙여넣기 → 저장", save: "저장", saved: "저장했습니다", bad: "Fire URL이 아닙니다", saveErr: "저장하지 못했습니다 · Fire URL과 토큰을 확인해 주세요", needFire: "먼저 이전 단계의 Fire URL을 넣어 주세요",
    w5: "접속 키", w5a: "접속 키 만들기", w5re: "새 접속 키 만들기 (이전 키는 막힘)", w5b: "키 복사 (지금만 보임)", keyErr: "키를 만들지 못했습니다",
    w6: "접속 키 넣기", w6net: "예약된 작업에 고른 환경에 넣습니다", w6p1: "Claude 앱 설정 → Claude Code →", w6p2: "작업에 고른 환경 (예: Default)", w6p3: "에 아래 한 줄 붙여넣기", w6key: "4단계 키", w6p4: "저장", w6a: "작업 →", w6b: "→", w6c: "옆 아이콘 → 환경 설정", w6d: "종류 Bearer", w6e: "값 = 접속 키 →",
    w7: "확인", w7ok: "연결됐습니다. 하이라이트나 검색을 하나 요청해 보세요. 로그에 진행이 보이면 끝입니다.", w7no: "아직 연결되지 않았습니다:", lackR: "Fire URL·토큰", lackK: "접속 키",
    tok: "토큰",
    wModel: "에서 모델 하나를 골라 두기 · 비워 두면 계정 기본 모델로 돌아, 기본값이 바뀔 때 결과도 달라질 수 있습니다",
    w8: "설정 스크립트", w8tip: "접속 키를 넣은 그 환경에 넣습니다. 처음 한 번(약 4분) 프로그램·모델을 받아 두고, 그 뒤 실행은 준비된 상태로 바로 시작합니다.", w8p: "에 아래 내용 붙여넣기", w8chk: "다음 연결 확인에서 환경 상태가 보입니다",
    envOk: "환경 준비됨", envNo: "환경 준비 안 됨 · 설정 스크립트를 넣어 주세요", envMiss: "빠진 것", envAt: "확인",
    env_npm: "렌더 도구", env_torch: "torch", env_whisper: "전사 도구", env_models: "전사 모델", env_fonts: "자막 폰트", env_u2net: "누끼 모델"},
  en: {hlSet: "Highlights", hlDel: "Auto delete", hlDelSub: "Delete extractions and their files once the period has passed since the last change", hlDays: "Period", dayU: " days", edit: "Editing", memoLock: "Lock outside memos", memoLockSub: "Before an AI re-edit, lock everything outside range memos", set: "Settings", appSess: "Claude app session", app: "App", theme: "Theme", mode: "Mode", palette: "Colours", p_coral: "Charcoal coral", p_navy: "Navy gold", p_rose: "Graphite rose", m_system: "System", m_dark: "Dark", m_light: "Light", lang: "Language", acct: "Account", sess: "Session", model: "Models", modelSub: "Transcribe · align", email: "Signed in as", use: "Storage", out: "Sign out", in: "Sign in with Google",
    noAcct: "Not signed in", artAcct: "Claude account (artifact)", artSess: "This page uses the session connected inside the Claude app.",
    on: "Connected", off: "Not connected", app: "App", chrome: "Chrome", here: "This page", prev: "Back", next: "Next", close: "Close", finish: "Done",
    copy: "Copy", copied: "Copied", pasteUrl: "Paste into Chrome\u2019s address bar", checking: "Checking", test: "Test connection", testOk: "Sent to the task · if the reply time changes in 1-2 min, it works", testBad: "Task not found · connect again", brokenTip: "The task is gone or the token is wrong · connect again from step 1", seen: "Last reply", notSeen: "No reply yet", openApp: "Open in the Claude app", openChrome: "Open in Chrome", w1alt: "If it does not open:", desk: "Still opens the app? Long-press the link → Open in new tab · Looks broken? Chrome ⋮ → Desktop site",
    w1: "Open scheduled tasks", w1a: "Claude app →", w1b: "tab →", w1c: "→", w1d: "→",
    w1web: "Open in Chrome", w2: "Fill in the task", wName: "Kirinuki web", w2t: "No trigger needed (if Create stays grey, add a", w2t2: "at any time)", w2c: "tap",
    w3: "API token", w3a: "Your task →", w3b: "+ → API → copy the Fire URL → paste below", w3c: "→ copy the token (shown once) → paste below",
    w3p1: "Your task → ⋮ top right →", w3p2: "Copy the URL (…/fire) and the token → paste below (the token is shown once)",
    w4: "Token (Chrome)", w4a: "then copy the token (shown once) → paste below → Save", save: "Save", saved: "Saved", bad: "That is not a Fire URL", saveErr: "Could not save · check the Fire URL and token", needFire: "Paste the Fire URL in the previous step first",
    w5: "Access key", w5a: "Make access key", w5re: "Make a new key (the old one stops working)", w5b: "Copy the key (shown only now)", keyErr: "Could not make a key",
    w6: "Put the key in", w6net: "In the environment the task uses", w6p1: "Claude app settings → Claude Code →", w6p2: "the environment of the task (e.g. Default)", w6p3: ": paste this line", w6key: "key from step 4", w6p4: "Save", w6a: "Task →", w6b: "→", w6c: "icon beside it → environment settings", w6d: "type Bearer", w6e: "value = the access key →",
    w7: "Check", w7ok: "Connected. Request a highlight or a search; progress in the log means it works.", w7no: "Not connected yet. Missing:", lackR: "Fire URL · token", lackK: "access key",
    tok: "Token",
    wModel: ": pick one model and keep it · left empty, the account default is used and results can change when it changes",
    w8: "Setup script", w8tip: "Goes in the same environment as the key. The first time (about 4 min) it installs tools and models; later runs start ready.", w8p: ": paste the text below", w8chk: "The next connection check shows the environment status",
    envOk: "Environment ready", envNo: "Environment not ready · add the setup script", envMiss: "Missing", envAt: "checked",
    env_npm: "render tools", env_torch: "torch", env_whisper: "transcription tools", env_models: "transcription models", env_fonts: "caption fonts", env_u2net: "cut-out model"},
  ja: {hlSet: "ハイライト", hlDel: "自動削除", hlDelSub: "最後の変更から期間が過ぎた抽出とファイルを削除します", hlDays: "期間", dayU: "日", edit: "編集", memoLock: "メモ外の区間を固定", memoLockSub: "AI再編集の前に区間メモの外を固定", set: "設定", appSess: "Claudeアプリのセッション", app: "アプリ", theme: "テーマ", mode: "モード", palette: "配色", p_coral: "チャコールコーラル", p_navy: "ネイビーゴールド", p_rose: "グラファイトローズ", m_system: "システム", m_dark: "ダーク", m_light: "ライト", lang: "言語", acct: "アカウント", sess: "セッション", model: "モデル", modelSub: "文字起こし · 整列", email: "ログイン中", use: "ストレージ", out: "ログアウト", in: "Googleでログイン",
    noAcct: "ログインしていません", artAcct: "Claude アカウント (アーティファクト)", artSess: "このページは Claude アプリ内で接続されたセッションを使います。",
    on: "接続済み", off: "未接続", app: "アプリ", chrome: "Chrome", here: "この画面", prev: "戻る", next: "次へ", close: "閉じる", finish: "完了",
    copy: "コピー", copied: "コピーしました", pasteUrl: "Chrome のアドレスバーに貼り付け", checking: "確認中", test: "接続確認", testOk: "タスクに送信しました · 1〜2分後に応答時刻が変われば正常", testBad: "タスクが見つかりません · 接続し直してください", brokenTip: "タスクがないかトークンが違います · 手順1から接続し直してください", seen: "最終応答", notSeen: "まだ応答なし", openApp: "Claude アプリで開く", openChrome: "Chrome で開く", w1alt: "開かなければ", desk: "それでもアプリに移るならリンクを長押し → 新しいタブで開く · 表示が崩れたら Chrome ⋮ → PC版サイト",
    w1: "スケジュールタスクを開く", w1a: "Claude アプリ →", w1b: "タブ →", w1c: "→", w1d: "→",
    w1web: "Chrome で開く", w2: "タスクを入力", wName: "キリヌキ web", w2t: "トリガーは不要 (作成が押せなければ", w2t2: "を任意の時刻で)", w2c: "を押す",
    w3: "API トークン", w3a: "作ったタスク →", w3b: "+ → API → Fire URL をコピー → 下に貼り付け", w3c: "→ トークンをコピー (一度だけ表示) → 下に貼り付け",
    w3p1: "作ったタスク → 右上の ⋮ →", w3p2: "表示された URL (…/fire) とトークンをコピー → 下に貼り付け (トークンは一度だけ表示)",
    w4: "トークン (Chrome)", w4a: "を押してトークンをコピー (一度だけ表示) → 下に貼り付け → 保存", save: "保存", saved: "保存しました", bad: "Fire URL ではありません", saveErr: "保存できません · Fire URL とトークンを確認してください", needFire: "前の手順で Fire URL を入れてください",
    w5: "アクセスキー", w5a: "アクセスキーを作る", w5re: "新しいキーを作る (古いキーは無効)", w5b: "キーをコピー (今だけ表示)", keyErr: "キーを作れません",
    w6: "キーを入れる", w6net: "タスクで選んだ環境に入れます", w6p1: "Claude アプリ設定 → Claude Code →", w6p2: "タスクの環境 (例: Default)", w6p3: "に次の一行を貼り付け", w6key: "手順4のキー", w6p4: "保存", w6a: "タスク →", w6b: "→", w6c: "横のアイコン → 環境の設定", w6d: "種類 Bearer", w6e: "値 = アクセスキー →",
    w7: "確認", w7ok: "接続済みです。ハイライトか検索を依頼してください。ログに進行が出れば完了です。", w7no: "まだ未接続:", lackR: "Fire URL · トークン", lackK: "アクセスキー",
    tok: "トークン",
    wModel: "でモデルを一つ選んでおく · 空のままだとアカウントの既定モデルで動き、既定が変わると結果も変わることがあります",
    w8: "セットアップスクリプト", w8tip: "キーを入れたのと同じ環境に入れます。最初の一回(約4分)でツールとモデルを入れ、その後の実行は準備済みで始まります。", w8p: "に下の内容を貼り付け", w8chk: "次の接続確認で環境の状態が表示されます",
    envOk: "環境準備済み", envNo: "環境が未準備 · セットアップスクリプトを入れてください", envMiss: "不足", envAt: "確認",
    env_npm: "レンダーツール", env_torch: "torch", env_whisper: "文字起こしツール", env_models: "文字起こしモデル", env_fonts: "字幕フォント", env_u2net: "切り抜きモデル"},
};
const tx = k => (TX[lang] || TX.ko)[k] ?? TX.ko[k];
function ui(en) {
  const r = UIL[en], i = {ko: 0, ja: 1}[lang], loc = i == null || !r ? en : r[i], b = el("span", "ui", loc);
  return b;
}
const ROUTINE_PROMPT = "키리누키 웹 대시보드 요청입니다. 이 저장소의 cloud/ROUTINE.md를 읽고 그대로 처리하세요.\n대시보드 사용자는 채팅을 보지 않으니 질문하지 말고 끝까지 진행하세요.";
const ROUTINES_URL = "https://claude.ai/code/routines", REPO = "seoldam82/Kirinuki-Edit-Mobile";
const SETUP_SCRIPT = "S=$(find \"$PWD\" /home /workspace -maxdepth 4 -path '*/cloud/setup.sh' 2>/dev/null | grep -i kirinuki-edit-mobile | head -1); [ -n \"$S\" ] && cd \"${S%/cloud/setup.sh}\" && bash cloud/setup.sh && touch cloud/.ready; true";
const envOk = () => sessSt?.env?.ok === true;
function envLine() {
  const e = sessSt?.env; if (!e) return null;
  const miss = (e.missing || []).map(c => tx("env_" + c)).join(", ");
  return el("p", "tip", (e.ok ? tx("envOk") : tx("envNo") + (miss ? ` (${tx("envMiss")}: ${miss})` : "")) + (e.at ? ` · ${tx("envAt")} ${ago(e.at)}` : ""));
}
let lastHash = "#home", needSetup = !!P.session, sessSt = null, newKey = null, wiz = {i: 0, mode: "app", fire: ""};
async function copyText(t) { try { await navigator.clipboard.writeText(t); toast(tx("copied")); } catch { toast(t); } }
function cpy(text) { const r = el("div", "cpy"), c = el("code", null, text), b = el("button", "ghost", tx("copy")); b.type = "button"; b.onclick = () => copyText(text); r.append(c, b); return r; }
function li(...parts) { const l = el("li"); for (const p of parts) if (p != null) l.append(typeof p === "string" ? document.createTextNode(p + " ") : p, " "); return l; }
function link(href, text) { const a = el("a", null, text || href); a.href = href; a.target = "_blank"; a.rel = "noopener"; return a; }
function appLink(url) { return link(url, UIL["Scheduled tasks"][{ko: 0, ja: 1}[lang]] ?? "Scheduled tasks"); }
function chromeLink(url) { const w = el("span"); w.append(document.createTextNode(tx("pasteUrl") + " "), cpy(url)); return w; }
function where(w) { const t = el("span", "where", tx(w)); t.dataset.w = w; return t; }
$("st-ml").onchange = e => { lsSet("ke-memolock", e.target.checked ? "1" : "0"); render(); };
const hlDaysOk = n => Number.isInteger(n) && n >= 1 && n <= 365;
let hlAuto = {on: false, days: 30}, hlAutoLoaded = false;
function showHlAuto() {
  $("st-hl-h").textContent = tx("hlSet"); $("st-hd-b").textContent = tx("hlDel"); $("st-hd-s").textContent = tx("hlDelSub"); $("st-hd-pb").textContent = tx("hlDays");
  $("st-hd").checked = hlAuto.on; $("st-hd-row").hidden = !hlAuto.on;
  $("st-hd-u").textContent = tx("dayU").trim(); if (document.activeElement !== $("st-hd-days")) $("st-hd-days").value = String(hlAuto.days);
}
async function loadHlAuto() {
  if (!db) return;
  try { const c = (await db.doc("config/main").get()).data()?.hlAutoDel; if (c) hlAuto = {on: !!c.on, days: hlDaysOk(+c.days) ? +c.days : 30}; hlAutoLoaded = true; } catch {}
  showHlAuto();
}
const hlStale = (cfg = hlAuto) => { const cut = Date.now() - cfg.days * DAY;
  return highlights.filter(h => { const t = h.updatedAt || h.createdAt || 0; return t && t < cut && h.id !== curHl && !["queued", "working", "uploading"].includes(h.status); }); };
async function setHlAuto(next) {
  if (!db) { showHlAuto(); return toast("로그인한 뒤 바꿀 수 있습니다"); }
  const n = next.on ? hlStale(next).length : 0;
  if (n && !await sheet({title: "하이라이트 자동 삭제", text: `마지막 수정 후 ${next.days}일이 지난 하이라이트 ${n}개와 그 파일이 바로 지워집니다. 되돌릴 수 없습니다.`, ok: "적용"})) { $("st-hd-days").value = String(hlAuto.days); return showHlAuto(); }
  hlAuto = next; hlAutoLoaded = true; showHlAuto();
  try { await db.doc("config/main").set({hlAutoDel: hlAuto}, {merge: true}); } catch (e) { return toast("저장 못 함: " + (e.code || e.message)); }
  autoDelHl();
}
$("st-hd").onchange = e => setHlAuto({...hlAuto, on: e.target.checked});
$("st-hd-days").onchange = e => { const n = Math.round(+e.target.value); if (!hlDaysOk(n)) { toast("1~365일 사이로 넣어 주세요"); e.target.value = String(hlAuto.days); return; } if (n !== hlAuto.days) setHlAuto({...hlAuto, days: n}); };
$("st-hd-days").onkeydown = e => { if (e.key === "Enter") e.target.blur(); };
let hlDelBusy = false;
async function autoDelHl() {
  if (!db || !hlAuto.on || hlDelBusy) return; hlDelBusy = true; let n = 0;
  try {
    for (const h of hlStale()) {
      let ok = true;
      if (assets) for (const id of assetIds(h)) { try { await assets.delete(id); } catch (e) { if (!goneOk(e)) ok = false; } }
      if (!ok) continue;
      try { await db.doc("highlights/" + h.id).delete(); n++; } catch (e) { console.warn("autoDelHl", e?.code || e); }
    }
  } finally { hlDelBusy = false; }
  if (n) toast(`오래된 하이라이트 ${n}개를 지웠습니다`);
}
function renderSettings() {
  document.documentElement.lang = lang;
  $("st-acct-h").textContent = tx("acct"); $("st-lang-b").textContent = tx("lang"); $("st-sess-b").textContent = tx("sess");
  $("st-lang-s").textContent = (LANGS.find(x => x[0] === lang) || LANGS[0])[1];
  $("st-sess-s").textContent = !P.session ? tx("appSess") : !P.user ? tx("noAcct") : sessBusy || !sessSt ? tx("checking") : (sessOk() ? tx("on") : tx("off")) + (sessSt.seenAt ? " · " + ago(sessSt.seenAt) : "");
  $("st-model-b").textContent = tx("model"); $("st-model-s").textContent = tx("modelSub");
  showHlAuto();
  $("st-edit-h").textContent = tx("edit"); $("st-ml-b").textContent = tx("memoLock"); $("st-ml-s").textContent = tx("memoLockSub"); $("st-ml").checked = memoLockOn();
  $("st-app-h").textContent = tx("app"); $("st-theme-b").textContent = tx("theme"); $("st-theme-s").textContent = tx("m_" + themeMode) + " · " + tx("p_" + themePal);
  $("th-mode-h").textContent = tx("mode"); $("th-pal-h").textContent = tx("palette");
  const md = $("st-mode"); md.replaceChildren(...["system", "dark", "light"].map(m => { const b = el("button", null, tx("m_" + m)); b.setAttribute("aria-pressed", String(m === themeMode));
    b.onclick = () => { themeMode = m; lsSet("ke-mode", m); applyTheme(); renderSettings(); }; return b; }));
  const pl = $("st-pal"); pl.replaceChildren(...PALS.map(([k, cs]) => { const b = el("button"); b.setAttribute("aria-pressed", String(k === themePal));
    const sw = el("span", "sw"); for (const c of cs) { const i = el("i"); i.style.background = c; sw.append(i); } b.append(sw, el("span", null, tx("p_" + k)));
    b.onclick = () => { themePal = k; lsSet("ke-pal", k); applyTheme(); renderSettings(); }; return b; }));
  $("st-lang").replaceChildren(...LANGS.map(([v, n]) => { const b = el("button", null, n); b.setAttribute("aria-pressed", String(v === lang));
    b.onclick = () => { lang = v; lsSet("ke-lang", v); renderSettings(); route(); }; return b; }));
  const web = !!P.signIn; $("st-acct-l").textContent = tx("email");
  $("st-acct").textContent = web ? (P.user?.email || tx("noAcct")) : tx("artAcct");
  const GB = 1024 ** 3, useOn = web && USED != null && !!LIM.bytes; $("st-use-row").hidden = !useOn;
  if (useOn) { $("st-use-l").textContent = tx("use"); $("st-use").textContent = `${(USED / GB).toFixed(2)} / ${Math.round(LIM.bytes / GB)} GB · ${usePct(USED / LIM.bytes)} ›`;
    $("st-use-bar").style.width = Math.min(100, 100 * USED / LIM.bytes) + "%"; }
  $("st-use-row").onclick = () => location.hash = "use";
  $("st-out").hidden = !web; $("st-out").textContent = P.user ? tx("out") : tx("in");
  $("st-out").onclick = () => (P.user ? P.signOut() : P.signIn()).catch?.(e => toast(e.code || e.message));
  const box = $("st-sess"); box.replaceChildren();
  if (!P.session) { box.append(el("p", "small", tx("artSess"))); return; }
  if (!P.user) { box.append(el("p", "small", tx("noAcct"))); return; }
  const ok = sessOk(), row = el("button", "srow"), c = statusChip(ok); row.type = "button"; row.append(el("b", null, tx("sess")), c, el("span", "chgo", "›"));
  row.onclick = () => { openWiz(); if (sessSt?.routine) testSess(); };
  box.append(row);
  if (sessSt?.routine) box.append(el("p", "tip", sessSt.broken ? tx("brokenTip") : sessSt.seenAt ? tx("seen") + " " + ago(sessSt.seenAt) : tx("notSeen")));
  if (sessSt?.routine && !sessSt.broken) { const e = envLine(); if (e) box.append(e); }
}
function wizPages() {
  const st = sessSt || {};
  const pb = el("button", "ghost", tx("copy")); pb.type = "button"; pb.onclick = () => copyText(ROUTINE_PROMPT);
  const pr = el("div", "cpy"); pr.append(el("code", null, ROUTINE_PROMPT), pb);
  const fire = el("input"); fire.type = "url"; fire.value = wiz.fire; fire.placeholder = "https://api.anthropic.com/v1/claude_code/routines/trig_…/fire"; fire.oninput = () => wiz.fire = fire.value;
  const tok = el("input"); tok.type = "text"; tok.placeholder = tx("tok") + " (sk-ant-oat01-…)"; tok.autocomplete = "off";
  const sv = el("button", "primary", tx("save")); sv.type = "button";
  sv.onclick = async () => { const id = (wiz.fire.match(/trig_\w+/) || [""])[0];
    if (!id) return toast(wiz.fire ? tx("bad") : tx("needFire")); if (!tok.value.trim()) return tok.focus();
    sv.disabled = true; try { await P.session.saveRoutine(id, tok.value.trim()); toast(tx("saved")); await loadSess(); wiz.i++; drawWiz(); } catch { toast(tx("saveErr")); } sv.disabled = false; };
  const kb = el("button", st.key ? "ghost" : "primary", st.key ? tx("w5re") : tx("w5a")); kb.type = "button";
  kb.onclick = async () => { kb.disabled = true; try { newKey = (await P.session.newKey()).key; await loadSess(); drawWiz(); } catch { toast(tx("keyErr")); kb.disabled = false; } };
  return [
    {t: tx("w1"), split: {
      app: [li(appLink(ROUTINES_URL)), li(ui("New task"), tx("w1d"), ui("Set up manually"))],
      chrome: [li(chromeLink(ROUTINES_URL)), li(ui("New task"))]}},
    {t: tx("w2"), body: [li(ui("Name"), cpy(tx("wName"))), li(ui("Instructions"), pr), li(ui("Environment"), "Default"),
      li(ui("Repository"), cpy(REPO)), li(ui("Model"), tx("wModel")), el("p", "tip", `${tx("w2t")} ${UIL.Schedule[{ko: 0, ja: 1}[lang]] ?? "Schedule"}${tx("w2t2")}`), li(ui("Create scheduled task"), tx("w2c"))]},
    {t: tx("w3"), ok: st.routine, split: {
      app: [li(tx("w3p1"), ui("API access"), "→", ui("Generate token")), li(tx("w3p2"))],
      chrome: [li(chromeLink(ROUTINES_URL)), li(tx("w3a"), ui("Edit")), li(ui("Trigger"), tx("w3b")), li(ui("Generate token"), tx("w3c"))]},
      after: [fire, tok, sv]},
    {t: tx("w5"), ok: st.key, body: [where("here"), kb, newKey ? li(tx("w5b"), cpy(newKey)) : null]},
    {t: tx("w6"), body: [el("p", "tip", tx("w6net"))], split: {
      app: [li(tx("w6p1"), ui("Manage environments"), "→", tx("w6p2")), li(ui("Network access"), "→", ui("Full")),
        li(ui("Environment variables"), tx("w6p3"), cpy("KEDB_TOKEN=" + (newKey || tx("w6key")))), li(tx("w6p4"))],
      chrome: [li(chromeLink(ROUTINES_URL)), li(tx("w6a"), ui("Edit"), tx("w6b"), ui("Environment"), tx("w6c")), li(ui("Network access"), "→", ui("Full")),
        li(ui("Network secrets"), "→", ui("Add secret"), tx("w6d")), li(ui("Allowed websites"), cpy(location.host)), li(ui("Custom headers"), cpy("Authorization")),
        li(tx("w6e"), ui("Add"), "→", ui("Save changes"))]}},
    {t: tx("w8"), ok: st.env ? envOk() : null, body: [el("p", "tip", tx("w8tip"))], split: {
      app: [li(tx("w6p1"), ui("Manage environments"), "→", tx("w6p2")), li(ui("Setup script"), tx("w8p"), cpy(SETUP_SCRIPT)), li(tx("w6p4"))],
      chrome: [li(chromeLink(ROUTINES_URL)), li(tx("w6a"), ui("Edit"), tx("w6b"), ui("Environment"), tx("w6c")), li(ui("Setup script"), tx("w8p"), cpy(SETUP_SCRIPT)),
        li(ui("Save changes"))]},
      after: [envLine() || el("p", "tip", tx("w8chk"))]},
    {t: tx("w7"), ok: sessOk(), body: [el("p", null, sessBusy ? tx("checking") + "…" : sessOk() ? tx("w7ok") : st.broken ? tx("brokenTip") : tx("w7no") + " " + [!st.routine && tx("lackR"), !st.key && tx("lackK")].filter(Boolean).join(", ")),
      st.routine ? el("p", "tip", st.seenAt ? tx("seen") + " " + ago(st.seenAt) : tx("notSeen")) : null, st.routine && !st.broken ? envLine() : null]},
  ];
}
function openWiz() { if (!P.session) return; wiz.i = !sessSt?.routine ? 0 : !sessSt?.key ? 3 : sessSt?.env && !envOk() ? 5 : 6; $("wiz").hidden = false; drawWiz(); loadSess(); }
function drawWiz() {
  if ($("wiz").hidden) return;
  const pages = wizPages(), n = pages.length; wiz.i = Math.max(0, Math.min(n - 1, wiz.i)); const pg = pages[wiz.i];
  $("wz-n").textContent = `${wiz.i + 1} / ${n}`; $("wz-t").textContent = pg.t;
  const c = $("wz-chip"); c.hidden = pg.ok == null; if (pg.ok != null) c.replaceWith(Object.assign(statusChip(pg.ok), {id: "wz-chip"}));
  const b = $("wz-body"); b.replaceChildren(); const ol = el("div", "wzl");
  for (const x of pg.body || []) if (x) ol.append(x);
  if (pg.split) {
    const seg = el("div", "seg wzseg");
    for (const m of ["app", "chrome"]) { const t = el("button", null, tx(m)); t.type = "button"; t.setAttribute("aria-pressed", String(wiz.mode === m)); t.onclick = () => { wiz.mode = m; drawWiz(); }; seg.append(t); }
    ol.append(seg); for (const x of pg.split[wiz.mode]) if (x) ol.append(x);
  }
  for (const x of pg.after || []) if (x) ol.append(x);
  b.append(ol);
  $("wz-prev").textContent = "← " + tx("prev"); $("wz-prev").disabled = wiz.i === 0;
  $("wz-next").textContent = wiz.i === n - 1 ? tx("finish") : tx("next") + " →";
  $("wz-prev").onclick = () => { wiz.i--; drawWiz(); };
  $("wz-next").onclick = () => { if (wiz.i === n - 1) { $("wiz").hidden = true; renderSettings(); } else { wiz.i++; drawWiz(); } };
  $("wz-x").onclick = () => { $("wiz").hidden = true; renderSettings(); }; $("wz-x").setAttribute("aria-label", tx("close"));
}
function statusChip(ok) {
  const c = el("span", "chip"); if (sessBusy || !sessSt) { c.textContent = tx("checking"); c.dataset.s = "working"; }
  else { c.textContent = ok ? tx("on") : tx("off"); c.dataset.s = ok ? "done" : "error"; } return c;
}
const sessOk = () => !!(sessSt?.routine && sessSt?.key && !sessSt?.broken);
let sessBusy = 0;
async function testSess() {
  sessBusy++; repaintSess();
  try { const r = await P.session.test(); if (!r.ok) toast(tx("testBad")); } catch { toast(tx("testBad")); }
  sessBusy--; await loadSess();
}
$("st-sess-t").onclick = () => { if (!P.session || !P.user) { location.hash = "sess"; return; } openWiz(); if (sessSt?.routine) testSess(); };
function repaintSess() { if (!$("v-set").hidden || !$("v-sess").hidden) renderSettings(); if (!$("wiz").hidden && !document.activeElement?.matches?.("#wiz input")) drawWiz(); }
async function loadSess() {
  if (!P.session || !P.user) return;
  sessBusy++; if (!sessSt) repaintSess();
  try { sessSt = await P.session.status(); needSetup = !sessOk(); paintConn(); autoWake(); } catch {}
  sessBusy--; repaintSess();
}
function paintConn() { if (!db || ["연결 중", "느림", "오류", "로그인 필요", "오프라인"].includes($("conn").textContent)) return;
  $("conn").textContent = needSetup ? "세션 연결 안 됨" : "연결됨"; $("conn").className = needSetup ? "pill err" : "pill ok"; }
$("gear").onclick = () => location.hash = location.hash === "#set" ? lastHash : "set";
async function wake(rid, kind) {
  const text = `모바일 대시보드 요청 처리: ${rid} (${kind})`;
  let tid = null; try { tid = (await db.doc("config/main").get()).data()?.triggerId || null; } catch {}
  const why = await P.wake({rid, kind, text, triggerId: tid});
  if (!why) { db.doc("requests/" + rid).update({wake: "sent", wokeAt: Date.now()}).catch(() => {}); toast("세션에 보냈습니다 · 진행은 로그에서"); return true; }
  if (why === "queued") { db.doc("requests/" + rid).update({wake: "queued", wokeAt: Date.now()}).catch(() => {}); toast("실행 한도로 대기열에 넣었습니다 · 진행 중인 세션이 이어서 처리합니다"); return true; }
  db.doc("requests/" + rid).update({wake: "failed:" + why}).catch(() => {});
  if (why === "http_412") { needSetup = true; paintConn(); toast("세션 연결이 필요합니다 · 연결 후 로그에서 다시 보내기"); location.hash = "set"; openWiz(); return false; }
  toast(why === "not_granted" ? "Claude Code Remote 연결을 허용해 주세요 · 로그에서 다시 보내기"
    : why === "http_424" ? "루틴 ID나 토큰이 맞지 않습니다 · 세션 연결을 다시 해 주세요" : "세션을 깨우지 못했습니다 · 로그에서 다시 보내기");
  return false;
}
const rewoke = new Map(), STALE = 15 * 6e4;
const stuck = (r, now) => (r.state === "taken" || r.state === "pending" && (r.wake === "queued" || r.wake === "sent")) && now - Math.max(r.updatedAt || 0, r.wokeAt || 0, r.createdAt || 0) > STALE;
async function autoWake() {
  if (needSetup) return;
  const now = Date.now(), bad = jobs.filter(r => now - (rewoke.get(r.id) || 0) > 4 * STALE && (stuck(r, now) || r.state === "pending" && now - (r.createdAt || 0) > 30e3
    && (!r.wake || (String(r.wake).startsWith("failed:") && !/http_412|http_424|not_granted/.test(r.wake))))).reverse();
  if (!bad.length) return; bad.forEach(r => rewoke.set(r.id, now));
  let tid = null; try { tid = (await db.doc("config/main").get()).data()?.triggerId || null; } catch {}
  let ok = 0;
  for (const r of P.name === "web" ? bad : bad.slice(0, 1)) {
    const why = await P.wake({rid: r.id, kind: r.kind, text: `모바일 대시보드 요청 처리: ${r.id} (${r.kind})` + (stuck(r, now) ? " · 이어서" : ""), triggerId: tid}).catch(e => e.code || "error");
    const w = !why ? "sent" : why === "queued" ? "queued" : "failed:" + why; if (!w.startsWith("failed")) ok++;
    for (const x of P.name === "web" ? [r] : bad) db.doc("requests/" + x.id).update({wake: w, wokeAt: Date.now()}).catch(() => {});
    if (w.startsWith("failed")) break;
  }
  if (ok) toast(bad.some(r => stuck(r, now)) ? `멈춘 작업 ${bad.length}개를 이어서 하도록 다시 보냈습니다` : `못 보낸 요청 ${bad.length}개를 다시 보냈습니다`);
}
setInterval(() => { if (!document.hidden) autoWake(); }, 5 * 6e4);
document.addEventListener("visibilitychange", () => { if (!document.hidden) autoWake(); });
const openJobs = new Set();
const hmsT = t => { const d = new Date(t), z = n => String(n).padStart(2, "0"); return `${z(d.getHours())}:${z(d.getMinutes())}:${z(d.getSeconds())}`; };
function jobSteps(r) {
  const st = [];
  if (r.createdAt) st.push([r.createdAt, "요청"]);
  if (r.wokeAt) st.push([r.wokeAt, r.wake === "queued" ? "대기열에 넣음 (실행 한도)" : "세션에 보냄"]);
  else if (String(r.wake || "").startsWith("failed")) st.push([r.createdAt, "세션에 보내지 못함 (" + r.wake.slice(7) + ")"]);
  const log = (r.log || []).filter(x => x && x.text);
  for (const x of log) st.push([x.at || r.updatedAt, x.text]);
  if (!log.length && r.progress) st.push([r.updatedAt, r.progress]);
  for (const v of (r.vers || (r.ver ? [r.ver] : []))) if (v && v.at) st.push([v.at, `처리 버전 ${v.commit || "?"} · 지시문 ${v.docs || "?"}${v.model ? " · 모델 " + v.model : " · 모델 기록 없음"}${v.stable === false ? " · stable 아님" : ""}`]);
  if (r.state === "done" && !log.some(x => x.state === "done")) st.push([r.updatedAt, "완료"]);
  if (r.state === "error" && !log.some(x => x.state === "error")) st.push([r.updatedAt, "오류: " + (r.error || "")]);
  return st.sort((a, b) => b[0] - a[0]);
}
const stepFor = r => { const l = (r.log || []).filter(x => x && x.at), t = l.length ? l[l.length - 1].at : r.updatedAt, m = Math.floor((Date.now() - (t || Date.now())) / 60e3); return m >= 1 ? ` · ${m}분째` : ""; };
function renderJobs() {
  const all = jobs; jobs = all.filter(r => r.kind !== "upscale-part");
  try { renderJobs0(); } finally { jobs = all; }
}
function renderJobs0() {
  const active = jobs.filter(r => BUSY.has(r.state) && !upStalled(r)), failed = jobs.filter(r => r.state === "pending" && String(r.wake || "").startsWith("failed"));
  const b = $("jobs"); b.dataset.busy = active.length ? "1" : ""; b.dataset.bad = failed.length ? "1" : "";
  $("jobs-n").textContent = failed.length ? `실패 ${failed.length}` : active.length ? `처리 ${active.length}` : "로그";
  if ($("joblog").hidden) return;
  const box = $("job-list"); box.replaceChildren();
  if (!jobs.length) { box.append(el("div", "none", "아직 요청이 없습니다.")); return; }
  for (const r of jobs) {
    const stall = upStalled(r), [name, go] = jobTarget(r), row = el("div", "job"), busy = BUSY.has(r.state) && !stall, bad = stall || String(r.wake || "").startsWith("failed") && r.state === "pending";
    row.dataset.s = bad ? "bad" : r.state || "pending";
    const top = el("div", "jt"); top.append(el("b", null, JOB_KIND(r)), el("span", null, name), el("em", null, ago(r.updatedAt || r.createdAt)));
    const st = el("p", "js", stall ? "업로드가 멈췄습니다 · 화면이 꺼졌거나 앱을 나갔습니다. 프리셋 화면에서 다시 올려 주세요" : bad ? "세션에 보내지 못했습니다" : r.state === "error" ? (r.error || "오류") : r.state === "done" ? "완료"
      : r.progress ? r.progress + (busy ? stepFor(r) : "") : (r.state === "taken" ? "처리 중" : r.wake === "queued" ? "대기열 · 진행 중인 세션이 끝나면 처리" : r.wake === "sent" ? "세션이 받을 때까지 대기" : "보내는 중"));
    row.append(top, st);
    if (openJobs.has(r.id)) { row.classList.add("open");
      const ol = el("ol", "jsteps"); for (const [t, x] of jobSteps(r)) { const li = el("li"); li.append(el("time", null, hmsT(t)), el("span", null, x)); ol.append(li); }
      row.append(ol); }
    row.onclick = e => { if (e.target.closest("button")) return; openJobs.has(r.id) ? openJobs.delete(r.id) : openJobs.add(r.id); renderJobs(); };
    const acts = el("div", "ja");
    if (go) { const o = el("button", "ghost", "열기"); o.onclick = () => { closeLog(); location.hash = go; }; acts.append(o); }
    if ((bad && !stall) || (r.state === "pending" && Date.now() - (r.wokeAt || r.createdAt || 0) > 5 * 60e3)) {
      const w = el("button", "primary", "다시 보내기"); w.onclick = async () => { w.disabled = true; await wake(r.id, r.kind); w.disabled = false; }; acts.append(w); }
    if (acts.children.length) row.append(acts);
    box.append(row);
  }
}
function openLog() { $("joblog").hidden = false; renderJobs(); }
function closeLog() { $("joblog").hidden = true; }
$("jobs").onclick = openLog; $("joblog-x").onclick = closeLog;
$("joblog").onclick = e => { if (e.target === $("joblog")) closeLog(); };
addEventListener("keydown", e => { if (e.key === "Escape" && !$("joblog").hidden) closeLog(); });
async function request(pid, kind, extra) {
  const rid = uid();
  await db.doc("requests/" + rid).set({pid, kind, state: "pending", createdAt: Date.now(), ...extra});
  await db.doc("projects/" + pid).update({status: "queued", statusText: kind === "render" ? "렌더 대기" : "AI 작업 대기", updatedAt: Date.now()});
  await wake(rid, kind);
}
const p0 = () => projects.find(x => x.id === cur);
function collect() {
  return {prompt: $("p-prompt").value.trim(), notes: draft.notes.map(n => ({...n})),
          capEdits: [...new Set([...Object.keys(draft.caps), ...Object.keys(draft.spk), ...Object.keys(draft.kind)])].map(id => ({id, ...(id in draft.caps ? {text: draft.caps[id]} : {}), ...(id in draft.spk ? {speaker: draft.spk[id]} : {}), ...(id in draft.kind ? {type: draft.kind[id].type, ...(draft.kind[id].kind ? {kind: draft.kind[id].kind} : {})} : {})})), wEdits: {...wEd},
          ...(Object.keys(draft.chats).length || Object.keys(draft.chatKind).length ? {chatEdits: [...new Set([...Object.keys(draft.chats), ...Object.keys(draft.chatKind)])].map(i => ({i: +i, ...(i in draft.chats ? {lines: draft.chats[i]} : {}), ...(i in draft.chatKind ? draft.chatKind[i] : {})}))} : {}),
          ...(Object.keys(draft.split).length ? {capSplits: Object.entries(draft.split).map(([id, v]) => ({id, k: v.k, texts: v.texts.map(t => t.trim())}))} : {}),
          ...(Object.keys(draft.merge).length ? {capMerges: Object.entries(draft.merge).map(([id, v]) => ({ids: [id, v.with], text: v.text.trim()}))} : {}),
          ...(Object.values(draft.fb).some(v => v.text.trim()) ? {capNotes: Object.entries(draft.fb).filter(([, v]) => v.text.trim()).map(([id, v]) => ({id: id.replace("#2", ""), ...(id.endsWith("#2") ? {part: 2} : {}), line: v.line, t: v.t, text: v.text.trim()}))} : {}),
          ...(draft.preset ? {preset: draft.preset} : {}), ...(pCollabChanged() ? {collab: structuredClone(draft.collab)} : {}), ...(p0()?.locks?.length ? {locks: p0().locks} : {})};
}
$("p-reedit").onclick = async () => {
  const x = collect(), mf = [...$("p-media").files];
  if (!x.prompt && !x.notes.length && !x.capEdits.length && !x.capSplits && !x.capMerges && !x.capNotes && !x.chatEdits && !Object.keys(x.wEdits).length && !x.preset && !x.collab && !mf.length) return toast("피드백, 자막, 자막 피드백, 프롬프트, 프리셋, 멀티 채널, 추가 소스 중 하나는 바꿔야 합니다");
  if (mf.length && !assets) return toast("이 화면에서는 파일을 올릴 수 없습니다");
  const pid = cur, b = $("p-reedit");
  try {
    if (mf.length) {
      b.disabled = true; $("p-up").hidden = false;
      const total = mf.reduce((a, f) => a + f.size, 0), at = Date.now(), added = []; let before = 0;
      for (const [i, f] of mf.entries()) {
        const pieces = await uploadPieces(f, "src", r => { const d = before + f.size * r; $("p-up-bar").style.width = (d / total * 100).toFixed(0) + "%";
          $("p-up-txt").textContent = `추가 소스 ${i + 1}/${mf.length} 올리는 중 ${(d / total * 100).toFixed(0)}%`; });
        added.push({name: f.name, size: f.size, type: typeOf(f), kind: kindOf(f), pieces, added: at}); before += f.size;
      }
      const p = projects.find(q => q.id === pid);
      await db.doc("projects/" + pid).update({media: [...(p?.media || []), ...added], updatedAt: Date.now()});
      x.media = added;
    }
    if (memoLockOn()) { const p = projects.find(q => q.id === pid); if (p) { const k = await memoLock(p); if (p.locks?.length) x.locks = p.locks; else delete x.locks; if (k) toast(`메모 외 ${k}구간 고정`); } }
    await request(pid, "reedit", x); if (x.preset) await db.doc("projects/" + pid).update({preset: x.preset});
    if (x.collab) { const p = projects.find(q => q.id === pid); if (p?.source) await db.doc("projects/" + pid).update({source: {...p.source, collab: x.collab}}); }
    draft = newDraft(); $("p-prompt").value = ""; $("p-media").value = ""; $("p-media-list").replaceChildren(); $("p-caps").dataset.for = ""; $("p-capfb").dataset.for = ""; render();
  } catch (e) { toast("보내지 못했습니다: " + (e.code || e.message)); }
  finally { $("p-up").hidden = true; b.disabled = false; render(); }
};
$("p-media").onchange = () => showFiles("p-media", "p-media-list");
const MUXER = "https://cdn.jsdelivr.net/npm/mp4-muxer@5.1.5/build/mp4-muxer.js";
function loadScript(u) { return new Promise((ok, no) => { if (window.Mp4Muxer) return ok(); const s = el("script"); s.src = u; s.onload = ok; s.onerror = () => no(new Error("라이브러리를 불러오지 못했습니다")); document.head.append(s); }); }
async function loadImg(u) {
  const r = await fetch(u).catch(() => null); if (!r || !r.ok) throw new Error("배경 이미지를 불러오지 못했습니다");
  const o = URL.createObjectURL(await r.blob());
  return new Promise((ok, no) => { const i = new Image(); i.onload = () => { URL.revokeObjectURL(o); ok(i); }; i.onerror = () => { URL.revokeObjectURL(o); no(new Error("배경 이미지를 불러오지 못했습니다")); }; i.src = o; });
}
async function firstSupported(E, list) { for (const c of list) { try { if ((await E.isConfigSupported(c)).supported) return c; } catch {} } return null; }
function capAt(p, t) {
  const L = shownLines(p).find(l => t >= l.s && t < l.e); if (!L) return null;
  const sp = draft.spk[L.id] ?? L.spk ?? "", other = sp && p.mainSpeaker && sp !== p.mainSpeaker && !p.look?.speakerColors;
  return {spk: sp, text: (other ? sp + " | " : "") + (draft.caps[L.id] ?? L.text), kind: other ? "speaker" : L.added ? null : L.kind === "speaker" ? "line" : L.kind};
}
function drawCapCanvas(g, L, W, H, cap) {
  if (!cap || !cap.text) return;
  const k = L.kinds?.[cap.kind] || L.kinds?.[L.kindMap?.[cap.kind]] || L.kinds?.[L.defaultKind] || Object.values(L.kinds || {})[0];
  const {le, asc} = fontMetric(), txt = cap.text;
  g.font = `${k.size * W * le}px "LookCap"`;
  const w = g.measureText(txt).width, maxW = (L.maxW || 0.926) * W;
  const size = (w > maxW ? k.size * maxW / w : k.size) * W, y = L.capY * H + size * (asc - 0.5);
  g.font = `${size * le}px "LookCap"`; g.textAlign = "center"; g.textBaseline = "alphabetic"; g.lineJoin = "round"; g.lineCap = "round";
  if (k.box) { const pad = k.box[0] * W, bw = Math.min(w > maxW ? maxW : w, W) + 2 * pad; g.fillStyle = k.box[1]; g.fillRect(W / 2 - bw / 2, L.capY * H - size / 2 - pad * 0.4, bw, size + pad * 0.8); }
  if (k.layers) {
    const base = capColor(L, k, cap.spk);
    for (const l of k.layers) {
      if (l.stroke) { g.strokeStyle = l.stroke[1]; g.lineWidth = 2 * l.stroke[0] * W; g.strokeText(txt, W / 2, y); continue; }
      const cy = L.capY * H, gr = g.createLinearGradient(0, cy + l.grad[0] * size, 0, cy + l.grad[1] * size);
      for (const [o, c] of stopsOf(k, base, l.grad[2])) gr.addColorStop(o, c);
      g.fillStyle = gr; g.fillText(txt, W / 2, y);
    }
    return;
  }
  const ow = k.stroke ? k.stroke[0] * W * 2 : 0;
  if (k.shadow) { const d = k.shadow[0] * W; g.fillStyle = g.strokeStyle = k.shadow[1]; g.fillText(txt, W / 2 + d, y + d); if (ow) { g.lineWidth = ow; g.strokeText(txt, W / 2 + d, y + d); } }
  if (ow) { g.strokeStyle = k.stroke[1]; g.lineWidth = ow; g.strokeText(txt, W / 2, y); }
  g.fillStyle = k.fill; g.fillText(txt, W / 2, y);
}
function stretch(chs, speed) {
  if (Math.abs(speed - 1) < 1e-3) return chs;
  const N = 2048, Hs = 1024, D = 384, n = chs[0].length, outLen = Math.floor(n / speed);
  const m = new Float32Array(n); for (const ch of chs) for (let i = 0; i < n; i++) m[i] += ch[i];
  const win = new Float32Array(N); for (let i = 0; i < N; i++) win[i] = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / N);
  const out = chs.map(() => new Float32Array(outLen + N));
  const corr = (x, y, step) => { let s = 0; for (let i = 0; i < Hs; i += step) s += m[x + i] * m[y + i]; return s; };
  let prev = 0;
  for (let k = 0; k * Hs < outLen; k++) {
    const target = Math.min(Math.round(k * Hs * speed), n - N - D - 1);
    if (target < 0) break;
    let best = target;
    if (k > 0) {
      const nat = Math.min(prev + Hs, n - Hs - 1); let bc = -Infinity;
      for (let d = -D; d <= D; d += 4) { const x = target + d; if (x < 0) continue; const c = corr(nat, x, 4); if (c > bc) { bc = c; best = x; } }
      const c0 = best; for (let d = -3; d <= 3; d++) { const x = c0 + d; if (x < 0) continue; const c = corr(nat, x, 1); if (c > bc) { bc = c; best = x; } }
    }
    for (let c = 0; c < chs.length; c++) { const src = chs[c], dst = out[c], o = k * Hs; for (let i = 0; i < N && best + i < n; i++) dst[o + i] += src[best + i] * win[i]; }
    prev = best;
  }
  return out.map(x => x.subarray(0, outLen));
}
function fixedGain(chs, sr) {
  const n = chs[0].length, B = Math.round(sr * 0.4), S = Math.round(sr * 0.1), ms = []; let peak = 1e-9;
  for (const ch of chs) for (let i = 0; i < n; i++) { const a = Math.abs(ch[i]); if (a > peak) peak = a; }
  for (let i = 0; i + B <= n; i += S) { let s = 0; for (const ch of chs) for (let j = i; j < i + B; j++) s += ch[j] * ch[j]; ms.push(s / B); }
  const lk = x => -0.691 + 10 * Math.log10(x + 1e-12);
  let g = ms.filter(x => lk(x) > -70); if (!g.length) return 1;
  const rel = lk(g.reduce((a, b) => a + b, 0) / g.length) - 10; g = g.filter(x => lk(x) > rel);
  const L = lk(g.reduce((a, b) => a + b, 0) / g.length), db = Math.min(-16 - L, -1.5 - 20 * Math.log10(peak));
  return Math.pow(10, db / 20);
}
async function localRender(p, prog, res = 0, soft = 0) {
  const L = p.look; if (!L || !p.renderSrc?.length) throw new Error("이 프로젝트는 폰 렌더 준비가 안 됐습니다");
  if (!window.VideoEncoder || !window.AudioEncoder || !HTMLVideoElement.prototype.requestVideoFrameCallback) throw new Error("이 브라우저는 렌더를 지원하지 않습니다. 최신 Chrome에서 열어 주세요");
  const R = planOf(p); if (!R.length) throw new Error("남은 구간이 없습니다");
  const speed = p.speed || 1, trans = p.trans || 0, [W0, H0] = L.canvas || [1080, 1920], kz = res ? res / Math.min(W0, H0) : 1;
  const W = Math.round(W0 * kz / 2) * 2, H = Math.round(H0 * kz / 2) * 2, mb = Math.ceil(W / 16) * Math.ceil(H / 16);
  const lv = mb > 22080 ? ["33", "34"] : mb > 8192 ? ["32", "33"] : ["28", "32"];
  prog(0, "준비"); await loadScript(MUXER);
  try { await document.fonts.load('100px "LookCap"'); } catch {} capMetric = null;
  if (L.v === 2) { lkFonts(L); await Promise.all(Object.keys(L.fonts || {}).map(k => document.fonts.load(`100px "LK_${k}"`).catch(() => {}))); lkMet = {};
    if (L.chat?.icon?.asset) { lkImg(L.chat.icon.asset); for (let n = 0; n < 50 && !lkImg(L.chat.icon.asset); n++) await new Promise(ok => setTimeout(ok, 100)); } }
  const parts = []; for (const id of p.renderSrc) parts.push(await (await fetch(blob(id))).blob());
  const src = new Blob(parts, {type: "video/mp4"}), url = URL.createObjectURL(src);
  const fimg = await loadImg(blob(L.frameHi || L.frame));
  prog(0.02, "소리");
  const ab = await new OfflineAudioContext(2, 1, 48000).decodeAudioData(await src.arrayBuffer());
  const sr = ab.sampleRate, ins = [0, 1].map(c => ab.getChannelData(Math.min(c, ab.numberOfChannels - 1)));
  const segs = R.map(([a, b]) => [Math.round(a * sr), Math.min(Math.round(b * sr), ab.length)]).filter(([a, b]) => b > a);
  const tot = segs.reduce((t, [a, b]) => t + b - a, 0), F = Math.round(sr * 0.075);
  let chs = ins.map(() => new Float32Array(tot));
  segs.forEach(([a, b], i) => { const at = segs.slice(0, i).reduce((t, [x, y]) => t + y - x, 0), len = b - a;
    ins.forEach((ch, c) => { const d = chs[c]; d.set(ch.subarray(a, b), at);
      for (let j = 0; j < Math.min(F, len); j++) { const f = j / F; if (i > 0) d[at + j] *= f; if (i < segs.length - 1) d[at + len - 1 - j] *= f; } }); });
  chs = stretch(chs, speed);
  const gain = fixedGain(chs, sr); for (const ch of chs) for (let i = 0; i < ch.length; i++) ch[i] *= gain;
  const ac = await firstSupported(AudioEncoder, [{codec: "mp4a.40.2", sampleRate: sr, numberOfChannels: 2, bitrate: 160000}, {codec: "opus", sampleRate: sr, numberOfChannels: 2, bitrate: 128000}]);
  if (!ac) throw new Error("소리 인코더가 없습니다");
  const vc = await firstSupported(VideoEncoder, [...lv.map(l => "avc1.6400" + l), ...lv.map(l => "avc1.4d00" + l), "avc1.4200" + lv[0]].map(codec => ({codec, width: W, height: H, bitrate: Math.round(8e6 * Math.max(1, kz * kz * 0.9)), framerate: 30, avc: {format: "avc"}})));
  if (!vc) throw new Error("영상 인코더가 없습니다 (H.264 " + W + "x" + H + ")");
  const muxer = new Mp4Muxer.Muxer({target: new Mp4Muxer.ArrayBufferTarget(), fastStart: "in-memory", firstTimestampBehavior: "offset",
    video: {codec: "avc", width: W, height: H}, audio: {codec: ac.codec === "opus" ? "opus" : "aac", numberOfChannels: 2, sampleRate: sr}});
  let err = null;
  const aenc = new AudioEncoder({output: (c, m) => muxer.addAudioChunk(c, m), error: e => err = e}); aenc.configure(ac);
  for (let i = 0; i < chs[0].length; i += 1024) { const nf = Math.min(1024, chs[0].length - i), data = new Float32Array(nf * 2);
    data.set(chs[0].subarray(i, i + nf), 0); data.set(chs[1].subarray(i, i + nf), nf);
    const ad = new AudioData({format: "f32-planar", sampleRate: sr, numberOfFrames: nf, numberOfChannels: 2, timestamp: Math.round(i / sr * 1e6), data}); aenc.encode(ad); ad.close(); }
  await aenc.flush(); if (err) throw err;
  const venc = new VideoEncoder({output: (c, m) => muxer.addVideoChunk(c, m), error: e => err = e}); venc.configure(vc);
  const v = el("video"); v.muted = true; v.playsInline = true; v.preload = "auto"; v.src = url;
  Object.assign(v.style, {position: "fixed", left: "0", bottom: "0", width: "120px", opacity: "0.01", pointerEvents: "none", zIndex: "-1"}); document.body.append(v);
  const cv = el("canvas"); cv.width = W; cv.height = H; const g = cv.getContext("2d"); g.imageSmoothingQuality = "high";
  const [fx, fy, fw, fh] = L.win, wx = fx * W, wy = fy * H, ww = fw * W, wh = fh * H, pos = [[wx, wy], ...(L.rep || []).map(([a, b]) => [a * W, b * H])];
  try {
    await new Promise((ok, no) => { v.onloadeddata = ok; v.onerror = () => no(new Error("원본 영상을 열지 못했습니다")); });
    const vw = v.videoWidth, vh = v.videoHeight, sc = Math.max(ww / vw, wh / vh), sw = ww / sc, sh = wh / sc, sx = (vw - sw) / 2, sy = (vh - sh) / 2, bl = soft ? `blur(${((soft === 2 ? 0.8 : 0.45) * sc).toFixed(2)}px)` : "";
    const total = plen(R) / speed; let acc = 0, lastO = -1, nf = 0, snap = null;
    for (let i = 0; i < R.length; i++) {
      const [a, b] = R[i], o0 = acc / speed;
      v.currentTime = a; await new Promise(ok => v.addEventListener("seeked", ok, {once: true}));
      const draw = t => {
        const o = (acc + Math.max(0, t - a)) / speed; if (o - lastO < 1 / 30 - 0.004) return; lastO = o;
        g.drawImage(fimg, 0, 0, W, H);
        for (const [px, py] of pos) { if (bl) g.filter = bl; g.drawImage(v, sx, sy, sw, sh, px, py, ww, wh); g.filter = "none";
          if (snap && o - o0 < trans) { g.globalAlpha = 1 - (o - o0) / trans; g.drawImage(snap, px, py, ww, wh); g.globalAlpha = 1; } }
        if (L.v === 2) { g.save(); g.scale(W / W0, H / H0); lkPaint(g, p, t); g.restore(); } else drawCapCanvas(g, L, W, H, capAt(p, t));
        if (venc.encodeQueueSize > 24) return;
        const f = new VideoFrame(cv, {timestamp: Math.round(o * 1e6), duration: Math.round(1e6 / 30)}); venc.encode(f, {keyFrame: nf % 60 === 0}); f.close(); nf++;
        prog(0.05 + 0.9 * o / total, "화면");
      };
      draw(v.currentTime);
      await new Promise((ok, no) => {
        let done = false; const end = () => { if (!done) { done = true; v.pause(); ok(); } };
        const cb = (now, meta) => { if (done) return; const t = meta.mediaTime; if (t >= b - 0.001) return end(); draw(t); v.requestVideoFrameCallback(cb); };
        v.onended = end; v.requestVideoFrameCallback(cb); v.play().catch(no);
      });
      if (err) throw err;
      if (trans) { snap?.close?.(); snap = await createImageBitmap(cv, wx, wy, ww, wh); }
      acc += b - a;
    }
    await venc.flush(); if (err) throw err;
  } finally { v.remove(); URL.revokeObjectURL(url); }
  prog(0.98, "저장 준비"); muxer.finalize();
  const out = new Blob([muxer.target.buffer], {type: "video/mp4"});
  return {blob: out, dur: plen(R) / speed};
}
async function saveBlob(data, filename) {
  if (!P.canSave) return toast("이 화면에서는 저장할 수 없습니다. Chrome에서 열어 주세요");
  try { await P.save(filename, data); toast("저장했습니다"); }
  catch (e) { const c = e && e.code; toast(c === "declined" ? "취소했습니다" : "저장하지 못했습니다: " + (c || e.message)); }
}
let rendering = false;
async function renderOut(p, direct, res = 0, soft = 0) {
  if (!p || rendering) return;
  if (p.finalAsset && !res) return saveAsset({id: p.finalAsset, name: (p.title || "render") + ".mp4"});
  const nm = (p.title || "render") + (res && res !== 1080 ? "_" + res + "p" : "") + ".mp4";
  const btn = $("p-render"), dl = $("p-dl"), lab = btn.textContent; rendering = true; btn.disabled = true; dl.disabled = true;
  try {
    const out = await localRender(p, (f, what) => btn.textContent = `${what} ${Math.round(f * 100)}%`, res, soft);
    btn.textContent = lab;
    if (direct) await saveBlob(out.blob, nm);
    else if (await sheet({title: "렌더 완료", text: `${fmt(out.dur)} · ${(out.blob.size / MiB).toFixed(1)} MB`, ok: "저장"})) await saveBlob(out.blob, nm);
  } catch (e) { console.error(e); toast("렌더하지 못했습니다: " + (e.message || e)); }
  finally { rendering = false; btn.textContent = lab; btn.disabled = false; dl.disabled = !(p.finalAsset || p.previewAsset || p.renderSrc?.length); }
}
$("p-render").onclick = () => renderOut(projects.find(x => x.id === cur), false);

let hlSrc = null;
function paintHlSrc() {
  const on = !!hlSrc; $("box-hl").hidden = !on; $("box-file").hidden = on || srcMode !== "file"; $("box-url").hidden = on || srcMode !== "url";
  $("n-range").hidden = on;
  const sw = $("box-url").nextElementSibling; if (sw?.classList.contains("swap")) sw.hidden = on;
  paintCollab(); if (!on) { $("n-hl-v").removeAttribute("src"); return; }
  $("n-hl-t").textContent = `${hlSrc.title} · ${hms(hlSrc.s)} ~ ${hms(hlSrc.e)}` + (hlSrc.members?.length ? ` · 합방 ${hlSrc.members.length + 1}명` : "");
  const v = $("n-hl-v"), want = hlSrc.pv ? blob(hlSrc.pv) : "";
  v.hidden = !want; if (want && v.getAttribute("src") !== want) v.src = want;
}
$("n-hl-x").onclick = () => { hlSrc = null; $("n-title").value = ""; paintHlSrc(); };
function setSrc(m) { srcMode = m; $("src-file").setAttribute("aria-pressed", m === "file"); $("src-url").setAttribute("aria-pressed", m === "url");
  $("box-file").hidden = m !== "file"; $("box-url").hidden = m !== "url"; }
$("src-file").onclick = () => setSrc("file"); $("src-url").onclick = () => setSrc("url");
$("n-file").onchange = () => { const f = $("n-file").files[0];
  if (f && !$("n-title").value) $("n-title").value = f.name.replace(/\.[^.]+$/, ""); };
$("n-copy-link").onclick = async () => {
  const u = P.pageUrl();
  try { await navigator.clipboard.writeText(u); toast("링크를 복사했습니다. Chrome 주소창에 붙여 넣으세요"); }
  catch { await sheet({title: "페이지 링크", text: "Chrome 주소창에 붙여 넣으세요.", pre: u, ok: "복사"}); }
};
const UP_SHARDS = 3;
const upOpts = o => P.name === "web" ? o : {type: o.type};
const netErr = e => e instanceof TypeError || /failed to fetch|network|load failed/i.test(e?.message || "");
const online = () => navigator.onLine ? Promise.resolve() : new Promise(r => addEventListener("online", r, {once: true}));
const errText = e => netErr(e) ? "연결이 끊겼습니다" : e?.message || e?.code || "실패했습니다";
async function put(blob, opts) {
  for (let i = 0; ; i++) {
    try { return await assets.upload(blob, upOpts(opts)); }
    catch (e) {
      const net = netErr(e); if (!(net || e?.code === "store_unavailable") || i >= 4) throw e;
      if (net) await Promise.race([online(), new Promise(r => setTimeout(r, 60e3))]);
      await new Promise(r => setTimeout(r, [2, 4, 8, 15][i] * 1000));
    }
  }
}
const linkL = {a: [], s: []};
const isDrive = u => /^https:\/\/(drive|docs)\.google\.com\/\S+$/.test(u);
const linksOf = px => [...linkL[px]];
function drawLinks2(px) {
  const box = $(px + "-link-list"); box.replaceChildren();
  linkL[px].forEach((u, i) => { const r = el("div", "fb"), t = el("span", "tx", u); t.style.fontSize = "13px";
    const x = el("button"); x.innerHTML = ICON("x"); x.setAttribute("aria-label", "드라이브 링크 삭제"); x.onclick = () => { linkL[px].splice(i, 1); drawLinks2(px); };
    r.append(el("span", "tc", String(i + 1)), t, x); box.append(r); });
}
for (const px of ["a", "s"]) {
  const add = () => { const inp = $(px + "-link-in"), u = inp.value.trim();
    if (!isDrive(u)) return toast("구글 드라이브 링크만 넣을 수 있습니다");
    if (linkL[px].includes(u)) return toast("이미 있는 드라이브 링크입니다");
    linkL[px].push(u); inp.value = ""; drawLinks2(px); };
  $(px + "-link-add").onclick = add;
  $(px + "-link-in").addEventListener("keydown", e => { if (e.key === "Enter") { e.preventDefault(); add(); } });
}
const toB64 = blob => new Promise((res, rej) => { const r = new FileReader(); r.onload = () => res(String(r.result).split(",")[1]); r.onerror = () => rej(r.error); r.readAsDataURL(blob); });

async function pool(items, n, fn) {
  let next = 0; const run = async () => { while (next < items.length) { const i = next++; try { await fn(items[i], i); } catch (e) { next = items.length; throw e; } } };
  await Promise.all(Array.from({length: Math.min(n, items.length)}, run));
}
const UP_N = () => P.name === "web" ? 4 : 1;
async function uploadPieces(file, kind, prog, save, prev) {
  const out = [...(prev?.pieces || [])]; let off = out.reduce((a, x) => a + x.size, 0), enc = prev?.enc || "raw";
  const RAW = P.name === "web" ? 32 * MiB : 19 * MiB;
  if (!out.length && file.size <= (P.name === "web" ? RAW : 20 * MiB - 4096)) {
    const r = await put(file, {type: typeOf(file), kind, progress: f => prog(f)}); prog(1);
    return [{id: r.id, enc: "raw", size: file.size}];
  }
  while (off < file.size) {
    const part = file.slice(off, off + (enc === "raw" ? RAW : 14 * MiB));
    try {
      const r = enc === "raw"
        ? await put(new Blob([part], {type: "video/mp4"}), {type: "video/mp4", kind, progress: f => prog((off + part.size * f) / file.size)})
        : await put(new Blob([await toB64(part)], {type: "text/plain"}), {type: "text/plain", kind});
      out.push({id: r.id, enc, size: part.size}); off += part.size; prog(off / file.size);
      if (save) await save(out, enc);
    } catch (e) {
      if (enc === "raw" && ["unsupported_type", "invalid_request"].includes(e && e.code)) { enc = "b64"; continue; }
      throw e;
    }
  }
  return out;
}
$("n-go").onclick = async () => {
  if (!db) return toast("저장소에 연결되지 않았습니다");
  if (blockNew()) return;
  const title = $("n-title").value.trim() || "새 편집";
  const base = {title, range: [$("n-from").value.trim(), $("n-to").value.trim()], preset: bpVal($("n-preset").value, nG, nChs()), prompt: $("n-prompt").value.trim()};
  const pid = uid(); let source;
  const upf = f => ({name: f.name, size: f.size, type: typeOf(f), kind: kindOf(f), pieces: [], enc: "raw"});
  const up = {src: null, media: [...$("n-media").files].map(upf), ...(hlSrc ? {hl: true} : {})};
  const saveUp = () => db.doc("projects/" + pid).update({up: structuredClone(up), updatedAt: Date.now()}).catch(() => {});
  upLive.add(pid);
  $("n-go").disabled = true;
  try {
    if (hlSrc) source = {...hlSrc.source, ...(PLAN === "pro" && hlSrc.members?.length ? {collab: hlSrc.members.map(m => ({...m}))} : {})};
    else if (srcMode === "url") {
      const u = $("n-url").value.trim(); if (!isDrive(u)) throw {message: "구글 드라이브 링크만 넣을 수 있습니다"};
      source = {kind: "url", url: u};
    } else {
      const f = $("n-file").files[0]; if (!f) throw {message: "영상을 골라 주세요"};
      if (!assets) throw {message: "이 화면에서는 파일을 올릴 수 없습니다. 드라이브 링크로 보내 주세요"};
      $("up").hidden = false; $("up-txt").textContent = "올리는 중";
      up.src = {...upf(f), type: f.type};
      await db.doc("projects/" + pid).set({...base, up: structuredClone(up), status: "uploading", statusText: "원본 올리는 중", createdAt: Date.now(), updatedAt: Date.now()});
      const pieces = await uploadPieces(f, "src", r => { $("up-bar").style.width = (r * 100).toFixed(0) + "%"; $("up-txt").textContent = `올리는 중 ${(r * 100).toFixed(0)}% · ${(f.size * r / MiB).toFixed(1)} / ${(f.size / MiB).toFixed(1)} MB`; },
        (ps, enc) => { up.src.pieces = ps; up.src.enc = enc; return saveUp(); });
      up.src.pieces = pieces; up.src.done = true; await saveUp();
      source = {kind: "upload", name: f.name, size: f.size, type: f.type, pieces};
    }
    const mf = [...$("n-media").files], media = [];
    if (mf.length) {
      if (!assets) throw {message: "이 화면에서는 파일을 올릴 수 없습니다"};
      if (srcMode === "url" || hlSrc) await db.doc("projects/" + pid).set({...base, source, up: structuredClone(up), status: "uploading", statusText: "소스 파일 올리는 중", createdAt: Date.now(), updatedAt: Date.now()});
      $("up").hidden = false; const total = mf.reduce((a, x) => a + x.size, 0); let before = 0;
      for (const [i, m] of mf.entries()) {
        const pieces = await uploadPieces(m, "src", r => { const d = before + m.size * r; $("up-bar").style.width = (d / total * 100).toFixed(0) + "%";
          $("up-txt").textContent = `소스 파일 ${i + 1}/${mf.length} 올리는 중 ${(d / total * 100).toFixed(0)}%`; },
          (ps, enc) => { up.media[i].pieces = ps; up.media[i].enc = enc; return saveUp(); });
        media.push({name: m.name, size: m.size, type: typeOf(m), kind: kindOf(m), pieces}); before += m.size;
        Object.assign(up.media[i], {pieces, done: true});
        await db.doc("projects/" + pid).update({media, up: structuredClone(up), statusText: `소스 파일 ${i + 1}/${mf.length} 올림`, updatedAt: Date.now()});
      }
    }
    const fromHl = !!hlSrc; if (fromHl) base.range = ["", ""];
    await db.doc("projects/" + pid).set({...base, source, ...(media.length ? {media} : {}), status: "queued", statusText: fromHl ? "첫 편집 대기 · 하이라이트 구간 받는 중" : "첫 편집 대기", createdAt: Date.now(), updatedAt: Date.now()});
    hlSrc = null; paintHlSrc();
    nG = {}; paintNBp(); $("up").hidden = true; $("n-file").value = ""; $("n-media").value = ""; $("n-media-list").replaceChildren(); $("n-file-info").textContent = ""; $("n-title").value = $("n-prompt").value = $("n-url").value = "";
    location.hash = "p-" + pid;
    const rid = uid(); await db.doc("requests/" + rid).set({pid, kind: "new", state: "pending", createdAt: Date.now()});
    await wake(rid, "new");
  } catch (e) {
    toast(errText(e)); $("up-txt").textContent = "멈춤: " + errText(e);
    try { if ((srcMode === "file" && !hlSrc) || $("n-media").files.length) { await db.doc("projects/" + pid).update({status: "error", statusText: "업로드 멈춤 · 이어 올리기로 계속", updatedAt: Date.now()});
      toast(errText(e) + " · 프로젝트에서 이어 올리기를 누르세요"); $("up").hidden = true; location.hash = "p-" + pid; } } catch {}
  } finally { $("n-go").disabled = false; upLive.delete(pid); render(); }
};
$("p-resume-b").onclick = () => { $("p-resume-f").value = ""; $("p-resume-f").click(); };
$("p-resume-f").onchange = async () => {
  const p = projects.find(x => x.id === cur), files = [...$("p-resume-f").files]; if (!p?.up || !files.length) return;
  const up = structuredClone(p.up), need = [up.src, ...up.media].filter(x => x && !x.done);
  const pick = x => files.find(f => f.name === x.name && f.size === x.size);
  const miss = need.filter(x => !pick(x)); if (miss.length) return toast("같은 파일을 골라 주세요: " + miss.map(x => x.name).join(", "));
  const total = need.reduce((a, x) => a + x.size, 0) || 1; let before = 0;
  const saveUp = t => db.doc("projects/" + p.id).update({up: structuredClone(up), status: "uploading", statusText: t, updatedAt: Date.now()});
  upLive.add(p.id); render();
  try {
    for (const x of need) {
      const t = r => `이어 올리는 중 ${((before + x.size * r) / total * 100).toFixed(0)}%`;
      x.pieces = await uploadPieces(pick(x), "src", () => {}, (ps, enc) => { x.pieces = ps; x.enc = enc; return saveUp(t(ps.reduce((a, q) => a + q.size, 0) / x.size)); }, x);
      x.done = true; before += x.size; await saveUp(t(0));
    }
    const {id, up: _u, media: _m, ...d} = p, media = up.media.map(({name, size, type, kind, pieces}) => ({name, size, type, kind, pieces}));
    const source = up.src ? {kind: "upload", name: up.src.name, size: up.src.size, type: up.src.type, pieces: up.src.pieces} : p.source;
    if (up.hl) d.range = ["", ""];
    await db.doc("projects/" + p.id).set({...d, source, ...(media.length ? {media} : {}), status: "queued", statusText: up.hl ? "첫 편집 대기 · 하이라이트 구간 받는 중" : "첫 편집 대기", updatedAt: Date.now()});
    const rid = uid(); await db.doc("requests/" + rid).set({pid: p.id, kind: "new", state: "pending", createdAt: Date.now()});
    await wake(rid, "new");
  } catch (e) {
    toast(errText(e) + " · 이어 올리기를 다시 누르세요");
    db.doc("projects/" + p.id).update({status: "error", statusText: "업로드 멈춤 · 이어 올리기로 계속", updatedAt: Date.now()}).catch(() => {});
  } finally { upLive.delete(p.id); render(); }
};

function srcIds(d) {
  const ids = [d.proxyAsset, ...(d.renderSrc || []), ...(d.workPack?.ids || []), ...(d.workPack?.big || []).flatMap(b => b.ids || [])];
  for (const p of d.source?.pieces || []) ids.push(p.id);
  for (const m of d.media || []) for (const p of m.pieces || []) ids.push(p.id);
  for (const m of [d.up?.src, ...(d.up?.media || [])]) for (const p of m?.pieces || []) ids.push(p.id);
  return [...new Set(ids.filter(Boolean))];
}
$("p-done").onclick = async () => {
  const p = projects.find(x => x.id === cur); if (!p || p.closed || !db) return;
  const ids = srcIds(p);
  const ok = await sheet({title: "프로젝트 완료", text: `'${p.title || "제목 없음"}'을(를) 완료합니다.`, ok: "완료", items: [
    `분석에 쓰인 영상 ${ids.length}개(원본, 소스 파일, 수정본)를 지웁니다. 되돌릴 수 없습니다.`,
    "완료한 뒤에는 렌더, AI 재편집, 피드백을 할 수 없습니다.",
    "렌더본을 아직 저장하지 않았다면 닫기를 누르고 먼저 렌더해서 저장하세요.",
    "미리보기와 렌더본 다운로드는 그대로 남습니다.",
    "완료해야 다음 프로젝트를 시작할 수 있습니다."]});
  if (!ok) return;
  const btn = $("p-done"), say = busyBtn(btn, () => cur === p.id); let failed = 0;
  try {
    let n = 0; say(`지우는 중 0/${ids.length}`);
    if (assets) for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(async id => {
      try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") failed++; }
      say(`지우는 중 ${++n}/${ids.length}`); }));
    const src = p.source ? {...p.source} : null; if (src) delete src.pieces;
    await db.doc("projects/" + p.id).update({closed: true, closedAt: Date.now(), source: src, media: null, renderSrc: null, proxyAsset: null, workPack: null,
      statusText: "완료 · 분석 영상 삭제됨", updatedAt: Date.now()});
    toast(failed ? `완료했습니다 (영상 ${failed}개는 못 지움)` : "완료했습니다");
    say(null); const q = projects.find(x => x.id === cur); if (q) { btn.textContent = q.closed || q.id === p.id ? "완료됨" : "완료"; btn.disabled = q.closed || q.id === p.id; }
  } catch (e) { toast("완료하지 못했습니다: " + (e.code || e.message)); say(null); }
};
function assetIds(d) {
  const ids = [d.previewAsset, d.posterAsset, d.finalAsset, d.up4k?.asset, d.up4k?.old, d.proxyAsset, ...(d.renderSrc || []), ...(d.workPack?.ids || []),
    d.look?.frame, d.look?.frameHi, d.look?.font, d.look?.chat?.icon?.asset, ...Object.values(d.look?.fonts || {}).map(f => f.asset), ...(d.look?.images || []).map(o => o.asset), ...Object.values(d.look?.chatLooks || {}).flatMap(c => [c.icon?.asset, c.bg?.asset])];
  for (const p of d.source?.pieces || []) ids.push(p.id);
  for (const b of d.workPack?.big || []) ids.push(...(b.ids || []));
  for (const m of d.media || []) for (const p of m.pieces || []) ids.push(p.id);
  for (const m of [d.up?.src, ...(d.up?.media || [])]) for (const p of m?.pieces || []) ids.push(p.id);
  for (const r of d.refs || []) for (const p of r.pieces || []) ids.push(p.id);
  for (const f of d.fonts || []) ids.push(f.id);
  for (const it of d.items || []) ids.push(it.pv);
  for (const f of Object.values(d.files || {})) for (const p of f.pieces || []) ids.push(p.id);
  return [...new Set(ids.filter(Boolean))];
}
const usePct = f => `${f > 0 && f < 0.001 ? "<0.1" : (100 * f).toFixed(f < 0.1 ? 1 : 0)}%`;
const fmtB = b => b >= 1024 ** 3 ? (b / 1024 ** 3).toFixed(2) + " GB" : b >= 1024 ** 2 ? (b / 1024 ** 2).toFixed(b < 10 * 1024 ** 2 ? 1 : 0) + " MB" : Math.max(1, Math.round(b / 1024)) + " KB";
function useRoles() {
  let cp = null; const m = new Map(), add = (id, g, role) => { if (id && !m.has(id)) m.set(id, {g, role, pid: cp}); };
  const pcs = (x, g, role) => { for (const p of x?.pieces || []) add(p.id, g, role + (x.name ? " · " + x.name : "")); };
  for (const d of projects) { cp = d.id; const g = "프로젝트 · " + (d.title || "제목 없음") + (d.closed ? " (완료)" : "");
    add(d.finalAsset, g, "렌더본"); add(d.up4k?.asset, g, "4K 영상"); add(d.up4k?.old, g, "이전 4K 영상"); add(d.previewAsset, g, "미리보기");
    add(d.posterAsset, g, "포스터"); add(d.proxyAsset, g, "분석용 사본"); for (const id of d.renderSrc || []) add(id, g, "렌더 소스");
    for (const id of [...(d.workPack?.ids || []), ...(d.workPack?.big || []).flatMap(b => b.ids || [])]) add(id, g, "작업 파일"); pcs(d.source, g, "원본");
    for (const x of d.media || []) pcs(x, g, "소스 파일"); for (const x of [d.up?.src, ...(d.up?.media || [])]) pcs(x, g, "올리는 중");
    for (const r of d.refs || []) pcs(r, g, "참고 영상"); for (const f of d.fonts || []) add(f.id, g, "폰트" + (f.name ? " · " + f.name : "")); }
  cp = null;
  for (const d of presets) { const g = "프리셋 · " + (d.name || "이름 없음");
    for (const r of d.refs || []) pcs(r, g, "참고 영상"); for (const f of d.fonts || []) add(f.id, g, "폰트" + (f.name ? " · " + f.name : "")); }
  for (const d of highlights) { const g = "하이라이트 · " + (d.title || d.name || "이름 없음");
    for (const it of d.items || []) add(it.pv, g, "구간 미리보기"); for (const [k, f] of Object.entries(d.files || {})) pcs({...f, name: f.name || k}, g, "추출 영상"); }
  return m;
}
const USE_CATS = [["src", "원본·소스", "#9b5de5"], ["out", "렌더본", "#f0628f"], ["k4", "4K 영상", "#2ec4d6"], ["pv", "미리보기", "#e0a84f"],
  ["work", "작업 파일", "#4caf50"], ["pre", "프리셋·참고", "#a0c823"], ["hl", "하이라이트 추출", "#4c8df6"], ["etc", "기타", "#8c90a8"]];
const ROLE_CAT = {원본: "src", "소스 파일": "src", "올리는 중": "src", "렌더 소스": "src", 렌더본: "out", "4K 영상": "k4", "이전 4K 영상": "k4",
  미리보기: "pv", 포스터: "pv", "구간 미리보기": "pv", "분석용 사본": "work", "작업 파일": "work", "참고 영상": "pre", 폰트: "pre", "추출 영상": "hl"};
const KIND_KO = {src: "올린 원본·소스", ref: "참고 영상", pv: "미리보기", dl: "받은 영상", out: "렌더 결과", mdl: "모델", etc: "기타"};
let useSeq = 0;
function useDonut(cats, Q) {
  const NS = "http://www.w3.org/2000/svg", svg = document.createElementNS(NS, "svg"), R = 15.9155, C = 2 * Math.PI * R;
  svg.setAttribute("viewBox", "0 0 42 42"); svg.setAttribute("class", "usepie"); svg.setAttribute("role", "img");
  const ring = (color, len, off) => { const c = document.createElementNS(NS, "circle");
    for (const [k, v] of Object.entries({cx: 21, cy: 21, r: R, fill: "none", stroke: color, "stroke-width": 6, "stroke-dasharray": `${len} ${C - len}`, "stroke-dashoffset": C / 4 - off})) c.setAttribute(k, v);
    svg.append(c); };
  ring("var(--panel-2)", C, 0);
  let at = 0; const gap = cats.length > 1 ? 0.25 : 0;
  for (const c of cats) { const len = C * Math.min(1, c.size / Q); if (len > gap) ring(c.color, len - gap, at); at += len; }
  svg.setAttribute("aria-label", cats.map(c => `${c.name} ${usePct(c.size / Q)}`).join(", "));
  return svg;
}
async function renderUse() {
  const seq = ++useSeq, list = $("use-list"), head = $("use-head"); head.replaceChildren();
  if (!P.plan || !P.user) { head.append(el("p", "small", tx("noAcct"))); list.replaceChildren(); return; }
  head.append(el("p", "small", "불러오는 중")); list.replaceChildren();
  let r; try { r = await Promise.race([P.plan(true), new Promise((_, no) => setTimeout(() => no(new Error("시간 초과")), 40000))]); } catch (e) { if (seq === useSeq) head.replaceChildren(el("p", "small", "불러오지 못했습니다: " + errText(e))); return; }
  if (seq !== useSeq) return;
  applyPlan(r);
  const Q = LIM.bytes || 1, roles = useRoles(), cats = new Map(USE_CATS.map(([k, name, color]) => [k, {k, name, color, size: 0, rows: new Map()}]));
  const DOC_CAT = {projects: ["work", "프로젝트 작업 파일"], presets: ["pre", "프리셋 파일"], highlights: ["hl", "하이라이트 파일"], requests: ["work", "요청 작업 파일"], config: ["etc", "모델·설정 파일"]};
  for (const f of r.files || []) { const kind = f.key.split("/")[0], ro = roles.get(f.key), col = String(f.doc || "").split("/")[0];
    const base = ro ? ro.role.split(" · ")[0] : null, dc = !ro && (f.doc ? DOC_CAT[col] || ["etc", KIND_KO[kind] || "기타"] : ["etc", "연결 안 된 파일 · 하루 뒤 자동 삭제"]);
    const cat = cats.get(ro ? ROLE_CAT[base] || "work" : dc[0]), label = ro ? `${ro.g} · ${ro.role}` : dc[1];
    cat.size += f.size; const row = cat.rows.get(label) || {label, size: 0, n: 0, ids: [], base, pid: ro?.pid}; cat.rows.set(label, row); row.size += f.size; row.n++; row.ids.push(f.key); }
  const used = cats.size ? [...cats.values()].filter(c => c.size > 0) : [];
  const top = el("div", "usetop"), big = el("p", "usebig"); big.append(el("b", null, usePct(r.used / Q)), el("span", null, " 사용 중"));
  top.append(big, el("p", "usetot", `${fmtB(r.used)} / ${Math.round(Q / 1024 ** 3)} GB`));
  const pie = el("div", "usepiebox"), mid = el("div", "usemid"); mid.append(el("b", null, fmtB(Math.max(0, Q - r.used))), el("span", null, "남음"));
  pie.append(useDonut(used, Q), mid);
  const sw = el("button", "ghost usesweep", "저장소 정리");
  sw.onclick = async () => { sw.disabled = true; sw.textContent = "정리 중";
    try { const x = await sweepAssets(true); const n = x?.orphans || 0;
      toast((n ? `연결 안 된 파일 ${n}개 지움${x.freed ? " · " + fmtB(x.freed) : ""}` : "지울 파일이 없습니다") + (x?.kept ? ` · 진행 중인 작업 파일 ${x.kept}개는 남겨 둠` : "")); }
    catch (e) { toast("정리하지 못했습니다: " + errText(e)); }
    renderUse(); };
  head.replaceChildren(top, pie, sw);
  if (!used.length) { list.append(el("p", "small", "저장된 파일이 없습니다")); return; }
  list.append(...used.sort((a, b) => b.size - a.size).map(c => {
    const box = el("details", "usecat"), sm = el("summary"), dot = el("i", "usedot"); dot.style.background = c.color;
    sm.append(dot, el("b", null, c.name), el("span", null, `${fmtB(c.size)} · ${usePct(c.size / Q)}`), el("em", "chgo", "›"));
    const ul = el("ul"); ul.append(...[...c.rows.values()].sort((a, b) => b.size - a.size).map(x => { const li = el("li");
      li.append(el("span", null, x.label + (x.n > 1 ? ` (조각 ${x.n}개)` : "")), el("span", "usesz", fmtB(x.size)));
      if (x.pid && x.base in OUT_ROLES) { const acts = el("div", "useacts"), keep = el("button", "useico"), del = el("button", "useico usedel");
        keep.innerHTML = ICON("dl"); del.innerHTML = ICON("trash"); keep.setAttribute("aria-label", "휴대폰에 보관"); del.setAttribute("aria-label", "저장소에서 삭제"); keep.title = "보관"; del.title = "삭제";
        keep.onclick = () => saveOut(x); del.onclick = () => delOut(x, del); acts.append(keep, del); li.classList.add("useout"); li.append(acts); }
      return li; }));
    box.append(sm, ul); return box; }));
}
const OUT_ROLES = {렌더본: "", 미리보기: "_preview", "4K 영상": "_4k", "이전 4K 영상": "_4k_old"};
function saveOut(x) {
  const p = projects.find(d => d.id === x.pid); if (!p) return toast("프로젝트를 찾지 못했습니다");
  saveAsset({id: x.ids[0], name: (p.title || "render") + OUT_ROLES[x.base] + ".mp4"});
}
async function delOut(x, btn) {
  const p = projects.find(d => d.id === x.pid); if (!p) return toast("프로젝트를 찾지 못했습니다");
  if (!assets) return toast("이 화면에서는 지울 수 없습니다");
  const u = p.up4k, busy = u && ["queued", "working"].includes(u.state);
  if (x.base === "렌더본" && (rendering && cur === p.id || busy && u.from === p.finalAsset)) return toast("이 렌더본으로 작업 중입니다 · 끝난 뒤 지워 주세요");
  if (x.base === "미리보기" && rendering && cur === p.id) return toast("렌더 중입니다 · 끝난 뒤 지워 주세요");
  const what = x.base === "이전 4K 영상" ? "4K 영상" : x.base;
  const ok = await sheet({title: `${what} 삭제`, text: `'${p.title || "제목 없음"}'의 ${what}을 저장소에서 지웁니다 (${fmtB(x.size)}). 휴대폰에 보관했는지 먼저 확인해 주세요. 되돌릴 수 없습니다.` + (x.base === "렌더본" ? " 렌더본이 없으면 4K를 새로 만들 수 없습니다." : x.base === "미리보기" ? " 앱에서 영상을 틀거나 피드백을 그릴 수 없게 됩니다." : ""), ok: "삭제"});
  if (!ok) return;
  btn.disabled = true; btn.classList.add("busy");
  try {
    for (const id of x.ids) try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") throw e; }
    const up = x.base === "4K 영상" ? {up4k: u?.old ? {old: u.old} : null} : x.base === "이전 4K 영상" ? {"up4k.old": null} : {};
    for (const k of ["finalAsset", "previewAsset"]) if (x.ids.includes(p[k])) up[k] = null;
    await db.doc("projects/" + p.id).update({...up, updatedAt: Date.now()});
    toast(`${what}을 지웠습니다 · ${fmtB(x.size)}`);
  } catch (e) { toast("지우지 못했습니다: " + errText(e)); }
  renderUse();
}
async function removeItem(col, d, label, btn, back = "home") {
  const name = d.title || d.name || "이름 없음", ids = assetIds(d);
  const ok = await sheet({title: `${label} 삭제`, text: `'${name}'을(를) 지우고, 올린 파일 ${ids.length}개도 함께 지웁니다. 되돌릴 수 없습니다.`, ok: "삭제"});
  if (!ok) return;
  const now = {projects: () => cur, presets: () => curPre, highlights: () => curHl}[col] || (() => null);
  const say = busyBtn(btn, () => now() === d.id); let failed = 0;
  try {
    let n = 0; say(`지우는 중 0/${ids.length}`);
    if (assets) for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(async id => {
      try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") failed++; }
      say(`지우는 중 ${++n}/${ids.length}`); }));
    await db.doc(col + "/" + d.id).delete();
    location.hash = back;
    toast(failed ? `삭제했습니다 (파일 ${failed}개는 못 지움)` : "삭제했습니다");
  } catch (e) { toast("삭제하지 못했습니다: " + (e.code || e.message)); }
  finally { say(null); }
}
function busyBtn(btn, mine) {
  const html = btn.innerHTML, dis = btn.disabled;
  return t => { if (t != null && mine()) { if (btn.firstElementChild) btn.title = t; else btn.textContent = t; btn.classList.add("busy"); btn.disabled = true; return; }
    btn.innerHTML = html; btn.title = ""; btn.classList.remove("busy"); btn.disabled = t == null ? false : dis; };
}
async function rename(col, d, field, label) {
  const old = d[field] || "", v = await sheet({title: `${label} 이름 바꾸기`, input: old, ok: "저장"});
  if (v == null) return; const name = v.trim();
  if (!name) return toast("이름을 비워 둘 수 없습니다");
  if (name === old) return;
  try { await db.doc(col + "/" + d.id).update({[field]: name, updatedAt: Date.now()}); toast("이름을 바꿨습니다"); }
  catch (e) { toast("바꾸지 못했습니다: " + (e.code || e.message)); }
}
$("p-ren").onclick = () => { const p = projects.find(x => x.id === cur); if (p && db) rename("projects", p, "title", "프로젝트"); };
$("s-ren").onclick = () => { const s = presets.find(x => x.id === curPre); if (s && db) rename("presets", s, "name", "프리셋"); };
$("p-del").onclick = () => { const p = projects.find(x => x.id === cur); if (p) removeItem("projects", p, "프로젝트", $("p-del"), "edit"); };
const CRC = (() => { const t = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; t[n] = c >>> 0; } return t; })();
const crc32 = b => { let c = 0xFFFFFFFF; for (let i = 0; i < b.length; i++) c = CRC[(c ^ b[i]) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; };
function zipMake(files) {
  const enc = new TextEncoder(), parts = [], dir = []; let off = 0;
  for (const f of files) {
    const name = enc.encode(f.name), data = f.data, crc = crc32(data), h = new DataView(new ArrayBuffer(30));
    h.setUint32(0, 0x04034b50, true); h.setUint16(4, 20, true); h.setUint16(6, 0x800, true); h.setUint32(14, crc, true);
    h.setUint32(18, data.length, true); h.setUint32(22, data.length, true); h.setUint16(26, name.length, true);
    parts.push(h, name, data);
    const c = new DataView(new ArrayBuffer(46));
    c.setUint32(0, 0x02014b50, true); c.setUint16(4, 20, true); c.setUint16(6, 20, true); c.setUint16(8, 0x800, true); c.setUint32(16, crc, true);
    c.setUint32(20, data.length, true); c.setUint32(24, data.length, true); c.setUint16(28, name.length, true); c.setUint32(42, off, true);
    dir.push(c, name); off += 30 + name.length + data.length;
  }
  const size = dir.reduce((a, x) => a + x.byteLength, 0), e = new DataView(new ArrayBuffer(22));
  e.setUint32(0, 0x06054b50, true); e.setUint16(8, files.length, true); e.setUint16(10, files.length, true); e.setUint32(12, size, true); e.setUint32(16, off, true);
  return new Blob([...parts, ...dir, e], {type: "application/zip"});
}
async function zipRead(blob) {
  const b = new Uint8Array(await blob.arrayBuffer()), v = new DataView(b.buffer), dec = new TextDecoder(), out = {};
  let e = b.length - 22; while (e >= 0 && v.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw new Error("not_zip");
  let p = v.getUint32(e + 16, true);
  for (let n = v.getUint16(e + 10, true); n > 0; n--) {
    if (v.getUint32(p, true) !== 0x02014b50) throw new Error("not_zip");
    const m = v.getUint16(p + 10, true), cs = v.getUint32(p + 20, true), nl = v.getUint16(p + 28, true), xl = v.getUint16(p + 30, true), cl = v.getUint16(p + 32, true), lo = v.getUint32(p + 42, true);
    const name = dec.decode(b.subarray(p + 46, p + 46 + nl)); p += 46 + nl + xl + cl;
    const ds = lo + 30 + v.getUint16(lo + 26, true) + v.getUint16(lo + 28, true), raw = b.subarray(ds, ds + cs);
    if (name.endsWith("/")) continue;
    out[name] = m === 0 ? raw : m === 8 ? new Uint8Array(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream("deflate-raw"))).arrayBuffer()) : null;
  }
  return out;
}
const safeName = t => String(t || "preset").replace(/[\\/:*?"<>|\s]+/g, "_").slice(0, 60) || "preset";
const extOf = (n, d) => (/\.([A-Za-z0-9]{1,6})$/.exec(n || "") || [0, d])[1];
$("s-share").onclick = async () => {
  const s = presets.find(x => x.id === curPre); if (!s) return;
  if (!s.presetPack?.id) return toast("이 프리셋은 내보낼 파일이 아직 없습니다. 재분석을 한 번 하면 내보낼 수 있습니다");
  const btn = $("s-share"); btn.disabled = true; btn.classList.add("busy");
  try {
    const get = async (id, label) => { let last;
      for (let i = 0; i < 3; i++) {
        try { const r = await fetch(blob(id), {cache: "no-store"}); if (!r.ok) throw new Error("http_" + r.status); return new Uint8Array(await r.arrayBuffer()); }
        catch (e) { last = e; if (String(e.message).startsWith("http_4")) break; await new Promise(ok => setTimeout(ok, 1500 * (i + 1))); }
      }
      throw Object.assign(new Error(`${label}: ${last?.message || "받지 못함"}`), {part: label}); };
    const opt = async (id, label) => { try { return await get(id, label); } catch { skipped.push(label); return null; } };
    const files = [], skipped = [], man = {kind: "kirinuki-preset", v: 1, name: s.name || "프리셋", summary: s.summary || "", presetId: s.presetId, foundFonts: s.foundFonts || [], pack: "preset.tar.gz", fonts: [], presetFiles: []};
    files.push({name: "preset.tar.gz", data: await get(s.presetPack.id, "프리셋 본체")});
    if (s.previewAsset) { const d = await opt(s.previewAsset, "미리보기 그림"); if (d) { man.preview = "preview.png"; files.push({name: man.preview, data: d}); } }
    for (const [i, f] of (s.fonts || []).filter(f => f.id).entries()) { const d = await opt(f.id, `폰트 ${f.name || i + 1}`); if (!d) continue; const n = `fonts/${i + 1}.${extOf(f.name, "ttf")}`; man.fonts.push({name: f.name, size: f.size || 0, file: n}); files.push({name: n, data: d}); }
    for (const [i, f] of (s.presetFiles || []).filter(f => f.id).entries()) { const d = await opt(f.id, `파일 ${f.name || i + 1}`); if (!d) continue; const n = `files/${i + 1}.${extOf(f.name, "bin")}`; man.presetFiles.push({name: f.name, ...(f.note ? {note: f.note} : {}), file: n}); files.push({name: n, data: d}); }
    files.unshift({name: "preset.json", data: new TextEncoder().encode(JSON.stringify(man, null, 2))});
    await P.save(safeName(s.name) + ".zip", zipMake(files));
    toast(skipped.length ? `프리셋 파일을 저장했습니다 · 받지 못해 뺀 것: ${skipped.join(", ")}` : "프리셋 파일을 저장했습니다");
  } catch (e) { toast(e?.code === "declined" ? "취소했습니다" : "내보내지 못했습니다: " + (e.code || e.message)); }
  finally { btn.disabled = false; btn.classList.remove("busy"); }
};
async function dropShares() {
  if (!P.shares) return;
  for (const s of presets.filter(x => x.share)) { if (dropShares.done?.has(s.id)) continue; (dropShares.done ||= new Set()).add(s.id); P.shares.stop(s.id).catch(() => {}); }
}
let piData = null;
function piReset() { piData = null; $("pi-card").hidden = true; $("pi-msg").textContent = ""; $("pi-go").disabled = true; }
$("pi-b").onclick = () => { $("pi-in").value = ""; piReset(); infoModal("pi", true); };
$("pi-x").onclick = () => { infoModal("pi", false); $("pi-b").focus(); };
$("pi").addEventListener("click", e => { if (e.target === e.currentTarget) infoModal("pi", false); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("pi").hidden) infoModal("pi", false); });
$("pi-in").addEventListener("change", async () => {
  piReset(); const f = $("pi-in").files[0]; if (!f) return;
  $("pi-msg").textContent = "파일을 읽는 중";
  try {
    const z = await zipRead(f), man = JSON.parse(new TextDecoder().decode(z["preset.json"] || new Uint8Array()) || "{}");
    if (man.kind !== "kirinuki-preset" || !man.presetId || !z[man.pack]) throw new Error("bad");
    piData = {man, z};
    const img = $("pi-img"); img.hidden = !(man.preview && z[man.preview]);
    if (!img.hidden) img.src = URL.createObjectURL(new Blob([z[man.preview]], {type: "image/png"}));
    $("pi-name").textContent = man.name || "프리셋"; $("pi-sum").textContent = man.summary || "";
    $("pi-card").hidden = false; $("pi-msg").textContent = ""; $("pi-go").disabled = false;
  } catch { $("pi-msg").textContent = "키리누키 프리셋 파일이 아닙니다"; }
});
$("pi-go").onclick = async () => {
  if (!piData || !db || !assets) return; const {man, z} = piData, go = $("pi-go"); go.disabled = true;
  const up = async (n, type, kind) => (await assets.upload(new Blob([z[n]], {type}), upOpts({type, kind}))).id;
  const made = [];
  try {
    $("pi-msg").textContent = "올리는 중";
    const pack = await up(man.pack, "application/gzip", "etc"); made.push(pack);
    const prev = man.preview && z[man.preview] ? await up(man.preview, "image/png", "pv") : null; if (prev) made.push(prev);
    const fonts = []; for (const f of man.fonts || []) if (z[f.file]) { const id = await up(f.file, "font/" + extOf(f.name, "ttf"), "ref"); made.push(id); fonts.push({name: f.name, size: f.size || z[f.file].length, id}); }
    const pf = []; for (const f of man.presetFiles || []) if (z[f.file]) { const id = await up(f.file, "application/octet-stream", "dl"); made.push(id); pf.push({name: f.name, ...(f.note ? {note: f.note} : {}), id}); }
    const sid = uid(), now = Date.now();
    await db.doc("presets/" + sid).set({name: man.name || "프리셋", summary: man.summary || "", presetId: man.presetId, foundFonts: man.foundFonts || [],
      presetPack: {id: pack, size: z[man.pack].length, at: now}, ...(prev ? {previewAsset: prev} : {}), fonts, presetFiles: pf,
      prompt: "", refs: [], status: "done", statusText: "불러온 프리셋", imported: true, createdAt: now, updatedAt: now});
    infoModal("pi", false); location.hash = "s-" + sid; toast("프리셋을 불러왔습니다");
  } catch (e) {
    for (const id of made) assets.delete(id).catch(() => {});
    $("pi-msg").textContent = "불러오지 못했습니다: " + (e.code || e.message); go.disabled = false;
  }
};
const refIds = s => [...new Set((s.refs || []).flatMap(r => [r.id, ...(r.pieces || []).map(p => p.id)]).filter(Boolean))];
$("s-done").onclick = async () => {
  const s = presets.find(x => x.id === curPre); if (!s || s.locked || s.status !== "done" || !db) return;
  const ids = refIds(s);
  const ok = await sheet({title: "프리셋 완료", text: `'${s.name || "이름 없음"}'을(를) 완료합니다.`, ok: "완료", items: [
    `분석에 쓰인 참고 영상 ${ids.length}개를 지웁니다. 되돌릴 수 없습니다.`,
    "완료한 뒤에는 재분석과 프로젝트의 프리셋에 저장을 할 수 없고, 완료를 풀 수도 없습니다.",
    "프리셋 설정, 미리보기, 폰트, 내보내기는 그대로 남고 편집에도 계속 쓸 수 있습니다."]});
  if (!ok) return;
  const cur2 = presets.find(x => x.id === s.id);
  if (!cur2 || cur2.locked || cur2.status !== "done") return toast("지금은 완료할 수 없습니다. 분석이 끝난 뒤 다시 눌러 주세요");
  ids.splice(0, ids.length, ...refIds(cur2));
  const btn = $("s-done"), say = busyBtn(btn, () => curPre === s.id); let failed = 0;
  try {
    let n = 0; say(`지우는 중 0/${ids.length}`);
    if (assets) for (let i = 0; i < ids.length; i += 6) await Promise.all(ids.slice(i, i + 6).map(async id => {
      try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") failed++; }
      say(`지우는 중 ${++n}/${ids.length}`); }));
    await db.doc("presets/" + s.id).update({locked: true, lockedAt: Date.now(), statusText: "완료 · 참고 영상 삭제됨", updatedAt: Date.now(),
      refs: (cur2.refs || []).map(({pieces, id, ...r}) => ({...r, gone: true}))});
    toast(failed ? `완료했습니다 (영상 ${failed}개는 못 지움)` : "완료했습니다");
  } catch (e) { toast("완료하지 못했습니다: " + (e.code || e.message)); }
  finally { say(null); renderPre(); }
};
$("s-del").onclick = () => { const s = presets.find(x => x.id === curPre); if (s) removeItem("presets", s, "프리셋", $("s-del"), "presets"); };

const MODEL_FILES = ["model.bin", "model.safetensors", "config.json", "preprocessor_config.json", "tokenizer.json", "vocabulary.json", "vocabulary.txt",
                     "vocab.json", "tokenizer_config.json", "special_tokens_map.json"];
const BIG = ["model.bin", "model.safetensors"];

function typeOf(f) {
  const ext = (f.name.split(".").pop() || "").toLowerCase();
  const font = {otf: "font/otf", ttf: "font/ttf", woff: "font/woff", woff2: "font/woff2"}[ext];
  if (font) return font;
  return f.type && f.type !== "application/octet-stream" ? f.type : "video/mp4";
}
function kindOf(f) {
  const t = f.type || "", ext = (f.name.split(".").pop() || "").toLowerCase();
  if (t.startsWith("image/") || ["png", "jpg", "jpeg", "gif", "webp", "heic", "bmp"].includes(ext)) return "image";
  if (t.startsWith("audio/") || ["mp3", "wav", "m4a", "aac", "ogg", "flac", "opus"].includes(ext)) return "audio";
  return "video";
}
function showFiles(input, box) {
  const l = $(box); l.replaceChildren();
  [...$(input).files].forEach((f, i) => l.append(el("div", "note", `${i + 1}. ${f.name} · ${f.size < MiB ? (f.size / 1024).toFixed(0) + " KB" : (f.size / MiB).toFixed(1) + " MB"}`)));
}
const refSrc = {a: "file", s: "file"};
for (const px of ["a", "s"]) $(px + "-src").onclick = e => { const b = e.target.closest("button"); if (!b) return; refSrc[px] = b.dataset.m;
  $(px + "-src").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  $(px + "-box-file").hidden = refSrc[px] !== "file"; $(px + "-box-link").hidden = refSrc[px] !== "link"; };
$("n-media").onchange = () => showFiles("n-media", "n-media-list");
$("a-files").onchange = () => showFiles("a-files", "a-file-list");
$("a-fonts").onchange = () => showFiles("a-fonts", "a-font-list");
$("a-go").onclick = async () => {
  if (!db || !assets) return toast("저장소에 연결되지 않았습니다");
  const name = $("a-name").value.trim(), fs = refSrc.a === "file" ? [...$("a-files").files] : [], ff = [...$("a-fonts").files], prompt = $("a-prompt").value.trim(), links = refSrc.a === "link" ? linksOf("a") : [];
  if (!name) return toast("프리셋 이름을 적어 주세요");
  if (!fs.length && !links.length) return toast("참고 파일이나 드라이브 링크를 넣어 주세요");
  const sid = anaRetry || uid(), total = [...fs, ...ff].reduce((a, f) => a + f.size, 0); let before = 0; anaRetry = sid;
  const rid = uid(), mb = d => `${(d / MiB).toFixed(0)} / ${(total / MiB).toFixed(0)} MB`, L = upLog(rid, fs.length || ff.length ? `참고 파일 ${fs.length + ff.length}개 올리기 시작 · ${(total / MiB).toFixed(0)} MB` : "드라이브 링크 보내는 중", {kind: "preset", sid, ...(links.length ? {links} : {})});
  $("a-go").disabled = true; $("a-up").hidden = false;
  let lock = null; try { lock = await navigator.wakeLock?.request("screen"); } catch {}
  try {
    await db.doc("presets/" + sid).set({name, prompt, refs: [], status: "uploading", statusText: "참고 영상 올리는 중", createdAt: Date.now(), updatedAt: Date.now()});
    await L.start();
    const slot = [], got = fs.map(() => 0); let nf = 0;
    await pool(fs, UP_N(), async (f, i) => {
      const pieces = await uploadPieces(f, "ref", r => { got[i] = f.size * r; const d = got.reduce((a, b) => a + b, 0); $("a-bar").style.width = (d / total * 100).toFixed(0) + "%";
        $("a-txt").textContent = `${nf}/${fs.length}개 완료 · 전체 ${(d / MiB).toFixed(1)} / ${(total / MiB).toFixed(1)} MB`;
        L.pct(d / total, `참고 영상 올리는 중 ${Math.floor(d / total * 100)}% · ${nf}/${fs.length}개 완료 · ${mb(d)}`); });
      slot[i] = {name: `참고 ${i + 1}.${(f.name.split(".").pop() || "mp4").toLowerCase()}`, size: f.size, type: f.type, pieces}; nf++;
      await db.doc("presets/" + sid).update({refs: slot.filter(Boolean), statusText: `참고 영상 올리는 중 ${nf}/${fs.length}`, updatedAt: Date.now()});
    });
    const refs = slot; before = got.reduce((a, b) => a + b, 0);
    const fonts = [];
    for (const f of ff) {
      const r = await put(f, {type: typeOf(f), kind: "ref"}); before += f.size;
      $("a-bar").style.width = (before / total * 100).toFixed(0) + "%"; $("a-txt").textContent = `${f.name} 올림`;
      fonts.push({name: f.name, size: f.size, id: r.id});
    }
    links.forEach((_, k) => refs.push({name: "드라이브 " + (k + 1), link: true}));
    await db.doc("presets/" + sid).update({refs, fonts, status: "queued", statusText: links.length ? "드라이브 받기 · 분석 대기" : "분석 대기", updatedAt: Date.now()});
    $("a-up").hidden = true; $("a-files").value = $("a-fonts").value = ""; $("a-file-list").replaceChildren(); $("a-font-list").replaceChildren(); $("a-name").value = $("a-prompt").value = ""; linkL.a = []; drawLinks2("a");
    anaRetry = null;
    location.hash = "s-" + sid;
    await L.w("업로드 완료 · 분석 대기", {state: "pending"});
    await wake(rid, "preset");
  } catch (e) {
    $("a-txt").textContent = "실패: " + (e.code || e.message || "") + ". 그대로 다시 누르면 같은 프리셋으로 다시 올립니다.";
    await L.w("업로드 실패", {state: "error", error: "업로드 실패 (" + (e.code || e.message || "") + ") · 같은 화면에서 다시 누르면 다시 올립니다"});
    try { await db.doc("presets/" + sid).update({status: "error", statusText: "업로드 실패", updatedAt: Date.now()}); } catch {}
  } finally { $("a-go").disabled = false; try { await lock?.release(); } catch {} }
};
$("s-files").onchange = () => showFiles("s-files", "s-file-list");
$("s-add-fonts").onchange = () => showFiles("s-add-fonts", "s-font-list");
async function trace(step, extra) {
  $("s-txt").textContent = step; $("s-up").hidden = false;
  try { if (db) await db.doc("debug/s-again").set({step, at: Date.now(), ua: navigator.userAgent.slice(0, 160), ...(extra || {})}); } catch {}
}
const within = (p, ms) => Promise.race([p, new Promise(r => setTimeout(() => r(null), ms))]);
$("s-again").onclick = async () => {
  const s = presets.find(x => x.id === curPre), text = $("s-more").value.trim();
  const fs = refSrc.s === "file" ? [...$("s-files").files] : [], ff = [...$("s-add-fonts").files], links = refSrc.s === "link" ? linksOf("s") : [];
  await trace("눌림", {hasPreset: !!s, files: fs.map(f => [f.name, f.size, f.type]), fonts: ff.length, text: !!text, assets: !!assets});
  if (!s) return trace("프리셋을 못 찾음 - 홈에서 다시 들어와 주세요");
  if (s.locked) return trace("완료한 프리셋은 재분석할 수 없습니다");
  if (!text && !fs.length && !ff.length && !links.length) return trace("추가 파일, 드라이브 링크, 지시 중 하나를 넣어 주세요");
  if ((fs.length || ff.length) && !assets) return trace("이 화면에서는 파일을 올릴 수 없습니다 (Chrome에서 열어 주세요)");
  const total = [...fs, ...ff].reduce((a, f) => a + f.size, 0); let before = 0;
  $("s-again").disabled = true;
  let lock = null; try { lock = await within(navigator.wakeLock?.request("screen"), 2000); } catch {}
  await trace("올리기 시작");
  let L = null;
  try {
    const refs = [...(s.refs || [])], fonts = [...(s.fonts || [])], at = Date.now();
    const rid = uid(), mb = d => `${(d / MiB).toFixed(0)} / ${(total / MiB).toFixed(0)} MB`;
    L = upLog(rid, fs.length || ff.length ? `추가 파일 ${fs.length + ff.length}개 올리기 시작 · ${(total / MiB).toFixed(0)} MB` : "재분석 요청", {kind: "preset", sid: s.id, more: text, added: [...fs, ...ff].map(f => f.name), ...(links.length ? {links} : {})});
    await L.start();
    const base = refs.length, slot = [], got = fs.map(() => 0); let nf = 0;
    await pool(fs, UP_N(), async (f, i) => {
      const pieces = await uploadPieces(f, "ref", r => { got[i] = f.size * r; const d = got.reduce((a, b) => a + b, 0); $("s-bar").style.width = (d / total * 100).toFixed(0) + "%";
        $("s-txt").textContent = `${nf}/${fs.length}개 완료 · 전체 ${(d / MiB).toFixed(1)} / ${(total / MiB).toFixed(1)} MB`;
        L.pct(d / total, `참고 영상 올리는 중 ${Math.floor(d / total * 100)}% · ${nf}/${fs.length}개 완료 · ${mb(d)}`); });
      slot[i] = {name: `참고 ${base + i + 1}.${(f.name.split(".").pop() || "mp4").toLowerCase()}`, size: f.size, type: f.type, pieces, added: at}; nf++;
      await db.doc("presets/" + s.id).update({refs: [...refs, ...slot.filter(Boolean)], updatedAt: Date.now()});
      await trace(f.name + " 올림", {pieces: pieces.length});
    });
    refs.push(...slot); before = got.reduce((a, b) => a + b, 0);
    for (const f of ff) { const r = await put(f, {type: typeOf(f), kind: "ref"}); fonts.push({name: f.name, size: f.size, id: r.id, added: at}); before += f.size; }
    const nl = refs.filter(r => r.link).length; links.forEach((_, k) => refs.push({name: "드라이브 " + (nl + k + 1), link: true, added: at}));
    const more = text ? [...(s.more || []), {text, at}] : (s.more || []);
    await db.doc("presets/" + s.id).update({refs, fonts, more, status: "queued", statusText: "재분석 대기", updatedAt: Date.now()});
    await L.w(fs.length || ff.length ? "업로드 완료 · 분석 대기" : "분석 대기", {state: "pending"});
    $("s-more").value = ""; linkL.s = []; drawLinks2("s"); $("s-files").value = $("s-add-fonts").value = ""; $("s-file-list").replaceChildren(); $("s-font-list").replaceChildren(); $("s-up").hidden = true;
    await wake(rid, "preset");
    await trace("보냈습니다");
  } catch (e) { await L?.w("업로드 실패", {state: "error", error: "업로드 실패 (" + (e?.code || e?.message || "") + ") · 다시 올려 주세요"});
    await trace("실패: " + (e?.code || e?.message || String(e)), {err: String(e?.code || e?.message || e)}); toast("보내지 못했습니다: " + (e?.code || e?.message)); }
  finally { $("s-again").disabled = false; try { await lock?.release(); } catch {} }
};
async function saveAsset(f) {
  if (!P.canSave) return toast("이 화면에서는 다운로드할 수 없습니다. Chrome에서 열어 주세요");
  if (P.download) { P.download(f.id, f.name); return toast("다운로드를 시작했습니다"); }
  try {
    const r = await fetch(blob(f.id)); if (!r.ok) throw Object.assign(new Error("http_" + r.status), {code: "http_" + r.status});
    await P.save(f.name, await r.blob()); toast("저장했습니다");
  } catch (e) {
    const c = e && e.code;
    toast(c === "declined" ? "취소했습니다" : c === "host_unavailable" ? "이 앱에서는 저장할 수 없습니다. Chrome에서 열어 주세요" : "받지 못했습니다: " + (c || e.message));
  }
}
const MODEL_REPO = {"large-v3-turbo": "mobiuslabsgmbh/faster-whisper-large-v3-turbo", "large-v3": "Systran/faster-whisper-large-v3",
                    "ko-align": "kresnik/wav2vec2-large-xlsr-korean"};
const MODEL_LINKS = {
  "large-v3": [["model.bin", "약 3.1GB · 받기"], ["config.json"], ["preprocessor_config.json"], ["tokenizer.json"], ["vocabulary.json"]],
  "large-v3-turbo": [["model.bin", "약 1.6GB · 받기"], ["config.json"], ["preprocessor_config.json"], ["tokenizer.json"], ["vocabulary.json"]],
  "ko-align": [["model.safetensors", "약 1.3GB · 받기"], ["config.json"], ["vocab.json"], ["preprocessor_config.json"], ["tokenizer_config.json"], ["special_tokens_map.json"]],
};
function drawLinks(px) {
  const name = $(px + "-name").value, repo = MODEL_REPO[name], box = $(px + "-links"); box.replaceChildren();
  const add = (file, note, cls) => { const a = el("a", cls); a.target = "_blank"; a.rel = "noopener";
    a.href = file ? `https://huggingface.co/${repo}/resolve/main/${file}?download=true` : `https://huggingface.co/${repo}/tree/main`;
    a.append(el("b", null, file || "파일 목록 페이지"), el("span", null, note)); box.append(a); };
  MODEL_LINKS[name].forEach(([f, note], k) => add(f, note || "받기", k ? null : "wide"));
  add(null, "파일이 없을 때, SHA256 확인");
}
for (const px of ["m", "g"]) {
  $(px + "-name").onchange = () => drawLinks(px); drawLinks(px);
  $(px + "-files").onchange = () => {
    const l = $(px + "-list"); l.replaceChildren();
    for (const f of $(px + "-files").files) {
      const ok = MODEL_FILES.includes(f.name);
      l.append(el("div", "note", `${ok ? "" : "⚠ "}${f.name} · ${(f.size / MiB).toFixed(1)} MB${ok ? "" : " (필요 없는 파일)"}`));
    }
  };
}
const safeId = s => s.replace(/[^A-Za-z0-9_.-]/g, "_");
async function freeTaken(ref, rec, say = () => {}) {
  try { const x = (await db.doc("models_taken/" + ref.id).get()).data(); if (x?.taken) rec.taken = [...new Set([...(rec.taken || []), ...x.taken])]; } catch {}
  const gone = new Set(rec.freed || []), todo = (rec.taken || []).filter(id => !gone.has(id));
  if (!todo.length) return 0;
  let n = 0;
  for (const id of todo) {
    say(`받아 간 조각 정리 중 ${++n} / ${todo.length}`);
    try { await assets.delete(id); gone.add(id); } catch (e) { if (["not_found", "invalid_request"].includes(e?.code)) gone.add(id); else console.warn("delete", id, e?.code); }
  }
  const fresh = gone.size > (rec.freed || []).length;
  rec.freed = [...gone]; if (fresh) await ref.update({freed: rec.freed, updatedAt: Date.now()});
  return todo.length;
}
const pvFreeing = new Set();
async function freeDropped() {
  if (!db || !assets) return;
  for (const h of highlights) {
    const keep = new Set((h.items || []).map(it => it.pv)), todo = (h.dropPv || []).filter(id => !keep.has(id) && !pvFreeing.has(id));
    if (!todo.length) continue;
    todo.forEach(id => pvFreeing.add(id));
    const gone = [];
    for (const id of todo) {
      try { await assets.delete(id); gone.push(id); } catch (e) { if (["not_found", "invalid_request"].includes(e?.code)) gone.push(id); else console.warn("pv delete", id, e?.code); }
    }
    try {
      const left = (h.dropPv || []).filter(id => !gone.includes(id) && !keep.has(id));
      await db.doc("highlights/" + h.id).update({dropPv: left});
    } catch (e) { console.warn("dropPv", e?.code || e); }
    todo.forEach(id => pvFreeing.delete(id));
  }
}
async function freeAllTaken() {
  if (!db || !assets) return;
  try {
    const s = await db.collection("models").get();
    let n = 0;
    for (const d of s.docs) n += await freeTaken(db.doc("models/" + d.id), structuredClone(d.data()), t => toast(t));
    if (n) toast(`저장 공간 정리: 조각 ${n}개 지움`);
  } catch (e) { console.warn("freeAllTaken", e?.code || e); }
}
const DAY = 864e5, DL_TTL = 3 * DAY, REQ_TTL = 30 * DAY, SWEEP_EVERY = DAY / 2;
const goneOk = e => ["not_found", "invalid_request"].includes(e?.code);
async function expireDl() {
  if (!db || !assets) return;
  for (const h of highlights) {
    const old = Object.entries(h.files || {}).filter(([, f]) => f?.pieces?.length && !f.expired && Date.now() - (f.at || 0) > DL_TTL);
    if (!old.length) continue;
    const files = {...h.files};
    for (const [k, f] of old) {
      let ok = true;
      for (const p of f.pieces) { try { await assets.delete(p.id); } catch (e) { if (!goneOk(e)) ok = false; } }
      if (ok) files[k] = {...f, pieces: [], expired: Date.now()};
    }
    try { await db.doc("highlights/" + h.id).update({files}); } catch (e) { console.warn("expireDl", e?.code || e); }
  }
}
async function pruneRequests() {
  if (!db) return;
  const s = await db.collection("requests").get();
  for (const d of s.docs) {
    const r = d.data(), t = r.updatedAt || r.createdAt || 0;
    if (["done", "error"].includes(r.state) && t && Date.now() - t > REQ_TTL) await db.doc("requests/" + d.id).delete();
  }
}
const SWEEP_COLLS = ["projects", "presets", "highlights", "requests", "models", "models_taken", "config", "debug"];
async function sweepAssets(quick = false) {
  if (P.sweep) return P.sweep(quick);
  if (!assets?.list) return null;
  let cut = Date.now() - 2 * DAY;
  if (quick) { cut = Date.now() - DAY / 48;
    for (const d of (await db.collection("requests").get()).docs) { const r = d.data();
      if (["done", "error"].includes(r.state) || Date.now() - (r.updatedAt || r.createdAt || 0) > DAY / 4) continue;
      cut = Math.min(cut, (r.createdAt || Date.now()) - DAY / 48); } }
  const refs = new Set(), add = v => { if (typeof v === "string") refs.add(v); else if (v && typeof v === "object") Object.values(v).forEach(add); };
  for (const c of SWEEP_COLLS) (await db.collection(c).get()).docs.forEach(d => add(d.data()));
  const {assets: list} = await assets.list();
  let n = 0;
  for (const a of list || []) {
    const t = Date.parse(a.createdAt || "");
    if (refs.has(a.id) || refs.has(a.url) || !t || t >= cut) continue;
    try { await assets.delete(a.id); n++; } catch (e) { if (!goneOk(e)) console.warn("sweep", e?.code); }
  }
  return {orphans: n, freed: null};
}
let hkDone = false;
async function housekeep() {
  if (hkDone || !db) return; hkDone = true;
  await loadHlAuto(); await autoDelHl().catch(e => console.warn("autoDelHl", e?.code || e));
  await expireDl().catch(e => console.warn("expireDl", e?.code || e));
  if (Date.now() - (+lsGet("ke-swept", 0) || 0) < SWEEP_EVERY) return;
  lsSet("ke-swept", String(Date.now()));
  await pruneRequests().catch(e => console.warn("pruneRequests", e?.code || e));
  await sweepAssets().catch(e => console.warn("sweep", e?.code || e));
}
async function upOne(name, f, prog, say) {
  const ref = db.doc("models/" + safeId(name + "__" + f.name));
  let rec = structuredClone((await ref.get()).data() || null);
  if (!rec || rec.size !== f.size) { rec = {model: name, file: f.name, size: f.size, pieces: [], done: false, createdAt: Date.now()}; await ref.set(rec); }
  if (rec.done) { prog(f.size); return; }
  await freeTaken(ref, rec, say);
  let off = rec.pieces.reduce((a, p) => a + p.size, 0); prog(off);
  while (off < f.size) {
    let part = f.slice(off, off + 19 * MiB), enc = "raw";
    try { const t = (await ref.get()).data(); if (t) { rec.taken = [...(t.taken || [])]; rec.freed = [...(t.freed || [])]; } await freeTaken(ref, rec, () => {}); } catch {}
    let r;
    for (;;) {
      try {
        r = enc === "raw" ? await put(new Blob([part], {type: "video/mp4", kind: "mdl"}), {type: "video/mp4", kind: "mdl"})
                          : await put(new Blob([await toB64(part)], {type: "text/plain", kind: "mdl"}), {type: "text/plain", kind: "mdl"});
        break;
      } catch (e) {
        if (e?.code === "unsupported_type" && enc === "raw") { enc = "b64"; part = f.slice(off, off + 14 * MiB); continue; }
        if (!["quota_or_state", "store_unavailable", "rate_limited", "upstream_error", "network_error"].includes(e?.code) && !(e instanceof TypeError)) throw e;
        say((e?.code === "quota_or_state" ? "저장 공간이 차서 편집 세션이 받아 가길 기다리는 중" : `잠깐 연결이 끊겨 다시 시도하는 중 (${e?.code || "network"})`) + ` · ${(off / MiB).toFixed(0)} / ${(f.size / MiB).toFixed(0)} MB`);
        await new Promise(res => setTimeout(res, 10000));
        try { const t = (await ref.get()).data(); if (t) { rec.taken = [...(t.taken || [])]; rec.freed = [...(t.freed || [])]; } await freeTaken(ref, rec, () => {}); } catch {}
      }
    }
    rec.pieces.push(enc === "raw" ? {id: r.id, size: part.size} : {id: r.id, size: part.size, enc}); off += part.size;
    for (let k = 0; ; k++) {
      try { await ref.update({pieces: rec.pieces, updatedAt: Date.now()}); break; }
      catch (e) { if (k > 30) throw e; await new Promise(res => setTimeout(res, 5000)); }
    }
    prog(off);
  }
  await ref.update({done: true, updatedAt: Date.now()});
}
async function goModel(px) {
  if (!db || !assets) return toast("저장소에 연결되지 않았습니다");
  const say = t => { $(px + "-txt").textContent = t; };
  const files = [...$(px + "-files").files].filter(f => MODEL_FILES.includes(f.name));
  if (!files.some(f => BIG.includes(f.name))) return toast("model.bin 또는 model.safetensors 를 포함해 골라 주세요");
  let name = $(px + "-name").value; const total = files.reduce((a, f) => a + f.size, 0);
  try {
    const mb = files.find(f => BIG.includes(f.name)), s = await db.collection("models").get();
    const hit = s.docs.map(d => d.data()).sort((x, y) => (y.pieces || []).length - (x.pieces || []).length).find(r => r.file === mb.name && r.size === mb.size && r.model);
    if (hit && hit.model !== name && [...$(px + "-name").options].some(o => o.value === hit.model)) { name = hit.model; $(px + "-name").value = name; drawLinks(px); }
  } catch {}
  let lock = null; try { lock = await navigator.wakeLock?.request("screen"); } catch {}
  $(px + "-go").disabled = true; $(px + "-up").hidden = false;
  let before = 0;
  try {
    for (const f of files) {
      await upOne(name, f, n => { const d = before + n; $(px + "-bar").style.width = (d / total * 100).toFixed(1) + "%";
        say(`${f.name} · 전체 ${(d / MiB).toFixed(0)} / ${(total / MiB).toFixed(0)} MB`); }, say);
      before += f.size;
    }
    say("다 올렸습니다. 편집 세션에 알립니다.");
    const rid = uid(); await db.doc("requests/" + rid).set({kind: "model", model: name, files: files.map(f => f.name), state: "pending", createdAt: Date.now()});
    await wake(rid, "model");
  } catch (e) {
    say("멈췄습니다 (" + (e.code || e.message || "오류") + "). 같은 파일을 다시 고르고 올리기를 누르면 이어서 올립니다.");
  } finally { $(px + "-go").disabled = false; try { await lock?.release(); } catch {} }
}
$("m-tab").onclick = e => { const b = e.target.closest("button"); if (!b) return;
  $("m-tab").querySelectorAll("button").forEach(x => x.setAttribute("aria-pressed", String(x === b)));
  $("m-box").hidden = b.dataset.t !== "m"; $("g-box").hidden = b.dataset.t !== "g"; };
$("m-go").onclick = () => goModel("m");
let modelMode = "auto", ready = {}, applying = new Set();
const AUTO_MODELS = [["large-v3", "전사 · large-v3 (약 3.1GB)"], ["large-v3-turbo", "전사 · large-v3-turbo (약 1.6GB)"], ["ko-align", "정렬 · 한국어 wav2vec2 (약 1.3GB)"]];
function showModelMode() {
  $("mm-tab").querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset.m === modelMode)));
  $("mm-auto").hidden = modelMode !== "auto"; $("mm-manual").hidden = modelMode !== "manual";
  const box = $("auto-list"); box.replaceChildren();
  for (const [id, t] of AUTO_MODELS) {
    const b = el("button"); b.append(el("b", null, t)); const ok = !!ready[id], busy = !ok && applying.has(id);
    const c = el("span", "chip", ok ? "적용 됨" : busy ? "적용 중" : "적용"); c.dataset.s = ok ? "done" : busy ? "working" : "preview"; b.append(c);
    b.disabled = ok || busy;
    b.onclick = async () => {
      if (!db) return toast("저장소에 연결되지 않았습니다");
      try { const rid = uid(); await db.doc("requests/" + rid).set({kind: "model", mode: "auto", models: [id], state: "pending", createdAt: Date.now()});
        applying.add(id); showModelMode(); await wake(rid, "model"); }
      catch (e) { toast("보내지 못했습니다: " + (e.code || e.message)); }
    };
    box.append(b);
  }
}
function saveMode() { if (db) db.doc("config/main").update({modelMode}).catch(e => toast("저장 못 함: " + (e.code || e.message))); }
$("mm-tab").onclick = e => { const b = e.target.closest("button"); if (!b) return; modelMode = b.dataset.m; saveMode(); showModelMode(); };
async function loadModelCfg() { try { const c = (await db.doc("config/main").get()).data() || {}; ready = c.modelsReady || {}; if (!loadModelCfg.once) { modelMode = c.modelMode || "auto"; loadModelCfg.once = 1; } showModelMode(); } catch {} }
setInterval(() => { if (db && !$("v-model").hidden) loadModelCfg(); }, 10000);
showModelMode();
$("g-go").onclick = () => goModel("g");

function pickText(inp) { const f = [...inp.files]; if (!f.length) return ["선택 안 함", false];
  const mb = f.reduce((a, x) => a + x.size, 0) / MiB; return [(f.length === 1 ? f[0].name : `${f.length}개`) + ` · ${mb < 1 ? (mb * 1024).toFixed(0) + " KB" : mb.toFixed(1) + " MB"}`, true]; }
document.querySelectorAll('input[type=file]').forEach(inp => {
  const row = el("div", "pickrow"), lb = el("label", "pick"), pk = el("span", "picked");
  lb.htmlFor = inp.id; lb.innerHTML = ICON("file") + (inp.multiple ? "파일 고르기" : "파일 고르기");
  inp.before(row); row.append(lb, inp, pk);
  const up = () => { const [t, has] = pickText(inp); if (pk.textContent !== t) pk.textContent = t; pk.classList.toggle("has", has); };
  inp.addEventListener("change", up); up(); setInterval(up, 1000);
});

const PLAT = {chzzk: "치지직", soop: "숲"};
const vodNo = (v, plat) => { v = (v || "").trim();
  const c = v.match(/chzzk\.naver\.com\/video\/(\d+)/), s = v.match(/(?:sooplive\.co(?:m|\.kr)|afreecatv\.com)\/player\/(\d+)/);
  if (c) return {platform: "chzzk", no: c[1]}; if (s) return {platform: "soop", no: s[1]};
  const n = v.match(/^(\d{4,})$/); return n ? {platform: plat, no: n[1]} : null; };
const vodUrl = (no, t, plat) => plat === "soop" ? `https://vod.sooplive.co.kr/player/${no}` + (t != null ? `?change_second=${Math.floor(t)}` : "")
  : `https://chzzk.naver.com/video/${no}` + (t != null ? `?currentTime=${Math.floor(t)}` : "");
const dur = t => { t = Math.round(+t || 0); return t >= 3600 ? `${Math.floor(t / 3600)}시간 ${Math.floor(t / 60) % 60}분` : `${Math.floor(t / 60)}분`; };
let hCh = null, hChUnsub = null;
let hPlat = "chzzk", hMode = "nick", hQid = null, hUnsub = null, hSearch = null, hChan = null, hPick = null, hPicks = [];
function hSeg(box, key, val) { $(box).querySelectorAll("button").forEach(b => b.setAttribute("aria-pressed", String(b.dataset[key] === val))); }
$("h-plat").onclick = e => { const b = e.target.closest("button"); if (!b) return; hPlat = b.dataset.p; hSeg("h-plat", "p", hPlat); $("v-hl").dataset.plat = hPlat;
  hSearch = null; hChan = null; hPick = null; hPicks = []; if (hUnsub) { hUnsub(); hUnsub = null; } hDraw(); };
function hWatch(qid) { if (hUnsub) hUnsub(); hQid = qid;
  hUnsub = db.doc("searches/" + qid).onSnapshot(sn => { hSearch = sn.exists ? sn.data() : null; hDraw(); }, e => console.warn(e)); }
let hFindQueued = null;
function hSay(t, busy) { $("h-sstat").hidden = false; $("h-sspin").hidden = !busy; $("h-stext").textContent = t; }
function hDbg(step, extra) { try { if (db) db.doc("debug/h-find").set({step, at: Date.now(), ua: navigator.userAgent.slice(0, 160), ...(extra || {})}).catch(() => {}); } catch {} }
async function hFind() {
  const btn = $("h-find"), q = $("h-q").value.trim();
  if (!q) { hSay("닉네임이나 링크를 넣어 주세요"); $("h-q").focus(); return; }
  const lk = /^https?:|^\d{4,}$/.test(q) ? vodNo(q, hPlat) : null;
  if (lk) { if (lk.platform !== hPlat) $("h-plat").querySelector(`[data-p="${lk.platform}"]`).click();
    hSearch = null; hChan = null; hPick = {...lk, title: ""}; hPicks = []; $("h-sstat").hidden = true; hDraw(); return; }
  if (P.hasTools && await hDirect(q, btn)) return;
  if (!db) { hFindQueued = q; hSay("연결되는 대로 찾습니다", true); return; }
  btn.disabled = true; btn.textContent = "찾는 중"; hSay(`${PLAT[hPlat]}에서 찾는 중`, true); hDbg("start", {plat: hPlat});
  const qid = uid(); hChan = null; hPick = null; hPicks = [];
  try { await db.doc("searches/" + qid).set({platform: hPlat, q, state: "pending", statusText: `${PLAT[hPlat]}에서 찾는 중`, createdAt: Date.now(), updatedAt: Date.now()});
    hDbg("doc"); hWatch(qid);
    const rid = uid(); await db.doc("requests/" + rid).set({kind: "search", qid, state: "pending", createdAt: Date.now()}); hDbg("request");
    const ok = await wake(rid, "search"); hDbg(ok ? "woke" : "wake-failed");
    if (!ok) hSay("세션에 보내지 못했습니다 · 오른쪽 위 로그에서 다시 보내기"); }
  catch (e) { hSay("찾지 못했습니다: " + (e.code || e.message)); hDbg("error", {code: String(e.code || e.message).slice(0, 200)}); }
  finally { btn.disabled = false; btn.textContent = "찾기"; }
}
$("h-form").onsubmit = e => { e.preventDefault(); hFind(); };
$("h-chan-back").onclick = () => { hChan = null; hDraw(); };
function hChWatch() {
  if (hChUnsub) { hChUnsub(); hChUnsub = null; } hCh = null;
  const c = hSearch?.channels?.find(x => x.id === hChan); if (!c || c.vods || !db || !hQid) return;
  const cid = hChan;
  hChUnsub = db.doc(`searches/${hQid}/ch/${cid}`).onSnapshot(sn => { hCh = sn.exists ? {id: cid, ...sn.data()} : null; hDraw(); }, e => console.warn(e));
}
async function kCall(tool, args) { return P.tool(tool, args); }
async function kImages(S, cid) {
  const chans = cid ? S.channels.filter(c => c.id === cid) : S.channels, need = [];
  for (const c of chans) { if (!cid && c.imgUrl && !c.img) need.push(c.imgUrl); if (cid) for (const v of c.vods || []) if (v.thumbUrl && !v.thumb) need.push(v.thumbUrl); }
  for (let i = 0; i < need.length && hSearch === S; i += 10) {
    const part = need.slice(i, i + 10);
    let got; try { got = (await kCall("images", {urls: part, kind: cid ? "thumb" : "avatar"})).images || {}; } catch { got = {}; }
    for (const c of chans) { if (got[c.imgUrl]) c.img = got[c.imgUrl];
      for (const v of c.vods || []) if (got[v.thumbUrl]) v.thumb = got[v.thumbUrl]; else if (part.includes(v.thumbUrl)) v.thumbFail = true; }
    if (hSearch === S) hDraw();
  }
}
async function hDirect(q, btn) {
  btn.disabled = true; btn.textContent = "찾는 중"; hSay(`${PLAT[hPlat]}에서 찾는 중`, true);
  try { const d = await kCall("search", {platform: hPlat, q});
    if (hUnsub) { hUnsub(); hUnsub = null; } hQid = null; hChan = null; hPick = null; hPicks = [];
    hSearch = {platform: hPlat, q, state: "done", direct: true, channels: d.channels || []}; hDraw(); kImages(hSearch); return true; }
  catch (e) { console.warn("direct search", e?.code || e); return false; }
  finally { btn.disabled = false; btn.textContent = "찾기"; }
}
$("h-more").onclick = async () => { const c = hSearch?.channels?.find(x => x.id === hChan); if (!c) return;
  if (hSearch.direct) { const S = hSearch, b = $("h-more"); b.disabled = true;
    try { const d = await kCall("vods", {platform: S.platform, channel: c.id, page: Math.ceil((c.vods || []).length / 20)});
      c.vods = [...(c.vods || []), ...(d.vods || [])]; c.more = !!d.more; c.count = c.vods.length; hDraw(); kImages(S, c.id); }
    catch { toast("불러오지 못했습니다"); } finally { b.disabled = false; } return; }
  if (!db) return;
  try { await db.doc("searches/" + hQid).update({state: "pending", statusText: "다시보기 더 불러오는 중", updatedAt: Date.now()});
    const rid = uid(); await db.doc("requests/" + rid).set({kind: "search", qid: hQid, channel: c.id, state: "pending", createdAt: Date.now()}); await wake(rid, "search"); }
  catch (e) { toast("불러오지 못했습니다: " + (e.code || e.message)); } };
function avatarEl(ch) {
  const a = el("div", "av");
  if (typeof ch.img === "string" && ch.img.startsWith("data:image/")) { const im = el("img"); im.alt = ""; im.src = ch.img; im.onerror = () => { im.remove(); a.textContent = (ch.name || "?").trim().charAt(0); }; a.append(im); }
  else a.textContent = (ch.name || "?").trim().charAt(0);
  return a;
}
function hDraw() {
  const S = hMode === "nick" ? hSearch : null, busy = S && S.state === "pending";
  $("h-sstat").hidden = !S || (S.state === "done" && (S.channels || []).length);
  $("h-sspin").hidden = !busy;
  $("h-stext").textContent = !S ? "" : S.state === "done" && !(S.channels || []).length ? "찾은 채널이 없습니다." : S.statusText || "";
  const chans = S?.channels || [], c = chans.find(x => x.id === hChan);
  $("h-chans").hidden = !chans.length || !!c; $("h-vods-box").hidden = !c;
  if (!c) { const box = $("h-chans"), sig = JSON.stringify(chans.map(x => [x.id, x.name, x.followers, !!x.img])); if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.replaceChildren();
    for (const ch of chans) { const b = el("button", "chc"), m = el("div", "chm"), nm = el("div", "nm");
      nm.append(el("b", null, ch.name)); if (ch.verified) { const v = el("span", "vf", "✓"); v.title = "공식 인증"; nm.append(v); }
      const n = ch.count ?? ch.vods?.length ?? 0, last = ch.last ?? ch.vods?.[0]?.date;
      m.append(nm, el("span", "s1", ch.followers != null ? `팔로워 ${Number(ch.followers).toLocaleString("ko-KR")}` : ""),
        el("span", "s2", n ? `최근 방송 ${last || "-"} · 다시보기 ${n}${ch.more ? "+" : ""}개` : "다시보기 없음"));
      b.append(avatarEl(ch), m, el("span", "chgo", "›")); b.onclick = () => { hChan = ch.id; hChWatch(); hDraw(); if (S.direct) kImages(S, ch.id); }; box.append(b); } } }
  else { const hn = $("h-chan-name"); if (hn.dataset.id !== c.id + !!c.img) { hn.dataset.id = c.id + !!c.img;
 hn.replaceChildren(avatarEl(c), el("b", null, c.name)); } const box = $("h-vods"), own = hCh && hCh.id === c.id, loading = !c.vods && !own && (c.count ?? 1) > 0,
      vods = (own ? hCh.vods : c.vods) || [], more = own ? hCh.more : c.more, sig = JSON.stringify([c.id, loading, vods.map(v => [v.no, !!v.thumb, !!v.thumbFail]), hPicks.map(x => x.no)]);
    $("h-more").hidden = !more; $("h-more").disabled = !!busy;
    if (box.dataset.sig !== sig) { box.dataset.sig = sig; box.replaceChildren();
      if (loading) for (let i = 0; i < 4; i++) box.append(el("div", "skel"));
      else if (!vods.length) box.append(el("div", "none", "다시보기가 없습니다."));
      for (const v of vods) { const b = el("button", "vc"), th = el("div", "th"), pi = hPicks.findIndex(x => x.no === String(v.no)), on = pi >= 0; b.setAttribute("aria-pressed", String(on));
        if (typeof v.thumb === "string" && v.thumb.startsWith("data:image/")) { const im = el("img"); im.alt = ""; im.src = v.thumb; im.onerror = () => im.remove(); th.append(im); }
        else if (S.direct && v.thumbUrl && !v.thumbFail) th.classList.add("ld");
        else th.append(el("span", "small", "썸네일 없음"));
        if (v.dur != null) th.append(el("i", null, hms(v.dur).replace(/^00:/, "")));
        if (on) th.append(el("i", "ok", hPicks.length > 1 ? String(pi + 1) : "선택"));
        b.append(th, el("b", null, v.title || `다시보기 ${v.no}`), el("span", null, v.date || ""));
        b.onclick = () => { const k = hPicks.findIndex(x => x.no === String(v.no)); hPick = null; if (k >= 0) { hPicks.splice(k, 1); hDraw(); return; } hPicks.push({platform: S.platform, no: String(v.no), title: v.title || "", dur: v.dur, thumb: typeof v.thumb === "string" && v.thumb.startsWith("data:image/") && v.thumb.length < 30000 ? v.thumb : null}); hDraw(); }; box.append(b); } } }
  const pks = hMode === "nick" ? (hPicks.length ? hPicks : hPick ? [hPick] : []) : []; $("h-picked").hidden = !pks.length;
  if (pks.length) $("h-picked-t").textContent = pks.length === 1 ? `${PLAT[pks[0].platform]} · ${pks[0].title || pks[0].no}` : `${pks.length}개 · ` + pks.map(x => x.title || x.no).join(", ");
  $("h-go").textContent = pks.length > 1 ? `${pks.length}개 추출 시작` : "추출 시작";
}
const hms = t => { t = Math.max(0, Math.floor(+t || 0)); return [Math.floor(t / 3600), Math.floor(t / 60) % 60, t % 60].map(x => String(x).padStart(2, "0")).join(":"); };
const hmsd = t => hms(t) + "." + Math.floor(((+t || 0) % 1) * 10);
const pct = (v, d) => { const n = v.trim() === "" ? d : +v; return Number.isFinite(n) ? Math.min(100, Math.max(0, n)) : NaN; };
let hlEd = {}, hlEdFor = null, hlOpen = null, hlSaveT = null, hlStopAt = null;
const hlVid = el("video"); hlVid.playsInline = true; hlVid.controls = true; hlVid.preload = "metadata";
let hPastAll = false;
function renderHlList() {
  const box = $("h-list"), n = highlights.length, list = hPastAll ? highlights : highlights.slice(0, 4);
  $("h-past").hidden = !n; const more = $("h-past-more"); more.hidden = n <= 4; more.textContent = hPastAll ? "접기" : `모두 보기 (${n})`;
  if (hSel) for (const id of [...hSel]) if (!highlights.some(d => d.id === id)) hSel.delete(id);
  hSelPaint();
  const sig = JSON.stringify([list.map(d => [d.id, d.title, !!d.thumb, d.status, d.updatedAt, (d.items || []).length]), hSel ? [...hSel] : null]);
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.replaceChildren(); box.classList.toggle("selmode", !!hSel);
  for (const d of list) {
    const b = el("button", "pc"), ph = el("div", "ph"), plat = d.platform || "chzzk"; b.dataset.plat = plat;
    if (typeof d.thumb === "string" && d.thumb.startsWith("data:image/")) { const im = el("img"); im.alt = ""; im.src = d.thumb; im.onerror = () => im.remove(); ph.append(im); }
    else ph.insertAdjacentHTML("beforeend", '<svg aria-hidden="true"><use href="#i-hl"/></svg>');
    const chip = el("span", "chip", d.status === "preview" ? "구간 확인" : LABEL[d.status] || d.status || "대기"); chip.dataset.s = d.status || "queued";
    const t = el("span", "ptag", PLAT[plat]); t.dataset.plat = plat; ph.append(chip, t);
    const n2 = (d.items || []).length;
    b.append(ph, el("b", null, d.title || "이름 없음"), el("span", "when", (n2 ? `구간 ${n2}개 · ` : "") + ago(d.updatedAt)));
    if (hSel) { const on = hSel.has(d.id); b.setAttribute("aria-pressed", String(on)); b.classList.toggle("sel", on); ph.append(el("i", "selmark", on ? "✓" : "")); }
    else b.removeAttribute("aria-pressed");
    hPress(b, d.id);
    b.onclick = () => { if (b._lp) { b._lp = false; return; } if (hSel) { hSel.has(d.id) ? hSel.delete(d.id) : hSel.add(d.id); renderHlList(); return; } location.hash = "h-" + d.id; };
    box.append(b);
  }
}
let hSel = null;
const HL_BUSY = ["queued", "working", "uploading"];
function hPress(b, id) {
  let t = null, x0 = 0, y0 = 0;
  const stop = () => { clearTimeout(t); t = null; };
  b.onpointerdown = e => { if (e.button) return; x0 = e.clientX; y0 = e.clientY; stop();
    t = setTimeout(() => { t = null; b._lp = true; if (!hSel) { hSel = new Set(); hPastAll = true; } hSel.add(id); navigator.vibrate?.(20); renderHlList(); }, 500); };
  b.onpointermove = e => { if (t && Math.hypot(e.clientX - x0, e.clientY - y0) > 10) stop(); };
  b.onpointerup = b.onpointercancel = b.onpointerleave = stop;
  b.oncontextmenu = e => e.preventDefault();
}
function hSelPaint() {
  const bar = $("h-selbar"); bar.hidden = !hSel; $("h-past-more").hidden = !!hSel || highlights.length <= 4;
  if (!hSel) return;
  $("h-selc").textContent = `${hSel.size}개 선택`; $("h-seldel").disabled = !hSel.size;
  $("h-selall").textContent = hSel.size === highlights.length && highlights.length ? "선택 해제" : "전체 선택";
}
function hSelExit() { if (!hSel) return; hSel = null; renderHlList(); }
$("h-selx").onclick = hSelExit;
$("h-selall").onclick = () => { if (!hSel) return; hSel = hSel.size === highlights.length ? new Set() : new Set(highlights.map(d => d.id)); renderHlList(); };
addEventListener("keydown", e => { if (e.key === "Escape" && hSel && !$("v-hl").hidden && $("sheet")?.hidden !== false) hSelExit(); });
addEventListener("hashchange", () => { if (location.hash !== "#hl") hSelExit(); });
$("h-seldel").onclick = async () => {
  if (!hSel?.size || !db) return;
  const docs = highlights.filter(d => hSel.has(d.id)), busy = docs.filter(d => HL_BUSY.includes(d.status)), go = docs.filter(d => !HL_BUSY.includes(d.status));
  if (!go.length) return toast("작업 중인 추출은 지울 수 없습니다");
  const ids = go.flatMap(d => assetIds(d));
  const ok = await sheet({title: "추출 삭제", text: `추출 ${go.length}개와 올린 파일 ${ids.length}개를 지웁니다.` + (busy.length ? ` 작업 중인 ${busy.length}개는 남깁니다.` : "") + " 되돌릴 수 없습니다.", ok: "삭제"});
  if (!ok) return;
  const btn = $("h-seldel"); btn.disabled = true; let n = 0, failed = 0, gone = 0;
  try {
    for (const d of go) {
      const a = assetIds(d); let bad = 0;
      if (assets) for (let i = 0; i < a.length; i += 6) await Promise.all(a.slice(i, i + 6).map(async id => {
        try { await assets.delete(id); } catch (e) { if (e?.code !== "not_found") bad++; }
        btn.textContent = `지우는 중 ${++n}/${ids.length}`; }));
      failed += bad;
      try { await db.doc("highlights/" + d.id).delete(); gone++; } catch {}
    }
    toast(`${gone}개를 삭제했습니다` + (failed ? ` (파일 ${failed}개는 못 지움)` : "") + (busy.length ? ` · 작업 중 ${busy.length}개 남김` : ""));
  } catch (e) { toast("삭제하지 못했습니다: " + (e.code || e.message)); }
  finally { btn.textContent = "삭제"; btn.disabled = false; hSel = null; renderHlList(); }
};
$("h-past-more").onclick = () => { hPastAll = !hPastAll; renderHlList(); };
async function hlRequest(hid, extra) {
  const rid = uid();
  await db.doc("requests/" + rid).set({kind: "highlight", hid, state: "pending", createdAt: Date.now(), ...extra});
  await wake(rid, "highlight");
}
$("h-go").onclick = async () => {
  if (!db) return toast("연결되지 않았습니다");
  const one = hPick || vodNo($("h-q").value, hPlat), list = hPicks.length ? [...hPicks] : one ? [one] : [];
  if (!list.length) return toast("닉네임으로 찾아 다시보기를 고르거나 링크를 넣어 주세요");
  const from = pct($("h-from").value, 0), to = pct($("h-to").value, 100);
  if (!(from < to)) return toast("범위를 확인해 주세요 (0~100%, 시작 < 끝)");
  const room = LIM.hl - highlights.length;
  if (list.length > room) {
    if (await sheet({title: "하이라이트 추출 한도", text: `다시보기 하이라이트는 ${LIM.hl}개까지 둘 수 있습니다 (지금 ${highlights.length}개` + (list.length > 1 ? `, 고른 ${list.length}개` : "") + `). ` + (room > 0 ? `${room}개만 더 뽑을 수 있습니다. ` : "") + "다 본 추출을 지우면 새로 뽑을 수 있습니다.", ok: "목록 보기"})) location.hash = "hl";
    return;
  }
  const btn = $("h-go"); btn.disabled = true; const hids = [];
  try {
    const prompt = $("h-prompt").value.trim(), t0 = Date.now();
    for (const [i, v] of list.entries()) {
      const hid = uid();
      await db.doc("highlights/" + hid).set({title: (v.title || `${PLAT[v.platform]} 다시보기 ${v.no}`) + (from > 0 || to < 100 ? ` (${from}~${to}%)` : ""), platform: v.platform, vod: v.no, from, to, prompt, ...(v.thumb ? {thumb: v.thumb} : {}),
        status: "queued", statusText: "추출 대기", createdAt: t0 + i, updatedAt: t0 + i});
      hids.push(hid);
    }
    $("h-q").value = $("h-from").value = $("h-to").value = $("h-prompt").value = ""; hPick = null; hPicks = []; hDraw();
    location.hash = hids.length === 1 ? "h-" + hids[0] : "hl";
    for (const hid of hids) await hlRequest(hid, {step: "find"});
    if (hids.length > 1) toast(`${hids.length}개 추출을 보냈습니다 · 순서대로 처리합니다`);
  } catch (e) { toast((hids.length ? `${hids.length}개만 보냈습니다: ` : "요청하지 못했습니다: ") + (e.code || e.message)); }
  finally { btn.disabled = false; }
};
const hlR = it => { const x = hlEd[it.id] || {}; return {s: x.s ?? it.s, e: x.e ?? it.e}; };
function hlSave() { clearTimeout(hlSaveT); const hid = curHl;
  hlSaveT = setTimeout(() => db?.doc("highlights/" + hid).update({edits: structuredClone(hlEd), updatedAt: Date.now()}).catch(e => toast("저장 못 함: " + (e.code || e.message))), 600); }
function hlSet(it, patch) {
  const r = {...hlR(it), ...patch};
  r.s = Math.max(0, Math.round(r.s * 10) / 10); r.e = Math.round(r.e * 10) / 10;
  if (r.e < r.s + 1) { if ("s" in patch) r.s = r.e - 1; else r.e = r.s + 1; }
  if (r.e - r.s > LIM.hlMax) { if ("s" in patch) r.s = r.e - LIM.hlMax; else r.e = r.s + LIM.hlMax; toast(`구간은 최대 ${LIM.hlMax / 60}분입니다`); }
  hlEd[it.id] = r; hlSave(); hlPaint(it);
}
const sameR = (a, r) => a && Math.abs(a.s - r.s) < 0.05 && Math.abs(a.e - r.e) < 0.05;
function hlDlState(d, it) {
  const r = hlR(it), f = d.files?.[it.id], q = d.dl?.[it.id];
  if (f && !f.error && sameR(f, r) && f.pieces?.length) return "ready";
  if (f?.expired && sameR(f, r) && !(q && q.at > f.at)) return "expired";
  if (q && sameR(q, r) && !(f && (f.at || 0) >= q.at)) return "wait";
  return "none";
}
const hlBusy = new Map();
function hlPaint(it) {
  const card = document.querySelector(`.hl-card[data-id="${CSS.escape(it.id)}"]`); if (!card) return;
  const r = hlR(it), d = highlights.find(x => x.id === curHl); if (!d) return;
  card.querySelector(".hl-tm").textContent = `${hms(r.s)} – ${hms(r.e)} · ${Math.round(r.e - r.s)}초`;
  const sel = card.querySelector(".sel");
  if (sel && it.pe > it.ps) { const L = it.pe - it.ps, a = Math.max(0, (r.s - it.ps) / L), b = Math.min(1, (r.e - it.ps) / L);
    sel.style.left = a * 100 + "%"; sel.style.width = Math.max(0, b - a) * 100 + "%"; }
  const st = hlDlState(d, it), f = d.files?.[it.id], dl = card.querySelector(".dlb");
  const busy = hlBusy.get(it.id);
  dl.textContent = busy || (st === "ready" ? `휴대폰에 저장 · ${(f.size / MiB).toFixed(1)} MB` : st === "wait" ? "파일 만드는 중" : st === "expired" ? "만료됨 · 다시 만들기" : "파일 만들기");
  dl.disabled = !!busy || st === "wait"; dl.className = st === "ready" ? "primary dlb" : "ghost dlb";
  if (busy || st === "wait") dl.insertAdjacentHTML("afterbegin", '<i class="spin" aria-hidden="true" style="margin-right:6px"></i>');
}
const hlFun = it => it.level ?? 0;
const hlRanked = all => [...all].sort((a, b) => hlFun(b) - hlFun(a) || a.s - b.s);
const hlY = v => Math.sqrt(Math.min(10, Math.max(0, v)) / 10);
const hlMed = a => { const x = [...a].sort((p, q) => p - q), m = x.length >> 1; return x.length ? (x.length % 2 ? x[m] : (x[m - 1] + x[m]) / 2) : 0; };
function hlScoreBox(it, all) {
  const box = el("div", "hl-score"), c = it.score, rk = hlRanked(all), k = rk.findIndex(x => x.id === it.id) + 1, n1 = v => (Math.round(v * 10) / 10).toString();
  const top = el("div", "top"), big = el("b", null, it.level != null ? (+it.level).toFixed(1) : "–"), meta = el("div");
  meta.append(el("span", null, rk.length > 1 && k ? `${rk.length}개 중 ${k}위` : "재미순 점수"));
  if (rk.length > 1 && k) meta.append(el("small", null, k === 1 ? `2위보다 ${n1(hlFun(it) - hlFun(rk[1]))}점 높음` : `1위와 ${n1(hlFun(rk[0]) - hlFun(it))}점 차이`));
  top.append(big, meta); box.append(top);
  if (!c) { box.append(el("span", "small", "이 구간은 상세 점수가 없습니다.")); return box; }
  const cv = x => x.c_base ? x.c_avgv || 0 : x.clipViews || 0, pc = v => `${Math.round(v * 100)}%`, nf = v => Number(v || 0).toLocaleString();
  const AX = [["채팅 폭발", x => +x.peak || 0, v => `평소의 ${v}배`], ["ㅋ 비율", x => +x.laugh || 0, pc],
    ["후원", x => +x.don || 0, v => `${v}건`], ["놀람 채팅", x => +x.wow || 0, pc], ["참여 인원", x => +x.users || 0, v => `${nf(v)}명`]];
  if (c.clips != null) AX.push(["클립 개수", x => +x.clips || 0, v => `${v}개`], ["클립 조회수", cv, v => `${nf(v)}회`]);
  AX.push(["상황", x => +x.bonus || 0, () => c.situ ? `${String(c.situ).padStart(2, "0")}형` + (c.situTags ? ` · ${c.situTags}` : "") : "맞는 상황 없음"]);
  const P = all.map(x => x.score).filter(Boolean);
  const pr = f => { const v = f(c); if (!v) return 0; const vs = P.map(f), lo = vs.filter(x => x < v).length, eq = vs.filter(x => x === v).length; return P.length ? (lo + eq / 2 + 0.5) / P.length : 1; };
  const tag = f => { const v = f(c); if (!v) return ["없음", "off"]; if (P.length < 2) return ["", ""]; const m = hlMed(P.map(f)); if (!m) return ["이 구간만", "up"];
    const r = v / m; return r >= 1.05 ? [`보통의 ${n1(r)}배`, "up"] : r <= 0.95 ? ["보통 이하", ""] : ["보통", ""]; };
  const NS = "http://www.w3.org/2000/svg", mk = (t, at) => { const e = document.createElementNS(NS, t); for (const k2 in at) e.setAttribute(k2, at[k2]); return e; };
  const W = 300, H = 236, cx = W / 2, cy = H / 2, R = 78, n = AX.length, ang = j => -Math.PI / 2 + j * 2 * Math.PI / n;
  const pt = (j, v) => [cx + Math.cos(ang(j)) * R * v, cy + Math.sin(ang(j)) * R * v];
  const poly = vals => vals.map((v, j) => pt(j, Math.max(0.03, Math.min(1, v))).map(q => q.toFixed(1)).join(",")).join(" ");
  const sv = mk("svg", {viewBox: `0 0 ${W} ${H}`, class: "radar", role: "img", "aria-label": AX.map(([nm, f]) => `${nm} ${tag(f)[0]}`).join(", ")});
  for (let g = 1; g <= 5; g++) sv.append(mk("polygon", {points: poly(AX.map(() => g / 5)), class: g === 5 ? "ring out" : "ring"}));
  AX.forEach((_, j) => { const [x, y] = pt(j, 1); sv.append(mk("line", {x1: cx, y1: cy, x2: x, y2: y, class: "spoke"})); });
  if (P.length > 1) sv.append(mk("polygon", {points: poly(AX.map(() => 0.5)), class: "med"}));
  sv.append(mk("polygon", {points: poly(AX.map(([, f]) => pr(f))), class: "me"}));
  AX.forEach(([nm, f], j) => { const [x, y] = pt(j, 1.16), c2 = Math.cos(ang(j)), s2 = Math.sin(ang(j));
    const t = mk("text", {x: x.toFixed(1), y: (y + 4 + (s2 > 0.5 ? 6 : s2 < -0.5 ? -4 : 0)).toFixed(1), "text-anchor": Math.abs(c2) < 0.25 ? "middle" : c2 > 0 ? "start" : "end", class: f(c) ? "lb" : "lb off"}); t.textContent = nm; sv.append(t); });
  const lg = el("div", "rlg"); lg.append(el("span", "me", "이 구간"), el("span", "med", "이 방송 보통"), el("span", "out", "바깥 = 이 방송 최고"));
  box.append(sv, lg);
  const list = el("div", "rows");
  for (const [nm, f, fmt] of AX) { const v = f(c), [txt, cls] = tag(f), r = el("div", "r" + (v ? "" : " off"));
    r.append(el("b", null, nm), el("small", null, fmt(v)), el("em", cls || null, txt)); list.append(r); }
  box.append(list);
  return box;
}
function hlTime(d) {
  if (Array.isArray(d.heatT) && d.heatT.length === 2) return {t0: +d.heatT[0], bin: +d.heatT[1]};
  if (d.dur > 0) { const t0 = d.dur * (d.from ?? 0) / 100, t1 = d.dur * (d.to ?? 100) / 100, n = Math.floor(t1 / 10) + 1 - Math.floor(t0 / 10);
    return {t0: Math.floor(t0 / 10) * 10, bin: Math.max(1, Math.floor(n / 300)) * 10}; }
  return null;
}
function hlGoto(id) {
  const d = highlights.find(x => x.id === curHl); if (!d) return;
  const all = d.items || [], sorted = hlSort === "fun" ? hlRanked(all) : [...all].sort((a, b) => a.s - b.s), per = hlN || all.length || 1;
  hlPage = Math.floor(Math.max(0, sorted.findIndex(x => x.id === id)) / per) + 1; hlOpen = id; hlVid.pause(); renderHl(true);
  document.querySelector(`.hl-card[data-id="${CSS.escape(id)}"]`)?.scrollIntoView({block: "start", behavior: "smooth"});
}
function hlOverview(d, all) {
  const box = $("hd-ov"), heat = d.heat || [], T = hlTime(d);
  box.hidden = !all.length; if (box.hidden) return;
  const sig = JSON.stringify([heat.length, heat[0], all.map(x => [x.id, x.s, x.e, x.level]), d.heatT, d.dur, hlOpen]);
  if (box.dataset.sig === sig) return; box.dataset.sig = sig; box.replaceChildren();
  const hasH = T && heat.length > 1, hz = hasH ? T.t0 + heat.length * T.bin : 0;
  const a = hasH ? T.t0 : 0, z = Math.max(hz, ...all.map(x => x.pe ?? x.e)) || 1, X = t => (t - a) / (z - a) * 100;
  const rk = hlRanked(all), head = el("div", "hd");
  head.append(el("b", null, "전체 하이라이트"), el("span", null, `${all.length}개 · 높이 = 점수`)); box.append(head);
  const tl = el("div", "tl"), lane = el("div", "lane");
  if (hasH) { const mx = Math.max(...heat, 1), NS = "http://www.w3.org/2000/svg", sv = document.createElementNS(NS, "svg"), pa = document.createElementNS(NS, "path");
    sv.setAttribute("viewBox", "0 0 100 40"); sv.setAttribute("preserveAspectRatio", "none"); sv.setAttribute("aria-hidden", "true"); sv.style.width = X(hz) + "%";
    pa.setAttribute("d", "M0 40 " + heat.map((v, i) => `L${((i + 0.5) / heat.length * 100).toFixed(2)} ${(40 - v / mx * 40).toFixed(2)}`).join(" ") + " L100 40Z"); sv.append(pa); lane.append(sv); }
  [...rk].reverse().forEach(it => { const j = rk.indexOf(it), v = hlFun(it), on = hlOpen === it.id;
    const b = el("button", "seg" + (on ? " on" : "") + (j < 3 ? " top" : ""));
    b.style.left = X(it.s) + "%"; b.style.width = Math.max(0, X(it.e) - X(it.s)) + "%"; b.style.height = Math.max(8, v * 10) + "%";
    b.style.opacity = String(on ? 1 : 0.45 + 0.55 * v / 10);
    if (j < 3) b.append(el("span", null, String(j + 1)));
    b.setAttribute("aria-label", `${j + 1}위 · ${it.title || "구간"} · 점수 ${v.toFixed(1)} · ${hms(it.s)}`); b.title = `${j + 1}위 · ${v.toFixed(1)}점 · ${hms(it.s)} · ${it.title || ""}`;
    b.onclick = () => hlGoto(it.id); lane.append(b); });
  tl.append(lane);
  const ax = el("div", "ax"), hrs = (z - a) / 3600, stp = hrs > 6 ? 2 : 1;
  for (let h = Math.ceil(a / 3600 / stp) * stp; h * 3600 <= z; h += stp) { const t = el("span", null, h + "시간"); t.style.left = X(h * 3600) + "%"; ax.append(t); }
  if (hrs < 1) { ax.replaceChildren(); for (const t of [a, z]) { const s2 = el("span", null, hms(t).replace(/^00:/, "")); s2.style.left = X(t) + "%"; ax.append(s2); } }
  tl.append(ax); box.append(tl);
  const op = all.find(x => x.id === hlOpen);
  box.append(el("p", "cap", op ? `${rk.indexOf(op) + 1}위 · ${op.title || "구간"} · ${hms(op.s)} · ${hlFun(op).toFixed(1)}점` : "막대를 누르면 그 구간으로 갑니다"));
}
function hlCard(d, it) {
  const rk = hlRanked(d.items || []).findIndex(x => x.id === it.id) + 1;
  const card = el("div", "hl-card" + (rk === 1 && (d.items || []).length > 1 ? " hot" : "")); card.dataset.id = it.id;
  const head = el("div", "hl-head"); head.setAttribute("role", "button"); head.tabIndex = 0; head.setAttribute("aria-expanded", String(hlOpen === it.id));
  const mid = el("div"), tb = el("b");
  if (rk) tb.append(el("span", "hl-rk", `${rk}위`));
  tb.append(it.title || "구간");
  if (it.level != null) tb.append(el("span", "hl-lv", (+it.level).toFixed(1)));
  mid.append(tb, el("span", "hl-tm"));
  if (it.why) { const w = it.why.replace(/\s*\([+-]?[\d.]+[^)]*\)/g, "").trim(); if (w) mid.append(el("p", "hl-why", w)); }
  head.append(mid, el("span", "chev", hlOpen === it.id ? "닫기 ▲" : "구간 확인 ▼"));
  head.onclick = () => { hlOpen = hlOpen === it.id ? null : it.id; hlVid.pause(); renderHl(true); };
  head.onkeydown = ev => { if (ev.key === "Enter" || ev.key === " ") { ev.preventDefault(); head.onclick(); } };
  card.append(head);
  if (hlOpen === it.id) {
    const chk = el("div", "hl-chk"); chk.append(hlScoreBox(it, d.items || []));
    if (it.pv) {
      const want = blob(it.pv); if (hlVid.dataset.src !== want) { hlVid.src = want; hlVid.dataset.src = want; }
      const bar = el("div", "hl-bar"); bar.append(el("div", "sel"), el("div", "ph"));
      const seek = ev => { const b = bar.getBoundingClientRect(); hlVid.currentTime = Math.min(1, Math.max(0, (ev.clientX - b.left) / b.width)) * (it.pe - it.ps); };
      bar.onpointerdown = ev => { bar.setPointerCapture(ev.pointerId); seek(ev); }; bar.onpointermove = ev => { if (ev.buttons) seek(ev); };
      hlVid.ontimeupdate = () => { const t = it.ps + hlVid.currentTime; bar.querySelector(".ph").style.left = (hlVid.currentTime / (it.pe - it.ps) * 100) + "%";
        if (hlStopAt != null && t >= hlStopAt) { hlVid.pause(); hlStopAt = null; } };
      const now = () => it.ps + hlVid.currentTime;
      const play = el("button", "primary", "▶ 구간 재생"); play.onclick = () => { const r = hlR(it); hlVid.currentTime = Math.max(0, r.s - it.ps); hlStopAt = r.e; hlVid.play(); };
      const nz = el("div", "hl-nudge");
      const btn = (t, f) => { const b = el("button", null, t); b.onclick = f; return b; };
      nz.append(el("span", null, "시작"), btn("−1초", () => hlSet(it, {s: hlR(it).s - 1})), btn("+1초", () => hlSet(it, {s: hlR(it).s + 1})), btn("지금 위치", () => hlSet(it, {s: now()})),
                el("span", null, "끝"), btn("−1초", () => hlSet(it, {e: hlR(it).e - 1})), btn("+1초", () => hlSet(it, {e: hlR(it).e + 1})), btn("지금 위치", () => hlSet(it, {e: now()})));
      const reset = el("button", "ghost", "처음 구간으로"); reset.onclick = () => { delete hlEd[it.id]; hlSave(); hlPaint(it); };
      chk.append(hlVid, bar, play, nz, reset);
    } else chk.append(el("p", "small", "미리보기가 아직 없습니다."));
    const a = el("a", "small", `${PLAT[d.platform || "chzzk"]}에서 이 시점 열기`); a.href = vodUrl(d.vod, hlR(it).s, d.platform); a.target = "_blank"; a.rel = "noopener"; chk.append(a);
    card.append(chk);
  }
  const act = el("div", "hl-act"), eb = el("button", "ghost", "편집"), dbt = el("button", "ghost dlb", "파일 만들기");
  eb.onclick = () => hlEdit(d, it, eb); dbt.onclick = () => hlDownload(d, it, dbt);
  act.append(eb, dbt); card.append(act);
  return card;
}
async function hlEdit(d, it, btn) {
  if (!db) return toast("연결되지 않았습니다");
  if (blockNew()) return;
  const r = hlR(it); btn.disabled = true; clearTimeout(hlSaveT);
  try {
    await db.doc("highlights/" + d.id).update({edits: structuredClone(hlEd), updatedAt: Date.now()});
    hlSrc = {title: it.title || `구간 ${hms(r.s)}`, pv: it.pv || null, s: r.s, e: r.e,
      source: {kind: "vod", platform: d.platform || "chzzk", vod: d.vod, s: r.s, e: r.e, hid: d.id, item: it.id}, members: []};
    $("n-title").value = hlSrc.title;
    if ([...$("n-preset").options].some(o => o.value === $("hd-preset").value)) $("n-preset").value = $("hd-preset").value;

    hlVid.pause(); paintHlSrc(); location.hash = "new";
    toast("편집에 영상을 넣었습니다");
  } catch (e) { toast("편집에 넣지 못했습니다: " + (e.code || e.message)); }
  finally { btn.disabled = false; }
}
function hlSetBusy(it, text) { if (text) hlBusy.set(it.id, text); else hlBusy.delete(it.id); hlPaint(it); }
async function hlDownload(d, it, btn) {
  if (!db) return toast("연결되지 않았습니다");
  if (hlBusy.has(it.id)) return;
  const st = hlDlState(d, it), r = hlR(it);
  if (st === "ready") return hlSaveFile(d, it);
  if (st === "wait") return;
  hlSetBusy(it, "파일 만들기 요청 중"); clearTimeout(hlSaveT);
  try {
    const q = $("hd-q").value;
    await db.doc("highlights/" + d.id).update({edits: structuredClone(hlEd), dl: {...(d.dl || {}), [it.id]: {s: r.s, e: r.e, q, at: Date.now()}}, updatedAt: Date.now()});
    await hlRequest(d.id, {step: "download", clips: [{id: it.id, s: r.s, e: r.e}], quality: q});
  } catch (e) { toast("요청하지 못했습니다: " + (e.code || e.message)); }
  finally { hlSetBusy(it, null); }
}
async function hlSaveFile(d, it) {
  const f = d.files?.[it.id]; if (!f || hlBusy.has(it.id)) return;
  try { const parts = [];
    for (let i = 0; i < f.pieces.length; i++) { hlSetBusy(it, `휴대폰에 저장하는 중 ${i + 1}/${f.pieces.length}`); parts.push(await (await fetch(blob(f.pieces[i].id))).blob()); }
    hlSetBusy(it, "휴대폰에 저장하는 중"); await saveBlob(new Blob(parts, {type: "video/mp4"}), f.name || `highlight_${hms(f.s).replace(/:/g, "")}.mp4`);
  } catch (e) { toast("저장하지 못했습니다: " + (e.code || e.message)); }
  finally { hlSetBusy(it, null); }
}
let cbUnsub = null;
const CB = {
  n: {on: () => PLAN === "pro" && !!hlSrc, list: () => (hlSrc.members ||= []), src: () => hlSrc.source, after: () => { paintCollab(); paintHlSrc(); }},
  p: {on: () => PLAN === "pro" && p0()?.source?.kind === "vod", list: () => (draft.collab ||= structuredClone(p0()?.source?.collab || [])), src: () => p0().source, after: () => paintPCollab()}};
const cbSay = (k, t) => { $(k + "-cb-st").hidden = !t; $(k + "-cb-st").textContent = t || ""; };
function cbRows(k, M, st) {
  const L = $(k + "-cb-list"); L.replaceChildren();
  M.forEach((m, i) => { const r = el("div", "cb-row"), t = el("div", "cb-t"), s2 = st?.[m.id];
    t.append(el("b", null, m.name || s2?.name || `${PLAT[m.platform]} ${m.vod || ""}`.trim()));
    t.append(el("span", "small", s2?.state === "ok" ? `싱크 맞춤 · ${s2.offset >= 0 ? "+" : ""}${(+s2.offset).toFixed(1)}초` : s2?.state === "error" ? s2.why || "싱크 실패" :
      m.vod ? (m.meta != null ? `대략 ${m.meta >= 0 ? "+" : ""}${(+m.meta).toFixed(0)}초 · 편집 시작 때 소리로 맞춤` : "편집 시작 때 싱크를 맞춥니다") : "편집 시작 때 같은 시간대 다시보기를 찾습니다"));
    const x = el("button", "cb-x"); x.type = "button"; x.innerHTML = ICON("x"); x.setAttribute("aria-label", (m.name || "멤버") + " 빼기");
    x.onclick = () => { M.splice(i, 1); CB[k].after(); }; r.append(t, x); L.append(r); });
}
function paintCollab() {
  paintNBp(); const box = $("n-cb"), on = CB.n.on(); box.hidden = !on; if (!on) return;
  const M = CB.n.list(); $("n-cb-n").textContent = M.length ? `${M.length}명` : "";
  if (!$("n-cb-plat").dataset.touched) $("n-cb-plat").value = hlSrc.source.platform || "chzzk";
  cbRows("n", M);
}
const pCollabChanged = () => { const p = p0(); return !!draft.collab && JSON.stringify(draft.collab) !== JSON.stringify(p?.source?.collab || []); };
function paintPCollab() {
  const p = p0(), tab = $("p-itabs").querySelector('[data-t="multi"]'), pro = PLAN === "pro"; tab.hidden = !pro;
  if (!pro && pTab === "multi") $("p-itabs").querySelector('[data-t="fb"]').click();
  if (!p || !pro) return;
  const on = CB.p.on(); $("p-cb").hidden = !on; $("p-cb-none").hidden = on; if (!on) return;
  const M = draft.collab || p.source.collab || [], st = Object.fromEntries((p.collab || []).map(c => [c.id, c]));
  $("p-cb-n").textContent = M.length ? `${M.length + 1}명` : ""; $("p-cb-chg").hidden = !pCollabChanged();
  if (!$("p-cb-plat").dataset.touched) $("p-cb-plat").value = p.source.platform || "chzzk";
  if (draft.collab) cbRows("p", draft.collab, st); else cbRows("p", CB.p.list(), st);
}
function cbChans(k, plat, chans) {
  const box = $(k + "-cb-chans"); box.hidden = !chans.length; box.replaceChildren();
  cbSay(k, chans.length ? "합방한 채널을 고르세요" : "찾은 채널이 없습니다");
  for (const ch of chans.slice(0, 8)) { const b = el("button", "chc"), m = el("div", "chm"), nm = el("div", "nm");
    nm.append(el("b", null, ch.name)); if (ch.verified) nm.append(el("span", "vf", "✓"));
    m.append(nm, el("span", "s1", ch.followers != null ? `팔로워 ${Number(ch.followers).toLocaleString("ko-KR")}` : ""));
    b.type = "button"; b.append(avatarEl(ch), m, el("span", "chgo", "›")); b.onclick = () => cbPick(k, plat, ch); box.append(b); }
}
async function cbPick(k, plat, ch) {
  if (!CB[k].on()) return;
  const x = {platform: plat, channel: String(ch.id), name: ch.name}, src = CB[k].src();
  const fv = P.findvod ? a => P.findvod(a) : P.hasTools ? a => kCall("findvod", a) : null;
  if (!fv) return cbAdd(k, x);
  $(k + "-cb-chans").hidden = true; cbSay(k, `${ch.name} · 같은 시간대 다시보기 찾는 중`);
  try {
    const r = await fv({platform: plat, channel: x.channel, main: {platform: src.platform || "chzzk", vod: String(src.vod)}, times: [src.s, (src.s + src.e) / 2, src.e]});
    if (!r?.ok) { cbSay(k, r?.why || "다시보기를 찾지 못했습니다"); $(k + "-cb-chans").hidden = false; return; }
    cbAdd(k, {...x, vod: r.vod, meta: r.meta});
  } catch (e) { cbAdd(k, x); }
}
function cbAdd(k, x) {
  if (!CB[k].on()) return; const M = CB[k].list(), src = CB[k].src();
  if (x.vod && (x.vod === String(src.vod) || M.some(m => m.vod === x.vod))) return toast("이미 들어 있는 다시보기입니다");
  if (x.channel && M.some(m => m.channel === x.channel)) return toast("이미 들어 있는 채널입니다");
  M.push({id: uid().slice(0, 8), name: "", vod: null, ...x}); $(k + "-cb-url").value = ""; $(k + "-cb-chans").hidden = true; cbSay(k, ""); CB[k].after();
}
for (const k of ["n", "p"]) {
  $(k + "-cb-plat").onchange = e => { e.target.dataset.touched = "1"; };
  $(k + "-cb-go").onclick = async () => {
    if (!CB[k].on()) return;
    const q = $(k + "-cb-url").value.trim(), plat = $(k + "-cb-plat").value; if (!q) return toast("채널 이름이나 다시보기 링크를 넣어 주세요");
    if (/^https?:|^\d{4,}$/.test(q)) { const v = vodNo(q, plat); if (!v) return toast("치지직이나 SOOP 다시보기 링크가 아닙니다"); return cbAdd(k, {platform: v.platform, vod: v.no}); }
    const btn = $(k + "-cb-go"); btn.disabled = true; cbSay(k, `${PLAT[plat]}에서 채널 찾는 중`); $(k + "-cb-chans").hidden = true;
    try {
      if (P.hasTools) { try { const r = await kCall("search", {platform: plat, q}); cbChans(k, plat, r.channels || []); return; } catch (e) { console.warn("cb search", e?.code || e); } }
      const qid = uid();
      await db.doc("searches/" + qid).set({platform: plat, q, state: "pending", statusText: `${PLAT[plat]}에서 찾는 중`, createdAt: Date.now(), updatedAt: Date.now()});
      if (cbUnsub) cbUnsub();
      cbUnsub = db.doc("searches/" + qid).onSnapshot(sn => { const S = sn.data(); if (!S || S.state === "pending") return;
        cbUnsub(); cbUnsub = null; if (S.state === "error") cbSay(k, S.statusText || "찾지 못했습니다"); else cbChans(k, plat, S.channels || []); }, e => console.warn(e));
      const rid = uid(); await db.doc("requests/" + rid).set({kind: "search", qid, state: "pending", createdAt: Date.now()}); await wake(rid, "search");
    } catch (e) { cbSay(k, "찾지 못했습니다: " + (e.code || e.message)); }
    finally { btn.disabled = false; }
  };
}
$("p-cb-reset").onclick = () => { delete draft.collab; paintPCollab(); };
function renderHl(force) {
  const d = highlights.find(x => x.id === curHl);
  if (!d) { $("hd-title").textContent = db ? "불러오는 중" : "연결 안 됨"; return; }
  if (hlEdFor !== d.id) { hlEdFor = d.id; hlEd = structuredClone(d.edits || {}); hlOpen = null; hlPage = 1; hlVid.pause(); }
  $("hd-title").textContent = d.title || "이름 없음"; $("v-hd").dataset.plat = d.platform || "chzzk";
  const chip = $("hd-chip"); chip.textContent = d.status === "preview" ? "구간 확인" : LABEL[d.status] || d.status || "대기"; chip.dataset.s = d.status || "queued";
  $("hd-text").textContent = d.statusText || ""; $("hd-time").textContent = ago(d.updatedAt);
  $("hd-vod").textContent = vodUrl(d.vod, null, d.platform); $("hd-vod").href = vodUrl(d.vod, null, d.platform);
  $("hd-req").textContent = `${d.from ?? 0}~${d.to ?? 100}%` + (d.prompt ? "\n" + d.prompt : "");
  const all = d.items || [], box = $("hd-items");
  $("hd-opts").hidden = $("hd-tools").hidden = !all.length;
  hlOverview(d, all);
  const sorted = hlSort === "fun" ? hlRanked(all) : [...all].sort((a, b) => a.s - b.s);
  const per = hlN || all.length || 1, pages = Math.max(1, Math.ceil(all.length / per));
  hlPage = Math.min(Math.max(1, hlPage), pages);
  const items = sorted.slice((hlPage - 1) * per, hlPage * per);
  const a0 = (hlPage - 1) * per + 1, a1 = (hlPage - 1) * per + items.length;
  $("hd-count").textContent = all.length ? `${all.length}개 중 ${a0}–${a1}` : "";
  const pg = $("hd-pager"); pg.hidden = pages < 2;
  if (pg.dataset.sig !== `${pages}/${hlPage}`) { pg.dataset.sig = `${pages}/${hlPage}`; pg.replaceChildren();
    const go = n => { hlPage = n; hlOpen = null; hlVid.pause(); renderHl(true); $("hd-tools").scrollIntoView({block: "start", behavior: "smooth"}); };
    const nav = (t, n, lab) => { const b = el("button", "ghost", t); b.setAttribute("aria-label", lab); b.disabled = n < 1 || n > pages; b.onclick = () => go(n); return b; };
    pg.append(nav("‹", hlPage - 1, "이전 페이지"));
    for (let n = 1; n <= pages; n++) { const b = el("button", "ghost", String(n)); if (n === hlPage) b.setAttribute("aria-current", "page"); b.onclick = () => go(n); pg.append(b); }
    pg.append(nav("›", hlPage + 1, "다음 페이지")); }
  const sig = JSON.stringify([items, d.vod, hlOpen, hlSort, hlN, hlPage]);
  if (force || box.dataset.sig !== sig) { box.dataset.sig = sig; box.replaceChildren();
    for (const it of items) box.append(hlCard(d, it));
    if (!items.length) box.append(el("div", "small", d.status === "done" || d.status === "preview" ? "뽑힌 구간이 없습니다." : "추출이 끝나면 여기에 구간 목록이 나옵니다.")); }
  for (const it of items) hlPaint(it);
}
var hlSort = "time", hlN = 10, hlPage = 1;
try { hlSort = localStorage.getItem("hl-sort") || "time"; hlN = +(localStorage.getItem("hl-n") ?? 10); } catch {}
function hlToolsPaint() { for (const b of $("hd-sort").children) b.setAttribute("aria-pressed", String(b.dataset.v === hlSort)); $("hd-n").value = String(hlN); }
hlToolsPaint();
$("hd-sort").onclick = e => { const b = e.target.closest("button"); if (!b) return; hlSort = b.dataset.v; hlPage = 1;
  try { localStorage.setItem("hl-sort", hlSort); } catch {} hlToolsPaint(); renderHl(true); };
function infoModal(id, open) {
  const m = $(id); clearTimeout(m._t);
  $(id + "-b").setAttribute("aria-expanded", String(open));
  if (open) { m.classList.remove("out"); m.hidden = false; void m.offsetWidth; m.classList.add("in"); $(id + "-x").focus(); return; }
  if (m.hidden) return;
  const done = () => { m.hidden = true; m.classList.remove("out"); };
  m.classList.remove("in");
  if (matchMedia("(prefers-reduced-motion:reduce)").matches) return done();
  m.classList.add("out"); m._t = setTimeout(done, 240);
}
$("ana-info-b").onclick = () => infoModal("ana-info", true);
$("ana-info-x").onclick = () => { infoModal("ana-info", false); $("ana-info-b").focus(); };
$("ana-info").addEventListener("click", e => { if (e.target === e.currentTarget) infoModal("ana-info", false); });
document.addEventListener("keydown", e => { if (e.key === "Escape" && !$("ana-info").hidden) infoModal("ana-info", false); });
$("hd-n").onchange = () => { hlN = +$("hd-n").value; hlPage = 1; try { localStorage.setItem("hl-n", String(hlN)); } catch {} renderHl(true); };
$("hd-back").onclick = () => { hlVid.pause(); location.hash = "hl"; };
$("hd-again").onclick = async () => {
  const d = highlights.find(x => x.id === curHl); if (!d || !db) return;
  const more = await sheet({title: "다시 추출", text: "구간을 새로 뽑습니다. 바꿀 점이 있으면 적어 주세요 (비워도 됩니다).", input: "", ok: "다시 추출"});
  if (more == null) return;
  try { await db.doc("highlights/" + d.id).update({status: "queued", statusText: "다시 추출 대기", updatedAt: Date.now()});
    await hlRequest(d.id, {step: "find", ...(more.trim() ? {more: more.trim()} : {})}); }
  catch (e) { toast("요청하지 못했습니다: " + (e.code || e.message)); }
};
$("hd-ren").onclick = () => { const d = highlights.find(x => x.id === curHl); if (d && db) rename("highlights", d, "title", "하이라이트"); };
$("hd-del").onclick = () => { const d = highlights.find(x => x.id === curHl); if (d) removeItem("highlights", d, "하이라이트", $("hd-del"), "hl"); };

for (const [seg, after] of [[$("src-file").parentElement, $("box-url")], [$("a-src"), $("a-box-link")], [$("s-src"), $("s-box-link")]]) {
  const sw = el("button", "swap"); sw.type = "button"; after.after(sw);
  const paint = () => { const link = seg.querySelectorAll("button")[1].getAttribute("aria-pressed") === "true"; sw.textContent = link ? "휴대폰 파일로 넣기" : "구글 드라이브 링크로 넣기"; };
  sw.onclick = () => { const bs = seg.querySelectorAll("button"); (bs[1].getAttribute("aria-pressed") === "true" ? bs[0] : bs[1]).click(); paint(); };
  paint();
}

route();
(async () => {
  const ok = await P.init(); if (!ok) { $("conn").textContent = "오프라인"; $("conn").className = "pill err"; return; }
  db = P.db; assets = P.files;
  if (db && P.plan) P.plan().then(applyPlan).catch(e => console.warn("plan", e));
  if (!db) { $("conn").textContent = "로그인 필요"; $("conn").className = "pill";
    return; }
  if (P.session) {
    loadSess();
  }
  const timer = setTimeout(() => { $("conn").textContent = "느림"; }, 10000);
  db.collection("projects").orderBy("updatedAt", "desc").limit(100).onSnapshot(s => {
    clearTimeout(timer); $("conn").textContent = needSetup ? "세션 연결 안 됨" : "연결됨"; $("conn").className = needSetup ? "pill err" : "pill ok";
    projects = s.docs.map(d => ({id: d.id, ...d.data()})).filter(p => p.source || !(p.sid || p.request || presets.some(x => x.id === p.id))); render();
  }, e => { clearTimeout(timer); $("conn").textContent = "오류"; $("conn").className = "pill err"; console.warn(e); });
  db.collection("presets").orderBy("updatedAt", "desc").limit(100).onSnapshot(s => {
    presets = s.docs.map(d => ({id: d.id, ...d.data()})); render(); dropShares();
  }, e => console.warn(e));
  if (hFindQueued) { hFindQueued = null; hFind(); }
  db.collection("requests").orderBy("createdAt", "desc").limit(30).onSnapshot(s => {
    jobs = s.docs.map(d => ({id: d.id, ...d.data()})); renderJobs(); autoWake(); const pp = p0(); if (pp) uiPsave(pp);
  }, e => console.warn(e));
  const pull = async () => {
    const sdk = (c, f, n) => { const x = db.collection(c).orderBy(f, "desc").limit(n);
      return Promise.race([x.get({source: "server"}), new Promise((_, no) => setTimeout(() => no(new Error("timeout")), 8000))]).catch(() => x.get()).then(s => s.docs.map(d => ({id: d.id, ...d.data()}))); };
    const rd = (c, f, n) => P.list ? P.list(c, f, n).catch(e => { console.warn(e); return sdk(c, f, n); }) : sdk(c, f, n);
    try { jobs = await rd("requests", "createdAt", 30); renderJobs(); autoWake(); } catch (e) { console.warn(e); }
    try { projects = (await rd("projects", "updatedAt", 100)).filter(p => p.source || !(p.sid || p.request || presets.some(x => x.id === p.id))); render(); } catch (e) { console.warn(e); }
  };
  document.addEventListener("visibilitychange", () => { if (!document.hidden) pull(); });
  addEventListener("online", pull); addEventListener("focus", pull);
  setInterval(() => { if (!document.hidden && (jobs.some(r => BUSY.has(r.state)) || !$("joblog").hidden)) pull(); }, 10000);
  db.collection("highlights").orderBy("updatedAt", "desc").limit(100).onSnapshot(s => {
    highlights = s.docs.map(d => ({id: d.id, ...d.data()})); render(); freeDropped(); housekeep();
  }, e => console.warn(e));
  freeAllTaken();
  loadModelCfg();
})();
$("p-video").addEventListener("loadedmetadata", () => { const v = $("p-video"); if (v.videoWidth) $("stage").classList.toggle("wide", v.videoWidth > v.videoHeight); });
