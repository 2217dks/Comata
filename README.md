# Comata

**Ink, code, and live mathematics on one surface.**

Comata is a collaborative notebook for teaching and learning STEM. A notebook is either an endless canvas or a deck of slides, and everything you place on it — handwriting, text, shapes, runnable code, graphs, images, PDF pages, even small interactive simulations — is a real, movable element that stays live.

Instead of preparing slides, screenshotting a graph, pasting a code screenshot, and switching to a browser to demo it, you do all of it on one surface while your class watches.

---

## Why Comata exists

Teaching STEM usually means juggling disconnected tools:

- a whiteboard app for sketching and diagrams
- a slide deck for structure
- an editor and a terminal to run code
- a graphing calculator for plots
- a notes app to annotate PDFs and images

Every switch costs attention. Comata brings those pieces together, so a lesson can move from a sketch to a graph to runnable code without leaving the page. The teacher stays in the flow, and the class stays with the teacher.

---

## Who it is for

- **STEM teachers and tutors** — build a lesson once, annotate it live, run code in front of the class, and present it full screen.
- **Students and study groups** — solve problems together on a shared canvas, draw on the same graph, and test code side by side.
- **Trainers, workshop hosts, and content creators** — explain technical ideas with working examples instead of static screenshots.
- **Self-learners** — keep sketches, notes, plots, and experiments in one notebook you can revisit and re-run later.

Comata works well for:

- mathematics (functions, parameters, 2D and 3D surfaces, equations)
- computer science and programming lessons
- physics and engineering explanations
- any lesson that mixes sketching, notation, and live demonstration

---

## The two kinds of notebooks

When you create a notebook, you choose its shape. This choice is permanent, so pick the one that matches how you want to work.

### Infinite Canvas

One boundless surface. Pan and zoom freely, and place elements anywhere. It feels like a whiteboard that never runs out of room.

Best for:

- live teaching and working through a problem
- brainstorming and building explanations
- diagrams, derivations, and side-by-side comparisons
- a reusable "bench" of examples you return to

### Presentation

An ordered deck of fixed 16:9 pages, like slides. Each page has its own coordinate space and background color, and elements float freely on the page. You can present the deck full screen with one click.

Best for:

- structured lectures and lessons
- handouts and shareable decks
- importing a PDF and turning its pages into slides
- presenting while students follow along on their own screens

Both kinds use the exact same elements. A code block, graph, or drawing behaves the same in either.

---

## Getting started

1. **Try the demo.** Open the site while signed out and you land on a live demo canvas. You can draw, drag, edit, and play with the graph. The demo is local to your browser — it is not saved to an account and code does not run on a server.
2. **Create an account.** Sign in to save notebooks, upload images and PDFs, collaborate, and run code.
3. **Create a notebook.** Choose a name, a kind (Canvas or Presentation), and — for canvases — a light "Paper" or dark "Slate" background.
4. **Start adding elements** from the toolbar at the bottom of the editor.

Your work saves automatically. A small status pill in the header shows whether you are saved, saving, offline, or in a local demo.

---

## Your notebook dashboard

The dashboard is where all your notebooks live.

