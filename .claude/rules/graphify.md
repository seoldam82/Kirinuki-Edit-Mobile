---
paths:
  - "apps/mobile/{src,api,lib}/**"
  - "dashboard/**"
---

# Graphify 0.9.133 (code map, on demand). Delete this file to turn it off.

For work on the app and dashboard code only. Video edit runs do not need it.

Use it to see what a function calls and which named functions call it before reading a large file such as `apps/mobile/src/app.js`. Run from the repository root (the package name has a double y):

    uvx -q --from graphifyy==0.9.133 graphify update . --no-cluster     # build or refresh, under 10 s, no model calls
    uvx -q --from graphifyy==0.9.133 graphify explain "finalReq()"
    uvx -q --from graphifyy==0.9.133 graphify query "how does highlight search load results" --budget 800

- The map misses calls made inside button and event handlers, so find every caller with `grep` before changing a shared function.
- Do not run `explain` on a whole file, and keep `--budget`: the output can cost more than reading the code.
