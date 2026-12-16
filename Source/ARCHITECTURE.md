# FlowChartCreation – architecture (v3.0.0)

## The idea

Two deliverables, both with **nothing to install** for the people who use them:

1. **One HTML file** (`FlowChartCreation.html`) that works offline from a double-click – the whole app, its libraries and
   its guides inside.
2. **A small LAN server** (`server.py`, plain Python 3, standard library only) for sharing, editing together, history and
   AI agents (through the MCP connector `fcc_mcp.py`).

The source is split into readable files; `build.py` joins them into the single file. What the user receives is the same
kind of file as always.

```
src/index.html ─┐
src/styles.css ─┤
src/app/01…16  ─┼─ build.py ──► dist/FlowChartCreation/FlowChartCreation.html ─┐
src/engine/*.js ┤   (stops if a twin disagrees)                                 ├─ package.py ──► FlowChartCreation.zip
node_modules   ─┘                                                               │   (+ CHECKSUMS.sha256)
server_src/ (server.py, workflow_text.py, fcc_mcp.py, guides, docs) ────────────┘
```

## The app (browser)

The application is one script made of 16 files, joined in file-name order. They share one global scope, so the order
matters: a file may use what an earlier file defines.

| File | Holds | Main objects |
|---|---|---|
| `01_config.js` | version constants, limits, themes, small constants | `APP_VERSION`, `LIMITS`, `THEMES` |
| `02_i18n.js` | every text of the interface in English and Hebrew, and `t()` | `I18N`, `t` |
| `03_presets.js` | Mermaid examples and workflow templates | `PRESETS`, `WF_TEMPLATES` |
| `04_state_model.js` | the app state, the chart model, helpers, browser storage, the library, validation | `S`, `Model`, `Util`, `Store`, `Docs`, `Valid` |
| `05_editor.js` | the text editor (indentation, line numbers, helper buttons) | `Editor` |
| `06_render_view.js` | drawing with Mermaid + the level layout, zoom and pan | `Render`, `View` |
| `07_export_files.js` | PNG / PDF / SVG / code export, save folders, open / save files | `Export`, `SaveDir`, `Files` |
| `08_net_live.js` | talking to the server, editing together | `Net`, `Live` |
| `09_subflows.js` | sub-flows, shared sub-flow updates, notes | `Subs`, `Updates`, `Notes` |
| `10_colors.js` | block colours per type | `Colors` |
| `11_guides.js` | the built-in guides (README / agent guide) | `Guides` |
| `12_review.js` | change history, review links | `Audit`, `Review` |
| `13_ui.js` | menus, dialogs, panels, language switch | `UI` |
| `14_tests.js` | the built-in self-tests (Self-test button, `?selftest=1`) | `Tests` |
| `15_app.js` | start-up and the top-level actions | `App` |
| `16_charts.js` | the readable chart file, and owner mode: on the server's own computer the charts are files there (saving, outbox, changes from elsewhere, library window, network and share windows) | `ChartFile`, `Owner`, `OwnerLib` |

`S` holds the state of the open chart and the settings; most modules read and update it. A change to `S.doc` is followed
by `Model.sync()` and a redraw (`Render.run()`).

### Engines (`src/engine`)

| File | Role | Twin |
|---|---|---|
| `simple.js` | workflow text → checker result: blocks, arrows, problems (with "did you mean"), Mermaid code, layout data (`levels`) | `server_src/workflow_text.py` |
| `levels.js` | the level layout: Mermaid draws the blocks; `Levels.apply` moves them into rows and draws every arrow, label, lane and band | – |
| `arrows.js` | arrow drawing for charts written in Mermaid code (and the fallback if the level layout cannot run) | – |
| `live.js` | operations for editing together (transform, compose, client state machine) | the operations in `server_src/server.py` |

### Drawing a workflow chart

1. `Simple.compile` turns the text into blocks, arrows and layout data.
2. Mermaid draws the blocks (shapes, text, colours).
3. `Levels.apply` places the blocks by level and draws the arrows by the rules:
   - down a level: bottom → top
   - loops and same-level arrows: side → side, never on top of another arrow (the chart widens only as needed)
   - arrows end on the block's real outline, and on a question block's tip
4. Labels are placed last, clear of blocks, lines and other labels.

## The server

`server.py` (standard library only) stores each chart as a JSON file with a version history, serves the app, relays
editing together, checks every save with `workflow_text.py` (the server is the authority), and offers the agent API.
`fcc_mcp.py` is the MCP connector an AI agent app starts; it talks to the server's agent API with a key.

## Twins and their guards

Two pieces of logic exist in both JavaScript (browser, instant feedback, works without the server) and Python (server,
the authority):

| Twin | Guard | Runs |
|---|---|---|
| workflow checker | `parity/cases.json`: 7006 cases compared field by field, layout data included | every build |
| live-editing operations | `parity/ot_parity.py`: 4000 random concurrent edits, same operations and same text | every build |

A build stops when either guard fails, so the two sides cannot drift apart unnoticed.

## Tests

`tests/run_all.py` runs everything (see BUILD.md). The self-tests live inside the app so a user can run them too;
`tests/bilingual.py` and `tests/api_bilingual.py` run every feature in English and Hebrew; `tests/prove_same.py` proves
that a restructured build behaves like the previous one.
