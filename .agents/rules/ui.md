---
trigger: glob
globs: "src/design-system/**, src/features/**, src/app/**"
description: "UI rules: Radix primitives, earthy minimal tokens, WCAG AA contrast, honest empty and loading states."
---

# UI rules

## Radix primitives, not raw elements

`src/design-system/components.tsx` wraps Radix primitives
(dialog, dropdown, select, tabs, tooltip, switch, slider, popover, checkbox,
label, progress, scroll-area, separator, toggle-group). Build UI with these
wrappers, not raw `<div>` re-implementations — focus management, keyboard
navigation and ARIA come from Radix, and the a11y e2e specs rely on that.
Icons are lucide-react. Tailwind v4 via the Vite plugin; tokens live in
`src/design-system/main.css`.

## Earthy minimal, light/dark

The design language is earthy minimal with light and dark themes; the theme
toggle is in the studio header, and `app-shell.spec.ts` asserts it. Contrast
must pass WCAG 2.2 AA in BOTH themes — `npm run contrast` checks 62 pairs.
New UI needs new pairs registered in `scripts/contrast-check.js` if it
introduces a new foreground/background combination.

## Honest states everywhere

Empty states explain what will appear here; loading states distinguish
"determining" from "doing"; capability-dependent UI only appears when the
probing says it is supported (capabilities/index.ts), never on UA sniffing.
Buttons that trigger long operations show progress and are cancellable —
no spinners that cannot be stopped, no progress bars that never move.

## Keep the header and navigation stable

`src/app/StudioHeader.tsx` and the hub navigation are pinned by e2e specs
(theme toggle, home button, studio switching). Renaming a studio or moving
the header controls breaks specs; if a rename is truly needed, update the
specs in the same change and note it in the feature verification matrix.
