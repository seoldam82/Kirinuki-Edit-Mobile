import base64, gzip, json, sys
import numpy as np
from tokenizers import Tokenizer
d = sys.argv[1]
B = b"ABzY8gWO1E0{>%R7(9S+Kn!D~%ngiGaR?*L!iJG9p-nab0JQ=-{D1-g00"
a = np.frombuffer(gzip.decompress(base64.b85decode(B)), dtype=bool).reshape(32, 20)
tk = Tokenizer.from_file(f"{d}/tokenizer.json")
langs = ("en zh de es ru ko fr ja pt tr pl ca nl ar sv it id hi fi vi he uk el ms cs ro da hu ta no th ur hr bg lt la mi "
         "ml cy sk te fa lv bn sr az sl kn et mk br eu is hy ne mn bs kk sq sw gl mr pa si km sn yo so af oc ka be tg sd gu "
         "am yi lo uz fo ht ps tk nn mt sa lb my bo tl mg as tt haw ln ha ba jw su yue").split()
enc = lambda s: tk.encode(s, add_special_tokens=False).ids
sym = list('"#()*+/:;<=>@[\\]^_`{|}~「」『』') + "<< >> <<< >>> -- --- -( -[ (' (\" (( )) ((( ))) [[ ]] {{ }} ♪♪ ♪♪♪".split()
misc = set("♩♪♫♬♭♮♯")
r = {enc(" -")[0], enc(" '")[0]}
for s in sym + list(misc):
    for t in (enc(s), enc(" " + s)):
        if len(t) == 1 or s in misc: r.add(t[0])
json.dump({"alignment_heads": [[int(l), int(h)] for l, h in zip(*np.nonzero(a))],
           "lang_ids": [tk.token_to_id(f"<|{l}|>") for l in langs],
           "suppress_ids": sorted(r), "suppress_ids_begin": [220, tk.token_to_id("<|endoftext|>")]},
          open(f"{d}/config.json", "w"), indent=1)
print("ok")
