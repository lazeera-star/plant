# PLANTIFY Responsive Design & Viewport Checklist

Verified breakpoints: **320px**, **360px**, **390px**, **768px**, **1024px**, **1440px**, and **Landscape Mobile (<= 480px height)**.

## 1. Zero Horizontal Overflow & Safe Area Insets
- `html` and `body` enforce `overflow-x: clip` in `src/index.css`.
- `<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover, interactive-widget=resizes-content" />` in `index.html`.
- Safe-area utility classes `.pt-safe`, `.pb-safe`, and `.px-safe` protect top notch bars, bottom home indicators, and landscape side cutouts on the mobile header, main workspace, bottom navigation bar, and drawers.
- Fixed `320px` narrow-screen stress points resolved:
  - Mobile top header uses compact `px-2.5 sm:px-4` padding, hides the top weather shortcut badge on `< 640px` (`hidden sm:inline-flex`), and uses `min-w-0 truncate` on the mobile greeting (`mobile-header-greeting`).
  - Calendar container uses `p-2.5 sm:p-4`, compact `min-h-[44px]` cells, and responsive filter select `max-w-full sm:max-w-[180px]`.
  - Add-plant form modal (`PlantsCollectionView.tsx`) stacks cleanly (`grid-cols-1 sm:grid-cols-2`), and camera candidate controls (`IdentifyPlantView.tsx`) use `w-full sm:flex-1 sm:min-w-[200px] min-w-0`.

## 2. Dynamic Viewport (`dvh`) & Soft Keyboard Ergonomics
- Full-height shells (`App.tsx`, `AuthGate.tsx`, `ErrorBoundary.tsx`) and lightbox/modal sheets (`PlantProfileView.tsx`, `MobileBottomSheet.tsx`) use `100dvh` / `85dvh` instead of static `vh` units so mobile browser toolbars never clip content.
- All text/select/textarea inputs below `768px` use `font-size: 16px !important` (with checkbox/radio/range excluded) so iOS Safari never auto-zooms on focus.
- `scroll-padding-bottom: 120px` combined with the `< 1024px` `focusin` scroll helper in `src/main.tsx` keeps focused form controls visible above on-screen soft keyboards.

## 3. Navigation & Breakpoint Grid Reflow
- **320px–1023px (Phones & Tablets < lg)**: Fixed thumb-friendly 5-tab bottom navigation (`Home`, `Catalog`, `Scan`, `Today`, `Helper`) with `>= 44px` touch targets + bottom-nav safe-area spacer (compact in landscape).
- **1024px–1440px+ (`lg` & `xl` Desktop)**: Sticky dark-forest left sidebar + centered `max-w-7xl` responsive workspace.
- **Reflowing Grids**:
  - Dashboard Today & Collection stamps: `1 col` (`< sm`) → `2 col` (`640px–1023px`) → `3 col` (`1024px+`).
  - Plant Catalog Browser: `1 col` (`< sm`) → `2 col` (`640px`) → `3 col` (`1024px`) → `4 col` (`1280px–1440px+`).
  - Unified `<PlantImage>` uses fixed aspect ratios (`aspect-[4/3]`, `aspect-square`) everywhere so grids never jump as images load.
