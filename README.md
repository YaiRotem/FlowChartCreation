# FlowChartCreation – source code

FlowChartCreation draws workflow diagrams from plain text, in Hebrew and English.

This repository holds **only the source**. The finished app is not stored here: you build it on your computer, in the four steps below.

עברית: [README_HE.md](README_HE.md)

| Looking for | Go to |
|---|---|
| How to **use** the app | [User guide](Source/server_src/README.md) |
| How to connect **AI agents** | [Agents guide](Source/server_src/AGENT_GUIDE.md) |
| How the code is organised | [ARCHITECTURE.md](Source/ARCHITECTURE.md) |
| Tests, code formatting, tutorial video | [BUILD.md](Source/BUILD.md) |

---

## Before you start (once per computer)

Install these two programs:

| Program | Version | Where | Check that it works |
|---|---|---|---|
| **Node.js** (includes npm) | 18 or newer | <https://nodejs.org> – the **LTS** installer | `node --version` |
| **Python** | 3.10 or newer | <https://www.python.org/downloads/> – on Windows, tick **"Add python.exe to PATH"** | `python --version` |

- **Windows:** type all the commands on this page in **Command Prompt** (Start → type `cmd` → Enter).
- **macOS / Linux:** use the Terminal, and write `python3` wherever this page says `python`.
- If you had a command window open while installing, close it and open a new one.

## Build the app

### Step 1 – Get the source

With Git:

```
git clone https://github.com/YaiRotem/FlowChartCreation.git
```

Without Git: on the GitHub page, click **Code → Download ZIP**, then extract the whole ZIP.

### Step 2 – Go into the `Source` folder

```
cd FlowChartCreation
cd Source
```

Easier on Windows, and the way to go if you downloaded the ZIP: open the `Source` folder in File Explorer (the one that contains `build.py`), click the address bar, type `cmd` and press Enter. A command window opens in the right folder.

**Run all the next commands from this `Source` folder.**

### Step 3 – Download the libraries (needs internet)

```
npm ci
```

This creates the folder `node_modules`. Do it once; repeat it only if `package-lock.json` changes.

npm may print warnings about *deprecated* packages or *vulnerabilities*. Continue with step 4, and **do not run `npm audit fix`**: it can replace the libraries with versions the app was not tested with.

### Step 4 – Build and package

Run these two commands, in this order:

```
python build.py
python package.py
```

`build.py` takes about 10–30 seconds. It succeeded if it prints three lines like these (your version and size may differ):

```
parity: 8482/8482 identical
live editing: 4000/4000 identical
built 3.3.0 4423 KB  mermaid 10.9.3 jspdf 2.5.2 | escaped 4 control chars
```

`package.py` prints the list of packaged files, and its last line starts with `zip`:

```
zip 2575 KB
```

**The app is ready.** To start it, open `Source/dist/FlowChartCreation` and double-click `start_server.bat` (macOS / Linux: run `./start_server.sh`).

## What you get

Everything is created inside `Source/dist`:

| Path | What it is |
|---|---|
| `dist/FlowChartCreation/` | The finished app folder |
| `dist/FlowChartCreation/start_server.bat` (macOS / Linux: `start_server.sh`) | Starts the app – the normal way to work |
| `dist/FlowChartCreation/FlowChartCreation.html` | The app page. It also opens with a double-click, without the server; charts are then kept only in that browser |
| `dist/FlowChartCreation.zip` | The same folder in one file, ready to send to users |

**Check the result (optional):** in `dist/FlowChartCreation`, double-click `verify_files.bat` (macOS / Linux: run `./verify_files.sh`). Every line should say **OK**.

## After you change the code

1. Edit only files under `Source`, but not inside `Source/dist`.
2. Repeat step 4.
3. Commit only the source. `.gitignore` keeps `dist` and `node_modules` out of Git.

> **Don't work with your own charts inside `Source/dist`.** `package.py` deletes and recreates `dist/FlowChartCreation` every time, including its `charts` folder, where the app saves your charts. For daily use, copy the `FlowChartCreation` folder to another place and run it from there.

To change the version number, edit only `Source/VERSION` and build. The build copies the number into `server.py`, `fcc_mcp.py` and `BUILD.md`, so commit those three files together with `VERSION`.

Before you merge a change, run the full test set: see [BUILD.md → Test](Source/BUILD.md#test).

## If something goes wrong

| What you see | What to do |
|---|---|
| `'node' is not recognized`, `'npm' is not recognized` or `command not found` (for `node` or `npm`) | Install Node.js, then open a new command window. |
| `'python' is not recognized`, or the Microsoft Store opens | Install Python with "Add python.exe to PATH" ticked, then open a new command window. If it still happens, write `py` instead of `python`. |
| `npm.ps1 cannot be loaded because running scripts is disabled` | You are in PowerShell. Use Command Prompt (`cmd`) instead. |
| `npm ci` says it needs an existing `package-lock.json`, or Python says `can't open file ... build.py` | You are not in the `Source` folder. Repeat step 2. |
| `No such file or directory: ... node_modules/mermaid/package.json` | The libraries are missing. Do step 3. |
| `package.py` stops with `No such file or directory: ... FlowChartCreation.html` | The app is not built yet. Run `python build.py` first. |
| `package.py` stops with `PermissionError` (Windows) | The app is still running from `dist`, or a file there is open. Right-click the app's icon next to the clock and choose **Quit**, close any program or window open on that folder, then run `python build.py` and `python package.py` again. |
| `BUILD STOPPED: ... give different results` | A rule was changed on one side only. Each rule exists twice, in JavaScript and in Python; change both. See [ARCHITECTURE.md](Source/ARCHITECTURE.md#twins-and-their-guards). |

## License

MIT – see [LICENSE](LICENSE).
