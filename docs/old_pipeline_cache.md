Moved word for word from the root CLAUDE.md on 2026-12-25. Only for the old pipeline scripts.

## Rendering uses a piece cache (old pipeline)

`piece_cache.py` renders each piece separately and re-renders only what changed.

    build_edit.py       render pieces (layer 1) and join them into body.mkv
    apply_captions.py   burn captions per piece (layer 2) and join into the final

A full render of the main episode takes 1 min 48 s; with the cache, 3 s. Fixing one caption re-renders only the pieces
under it (usually 1-2). Joining is `-c copy`, no re-encode. Cache entries unused for 7 days are deleted automatically.

Moving a cut shifts every later caption's final time, so the later pieces are re-rendered too - unavoidable.
