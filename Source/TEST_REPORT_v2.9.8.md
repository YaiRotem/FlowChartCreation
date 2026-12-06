# FlowChartCreation 2.9.8 – test report (candidate, 6 Dec 2026)

2.9.8 = the 2.9.7 app with the source split into readable files, arrows that touch every block (question blocks on their
tip), and a test set that runs with one command. All 13 test sets pass, in English and in Hebrew.

## 1. The refactor changes nothing (proof against 2.9.7)

`tests/prove_same.py` compares the two built files part by part: the syntax tree of every script (layout, comments and
quote style do not count, any code change does), the minified styles, the page markup and the embedded guides.

- **Stage 1 – the split and formatted source, built with the 2.9.7 layout file:** every part **SAME** as 2.9.7.
- **Stage 2 – 2.9.8 as delivered:**

```
same      markup
same      styles
same      About block
same      boot watchdog
same      Mermaid
same      checker (simple.js)
same      arrows (arrows.js)
DIFFERENT layout (levels.js)
same      live editing (live.js)
DIFFERENT guides
same      jsPDF
DIFFERENT application (src/app)

RESULT: DIFFERENT: layout (levels.js), guides, application (src/app)
```

The application differs only inside `Tests` (the self-tests: a new outline check and new tests – `edgeCheck`, `defs`);
`layout (levels.js)` holds the arrow fix; `guides` holds the updated README / agent guide text. Checked that the proof
catches changes: a one-character change in the code and one in the styles were both reported.

## 2. The arrow fix

| Case | 2.9.7 | 2.9.8 |
|---|---|---|
| Extra arrows on a question block's top / bottom | ended beside the tip, in empty space | on the tip; arrows meeting at a tip join just before it |
| Arrows on rounded, data (cylinder), input (parallelogram) blocks | could end on the outer frame, floating | end on the real outline |
| Input blocks | taken for question blocks (4 corners) | told apart |
| Start of a two-way arrow | its arrowhead poked about 5 px into the block | starts one arrowhead away, like the end |

Measured on a test chart in 4 directions: 26 arrow ends off the shape in 2.9.7, 0 in 2.9.8. The check is now a permanent
self-test and part of the bilingual test (every scenario, both languages, 4 directions).

Open observation (not changed): a two-way arrow to the next level shares the start stub with the normal arrows below its
block, so that stub looks two-way. It can get its own start point if wanted.

## 3. Full run (`python tests/run_all.py --compare 2.9.7.html`)

```
PASS  build (+ checker and live-editing twins agree)             built 2.9.8 4184 KB  mermaid 10.9.3 jspdf 2.5.2 | escaped 4 control chars  (4s)
PASS  package                                                    zip 2461 KB  (0s)
PASS  file check (CHECKSUMS.sha256)                              28/28 files OK
PASS  self-tests, app in English, served                         TOTAL 59 self-tests: 59 pass, 0 skipped, 0 failed  (13s)
PASS  self-tests, app in English, opened as a file               TOTAL 59 self-tests: 55 pass, 4 skipped, 0 failed  (11s)
PASS  self-tests, app in Hebrew, served                          TOTAL 59 self-tests: 59 pass, 0 skipped, 0 failed  (13s)
PASS  self-tests, app in Hebrew, opened as a file                TOTAL 59 self-tests: 55 pass, 4 skipped, 0 failed  (11s)
PASS  bilingual layout (EN/HE, 4 directions, both app languages) TOTAL 378 checks, 0 failed  (127s)
PASS  server, agent API and sub-flows in English and Hebrew      TOTAL 114 checks, 0 failed  (1s)
PASS  sub-flow rules on the server                               TOTAL 16 checks, 0 failed  (1s)
PASS  agents and permissions                                     TOTAL 22 checks, 0 failed  (1s)
PASS  MCP connector                                              TOTAL 14 checks, 0 failed  (1s)
PASS  same behaviour as built_2.9.7.html (except allowed parts)  RESULT: SAME  (2s)

13/13 test sets passed in 185s – all good
```

## 4. Changed files

## Package (FlowChartCreation_v2.9.8.zip) vs 2.9.7

Changed: AGENT_GUIDE.md, AGENT_GUIDE_HE.md, CHECKSUMS.sha256, FlowChartCreation.html, README.md, README_HE.md, docs/01_main.png, docs/05_subflows.png, docs/06_colours.png, docs/07_notes_entries.png, docs/08_levels.png, fcc_mcp.py, server.py

Added: docs/09_arrows.png

Removed: –

## Source vs 2.9.7

Added:
- .prettierrc.json
- ARCHITECTURE.md
- VERSION
- parity/ot_parity.py
- parity/ot_run.js
- server_src/docs/09_arrows.png
- src/app/01_config.js
- src/app/02_i18n.js
- src/app/03_presets.js
- src/app/04_state_model.js
- src/app/05_editor.js
- src/app/06_render_view.js
- src/app/07_export_files.js
- src/app/08_net_live.js
- src/app/09_subflows.js
- src/app/10_colors.js
- src/app/11_guides.js
- src/app/12_review.js
- src/app/13_ui.js
- src/app/14_tests.js
- src/app/15_app.js
- src/engine/arrows.js
- src/engine/levels.js
- src/engine/live.js
- src/engine/simple.js
- src/index.html
- src/styles.css
- tests/_common.py
- tests/ast_dump.js
- tests/dev/README.md
- tests/dev/col.py
- tests/dev/exp.py
- tests/dev/gen.py
- tests/dev/guides_shot.py
- tests/dev/he.py
- tests/dev/hesub.py
- tests/dev/live_agent.py
- tests/dev/notes.py
- tests/dev/openloc.py
- tests/dev/ot_fuzz.py
- tests/dev/perchart.py
- tests/dev/picker.py
- tests/dev/py_cmp.py
- tests/dev/shared_ui.py
- tests/dev/shot.py
- tests/dev/stress.py
- tests/dev/typing_profile.py
- tests/dev/ui.py
- tests/prove_same.py
- tests/run_all.py

Changed:
- BUILD.md
- build.py
- package-lock.json
- package.json
- parity/run_js.js
- server_src/AGENT_GUIDE.md
- server_src/AGENT_GUIDE_HE.md
- server_src/README.md
- server_src/README_HE.md
- server_src/docs/01_main.png
- server_src/docs/05_subflows.png
- server_src/docs/06_colours.png
- server_src/docs/07_notes_entries.png
- server_src/docs/08_levels.png
- server_src/fcc_mcp.py
- server_src/server.py
- tests/api_bilingual.py
- tests/api_test.py
- tests/bilingual.py
- tests/docs_shots.py
- tests/mcp_test.py
- tests/st.py
- tests/sub_api.py

Removed (moved or replaced):
- app.src.html
- arrows.js
- levels.js
- live.js
- simple.js
- tests/col.py
- tests/exp.py
- tests/gen.py
- tests/guides_shot.py
- tests/he.py
- tests/hesub.py
- tests/live_agent.py
- tests/notes.py
- tests/openloc.py
- tests/ot_fuzz.py
- tests/perchart.py
- tests/picker.py
- tests/py_cmp.py
- tests/shared_ui.py
- tests/shot.py
- tests/stress.py
- tests/typing_profile.py
- tests/ui.py
