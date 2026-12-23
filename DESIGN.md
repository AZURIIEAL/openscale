---
name: OpenScale
description: A calm, dark-first data console where warm light marks the main action and running work.
colors:
  lamp: "#ffc27a"
  lamp-day: "#96500c"
  on-lamp: "#141b27"
  rail: "#151d2a"
  canvas: "#1b2534"
  sunken: "#1c283a"
  card: "#223044"
  pop: "#2a3950"
  hover: "#2b3b53"
  selected: "#2f415c"
  lit: "#ffdca8"
  lit-ink: "#2b1a05"
  lit-muted: "#6b4a1c"
  text-heading: "#f3f6fa"
  text-body: "#c9d3e1"
  text-muted: "#afbccf"
  text-subtle: "#a5b3c7"
  border-subtle: "#32425a"
  border-default: "#3f516d"
  border-field: "#7189a8"
  success: "#7cc5a4"
  danger: "#ff9a89"
  warning: "#ecd06f"
  info: "#94c0f5"
  chart-secondary: "#7f97b8"
  history: "#5b708d"
typography:
  verdict:
    fontFamily: "Onest, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "27px"
    fontWeight: 600
    lineHeight: 1.2
    letterSpacing: "-0.022em"
  title:
    fontFamily: "Onest, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "16px"
    fontWeight: 600
    lineHeight: 1.3
    letterSpacing: "-0.01em"
  body:
    fontFamily: "Onest, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "14px"
    fontWeight: 400
    lineHeight: 1.5
  label:
    fontFamily: "Onest, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 500
  detail:
    fontFamily: "Onest, -apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "12px"
    fontWeight: 400
  code:
    fontFamily: "JetBrains Mono, ui-monospace, SFMono-Regular, Menlo, monospace"
    fontSize: "13px"
rounded:
  sm: "6px"
  control: "8px"
  md: "10px"
  lg: "12px"
  pill: "999px"
spacing:
  card-sm: "16px"
  card: "20px"
components:
  button-main:
    backgroundColor: "{colors.lamp}"
    textColor: "{colors.on-lamp}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
    height: "36px"
  button:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.text-heading}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
    height: "36px"
  button-small:
    backgroundColor: "{colors.hover}"
    textColor: "{colors.text-heading}"
    rounded: "{rounded.control}"
    padding: "3px 10px"
    height: "30px"
  field:
    backgroundColor: "{colors.sunken}"
    textColor: "{colors.text-heading}"
    rounded: "{rounded.control}"
    padding: "6px 10px"
    height: "36px"
  nav-item-current:
    backgroundColor: "{colors.selected}"
    textColor: "{colors.text-heading}"
    rounded: "{rounded.control}"
    height: "36px"
  card:
    backgroundColor: "{colors.card}"
    rounded: "{rounded.lg}"
    padding: "{spacing.card}"
  job-card-running:
    backgroundColor: "{colors.lit}"
    textColor: "{colors.lit-ink}"
    rounded: "{rounded.lg}"
    padding: "18px 20px"
  popover:
    backgroundColor: "{colors.pop}"
    rounded: "{rounded.lg}"
    padding: "6px"
---

# Design System: OpenScale

## Overview
**Creative North Star: "Blue Hour"**

A building at dusk: everything rests in close blue-grey layers, and a warm light is on where something is happening. The screens are for one person doing all the data work, often in long sessions, so surfaces stay quiet and the eye goes to the main action, to running work, and to what failed.

Dark is the default. The light theme is the same building by day: the same layers, borders and roles, with a deeper amber that stays readable on white. It is not the older grey dashboard with a decorative accent, and it is not a neon terminal or a dense enterprise console.

**Key Characteristics:**
- Blue-grey layers one small step apart, separated by fine borders
- One warm light, for the main action and for running work
- One typeface throughout; monospace only for code and data
- Fields with visible edges; only what floats above the page casts a shadow

## Colors
Cool, close neutrals with one warm light. The values above are the dark theme; `frontend/src/shared/design-system/tokens.css` holds both themes and is the source of truth.

