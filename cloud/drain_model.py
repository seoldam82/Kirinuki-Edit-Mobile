import json, os, sys
doc, pd = sys.argv[1], sys.argv[2]
d = json.load(open(doc)); MD = f"/home/user/models/{d['model']}"; os.makedirs(MD, exist_ok=True)
part = f"{MD}/{d['file']}.part"; TK = f"{MD}/taken_{d['file']}.json"
if not os.path.exists(part): open(part, "wb").close()
if d["model"] == "large-v3" and d["file"] == "model.bin" and not os.path.exists(TK): TK = f"{MD}/taken.json"
tk = json.load(open(TK)) if os.path.exists(TK) else []
have = os.path.getsize(part)
for p in d["pieces"][len(tk):]:
    import glob, base64
    fs = glob.glob(os.path.join(pd, p["id"] + ".*"))
    if not fs: break
    f = fs[0]; b = open(f, "rb").read()
    if p.get("enc") == "b64": b = base64.b64decode(b)
    assert len(b) == p["size"], (p, len(b))
    with open(part, "ab") as o: o.write(b)
    os.remove(f); tk.append(p["id"]); have += p["size"]
json.dump(tk, open(TK, "w"))
ex = f"{MD}/extra.json"
json.dump({"taken": tk + (json.load(open(ex)) if os.path.exists(ex) else [])}, open(os.path.join(pd, "upd.json"), "w"))
nxt = [p["id"] for p in d["pieces"][len(tk):]]
print(f"have {have/2**20:.0f}/{d['size']/2**20:.0f} MB taken {len(tk)} pieces {len(d['pieces'])} done {d.get('done')}")
print(" ".join(nxt))
