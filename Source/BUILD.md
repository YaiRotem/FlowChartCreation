# FlowChartCreation – source and build (v3.3.0)

Everything needed to change, rebuild and test FlowChartCreation. The user package (`FlowChartCreation_vX.zip`) is built from it.
How the parts fit together is described in [ARCHITECTURE.md](ARCHITECTURE.md).

## Layout

| Path | What it is |
|---|---|
| `VERSION` | The version number – the one place to change it. The build copies it into `server.py`, `fcc_mcp.py` and this file. |
| `src/index.html` | The page frame: the *ABOUT – EDIT HERE* block, the markup, the boot watchdog, and placeholders the build fills. |
| `src/styles.css` | All styles. |
| `src/app/NN_*.js` | The application, in 16 files joined **in file-name order** into one script (see ARCHITECTURE.md for what each holds). |
| `src/engine/simple.js` | Workflow-text checker for the browser (compile, compileDoc, view, sub-flows, trees, layout data). |
| `src/engine/levels.js` | The level layout for workflow-text charts: rows, side arrows, lanes, comment bands, frames, arrow ends on the real outline. |
| `src/engine/arrows.js` | Arrow drawing for charts written in Mermaid code, and the fallback. |
| `src/engine/live.js` | Editing together (operational transform client). |
| `server_src/` | Everything that ships next to the HTML: `server.py`, `workflow_text.py`, `fcc_mcp.py`, guides (README / AGENT_GUIDE, en + he), scripts, `docs/` pictures. |
| `parity/` | The twin guards: `cases.json` (8482 checker cases, made by `gen_*.py`) compared by `run_js.js` + `compare.py`; `ot_parity.py` + `ot_run.js` compare the live-editing rules. |
| `tests/` | The test set (`run_all.py` runs it all); `tests/dev/` keeps one-off development scripts for reference. |
| `video/` | Scripts for the Hebrew tutorial video. |
| `.prettierrc.json` | Code formatting (Prettier) for `src/`. |

## Build

First time? Follow the step-by-step instructions in the [main README](../README.md). In short, from this folder:

```
npm ci                 # mermaid 10.9.3, jspdf 2.5.2 (+ prettier, acorn, csso for formatting and the proof)
python build.py        # copies VERSION, stops if a twin disagrees, writes dist/FlowChartCreation/FlowChartCreation.html
python package.py      # dist/FlowChartCreation/ + CHECKSUMS.sha256 + dist/FlowChartCreation.zip
```

The build stops when the browser and Python twins disagree: the workflow checker (`simple.js` / `workflow_text.py`,
8482 cases) and the live-editing rules (`live.js` / `server.py`, 4000 random cases). Change both sides together and
add parity cases for new syntax (`parity/gen_levels.py` and friends).

Formatting: `npx prettier --write "src/**/*.{js,css}"` (the build does not reformat).

## Test

```
pip install playwright mcp && python -m playwright install chromium     # once
python tests/run_all.py                                                  # build, package and run every test (about 10 minutes)
python tests/run_all.py --no-build                                       # test the current build only
python tests/run_all.py --compare OLD.html                               # also prove the build behaves like an older one
```

`run_all.py` starts its own servers on free ports with temporary data folders and works on Windows, macOS and Linux.
It runs:

| Test set | File | What it checks |
|---|---|---|
| build + twins | `build.py` | checker 8482/8482 and live editing 4000/4000 identical in browser and server |
| file check | (built in) | every packaged file against `CHECKSUMS.sha256` |
| self-tests ×4 | `st.py` | the in-app self-tests (the Self-test button), app in English and Hebrew, served and opened as a file |
| bilingual layout | `bilingual.py` | every layout feature in English and Hebrew, 4 directions, both app languages: structure, server = browser, arrow rules, arrows on the real outline, labels, section text, editor path |
| names for sub-flow blocks | `names_ui.py` | click a block, *Rename this block*, go-to lines follow; English and Hebrew |
| main screen | `screen_test.py` | number of visible controls, every menu by mouse and keyboard, focus in windows, nothing cut off from 768 to 1920 pixels, tablets; English and Hebrew |
| server, bilingual | `api_bilingual.py` | publish / read / agent create in both languages, the same mistakes give the same problem, sub-flows with Hebrew names |
| sub-flow rules | `sub_api.py` | shared links, loops refused, depth limits, in-use protection |
| agents | `api_test.py` | agent keys, permissions, history, revoke / disable |
| MCP connector | `mcp_test.py` | an agent works through `fcc_mcp.py` end to end |

Single tests can be run on their own (each file says how in its first lines). `tests/prove_same.py OLD.html NEW.html`
compares two builds part by part – syntax trees of every script, minified styles, page markup, guides – and lists
what differs (the version number and build date are ignored).

Guide pictures: `python tests/docs_shots.py` (after build + package) refreshes `server_src/docs/`.

## Video (Hebrew tutorial)

```
# once: the IsraWave voice files (not included) from github.com/thewh1teagle/israwave/releases/tag/v0.1.0
#   israwave.onnx  and  espeak-ng-data.tar.gz (unpack it) -> one folder, e.g. ~/tts
pip install israwave soundfile numpy
# a recording server with the packaged app and an agent called מתכנן (scene 11 uses it):
#   copy dist/FlowChartCreation to /tmp/vrec/FlowChartCreation, then in that folder:
#   python server.py agent add "מתכנן" > /tmp/vrec/agent.txt   and   python server.py --port 8765
python video/record.py            # films every scene (Playwright, Hebrew UI) -> video/scenes/
FCC_TTS=~/tts python video/synth.py   # speaks video/script.py -> one .wav per scene + voice.json
python video/assemble.py          # pads scenes to the speech, adds subtitles -> FlowChartCreation_Tutorial_HE_v<VERSION>.mp4 + ext/*.srt
```

`video/script.py` holds each scene's Hebrew subtitle and the IPA the voice reads; sentences split at `. ! ? :`, so both
columns must have the same number of sentences. `python video/record.py 05b_levels` re-films one scene only.
