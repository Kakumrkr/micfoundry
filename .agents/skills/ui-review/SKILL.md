---
name: ui-review
description: Visually review any voice-toolkit page change before committing it. Run the scripted salon demo, capture screenshots of every state, viewport and theme, look at each image, run the automated accessibility and contrast checks, and fix problems against the salon desk quality bar. Use after editing HTML, CSS or browser UI code.
---

# Review a page change

The salon desk must look like calm, premium salon software. The full bar is in the S16 contract in `docs/ROADMAP.md`.

1. **Capture.** Run `pnpm build`, then `pnpm shot`. It writes PNGs to `.notes/shots/` at 1440×900 and 768×1024, in light and dark themes, for each state:
   - first-visit intro, idle day view and listening
   - the which-Priya question, the ghost preview with its card, and after the move with the undo toast
   - Under the hood open, a stylist's refused cancel and Lotus asking for Maple
   - microphone denied, free quota used up and an empty day
2. **Look at every image** with the image viewer tool. Check:
   - alignment to the 15-minute grid, with no clipped, overflowing or overlapping text
   - even spacing, and colour that stays inside the design tokens
   - a ghost clearly distinct from real bookings, and a card readable in two seconds
   - orb states that are distinguishable, a dark theme with no unstyled areas, and a tablet width with nothing cut off
3. **Run `pnpm shot --check`.** It must report no console errors and an accessible name on every control. Text contrast must be at least 4.5:1, or 3:1 for large text. Reduced motion must turn animation off, and the keyboard path must work, including Space to talk.
4. **Fix and repeat** until both the images and the checks are clean. Never lower a threshold in the check script to pass.
5. **Report** what changed, with the screenshot paths. Copy a set into `docs/media/` only after the owner approves it, keeping each PNG under 300 KB.
