const ARTIFACT_URL = "https://claude.ai/artifact/XbBfaCcT7M8C6nph2ks4mk";
const TOOLS_CONNECTOR = "Kirinuki";
const TRIGGER_CONNECTOR = "Claude Code Remote";
const P = {
  name: "artifact", db: null, files: null, hasTools: false, canSave: false, _mcp: null, _dl: null,
  async init() {
    const c = window.claude; if (!c || !c.use) return false;
    [this.db, this.files, this._mcp, this._dl] = await Promise.all(["db", "assets", "mcp", "downloads"].map(n => c.use(n)));
    this.hasTools = !!this._mcp; this.canSave = !!this._dl;
    return true;
  },
  fileUrl: id => "/_blob/" + encodeURIComponent(id),
  save(filename, data) { return this._dl.save({filename, data}); },
  pageUrl: () => ARTIFACT_URL,
  async plan() {
    const u = await window.claude.use("user"), own = u ? ((await u.isOwner().catch(() => false)) ?? false) : false;
    return own ? {plan: "pro", limits: {open: 5, hlMax: 600, hl: 10}} : {plan: "standard", limits: {open: 1, hlMax: 180, hl: 5}};
  },
  async tool(name, args) {
    const r = await this._mcp.callTool(TOOLS_CONNECTOR, name, args, {cache: false});
    const d = r?.structuredContent ?? r?.payload ?? (() => { try { return JSON.parse(r?.content?.[0]?.text); } catch { return null; } })();
    if (!d || r?.isError) throw new Error("tool");
    return d;
  },
  async wake({text, triggerId}) {
    if (!this._mcp) return "no_connector";
    if (!triggerId) return "no_trigger";
    let why = "error";
    for (let i = 0; i < 2; i++) {
      try { await this._mcp.callTool(TRIGGER_CONNECTOR, "fire_trigger", {trigger_id: triggerId, text}, {cache: false}); return null; }
      catch (e) { why = (e && e.code) || "error"; console.warn("fire_trigger", why); }
    }
    return why;
  },
};
