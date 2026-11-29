# Lily Tower

A full-screen website showing a time-lapse of the Lily Tower being built on a London riverside plot,
from the empty fenced site to the finished tower lit up at night.

## Layout

| Path | Contents |
|---|---|
| `site/` | The website: `index.html` (film, poster, Pause / Replay, reduced-motion still) |
| `studio/flow/` | Google Flow take review: `review.py` (contact sheets, end-frame and motion checks) and `REVIEW.md` (take-by-take log) |
| `studio/prep/` | Plate, matte and tower-texture preparation for the procedural preview |
| `studio/scene/` | Procedural canvas renderer used for the first preview |
| `studio/render.mjs`, `studio/verify.mjs`, `studio/serve.mjs` | Frame renderer, automated site checks, local server |

Images and video are not in the repository. To run the site, put these files in `site/media/`:
`lily-film.mp4`, `lily-film-1440.mp4`, `poster-day.jpg` and `poster-night.jpg`.
The reference frames `01`–`04` go in the project root.

    node studio/serve.mjs site 8424      # http://localhost:8424/
    node studio/verify.mjs               # site checks (needs: cd studio && npm install)
