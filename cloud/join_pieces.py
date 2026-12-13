import base64, sys

out, want, parts = sys.argv[1], int(sys.argv[2]), sys.argv[3:]
n = 0
with open(out, "wb") as f:
    for p in parts:
        enc, path = p.split(":", 1)
        data = open(path, "rb").read()
        if enc == "b64":
            data = base64.b64decode(data)
        f.write(data); n += len(data)
print(("OK %d bytes" if n == want else "SIZE MISMATCH %d != expected") % n, *([] if n == want else [want]))
sys.exit(0 if n == want else 1)