- **Search** by title.
- **Filter** to All, Canvases, Presentations, or Shared with me.
- **Create** a new notebook.
- **Open, rename, or delete** a notebook from its card menu. Deleting removes it for everyone who had access, so export a backup first if you might need it.
- **Import** an existing `.comata` notebook file (see [Export and import](#export-and-import)).

Each card shows the notebook's kind, its most recent edit, and your role if it was shared with you.

---

## Elements: everything is a live object

Every element can be selected, moved, resized, layered, duplicated, and deleted. Most can be rotated too. Code, math, and AI-generated widgets stay upright so their content is always readable.

### Freehand ink

- **Pen** for handwriting, sketches, and annotations.
- **Highlighter** for marking things without hiding what is underneath.
- Draw over anything — a PDF page, a graph, a code block, or another drawing.
- Ink behaves like real ink: it sits in the layer order you choose and can be selected with a marquee or lasso.
- Drawing has no "target" — you can start a stroke on top of any element.

### Shapes and lines

- Rectangle and ellipse.
- Line and arrow.
- Adjustable stroke color, fill, thickness, and border alignment (inside, centered, or outside the edge).
- Lines and arrows show draggable endpoint handles, so you can point at exactly the right thing.

### Text and sticky notes

- Rich text with size, bold, italic, color, and horizontal/vertical alignment.
- Inline LaTeX for mathematical notation, rendered as you type.
- Sticky notes for prompts, reminders, and discussion questions.
- Text grows downward instead of being clipped when the box is narrow.
- Double-click any text or sticky note to edit it.

### Code blocks

A code block is a small, self-contained program editor that lives on the notebook.

- Choose a language: **Python, JavaScript, C, C++,** or **Go** (availability depends on the connected code runner).
- Give the program a filename like `main.py`; the extension follows the language.
- Write and edit code directly on the board with syntax highlighting.
- Add **stdin** input, then press **Run**.
- See **output** and **error** results in tabs beneath the editor.
- Drag the divider to make the editor or the output panel taller. Your preferred split is remembered for you.
- Collaborators see code edits live, including each other's cursors and selections.

Important details:

- **Code is shared; runs are private.** Everyone editing the notebook sees the source. Your stdin, output, and errors belong only to you and are never stored, shared, or exported.
- **Runs are personal and limited.** One run at a time per account and five runs per minute. Each run is capped at about 10 seconds and 512 MB.
- **Results are honest.** If no runner is available, the interface says so rather than inventing output.
- **Viewers can be allowed to run code** by the notebook owner.

### Math graphs

A math element plots expressions live and stays interactive on the board.

- **2D** plots: explicit functions and implicit equations.
- **3D** plots: surfaces and implicit equations you can orbit and inspect from any angle.
- Write multiple expressions in one element, each with its own color and visibility toggle.
- Equations like `y = a * sin(x)` and implicit relationships are understood; parameters become sliders automatically.
- Move a slider and the plot updates as you drag — the classic "what happens when we change this?" moment.
- Pan and zoom the plot directly, independent of the board.
- Math elements never rotate, so labels and axes stay readable.
- Equations stay editable only for people who can edit the notebook; viewers can still explore the graph.

### Images

- Upload PNG, JPEG, WebP, or GIF images.
- Place, resize, and annotate them with ink and arrows.
- Add a caption from the properties bar.
- Images are stored with the notebook, so they travel with exports.

### PDF pages

Import a PDF and Comata turns its pages into notebook content.

- On a **Canvas**, pages arrive as images you can place, arrange, and write over — ideal for solving past papers or marking up a handout.
- In a **Presentation**, pages arrive as ready-made slides.
- PDFs can be up to **50 MiB** and **50 pages**. Password-protected PDFs need to be unlocked first.
- Write, highlight, and explain directly on top of the page.

### AI-generated interactive widgets

Describe a small interactive tool in plain language and Comata builds it on the board. For example: "a slider that shows how changing amplitude affects a wave" or "a visual mixer for audio tracks."

- Open the **AI widget** tool, describe what you want, and a new element appears while it is being generated. Everyone in the notebook sees it appear.
- When it's ready, the widget runs live in a sealed, self-contained frame. It can include its own styling and interactivity, and it never has access to your account, notebook, or the internet.
- Each viewer interacts with it independently — moving a slider for yourself does not move it for anyone else.
- While editing, double-click the widget to interact with it; in Present mode it is immediately interactive for everyone.
- If something is wrong, **Retry** or **Edit widget** with a follow-up instruction. The previous working version is kept if an update fails.
- Generated widgets are saved to your personal **library**, so you can drop a past widget into another notebook without waiting for a new generation.
- Generation requires access. Administrators can grant access by email or open it to all signed-in users.

### Text, equations, and content fidelity

Because code, math, image, and widget content is stored as structured data rather than a picture, it stays editable and alive. A graph re-plots, a code block re-runs, and a widget starts up again when you reopen or import the notebook.

---

## Working on the canvas

Comata follows the familiar whiteboard conventions, so it should feel natural quickly.

### Tools and shortcuts

| Tool | Shortcut |
|---|---|
| Select | `V` |
| Pen | `P` |
| Highlighter | `H` |
| Line | `L` |
| Arrow | `A` |
| Rectangle | `R` |
| Ellipse | `O` |
| Text | `T` |
| Sticky note | `S` |
| Undo | `Ctrl/Cmd + Z` |
| Redo | `Ctrl/Cmd + Shift + Z` or `Ctrl/Cmd + Y` |
| Duplicate | `Ctrl/Cmd + D` |
| Copy / Cut / Paste | `Ctrl/Cmd + C` / `X` / `V` |
| Select all | `Ctrl/Cmd + A` |
| Delete | `Delete` or `Backspace` |
| Bring forward / send backward | `]` / `[` |
| Bring to front / send to back | `Ctrl/Cmd + ]` / `Ctrl/Cmd + [` |
| Zoom in / out | `Ctrl/Cmd + +` / `Ctrl/Cmd + -` |
| Reset zoom to 100% | `Ctrl/Cmd + 0` |
| Enter a code, math, or widget element | `Enter` with it selected |
| Exit / deselect / cancel | `Esc` |

### Selection

- Click to select one element.
- Drag on empty canvas to draw a **rectangle selection**, or switch to **lasso** for a freehand selection.
- Hold `Shift` to add or remove elements from a selection.
- Drag any element in a multi-selection to move the whole group.
- Nudge selected elements with the arrow keys; hold `Shift` for larger steps.
- Ink is selected by marquee or lasso, not by clicking a stroke — this keeps drawing over elements from accidentally grabbing old ink.

### Panning and zooming

- Scroll or trackpad-pinch to zoom.
- Hold `Space` and drag to pan.
- Middle-drag to pan.
- On a touchscreen, **two fingers** pan and pinch to zoom — even while a drawing tool is active. Two-finger gestures never draw or move elements.
- The dot grid moves and scales with the canvas.

### Right-click menu

Right-click a selected element to copy, cut, paste, duplicate, delete, change layering, or — in a presentation — move the element to another page.

### Properties bar

When something is selected, the properties bar edits it directly. When a drawing tool is active and nothing is selected, the same bar sets that tool's defaults for the next element you create.

### Undo is personal

Undo and redo only affect **your own** changes. Undoing your last action never reverts something a collaborator did meanwhile.

---

## Presentation mode

Presentation notebooks have a **Present** button in the header.

- The current page fills the screen.
- Move between pages with the arrow keys, Page Up/Page Down, or the on-screen controls.
- The interface gets out of the way — just the pages, a page counter, and the controls you need.
- Geometry is locked: nobody can accidentally drag or resize anything while presenting.
- **Interactive elements stay live.** Graphs can be panned and zoomed, code can be run (if permitted), and widgets respond immediately — no double-click needed.
- **Pen and highlighter still work during a presentation.** Press `P` or `H` and annotate live; those strokes are shared with everyone in the notebook. Press `V` to return to interacting.
- Presenting is **local to you**. It does not force anyone else's screen to follow yours, and you are not broadcasting your viewport.

Viewers can present on their own screen too, and they get the same read-only page navigation and interactive elements.

---

## Collaboration and sharing

Comata notebooks are collaborative by design.

- **See each other live.** Cursors, avatars, and edits appear as they happen.
- **Work in the same element.** Multiple people can type in the same text box or code editor without overwriting each other, with remote cursors and selections visible.
- **No save button.** Changes sync continuously and survive disconnects; the status pill tells you when you are offline and trying again.
- **Presence without pressure.** The header shows who is currently in the notebook.

### Roles

| Role | Can do |
|---|---|
| **Owner** | Everything, including sharing, settings, and deletion |
| **Editor** | Edit the notebook, its contents, and its pages |
| **Viewer** | Read-only: browse pages, present locally, and use interactive elements. Running code depends on the notebook setting |

### Share links

The owner opens **Notebook settings** to choose what a share link grants:

- **Off** — no new people can join by link. Existing members keep access.
- **Can view** — anyone with the link joins as a viewer.
- **Can edit** — anyone with the link joins as an editor.

Copy the link and send it to your class or study group. People who follow it are asked to sign in, then land directly in the notebook.

Owners can also choose whether **viewers are allowed to run code**. Runs are still private to each person and count against that person's own limit.

The notebook's kind and background are fixed at creation.

---

## Export and import

A Comata notebook is portable. Export it as a single `.comata` file — like a `.fig` for design tools — and everything needed to reopen it travels inside:

- every element and its position
- handwriting, shapes, text, and equations
- code and its language and filename
- math expressions and graph settings
- AI widget definitions
- images and PDF page images

Not included, by design: stdin, code output, run history, and sharing/permission state. Those are personal or account-specific, not notebook content.

Use **Export** in the notebook header, and **Import .comata** from the dashboard. On import you get a fresh copy owned by you; graphs re-plot, code re-runs, and widgets start up again.

This makes `.comata` a practical way to:

- hand a lesson to a colleague
- archive a term's work
- share a template with a study group
- move a notebook between accounts

---

## How it works (in plain language)

You do not need to understand the internals to use Comata, but here is the shape of it:

- **A notebook is one live document.** Everyone with access edits the same shared document, and changes merge continuously rather than being saved in conflicting versions.
- **The board is the source of truth.** Element positions, content, and page order live together, which is why exports can be complete and re-importable.
- **Saving is automatic.** The app syncs in small increments as you work, retries when the connection drops, and shows an honest status while it does.
- **Edits are personal where they should be.** Undo, stdin, code output, widget interaction state, and your editor/output split are yours alone. Content, geometry, and page structure are shared.
- **Code runs off your device.** When you press Run, the program runs in an isolated environment on the server, not in the browser, and the result comes back only to you.
- **Widgets are sealed.** A generated widget runs in a restricted frame with no network access and no access to your account or notebook data.
- **Presenting is local.** Full-screen playback happens on your machine, so you can present without taking over anyone else's screen.

---

## What you can build with it

- A calculus lesson with a live `y = a * sin(x)` graph, a slider for `a`, and handwritten notes showing what changes.
- A programming class where everyone edits the same Python block, but each student runs it with their own input.
- A physics explainer with a 3D surface, an arrow pointing at the important region, and a sticky note asking the class to predict the result.
- A past-paper walkthrough: import the PDF, annotate the question, and solve it next to the page.
- A workshop where participants move a generated simulation slider and compare what they see.
- A reusable deck of worked examples that you export and share with students.

---

## Good to know

- **The signed-out demo is local.** Nothing is saved to an account and code does not execute. Sign in to save and share.
- **Images and PDFs need an account.** Uploads are stored with your notebook.
- **Code running needs a connected runner.** If it is unavailable, Comata says so clearly.
- **Run limits:** one run at a time and five per minute per account; roughly 10 seconds and 512 MB per run.
- **AI generation is access-controlled.** Administrators and allowlisted users can generate; admins may open it to everyone. Generation is also rate-limited per account.
- **PDF limits:** up to 50 MiB and 50 pages, and no password-protected files.
- **Rotation is intentionally limited.** Code, math, and generated widgets stay upright so their content remains usable.
- **Notebook kind and canvas background are permanent.** Choose thoughtfully when creating.
- **Export before deleting.** Deletion removes the notebook for everyone with access.

---

## A quick first lesson

1. Create a **Presentation** notebook named "The shape of a function."
2. Add a **Math** element and type `y = a * sin(x)`.
3. Drag the `a` slider and watch the graph move.
4. Add a **Code** element, choose Python, and print a few points from the same function.
5. Draw an arrow from the code to the graph and add a sticky note: "What happens when `a` gets bigger?"
6. Press **Present**, move through your pages, and press `P` to annotate live.
7. Share the notebook with your class and let them explore the graph on their own screens.

That is the whole idea: one surface, no context switching, and everything stays alive after the lesson ends.
