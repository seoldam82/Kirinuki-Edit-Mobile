const CFG = window.KIRINUKI_CONFIG || {};
const P = {
  name: "web", db: null, files: null, hasTools: true, canSave: true, user: null, _token: null,
  async init() {
    if (!window.firebase || !CFG.firebase) return false;
    const own = !/^(localhost|127\.)/.test(location.hostname);
    firebase.initializeApp({...CFG.firebase, ...(own ? {authDomain: location.host} : {})});
    const auth = firebase.auth();
    try { await auth.getRedirectResult(); }
    catch (e) { console.warn("redirect sign-in", e.code); setTimeout(() => typeof toast === "function" && toast("로그인하지 못했습니다: " + e.code), 500); }
    this.user = await new Promise(res => { const off = auth.onAuthStateChanged(u => { off(); res(u); }); });
    if (!this.user) return true;
    auth.onIdTokenChanged(async u => { if (u) this._setToken(await u.getIdToken()); });
    this._setToken(await this.user.getIdToken());
    const fs = firebase.firestore(), root = "users/" + this.user.uid + "/";
    this.db = { doc: p => fs.doc(root + p), collection: p => fs.collection(root + p) };
    this.files = {
      upload: async (blob, opts = {}) => {
        const type = opts.type || blob.type || "application/octet-stream";
        const r = await this._api("/api/files", {method: "POST", body: JSON.stringify({type, size: blob.size, kind: opts.kind})});
        const {id, putUrl} = await r.json();
        const up = await fetch(putUrl, {method: "PUT", headers: {"content-type": type}, body: blob});
        if (!up.ok) throw Object.assign(new Error("upload"), {code: "store_unavailable"});
        return {id, url: this.fileUrl(id), sizeBytes: blob.size, contentType: type};
      },
      delete: async id => { await this._api("/api/files?id=" + encodeURIComponent(id), {method: "DELETE"}); },
    };
    return true;
  },
  async signIn() {
    const auth = firebase.auth(), gp = new firebase.auth.GoogleAuthProvider();
    try { await auth.signInWithPopup(gp); location.reload(); }
    catch (e) {
      if (!/popup-blocked|operation-not-supported|popup-closed-by-user|cancelled-popup/.test(e.code || "")) throw e;
      await auth.signInWithRedirect(gp);
    }
  },
  signOut() { return firebase.auth().signOut().then(() => location.reload()); },
  async list(coll, field, n) {
    const u = firebase.auth().currentUser; if (!u) throw new Error("signed_out");
    const pid = firebase.app().options.projectId, base = `projects/${pid}/databases/(default)/documents/users/${u.uid}`;
    const body = {structuredQuery: {from: [{collectionId: coll}], orderBy: [{field: {fieldPath: field}, direction: "DESCENDING"}], limit: n}};
    const r = await fetch(`https://firestore.googleapis.com/v1/${base}:runQuery`, {method: "POST", cache: "no-store", signal: AbortSignal.timeout(8000),
      headers: {"content-type": "application/json", authorization: "Bearer " + await u.getIdToken()}, body: JSON.stringify(body)});
    if (!r.ok) throw new Error("http_" + r.status);
    const val = v => "stringValue" in v ? v.stringValue : "integerValue" in v ? Number(v.integerValue) : "doubleValue" in v ? v.doubleValue
      : "booleanValue" in v ? v.booleanValue : "nullValue" in v ? null : "timestampValue" in v ? Date.parse(v.timestampValue)
      : "arrayValue" in v ? (v.arrayValue.values || []).map(val) : "mapValue" in v ? obj(v.mapValue.fields) : "referenceValue" in v ? v.referenceValue : null;
    const obj = f => Object.fromEntries(Object.entries(f || {}).map(([k, v]) => [k, val(v)]));
    const j = await r.json(); if (!Array.isArray(j) || j.some(x => x.error)) throw new Error("query");
    return j.filter(x => x.document).map(x => ({id: x.document.name.split("/").pop(), ...obj(x.document.fields)}));
  },
  _setToken(t) {
    this._token = t; document.cookie = `kt=${t}; Path=/api; Max-Age=3600; Secure; SameSite=Strict`;
  },
  async _api(url, init = {}) {
    const r = await fetch(url, {...init, headers: {"content-type": "application/json", ...(this._token ? {authorization: "Bearer " + this._token} : {}), ...(init.headers || {})}});
    if (!r.ok) { let j = null; try { j = await r.clone().json(); } catch {}
      throw Object.assign(new Error(j?.message || url), {code: j?.error === "quota" ? "quota" : r.status === 404 ? "not_found" : "http_" + r.status}); }
    return r;
  },
  fileUrl: id => "/api/file?id=" + encodeURIComponent(id),
  download(id, name) {
    const a = document.createElement("a"); a.href = this.fileUrl(id) + "&dl=" + encodeURIComponent(name); a.download = name;
    document.body.append(a); a.click(); a.remove();
  },
  async save(filename, data) {
    const a = document.createElement("a"), u = URL.createObjectURL(data);
    a.href = u; a.download = filename; document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(u), 60_000);
  },
  pageUrl: () => location.origin + location.pathname,
  async sweep(quick) { const r = await this._api("/api/sweep" + (quick ? "?quick=1" : ""), {method: "POST"}); if (!r.ok) throw new Error("sweep " + r.status); return r.json(); },
  async plan(files) { const r = await this._api("/api/plan" + (files ? "?files=1" : "")); if (r.status === 401 && (await r.clone().json().catch(() => ({}))).error === "wiped") { toastWiped(); await firebase.auth().signOut().catch(() => {}); setTimeout(() => location.reload(), 2500); throw new Error("wiped"); } if (!r.ok) throw new Error("plan " + r.status); return r.json(); },
  shares: {
    make: async (sid, renew) => { const r = await P._api("/api/share", {method: "POST", body: JSON.stringify({sid, renew: !!renew})}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || "share " + r.status), {code: j.error}); return j; },
    stop: async sid => { const r = await P._api("/api/share", {method: "DELETE", body: JSON.stringify({sid})}); if (!r.ok && r.status !== 404) throw new Error("unshare " + r.status); },
    info: async code => { const r = await fetch("/api/share?code=" + encodeURIComponent(code), {cache: "no-store"}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || "info " + r.status), {code: j.error}); return j; },
    take: async code => { const r = await P._api("/api/share", {method: "POST", body: JSON.stringify({code})}); const j = await r.json().catch(() => ({})); if (!r.ok) throw Object.assign(new Error(j.error || "take " + r.status), {code: j.error}); return j; },
  },
  async findvod(args) { return (await this._api("/api/findvod", {method: "POST", body: JSON.stringify(args)})).json(); },
  async tool(name, args) { return (await this._api("/api/tools", {method: "POST", body: JSON.stringify({name, args})})).json(); },
  session: {
    status: async () => (await P._api("/api/session")).json(),
    saveRoutine: async (routineId, routineToken) => (await P._api("/api/session", {method: "POST", body: JSON.stringify({routineId, routineToken})})).json(),
    test: async () => (await P._api("/api/session", {method: "POST", body: JSON.stringify({test: true})})).json(),
    newKey: async () => (await P._api("/api/session", {method: "POST", body: JSON.stringify({newKey: true})})).json(),
  },
  async wake({rid, kind, text}) {
    try { const r = await this._api("/api/wake", {method: "POST", body: JSON.stringify({rid, kind, text})}); let j = {}; try { j = await r.json(); } catch {} return j.fired === false ? "queued" : null; }
    catch (e) { return e.code || "network"; }
  },
};

function toastWiped() { try { (window.toast || alert)("30일 동안 사용하지 않아 계정이 초기화되었습니다. 다시 로그인해 주세요."); } catch {} }