### Primary
- **Lamp** (#ffc27a dark, #96500c light): the main action, the icon of the current screen, focus, the first series of dashboard charts and the wordmark's brackets. People can choose another accent; each has one value per theme and is tested for contrast in both (`frontend/src/app/accent-presets.test.ts`).
- **Live** (#ffc27a dark, #8a5200 light): running and queued work. It stays amber whichever accent is chosen.
- **Lit** (#ffdca8, text #2b1a05 and #6b4a1c): the card of a running job on Home, the same in both themes. Nothing else is filled with it.

### Neutral
- **Rail, canvas, sunken, card, pop** (#151d2a to #2a3950): furthest to nearest. The sidebar is furthest back and popovers are nearest.
- **Text heading, body, muted, subtle** (#f3f6fa to #a5b3c7): all four meet 4.5:1 on every surface they are used on.
- **Field edge** (#7189a8): the border of anything you type in or pick from.
- **History** (#5b708d dark, #9db0c7 light): past runs in Home's cards and chart.

### State
- **Success** (#7cc5a4), **Danger** (#ff9a89), **Warning** (#ecd06f), **Info** (#94c0f5): always beside a word or an icon, never the only signal.

### Code
- Code has one syntax set, `--code-*` in `tokens.css`, for the SQL Editor and notebooks, in light and dark. CodeMirror takes it from `shared/code/highlight.ts`.

### Named Rules
**The Lamp Rule.** Warm light means "act here" or "this is running". Repeated actions in a list use the quiet button.

**The Red Means Failed Rule.** Red is for failures and for actions that destroy something. A chart series that counts failures is red too.

## Typography
**Font:** Onest, self-hosted, for everything people read. **Mono:** JetBrains Mono, for SQL, code, identifiers and log output.

### Hierarchy
- **Title** (600, 16px, 1.3, -0.01em): panel headings and the screen name in the top bar.
- **Verdict** (600, 22 to 27px, 1.2, -0.022em): the sentence Home opens with. One per screen, and only there.
- **Body** (400, 14px, 1.5): text and controls. Prose stays under 75 characters a line.
- **Label** (500, 13px): field labels, table headings and captions, in sentence case.
- **Detail** (400, 12px): helper text, metadata and compact tables on the tool screens. The smallest size for new work.
- **Figures** use tabular numerals wherever they line up or update.

People can scale everything from 80% to 140% in Settings.

## Layout
A 224px sidebar runs the full height, with a 60px top bar beside it. The top bar holds the screen name, project picker, search, system status, notifications and account. Content starts with a one-line description of the screen, then panels with 20px padding and 20px gaps.

Spacing between related items is 8 or 12px, and 16 or 20px between panels.

Below 1024px the sidebar becomes a drawer. On phones the project picker moves to a second row, and search opens from an icon. Home shows its cards two abreast from 700px, and puts activity in a 300px column beside them from 1180px. The SQL Editor (from 1100px) and Notebooks (from 1000px) fill the window, with their lists in a side column; below that the lists sit above the work. Wide tables scroll inside their own panel, so the page itself does not scroll sideways.

The text-size setting zooms the whole interface.

## Elevation & Depth
Depth comes from tone. In the dark theme cards have no shadow; in the light theme they have a trace of one (`0 1px 2px rgb(20 32 47 / 0.06)`).

### Shadow Vocabulary
- **Pop** (`0 18px 44px -14px rgb(4 8 14 / 0.75)`): anything that floats over the page: menus, search results, notifications, and the notebook's cell toolbar and undo message. The light theme uses `0 18px 44px -14px rgb(20 32 47 / 0.32)`.

### Named Rules
**The Floating Rule.** If it sits in the page, it has a border and a tone step. If it floats over the page, it has the Pop shadow. Dialogs are the exception: a scrim separates them instead.

## Shapes
Corners get rounder as surfaces get bigger: 6px for badges and menu items, 8px for controls, 10px for wells, 12px for panels and popovers. Status dots, toggles and meters are fully round. Borders are 1px.

## Components
All classes live in `primitives.css`, and the React components sit beside it in `frontend/src/shared/design-system/`.

### Buttons
- **Main (`RunButton`)**: filled lamp, 36px high. One per area of a screen.
- **Quiet (`Button`)**: raised blue with a border. Used for every other action and for actions repeated in a list. `danger` turns the text red.
- **Small (`Button size="sm"`)**: the quiet button at 30px, for tools inside a panel and actions in a list.
- **Icon (`IconButton`)**: 36px square, no border, always with a label that also shows as a tooltip.
- Hover changes the fill, focus shows a 2px accent outline, and disabled drops to 50% opacity.

### Inputs / Fields
- **`os-field`**: sunken fill with a visible border. Focus turns the border to the accent and adds a 3px ring; `aria-invalid` turns it red.

### Cards / Containers
- **`PanelHeader`**: every panel opens with one: a title, at most one line about it, and its actions on the right.
- **`Panel`**: a card with a fine border. **`Well`**: a sunken area inside a panel. Panels are not nested in panels.

### Tables
- **`os-table`** inside `os-table-frame`: a heading row on a sunken fill and a fine line between rows. `os-table-compact` is for query results and logs. Numbers use `os-num` (right-aligned, tabular). The frame scrolls sideways, not the page.

### Lists
- **`os-list` with `os-list-item`**: things to pick from (datasets, topics, training runs). `aria-current` marks the picked one with a tone step, never an outline.

### Dialogs and tabs
- **`Dialog`**: the browser's own, so focus stays inside and returns. Buttons at the bottom right, the main one last. In-page forms put the main button first, on the left.
- **`Tabs`** and `TabPanel`: views of one thing; arrow keys move between them.

### Messages
- **`Notice`**: one line in the page with an icon, for errors, warnings, success and information. **`Loading`** and **`Empty`** cover the other two states. Every list that loads has all three: loading, failed and empty never look alike.
- **`CopyBlock`**: text to take elsewhere (a link, a token), with a button that says when it has copied.

### Charts
- One series, in the person's accent. Round axis steps, hairline grid, only the labels that fit, text in text colors. A readout follows the pointer and the arrow keys, dragging zooms, and every chart can be shown as a table. Two axis values never read the same: labels take as many decimals as the step needs. A chart that leaves rows out (over the row limit, or without a number) says so under it. Failures are red and other runs use `--history`.

### Unsaved work
- Switching tabs, or looking at another screen and coming back, never loses a query. **`useUnsavedGuard`** asks before a longer edit (a pipeline, a dataset's rules or column types) is thrown away, and "Keep editing" is the main button. Something that will overwrite existing work says so before the click.

### Logs
- A log someone opened stays until they open another. It follows a pipeline from step to step, but never jumps to a different one. A run that failed shows its reason even when its log is empty, and a lost connection says so.

### Choices
- **`SegmentedToggle`** for a few exclusive options, **`Toggle`** for on and off. An on toggle is filled with the accent.

### Navigation
- The current screen has a filled row, a bright label and an accent icon. The drawer closes with Escape and returns focus to the menu button.

### Status
- **`StatusPill`**, **`Led`** and **`Badge`** pair a color with a word. Running and queued work is lamp light, not warning yellow. **`Spinner`** fades instead of spinning when reduced motion is on.

### Job cards (Home)
- One card per pipeline or one-off job, 174px high, failures first. A failed card has a red border, the reason, and its log.
- A running card is **lit** (#ffdca8 with dark text, the same in both themes). It dims when the run ends: this is Home's only animation, and it is skipped under reduced motion.
- Past runs are neutral bars (#5b708d dark, #9db0c7 light), as tall as the run was long, with failures in red. They never use the accent, which could be mistaken for red.

### Notifications
- The bell lists runs that failed in the last 24 hours and suggestions waiting for a decision. Its dot appears only when something is new since the list was last opened.

## Do's and Don'ts

### Do:
- **Do** read every color from `tokens.css`, and check both themes.
- **Do** use `RunButton` once per area and `Button` for the rest.
- **Do** keep the `[OpenScale]` wordmark, brackets included.
- **Do** put a word or icon beside every status color.

### Don't:
- **Don't** use neon, glow, or color as decoration.
- **Don't** give cards shadows to separate them; use a tone step and a border.
- **Don't** set small uppercase mono labels above headings.
- **Don't** mark state with a thick stripe on one side of a rounded box.
- **Don't** pack tables tightly; the look to avoid is a dense enterprise console.
