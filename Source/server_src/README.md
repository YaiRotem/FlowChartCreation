# FlowChartCreation 3.3.0 – user guide

Workflow diagrams from plain text, in **Hebrew and English**. You write the process one step per line, and the diagram draws itself. Everything — the diagram engine (Mermaid 10.9.3) and the PDF library (jsPDF 2.5.2) — is inside **one HTML file** and works without internet. A small local server (Python, see below) keeps your charts as files.

You can also read this guide inside the app: **Help (?)** → *Open the full guide*. It follows the app's language. עברית: [README_HE.md](README_HE.md).

---

## 1. Start

1. **Extract the whole ZIP** to a folder (right-click → *Extract All…*). Don't run the files from inside the ZIP.
2. **Check the files** (optional, 10 seconds): double-click `verify_files.bat` (Mac/Linux: `./verify_files.sh`). Every line should say **OK**.
3. **Double-click `start_server.bat`** (Mac/Linux: `./start_server.sh`). The app opens in your browser (Chrome or Edge recommended). No window stays open: an icon next to the clock shows that the server is on.
   If Python 3.8 or newer is missing, put its installer (`python-3….exe` from <https://www.python.org/downloads/windows/>) in the same folder and start again; the script checks its signature and asks before installing.
4. The first time, choose **Start with an example**, **Blank chart** or **Bring charts from the old version**.
5. **Write your steps** on the left, one per line. The chart draws itself on the right. **Help (?)** shows a short guide beside the text.

![Main window](docs/01_main.png)

Every change is **saved automatically** as a readable `.flowchart` file in the `charts` folder; clearing the browser history loses nothing.

> You can still double-click `FlowChartCreation.html` without the server. Charts are then kept **in that browser** – a separate library, without sharing. Use **⋯ → Backup all** there and **⋯ → Import charts…** in the other one to bring them over.

### The screen

| Where | What |
|---|---|
| **Top** | chart name (click to rename) · *Saved* · **Library** · **New** · **Save as…** · **Share** · **Server on** · language · **⋯** |
| **Above the text** | **Step**, **Question**, **Go back to…**, **End**, **More blocks** (note, branches, data, group, sub-flows) · **Help (?)** |
| **Above the chart** | zoom · **Appearance** · **Export**. *Needs attention* appears here only when something has to be fixed |

- **New:** a blank chart, a chart from a template, or a file. A template always opens as a new chart. For a new chart you choose its name and folder; the folder of the open chart is already selected, and **New folder…** makes another.
- **Save as…** saves a separate copy (`.flowchart`) to keep or send. The chart in your library stays as it is.
- **Library:** find a chart by folder or by searching names and text, choose **Local** or **Shared**, and **Open** it. Dragging a chart onto a folder moves it.
- **⋯:** history, move to a folder (and create folders), duplicate, copy the text or delete **the open chart**; import charts and back up all charts; *Update automatically*; About. Under **Advanced**: Mermaid code and templates, the agents guide, and the self-test.
- **Appearance:** dark or white, notes, direction of the flow, writing direction, block colours, and more themes and backgrounds.
- On a **tablet** (through the network) the buttons are larger, and in portrait the text is above the chart.

## 2. Share on your network for review (view only)

The server starts closed: **Server on · Only me**. Nobody else can connect until you open it.

1. Open the chart and click **Share**. The menu shows who can see it; opening the menu changes nothing.
2. Choose **Shared**. Its sub-flows are shared with it. Local charts are never visible to others.
3. Click **Open the network now** (also in the **Server on** menu). The button turns blue: **Server on · Network open**. Windows Firewall may ask whether to allow Python: tick **Private networks** and click **Allow access**.
4. Click **Copy view link** and send it to people **on the same network**. If a colleague's computer does not open it, use **Link does not open? All links…** and send the link by number.
5. Colleagues see the chart read-only, and your changes appear by themselves. They can export it or *Copy to my library*.
6. **To stop:** choose **Local** for one chart, or close the network in the **Server on** menu. Only the computer that runs the server can do this.

![Share menu](docs/02_share.png)

## 3. Edit together (everyone types at the same time)

1. Share the chart and open the network as in section 2.
2. In the **Share** menu click **Copy edit-together link** and send it, or click **Start editing together**.
3. Each person who opens the link is asked for their **name** once. A green bar shows who is editing, each with a colour; the line each person is on is marked in that colour in the line numbers.
4. Everyone types in the same chart. Changes appear for the others within a moment, and simultaneous typing — even on the same line — is merged without losing anyone's text.
5. Changes are **saved automatically** (about 1.5 seconds after the last keystroke), with history.
6. Click **Leave** to stop. If the connection drops, a yellow bar says *reconnecting*; your changes are kept and sent when the connection returns.

Notes: while editing together, switching between simple text and Mermaid code is disabled, and the browser's Undo (Ctrl+Z) only covers your own typing since the last change from someone else. Everyone can also change the chart name, direction and theme — those changes are shared too.

![Editing together](docs/03_live.png)

## 4. Outside the office network ("remotely")

The server is meant for a **trusted local network** (office LAN or Wi-Fi). It has **no login**, so **never open it to the internet** (no port forwarding on your router).

To work with someone outside the office, both sides should be on the same private network first:
- **Company VPN** — connect to the VPN, then use the normal links (ask IT which address to use if the one shown doesn't work).
- **A private-network tool** such as Tailscale or ZeroTier — install it on the host and on each colleague's computer, then replace the address in the link with the host's Tailscale/ZeroTier address (e.g. `http://100.64.1.5:8765/?live=…`).

Check your organisation's IT policy before installing such tools.

## 5. Let agents (local AI assistants) create workflows

Agents can create new diagrams and change the ones they created; changing other diagrams needs extended permission. Every agent has a name, and every change it makes is kept in the **History** with what changed and **why**.

1. Start the server (section 2).
2. On the server computer run `agents.bat add "Planner"` and save the key it prints (e.g. in `planner.key`).
3. In your agent app's MCP settings, add `fcc_mcp.py` with the server address and the key file (example: `mcp_config_example.json`).
4. Ask the agent for a workflow. It appears in the **Library**; its history names the agent.
5. To let it change an existing diagram: `agents.bat grant "Planner" <diagram-id>`. To see what it did: **History** in the app, or `agents.bat log "Planner"`.

Full instructions: the [agents guide](AGENT_GUIDE.md) (also under **⋯** → *Advanced* → *Agents guide*).

## 6. Change history (people and agents)

Every change to a shared diagram – publishing, editing together, agent changes, restores – is recorded: who, when, what changed (steps added/removed, exact lines) and, for agents, why. Open it with **⋯ → Chart history** → *Who changed what*, or **History** in the review / editing-together bar. **Restore this version** brings back any earlier version as a new change; nothing is deleted. The server keeps the last 200 versions of each diagram.

![Change history](docs/04_history.png)

## 7. Put your name in the About window

**⋯ → About** opens the *About* window: description, version, creator and contact.

1. Right-click `FlowChartCreation.html` → *Open with* → **Notepad**.
2. Near the top, find **`ABOUT – EDIT HERE`** and type your details between the quotes:
   `creator: "Dana Levi",`  `email: "dana@example.com",`  `organization: "Operations"`
3. **Save** (Notepad: *File → Save*; keep encoding **UTF-8**). Close Notepad.
4. Double-click **`update_checksums.bat`** (Mac/Linux: `./update_checksums.sh`) and answer **Y**. This records the edited file as correct, so `verify_files` keeps reporting OK.

## 8. Troubleshooting

| Problem | What to do |
|---|---|
| Blank page, or "This file is damaged" | The file was corrupted when copying/unzipping. Extract the ZIP again (*Extract All*) and run `verify_files.bat`. |
| `verify_files` says DAMAGED for the HTML after you edited the About block | Expected — run `update_checksums.bat` once after your own edits. |
| `start_server.bat` says *Python 3 was not found* | Install Python (section 2, step 1) with "Add python.exe to PATH", then close and reopen the window. |
| "Port 8765 is busy – using 8766" | Another program uses the port. Fine — use the new address shown. Or start with `py server.py --port 9000`. |
| Colleagues can't open the link | Allow Python in Windows Firewall for **Private** networks (Control Panel → Windows Defender Firewall → *Allow an app*). Make sure you're on the same network, the chart is **Shared** and the header says **Network open**. |
| The link stopped working the next day | The host's network address can change. Copy the link again from the **Share** menu. |
| An agent gets "no permission" | It may only change diagrams it created. Run `agents.bat grant "Name" <diagram-id>` (or `all`). |
| An agent gets "unknown or missing agent key" | Check the key file path in the agent app's MCP settings; `agents.bat newkey "Name"` makes a new key. |
| "unknown host name" | Use the link from **Share** → *Link does not open? All links…* (by number, like `http://192.168.1.20:8765`). To use a name instead (e.g. a DNS name or a VPN name), start the server with `py server.py --allow-host thatname`. |
| "Sharing needs the local server" | You opened the file directly. Start the app with `start_server.bat`. |
| A reviewer sees an old version | Check that your header says *Saved*; review links update within 4 seconds. |
| An export went to Downloads instead of the folder I chose | That folder refused the file (it was open in another program, or blocked by antivirus or cloud sync). The message shows the reason; close the other program or choose another folder. |
| My charts disappeared | You're probably in the other library (file vs. server address, or another browser). Open the other one, or import a *Backup all* file (⋯ → *Import charts…*). |

Server options: `--port 9000` · `--read-only` (view only, no editing or publishing) · `--host 127.0.0.1` (this computer only) · `--data <folder>` · `--allow-host <name>` (an extra name for this computer in links).

**Built-in protection:** the server only accepts changes that come from the app's own pages, so other websites you visit can't add, change or delete shared diagrams; it only answers to IP addresses and this computer's own names (blocks "DNS rebinding" tricks); it can't be shown inside another site's frame; and it limits how many diagrams and connections it holds (1,000 shared diagrams, 200 live sessions), so it can't be flooded. There is still **no login** – anyone on your network who has the address can view and edit shared diagrams.

---

## Writing a workflow

```
Receive customer order            ← each line is a step; steps connect top to bottom
In stock?                         ← a line ending with "?" is a question
  Yes: Send to warehouse          ← indented "answer:" lines are the branches
  No:
    Create purchase order         ← several steps in an answer: indent further
    → In stock?                   ← "→" or "go to" goes back to an existing step
data: Update SQL Server           ← shape words: data:, end:, input:, sub:
end: Order completed
```

| Write | Result |
|---|---|
| a plain line | step (the first is drawn as the start oval, the last as the end oval) |
| line ending with `?` (or starting with `if` / `אם`) | question (diamond) |
| indented `Yes: …`, `No: …`, `Approved: …` | branches with that label on the arrow |
| `note: …` indented under a block | a line of description inside the block |
| `in: Name` before a step (in a sub-flow), `→ Sub: Name` | a named entry into a sub-flow, and a path that uses it |
| a step with indented lines under it (`Email: …`, `SMS`) | branches from that step – a tree, no question needed (label optional) |
| `parallel:` with paths indented under it | parallel starts: the paths start side by side and join at the next less-indented line |
| `...` (or `... 2`) | leave one (or two) empty levels at this spot |
| `section: text` … `section: end` (or `section: end text`) | a comment band over the levels of the blocks between them; sections may overlap or nest |
| `section: text` written **inside a branch** | the section runs to its `section: end` (or the end of the chart), also past the join, but never takes blocks of the other branches; drawn as an outline around its blocks |
| `section all: text` | across the whole chart over those levels, as before 3.0.1, also when written inside a branch |
| `section: no text` (or `section: no` = the one opened last) | the sub-branch this line is in (from here to its end) is left out of that section – a notch or a hole in its outline |
| `section: no Web` then `section: Office` | this sub-branch is in *Office* instead of *Web*; *Office* ends by itself at the end of the sub-branch |
| `→ step`, `go to step`, `חזור ל…` | dashed arrow back (or forward) to an existing step |
| `Retry: → step` (in a sequence or as an answer) | the same arrow with the text "Retry" on it |
| `<-> step`, `↔ step`, `הלוך ושוב ל…` (optionally `Link: <-> step`) | two-way arrow (a head at each end) to another step; the path goes on below |
| `end: …` / `סוף: …`, `data: …` / `נתונים: …`, `input: …` / `קלט: …` | end, database, input/output |
| `sub: Name` + `== Name ==`, or `sub: @Name` | sub-flow block (see *Sub-flows* below) |
| `sub: First check = Check stock` | the same, and this block has its own name (*First check*) for go-to lines |
| `# Warehouse` | group – a lane across the flow for the following lines (`#` alone ends it) |
| `// …` | comment (not drawn) |

**Branches without a question (trees):** indent several lines under an ordinary step and each becomes a branch from it. A label is optional (`Email: Send email` puts "Email" on the arrow). Like answers, the branches join again at the next line with less indentation; a branch that ends with `end:` stops there.

```
Notify customer
  Email: Send email
  Phone: Call customer
  SMS                             ← no label
Log the case                      ← all three branches join here
```

(Steps written under an answer on the same line – `Yes: Ship` with `Pack`, `Label` indented under it – still run one after another, as before. **More blocks → Branches** inserts a ready example.)

**Notes inside blocks:** an indented `note:` line under any block (step, question, data, end, sub-flow) adds a line of description inside it, drawn smaller and in italics under the title. Several `note:` lines give several lines; Hebrew: `הערה:`. **More blocks → Note** adds one under the current line.

```
Check stock
  note: Use the ERP figure, not the shelf count
In stock?
  note: Free stock only
  Yes: Ship
  No: Reorder
```

**Appearance** → *Notes inside blocks* shows or hides the notes for this chart. When hidden, a block with notes shows a ✎ mark, and hovering over it shows the notes. The choice is saved with the chart, and export follows it. In the Mermaid code, notes are kept as `%% note:` comments.

![Notes inside blocks, and an entry into a sub-flow](docs/07_notes_entries.png)

**Block colours:** **Appearance → Block colours…** picks a fill and border colour for each type of block – start, step, question, end, data, input/output, sub-flow. Choose **This chart** or **Default for all charts**; a chart uses its own colours, then the default, then the theme. Ready-made sets: *Soft*, *Bold*, *Print*. Text colour is chosen automatically so it stays readable. Colours go with the chart when you share, save or export it (PNG, PDF, SVG and the `.mmd` code). They apply to workflow-text charts; charts written in Mermaid code use `classDef`.

![Block colours, with a tree of branches](docs/06_colours.png)

**Layout by levels:** the diagram is arranged by hierarchy. A block's level is its longest route from a start, and blocks on the same level sit side by side in one row, under the blocks they connect to.

- **Down a level → bottom to top.** Every arrow that goes down – to the next level, skipping levels, or across to another branch – leaves the bottom of its block and enters the top of the target, with square bends, taking the shortest clear way through the gaps.
- **Back up or on the same level → side to side.** Loops ("go back to…") leave from a side and enter a side along their own lanes; arrows between neighbours on the same level are straight.
- **Never on top of each other.** A returning arrow never runs along another arrow. Where there is no free lane, the chart is widened (or the gap between rows grows) just as much as needed – also to make room for an arrow's text – and the columns stay straight and as symmetric as possible.
- **On the shape itself.** Arrows end on the block's real outline. On a question (diamond) every arrow at the top or bottom uses its tip; several arrows at one tip join just before it.
- **Arrow labels** (Yes / No, text on go-to arrows) sit in a clear spot: on no block, across no arrow, and well away from section and group names. Each label is clearly closest to its own arrow; where other arrows run nearby, it moves to a spot where it can't be mistaken for theirs, and the chart makes room if needed. The answers of a question are labelled right next to the block they lead to.

**Text on a go-to arrow:** put the text and a colon in front of the arrow – `Retry: → Check stock` (Hebrew `נסה שוב: -> בדיקת מלאי` or `נסה שוב: חזור לבדיקת מלאי`). This works as an answer under a question and as a line in a sequence, where it ends that sequence with a labelled arrow.

```
Did A happen?
  Yes: Do B
  No:
    Do C
    Back: → Do B                  ← "Back" is written on the dashed arrow from "Do C" to "Do B"
```

**Two-way arrows:** for two-way communication, indent `<-> step` (or `↔ step`, Hebrew `הלוך ושוב ל…`) under a step, with optional text in front: `Ethernet: <-> Sensor unit`. The arrow is drawn as a **double line** with a head at each end, and it never shares a start or end point with a one-way arrow, so a one-way arrow can't be mistaken for it. Two-way arrows link working blocks (steps, data, input/output, sub-flows) – not questions or ends, which route or stop the flow; the checker reports such a line as an error. Otherwise it follows the same rules as the other arrows; the flow continues with the next line as usual. Several two-way arrows under one step are allowed, and they are never merged with other arrows. (Lines written one after another are joined by arrows, also after an `end:` line – so a second partner is best written inside the flow.) A block that is reached only by a two-way arrow sits beside its partner.

```
Controller
  Ethernet: <-> Sensor unit       ← two-way arrow with the text "Ethernet"
Compute                           ← the flow goes on from Controller to Compute
end: Done
Sensor unit                       ← a block reached only two-way: write it after the end
```

![Text on a go-to arrow and two-way arrows](docs/09_arrows.png)

**Parallel starts:** `parallel:` (Hebrew `במקביל:`) with the paths indented under it. Each path starts with its own start oval; the paths join at the next line with less indentation.

```
parallel:
  Sensor A reads
    Filter A
  Sensor B reads
Fuse data                         ← both paths join here
```

**Empty levels:** when one answer has fewer steps than another, its steps come right after the question and the gap is left at the end. Write `...` where you want the empty level instead (`... 2` for two levels):

```
Data valid?
  Yes:
    Check range
    Store result
  No:
    ...                           ← "Log fault" moves down one level, next to "Store result"
    Log fault
```

**Groups as lanes:** each `# Group` is a lane across the flow – rows in a top-to-bottom chart, columns in a left-to-right or right-to-left one – in the order the groups are written. Where two groups have blocks on the same level, the lane border steps around their blocks. A group written again later gets a new lane further along.

**Section comments:** `section: Ethernet between levels from here` (Hebrew `קטע:`) draws a band over the levels of the blocks that follow. `section: end` (`קטע: סוף`) ends the section opened last; `section: end Name` (`קטע: סוף שם`) ends the section with that name. A new `section:` leaves the open ones running, so sections can **overlap** or sit **one inside another** – an inner band is drawn inside the outer one, so the borders never lie on top of each other. The text sits in the band's top corner – left for English, right for Hebrew, following the writing direction – on its own line, clear of arrows and arrow labels; the band's border keeps a clear distance from blocks and arrows. ```
section: Ethernet link
Connect
section: Encrypted                ← starts while "Ethernet link" is still open
Send data
section: end Ethernet link        ← "Ethernet link" ends here, "Encrypted" goes on
Receive ack
section: end                      ← ends "Encrypted" (the one opened last)
```

A chart written before 3.0 that started a new section without ending the previous one now shows a warning, because the two sections overlap; add `section: end` above the new section if they should follow each other. **Drag the text** to move every section text in the chart at once: just above its section, beside it (left or right), or back into the corner. The choice is saved with the chart, and export follows it.

**Sections along branches (3.0.1):** a `section:` written inside a branch (indented under an answer) never takes blocks of the other branches of that question: it runs from there until its `section: end` (or the end of the chart), also past the join, and is drawn as an outline that follows its blocks – the other branches are left out (a notch or a hole) – with room kept around it so that no other block sits inside it. A section opened before a question and ended after the join still covers every branch. `section all: Name` (`קטע לרוחב:`) keeps the band across the whole chart. Inside a section, `section: no Name` (`קטע: ללא שם`; without a name: the section opened last) leaves the sub-branch it is written in – from that line to the end of that sub-branch – out of the section: the outline gets a notch, or a hole when the section goes on after the branches join. Written right after it, `section: Office` puts that sub-branch in *Office* instead; *Office* ends by itself where the sub-branch ends. Sections with the same name are **one section**: the blocks written between their parts are left out, and parts that do not touch are drawn as separate shapes. Only a section that is still open counts – by its exact name, and not from one of the other branches of the question it was opened in (those are not in it anyway; `section: no` there only gives a warning); otherwise the line opens an ordinary section with the whole text (a section called *No signal* stays a section, as before). If the name is only close to an open section's name, you also get a warning with a "did you mean".

```
Order type?
  Online:
    section: Web                  ← only the Online branch
    Check cart
    Payment?
      Card:
        Charge card
      Voucher:
        section: no Web           ← this sub-branch is not in Web …
        section: Office           ← … but in Office (ends by itself with the sub-branch)
        Call office
      PayPal:
        Redirect
    Save order
  Phone:
    Take details                ← never in Web
Pack order                      ← in Web (after the join)
section: end                    ← Web ends here: the Voucher branch is a hole, Phone a notch
```

Colours follow the background: sections are blue, a section inside another one amber; on a transparent background the name sits on a solid chip. Arrow texts sit on an opaque rounded background in regular type, section names are bold, so the two never look alike.

![Sections along branches: Web from the Online branch to after the join, the Voucher sub-branch in Office instead, Phone left out](docs/10_sections.png)

![Layout by levels: parallel starts, lanes, an empty level, side arrows and a section comment](docs/08_levels.png)

**Hebrew:** when most of the text is Hebrew, the editor switches to right-to-left and right-aligned, a left-to-right flow becomes right-to-left, and the first answer is placed on the right. **Appearance → Writing direction** lets you choose manually.

**Helpers:** the buttons above the text insert the right line with the right indentation. **Enter** keeps the indentation (one level deeper after a question); Enter on an empty line steps back. **Click a shape** to find its line. Mistakes are explained in plain words with a "did you mean…" suggestion. **⋯ → Advanced → Mermaid code** shows the generated code.

## Sub-flows (a block with its own inner flow)

A sub-flow lets you show the process at a high level and keep the details inside a block. The block is drawn with a double frame and **⊕**, with its name and the number of steps inside it.

![Sub-flows: blocks, one expanded in place](docs/05_subflows.png)

```
Receive order
sub: Check stock                  ← a block; its inner flow is the section below
  Yes: Ship order                 ← the sub-flow has two exits, so one answer per exit
  No: sub: Reorder
end: Done

== Check stock ==                 ← a local sub-flow: a section at the end of the same text
Look up item
Available?
  Yes: end: Yes                   ← the end: lines are the exits of the sub-flow
  No: end: No

== Reorder ==
Create purchase order
Wait for supplier
```

**Two kinds – you choose each time you create one:**

| Kind | How you write it | Where it lives |
|---|---|---|
| **Local** | `sub: Name` + a `== Name ==` section | inside this chart only |
| **Shared** | `sub: @Name` | a separate chart that other charts can reuse (in your library, and on the server when you share) |

**Creating:** the **More blocks** menu above the text: *New sub-flow*, *Extract selected lines into a sub-flow* (select the steps first) and *Link a shared sub-flow*. Each asks whether to save it as local or shared.

**How a sub-flow connects:** its **first step** is where the flow enters; its **end: lines** are the exits. With one exit the main flow simply continues; with several exits the block works like a question – write one answer under it for each exit (the names must match). Arrows never jump between levels.

**Several entries:** the first step of a sub-flow is its default entry. To let the main flow come in at other points, put `in: Name` (Hebrew `כניסה: שם`) on its own line just before the step where that entry starts. In the main flow, `→ Approval: Urgent` sends a path into the same block through that entry. The arrow is labelled with the entry (and the answer, if there is one, e.g. "Yes · Urgent"); with *Expand here* it goes straight to that step. A misspelled entry is reported with a suggestion. Entries are names, so renaming steps inside a shared sub-flow doesn't break the charts that use it.

```
Receive request
Urgent?
  Yes: → Approval: Urgent
  No: Log it
sub: Approval
end: Done

== Approval ==
Check request
in: Urgent
Manager signs
```

**Using the same sub-flow more than once:** give each block its own name with `=` – `sub: own name = sub-flow`. A go-to then reaches exactly the block you mean.

```
Receive order
sub: First check = Check stock
Pack
sub: Second check = Check stock
Damaged?
  Yes: → Second check             ← goes to the second block
  No: Ship

== Check stock ==                 ← written once, used by both blocks
Look up item
Count
```

- The block shows its own name, with the sub-flow's name in small text below. Both blocks open the same inner flow.
- It works for shared sub-flows (`sub: Manager approval = @Approval`), in Hebrew (`תת-תהליך: בדיקה שנייה = בדיקת מלאי`), and together with entries (`→ Second check: Urgent`).
- **Rename this block…** (click the block) gives or changes the name for you, and updates the go-to lines that lead to that block. Leave the name empty to go back to the sub-flow's own name.
- If a go-to could mean more than one sub-flow block, or two blocks have the same name, a warning says so. Without names, a go-to reaches the first block.
- Before the `=`, a name can't start with `@`. Use a name that no other block in the same flow has.

**Viewing:**
- **Double-click** a ⊕ block to open it; the **path bar** above the diagram (*Chart › Check stock*) and **Back** take you up again. Opening a shared sub-flow opens its own chart.
- **Click** a block for *Open* / *Expand here* / *Rename this block* – *Expand here* shows the inner flow in place, inside a frame (click the frame title area to collapse).
- When editing together, everyone navigates on their own.

**Depth:** sub-flows inside sub-flows are fine. The limit is 5 levels per chart; when you link a deeper one the limit is raised automatically (you'll see a notice), up to 20. **More blocks → Depth limit…** shows and changes it. A sub-flow can never use itself, directly or through others – that is refused with the loop shown.

**Shared sub-flows and changes:**
- A change to a shared sub-flow is seen by every chart that uses it. Charts that use it show a bar: **Accept**, or **Keep the previous version** – which copies the old version into a new sub-flow (local or shared, your choice). The decision is recorded in the chart.
- When you open a shared sub-flow that others use, the path bar shows **Used by N other charts**.
- A shared sub-flow that is in use can't be deleted from the server.
- **Share**, **Save as…** and **Backup all** take the sub-flows along with the chart.

**Exporting** (Export menu → *Sub-flows*): **As shown** (what you see), **Everything expanded** (all local sub-flows opened in place), or **One page each (PDF)** – the chart, each sub-flow on its own page with its path as the title; a sub-flow used in several places is printed once, with "used in".

**Mermaid code** (⋯ → Advanced) shows each sub-flow as a block, with its name in a comment (`%% sub-flow: Check stock`).

## Features

- **Saving:** autosave with read-back verification, Library (Ctrl+O), History (20 snapshots per diagram), *Save as…* for a separate `.flowchart` copy, *Backup all* (⋯).
- **Export without losing data:** real text in the diagram, PNG 2×/3×/4×, PDF (exact size, A4/A3, or A4 real size over several pages), SVG, `.mmd`.
- **Reliable saving to disk:** the file is made first, then the Save window opens, so a failed export never leaves an empty file. If the chosen file is busy for a moment (antivirus, cloud sync), saving is tried again; if the folder keeps refusing, the file goes to your **Downloads** folder and a message says why. Each saved file is read back to check its size.
- **Save folders:** each chart remembers its own folder – where it was last saved (any format) or the file it was opened from (**New → Open file…**). The Save window starts there; saving somewhere else makes that the chart's folder from then on. A chart that was never saved starts in **Documents**. *Backup all* has its own folder. This is kept after the browser is closed.
- **Fast typing in large charts:** the chart is checked once you pause typing (about a tenth of a second), not on every key.
- **Mouse:** wheel zooms around the pointer, left-drag moves, double-click fits (on a ⊕ block: opens the sub-flow).
- **Self-test** (⋯ → Advanced): checks the compiler, sub-flows and their entries, branches, notes, block colours, the level layout (rows, empty levels, side arrows, lanes, section comments), arrow routing (bottom → top, no arrow on top of another, arrows on the real outline and on question tips), text on go-to arrows, two-way arrows, label placement, right-to-left layout, rendering, exports, storage, and — through the server — sharing, live editing and history.

## Files

| File | Purpose |
|---|---|
| `FlowChartCreation.html` | The app. |
| `server.py` | Local-network server for review and editing together (Python 3.8+, standard library only — nothing to `pip install`). |
| `start_server.bat` / `.sh` | Start the app and its server (Windows / Mac-Linux). |
| `verify_files.bat` / `.sh` | Check every file against `CHECKSUMS.sha256`. |
| `update_checksums.bat` / `.sh` | Record the current files as correct after your own edits (e.g. the About block). |
| `workflow_text.py` | The workflow-text checker for the server (same rules as the app). |
| `fcc_mcp.py`, `mcp_config_example.json` | MCP connector for agents, and an example configuration. |
| `agents.bat` / `.sh`, `AGENT_GUIDE.md`, `AGENT_GUIDE_HE.md` | Manage agents (add, grant, log …) and the agents guide (English / Hebrew). |
| `README.md`, `README_HE.md`, `docs/` | This guide (English / Hebrew) and its pictures. |
| `charts/` | Created by the server: one readable `.flowchart` file per chart, in your folders; history in `_history/`, deleted charts in `_deleted/`. |

## Shortcuts

| Keys | Action |
|---|---|
| Ctrl+Enter | Update the chart now |
| Ctrl+S / Ctrl+Shift+S | Save / Save a copy as… |
| Ctrl+O | Library |
| Mouse wheel · left-drag · double-click | Zoom · move · fit |
| Tab / Shift+Tab | Indent / outdent |

## What's new in 3.3

- **Sections along branches** (from 3.0.1) are now part of this version, together with the simpler screen of 3.2.

## What's new in 3.2

- **A simpler screen:** 20 buttons and fields instead of 40. Everyday actions stay visible; the rest is in the menus **New**, **Share**, **Server on**, **More blocks**, **Appearance**, **Export** and **⋯**.
- **One Share menu** for Local / Shared, links and editing together. Opening it no longer shares the chart.
- **Library:** each chart offers Local / Shared and Open. Move, duplicate, history and delete are in **⋯** for the open chart.
- **Templates open as a new chart** instead of replacing the open one. For every new chart you choose the name and the folder. **Save as…** saves a copy and never renames your chart.
- **Tablets:** larger buttons and a layout for portrait and landscape.
- **Fixed:** line numbers drifted away from their lines; buttons were cut off in windows narrower than about 1400 pixels; menus and windows now work fully with the keyboard.

## What's new in 3.1

- **Charts are files:** one readable `.flowchart` file per chart, in real folders. The server is the normal way to work, and only this computer can connect until you open the network.

## What's new in 3.0.1

- **Sections along branches:** a section written inside a branch never takes blocks of the other branches of that question. It runs until its `section: end` (or the end of the chart), also past the join, and is drawn as an outline around its blocks; no other block is ever inside it, and arrow texts never cross its border. `section all:` keeps the band across the chart.
- **Leave a sub-branch out:** `section: no Name` (`קטע: ללא שם`) – a notch or a hole in the outline; `section: Office` right after it puts that sub-branch in another section.
- **Sections with one name are one section**, also when written in different branches.
- **Clearer colours:** section colours follow the background (blue, amber inside), names bold; arrow texts on an opaque rounded background; on a dark background lighter lines, on a transparent one a casing under every line – in the app and in PNG / SVG / PDF exports.
- Charts written before 3.0.1: a section written inside a branch no longer takes blocks of the other branches; everything else is drawn as before (section names are now bold, so a name beside its section takes a little more room).

## Added after 3.0.0
- **Names for sub-flow blocks:** `sub: First check = Check stock` – use the same sub-flow several times and send a go-to to exactly the block you mean; *Rename this block* in the app; a warning when a go-to could mean more than one sub-flow block.

## What's new in 3.0 (since 2.9.2)

- **Clear arrow rules:** every arrow going down a level (including skips and arrows across to another branch) runs from the bottom of its block to the top of the target by the shortest clear way; returning arrows never run on top of another arrow; the chart widens only as much as needed, also for arrow text, and stays as narrow and symmetric as possible.
- **Text on go-to arrows:** `Retry: → step` (also in a sequence, and in Hebrew: `נסה שוב: -> שלב`).
- **Two-way arrows:** `<-> step`, `↔ step`, `הלוך ושוב ל…`, with optional text in front; the path goes on, and existing arrows are never merged.
- **Overlapping sections:** `section: end Name` ends a section by name, so sections can overlap or nest; inner bands are drawn inside the outer ones.
- **Two-way arrows as a double line** with their own start and end points – a one-way arrow can no longer look two-way.
- **Fixed:** a two-way arrow written as an answer under a question also made a path onwards.
- **Arrow labels:** always in a clear spot, never ambiguous, and a question's answers right next to the block they lead to.
- **Arrows touch the shapes:** arrows on a question block use its tip; on rounded, data and input blocks they end on the real outline (no floating line ends). The start arrowhead of a two-way arrow no longer pokes into its block.
- **Fixed:** with the app in Hebrew, arrow text in multi-page exports was drawn beside its background.
- **Two-way arrows only between working blocks:** a two-way arrow to or from a question or an end is reported as an error.
- **Arrow labels keep away from section and group names**, and section texts keep away from arrow labels.
- **Behind the scenes:** the program's source is split into readable files, the checker and live-editing twins are guarded on every build, and every test runs with one command (see `BUILD.md` in the source).

## What's new in 2.9

- **Layout by levels:** blocks are arranged by hierarchy (longest route from a start), side by side on each level, ordered to keep arrows from crossing; arrows to the next level go bottom → top with square bends; loops, skips and same-level arrows go side → side along their own lanes.
- **Parallel starts** (`parallel:` / `במקביל:`), **empty levels** (`...`, `... 2`) to choose where a short branch has its gap, and **section comments** (`section:` … `section: end` / `קטע:` … `קטע: סוף`) drawn as bands.
- **Groups are lanes across the flow**, one after another; lanes step around shared levels; a group written again gets a new lane.
- **Section text placement:** in the band's corner (left for English, right for Hebrew), dragged above the band, or beside it (left / right) – one choice for the whole chart, saved with it.
- **Fixed:** a new chart could open with a sub-flow expanded from the previous chart.

## What's new in 2.8

- **Each chart remembers its save folder** (last save, or the file it was opened from); new charts start in Documents; kept after the browser is closed. **Open file** now uses the browser's Open window.
- **Faster typing in large charts** (about 10× less work per key) and lighter checking of sub-flows on the server.
- **2.7.1 – export fix:** PNG, PDF and SVG exports no longer leave an empty file: the file is made before the Save window opens, a busy file is retried, a refusing folder falls back to Downloads, and a second click while exporting is ignored.

## What's new in 2.7

- **Notes inside blocks:** `note:` lines under any block, drawn smaller under the title; **✎ Note** button; show/hide per chart (hidden = ✎ mark + hover text); export follows.
- **Sub-flows with several entries:** `in: Name` inside the sub-flow, `→ Sub: Name` in the main flow; labelled arrows, straight to the entry step when expanded, checked by the browser and the server alike.

## What's new in 2.6

- **Branches without a question:** indented lines under an ordinary step become branches (trees), with optional labels; they rejoin like answers. New **⑂ Branches** button.
- **Block colours:** fill and border per block type, for this chart or as the default for all charts; ready-made sets; readable text; colours travel with share, save, live editing and export.

## What's new in 2.5

- **Sub-flows:** blocks with their own inner flow – local (a `== Name ==` section) or shared (`sub: @Name`, reusable by other charts). Double-click to open, *Expand here*, path bar and Back.
- Several exits work like a question; depth limit per chart (raised automatically up to 20); loops between sub-flows are refused.
- Shared sub-flow changes: **Accept** or **Keep the previous version**; in-use sub-flows can't be deleted; Share / Save as / Backup take sub-flows along.
- Export: as shown, everything expanded, or one PDF page per sub-flow.
- The server checks sub-flows too (it is the authority); the app compares its own check with the server's and warns if they ever differ.

## What's new in 2.4

- **Agents:** local AI assistants create and change workflows through the MCP connector, each with its own name and key. New diagrams and their own diagrams only; others need extended permission.
- **Change history** for every shared diagram (people and agents): who, when, what and why, with **Restore**.
- The server checks workflow text itself (same rules and messages as the app).
- People's changes must come from the app; programs use the agent API with a key.
- **Guides inside the app** (📖), in Hebrew and English according to the app's language.

## What's new in 2.3.1

- Arrow labels (Yes / No / …) are placed beside their line instead of on top of it.
- Security: changes from other websites are refused, unknown host names are refused (DNS rebinding), anti-framing headers, limits against flooding, and stricter checks on shared files.

## What's new in 2.3

- Loop arrows leave from the bottom and enter from the side, each on its own lane.
- Hebrew text switches the editor and the diagram to right-to-left (with an Auto / RTL / LTR choice).
- Edit together: several people type in the same diagram at the same time through the server.
- About window (ⓘ) with version, creator and contact; `update_checksums` scripts.
- This step-by-step guide, in English and Hebrew.

## License

MIT — see `LICENSE`. Bundled libraries: see `THIRD_PARTY_LICENSES.txt`.
