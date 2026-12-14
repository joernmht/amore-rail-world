---
name: add-layer
description: Add a new layer (a way of looking at the same map) to our rail world. Use whenever Jörn asks for a new layer, view, lens or perspective, e.g. "add a layer for tokens", "show the conflicts", "a layer for the agent".
---

# Add a layer

A layer is one entry in `data/layers.json` plus a drawing function in `map.js`. The projector and the
phone show every layer as a button, at once.

1. Add the entry: `{"id": "tokens", "title": "Tokens", "lens": "tokens", "about": "one sentence: what this layer shows"}`
   (`lens` = name of the function in `LENS` inside `map.js`). Keep the "World" layer first.
2. If a prepared lens fits, use it and create the data it needs (table below). Do not rewrite it.
3. Otherwise write a new function in the `LENS` object of `map.js`: small, built from the helpers that are
   already there (`drawTracks(alpha)`, `drawStations(alpha)`, `drawTrain(tr, colour)`, `trains(t)`, `chip`,
   `txt`, `title(name, subtitle)`, `bottomChips`, `stations()`, `geo`, `X()`/`Y()`, colours `C`). Dim the
   world, then draw the ONE thing the layer is about. Few words on the map. Run `node --check map.js`.
4. Commit and push. Answer with one sentence: what the layer shows.

## Prepared lenses

| lens | shows | needs |
|---|---|---|
| `tokens` | station names split into the model's real tokens, the world file's token count | nothing |
| `prob` | next-token probabilities as line widths, temperature | call `mcp__lab__next_station(at, came_from)` once |
| `model` | single track as shared resource, conflicts, the MILP's solution | `data/timetable.json`; then `data/conflicts.json`, `data/solution.json` |
| `agent` | what an agent sees (a window) and its tools as levers | optional `data/dispatch.json`; tools from `mcp.json` |

## Data files (minutes after midnight)

`data/timetable.json`: `{"trains": [{"id": "RE 1-1", "service": "RE 1", "stops": [{"station": "DD", "dep": 360}, {"station": "PI", "arr": 368, "dep": 369}, {"station": "EL", "arr": 377}]}]}`
`data/conflicts.json`: `{"conflicts": [{"a": "EL", "b": "WM", "trains": ["RE 1-1", "RE 1-2"], "from": 372, "to": 380}]}`
`data/solution.json`: `{"total_delay_min": 12, "trains": [ …same shape as the timetable, new times… ]}`
`data/dispatch.json`: `{"total_delay_min": 20, "decisions": [{"time": 372, "at": "EL", "train": "RE 1-2", "tool": "hold_train", "minutes": 6, "think": "…"}], "trains": [ …resulting timetable… ]}`

Computation goes into Python scripts under `scripts/` (PuLP 4.3 with `pulp.HiGHS(msg=False)`; its API
differs from PuLP 3, check `help` when a call fails). Running time: about 1 minute per 3 map units.
An LLM for your scripts (e.g. a dispatcher that decides freely): `POST http://127.0.0.1:8804/api/llm`,
OpenAI-style body `{"messages": [...], "temperature": 0.3, "tools": [...]}`; the key stays on the server.
