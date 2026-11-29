# Lily Tower film: editable project

The two reference images in the project root are never modified.

| Path | What it is |
|---|---|
| `studio/prep/prep.py` | Builds every plate, matte, tower texture and geometry table from the two references into `studio/assets/` |
| `studio/prep/people_boxes.json` | Hand-checked boxes of baked-in people removed from each plate |
| `studio/scene/scene.js` | The film: timeline, lighting, tower assembly, cranes, boats, wakes, walkers. Deterministic `render(t)` |
| `studio/scene/index.html` | Interactive scrubber for the scene (serve `studio/`, open `/scene/`) |
| `studio/render.mjs` | Renders frames in headless Chrome and encodes them with ffmpeg |
| `studio/verify.mjs` | Automated website checks (autoplay, controls, reduced motion, framing) |
| `studio/serve.mjs` | Local static server with byte-range support |
| `site/` | The website (`index.html`, `media/`) |

Commands (from the project root):

    .venv/bin/python studio/prep/prep.py                       # rebuild assets
    node studio/render.mjs --w 1280 --crf 27 --out site/media/lily-preview.mp4      # preview (about 30 s)
    node studio/render.mjs --stills 0,12,23.9                  # single frames into studio/debug/stills
    node studio/serve.mjs site 8424                            # website at http://localhost:8424/
    node studio/serve.mjs studio 8425                          # scrubber at http://localhost:8425/scene/
    node studio/verify.mjs                                     # site checks

The final high-resolution render has not been made yet. For example:
`node studio/render.mjs --w 1920 --crf 20 --out site/media/lily-1080.mp4`
