# DESIGN.md: NoSignal Pay web app

Reading this as: an offline payment tool (PWA) for street vendors and their customers, used one-handed at a stall, often outdoors, in a printed-receipt visual language. Dial: ENERGY 1 / RHYTHM 2 / MOTION 1.

## Why these choices

| Decision | Reason |
|---|---|
| Light theme by default, with Dark and "Match this device" in Settings → Theme | Vendors use this outdoors in daylight; dark UIs wash out in sun. Dark mode stays for night markets and personal preference. |
| Warm off-white "paper" background, white surfaces, near-black ink | The product's core object is a receipt: a signed slip of paper. The palette is the slip. |
| One accent: deep green `--accent` | Green means "money received / settled" at a till. It is used only for the primary action on a screen and for the "Received" result, plus the small Online dot in the header (a real network state). Nothing else is green. |
| Semantic red and amber | Only for refused scans, errors, and the settle-by deadline. They mark real state, not decoration. |
| System font stack, tabular numerals for money | The app must open with no network, so no web font download; the phone's native face is the most legible on that phone. Amounts line up in columns like a printed receipt. |
| Identity motif: the perforated receipt edge and dashed rules | The payment QR and the scan result are drawn as tear-off slips, and lists use dashed rules like a till roll. It repeats the product's one idea: a payment is a slip of paper you can verify. |
| Radii: 6px controls, 10px cards, 14px sheet | Small and consistent, so a card and a button read as different things. |
| No shadows except the bottom sheet | Only the sheet sits above the page. Everything else is flat on the paper. |
| No gradients, glass, or glow | None of them carries information here. |
| Motion: hover/press states only; spinner while a network call runs | MOTION 1. The spinner marks a real loading state and stops when it ends. Vibration on scan replaces visual animation for feedback. |
| Icons: a small inline stroke set, only where they name an action (scan, pay, share, refresh, copy) or a state (check, cross) | Icon-only buttons always carry an accessible name. |

## Tokens

Defined as CSS custom properties in `apps/web/src/styles.css` (`:root` for light, `[data-theme="dark"]` for dark). Text colors are checked for WCAG AA (4.5:1) against both the page and surface colors of their theme.
