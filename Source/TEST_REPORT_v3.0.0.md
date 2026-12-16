# FlowChartCreation 3.0.0 – test report (baseline, 8 Dec 2026)

3.0.0 = the 2.9.8 candidate declared a baseline. All 13 test sets pass with the app in English and in Hebrew.

## Full run (`python tests/run_all.py --compare built_2.9.7.html`)

```
PASS  build (+ checker and live-editing twins agree)             built 3.0.0 4215 KB  mermaid 10.9.3 jspdf 2.5.2 | escaped 4 control chars  (5s)
PASS  package                                                    zip 2474 KB  (0s)
PASS  file check (CHECKSUMS.sha256)                              28/28 files OK
PASS  self-tests, app in English, served                         TOTAL 61 self-tests: 61 pass, 0 skipped, 0 failed  (15s)
PASS  self-tests, app in English, opened as a file               TOTAL 61 self-tests: 57 pass, 4 skipped, 0 failed  (13s)
PASS  self-tests, app in Hebrew, served                          TOTAL 61 self-tests: 61 pass, 0 skipped, 0 failed  (15s)
PASS  self-tests, app in Hebrew, opened as a file                TOTAL 61 self-tests: 57 pass, 4 skipped, 0 failed  (13s)
PASS  bilingual layout (EN/HE, 4 directions, both app languages) TOTAL 462 checks, 0 failed  (156s)
PASS  server, agent API and sub-flows in English and Hebrew      TOTAL 138 checks, 0 failed  (1s)
PASS  sub-flow rules on the server                               TOTAL 16 checks, 0 failed  (0s)
PASS  agents and permissions                                     TOTAL 22 checks, 0 failed  (1s)
PASS  MCP connector                                              TOTAL 14 checks, 0 failed  (1s)
PASS  same behaviour as built_2.9.7.html (except allowed parts)  RESULT: SAME  (2s)

13/13 test sets passed in 223s – all good
```

## Compared with 2.9.7, part by part (`tests/prove_same.py`)

```
same      markup
same      styles
same      About block
same      boot watchdog
same      Mermaid
DIFFERENT checker (simple.js)
same      arrows (arrows.js)
DIFFERENT layout (levels.js)
same      live editing (live.js)
DIFFERENT guides
same      jsPDF
DIFFERENT application (src/app)

RESULT: DIFFERENT: checker (simple.js), layout (levels.js), guides, application (src/app)
```

Only the intended parts differ: the checker (overlapping sections, two-way rules), the layout (arrow ends, labels,
sections, two-way double line), the application (self-tests, guide panel, messages) and the guides. Markup, styles,
the About block, Mermaid, jsPDF, the arrow drawer for Mermaid charts and live editing are unchanged.

## Package files changed since 2.9.2

Changed: AGENT_GUIDE.md, AGENT_GUIDE_HE.md, CHECKSUMS.sha256, FlowChartCreation.html, README.md, README_HE.md, docs/01_main.png, docs/05_subflows.png, docs/06_colours.png, docs/07_notes_entries.png, docs/08_levels.png, fcc_mcp.py, server.py, workflow_text.py

Added: docs/09_arrows.png

(The four .bat files differ from the 2.9.2 commit only in line endings and are not counted.)
