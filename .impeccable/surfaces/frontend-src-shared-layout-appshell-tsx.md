---
version: 1
slug: "frontend-src-shared-layout-appshell-tsx"
primary_target: "frontend/src/shared/layout/AppShell.tsx"
related_targets: ["frontend/src/shared/design-system/tokens.css"]
---

# App shell and shared components

**Scope:** sidebar, top bar and `shared/design-system`. Home and SQL Editor layouts follow in their own steps; other screens inherit colour, type and controls only.
**Mode:** Operate. **Audience:** one person doing all the data work, in long sessions, often in the evening.
**Job:** always know which project you are in, whether the system is healthy and what needs you; get anywhere in one move.
**Constraints:** keep the `[OpenScale]` wordmark and every destination and control. Dark by default, with a daytime theme. Accent, chart style and text size stay selectable; interface styles and shadow depth are retired.
**Approved sketch:** `.impeccable/mocks/decision/dusk.html`.

## Direction contract

- **THESIS:** A building at blue hour: everything rests in close blue layers and warm light marks what is live. Refuses the grey dashboard with a decorative accent, and the neon terminal.
- **OWN-WORLD:** Deep blue-grey layers one step apart, hairline borders, Onest throughout, monospace only for code and data, one lamp-amber light. Red means failed, green means succeeded.
- **STORY:** You arrive, see where you are and whether anything failed, and go straight to it.
- **FIRST VIEWPORT:** Full-height rail, 224px, a shade darker than the page. A 60px bar holds screen title, project picker, search, system status, notifications and account. Content starts directly beneath. The primary action is the only lamp-filled control.
- **FORM:** Grounded direction "Blue hour", chosen by the person from the third (safer) hand; no list position was assigned. seed:2cca8f50a7f2a734
- **FINISH:** "unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance"
