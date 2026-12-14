# PLANTIFY — Project State

Last Updated: 2026-12-13

## Stack & Architecture
- **Frontend**: React 19, TypeScript, Vite, Tailwind CSS v4 (`@tailwindcss/vite`), `motion/react`, `lucide-react`, `i18next` (**2-language support: English `en` & Hindi `hi`**), PWA (`vite-plugin-pwa` `injectManifest` -> `src/sw.ts`), `dexie` IndexedDB offline storage.
- **Visual Design System**: Warm cream/parchment canvas (`#F7F3E8`), deep forest green sidebar (`#123524`), sage green postage stamp surfaces (`#E4EAD9`), butter/amber weather card (`#F9E8B2`), and crisp white perforated stamp borders (`.stamp-card-perforated`), with accessible light/dark support (`@custom-variant dark`).
- **Authentication & Database**: Real Supabase Authentication & Postgres Database (`@supabase/supabase-js` in `src/lib/supabase.ts` and `src/hooks/useSupabasePlantify.ts`, server Bearer verification in `server/auth.ts`) reading/writing `public.profiles`, `public.plants` (with graceful `image_url` caching), and `public.plant_knowledge_chunks` (pgvector `vector(768)` with RLS `auth.uid() = user_id` and `public.match_plant_chunks` RPC in `docs/SUPABASE_SCHEMA.sql`).
- **Backend Server (`server.ts`, port 3000)**:
  - All `/api/*` routes are registered BEFORE Vite middleware, static files, and the SPA catch-all, with `express.json({ limit: '20mb' })`.
  - Vite dev middleware runs with `hmr: false` by default behind the Cloud Run preview proxy (unless `ENABLE_HMR=true`), eliminating preview WebSocket client errors.
  - Unknown `/api/*` paths always return HTTP `404` `application/json` `{ ok: false, error: { code: 'NOT_FOUND', message } }` (never `index.html`).
  - Every `/api/*` handler is wrapped in `try/catch` and returns `{ ok: true, data }` or `{ ok: false, error: { code, message } }` as `application/json`.
  - **ONE Shared `callGemini()` + `embedTextWithGemini()` Wrapper (`server/geminiConfig.ts`)**: Used by ALL server routes (`identify`, `diagnose`, `research`, `catalog/search`, `explain`, `chat`, `assistant`, `rag/index`, and JSON repair). No route calls `@google/genai` directly.
  - **Active Free-Tier Gemini Model Fallback Chain (`GEMINI_MODELS` in `server/geminiConfig.ts`, zero extra env vars)**:
    1. Primary Flash-class model (multimodal + Google Search grounding): `gemini-4-hydrogen`
    2. Secondary Flash-Lite fallback (multimodal + text): `gemini-3.5-flash-lite`
    3. 768-dim Gemini embeddings via `GEMINI_API_KEY`: `gemini-embedding-2` (fallback `gemini-embedding-001`, `outputDimensionality: 768`)
    - Automatically steps to the next fallback model after **two 503s on the primary**, on **429 `RESOURCE_EXHAUSTED` quota errors** (with a 60s per-model quota cooldown), OR on **404 `NOT_FOUND`**, and logs which model answered.
  - **Retry, Backoff & 30s Circuit Breaker (`server/geminiConfig.ts`, `server/geminiErrors.ts`)**:
    - Retries ONLY on `503` (`UNAVAILABLE`), `429` (`RATE_LIMITED`), and transient network errors: up to **3 retries** with exponential backoff + jitter (~1s, 2s, 4s), honoring `Retry-After` headers and staying inside each route's deadline (`22s`).
    - Never retries `400`, `401`, `403`, terminal `404`, or safety blocks.
    - After **3 consecutive 503s**, trips a **30-second circuit breaker** returning the calm busy message (`"Google's AI is busy right now. Please try again in a moment."`) with `Retry-After`.
    - Never returns raw JSON error strings to users; raw upstream details are logged server-side and shown only in `?debug=1`.
  - **True Vector RAG + Live Web Search Engine (`server/plantRag.ts`, `POST /api/rag/index`, `POST /api/ai/chat`, `POST /api/ai/assistant`, `docs/SUPABASE_SCHEMA.sql`)**:
    - Indexes each user's saved plants, care schedules, health history, and camera scan diagnoses into 768-dim Gemini embeddings stored in Supabase `public.plant_knowledge_chunks` (RLS `auth.uid() = user_id`), with an in-memory 768-dim cosine fallback.
    - Retrieves top matching chunks via `match_plant_chunks` RPC and combines them with Gemini `googleSearch` grounding (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite`), returning clickable web source citations and `gardenContext` badges.
  - **Unified Plant Image Pipeline, Backfill & CSP (`server/plantImages.ts`, `server/security.ts`, `scripts/fetch-plant-images.ts`, `src/lib/plantImageResolver.ts`, `src/components/PlantImage.tsx`, `src/data/catalogImageBackfill.json`, `src/sw.ts`)**:
    - ONE `<PlantImage>` component used across every card, list, calendar row, detail page, catalog card/detail, search, health log, and scan screen.
    - Strict cascade with runtime `onError` fallback: User's own scan photo (`userPhotoUrl`) -> Catalog `image_url` (`catalogImageUrl`) -> Curated / Wikimedia backfill / Wikipedia REST & Wikimedia Commons lookup (scientific name, 2-word binomial fallback, then common name) -> Neutral botanical SVG illustration.
    - Enforces native `loading="lazy"`, fixed aspect ratios (`aspect-[4/3]` / `aspect-square`), loading skeleton, alt text, and author/license attribution (`data-testid="plant-photo-attribution"` & `catalog-photo-attribution`).
    - `npm run backfill:images` (`scripts/fetch-plant-images.ts`) backfills missing images via Wikipedia/Wikimedia Commons (no API key) with rate limiting, retries, and batched `extmetadata` attribution (`237` catalog plants: `11` curated, `224` backfilled, `2` remaining without an image: *Regal Shield Alocasia*, *Guzmania Hope*). Newly created/identified plants resolve & cache their image + attribution at creation time.
    - `server/security.ts` serves `Content-Security-Policy` `img-src` allowing `upload.wikimedia.org` and `thumb.wikimedia.org`; `src/sw.ts` caches both hosts.

## Active Features & Service Layer
1. **Frontend Service & Gamification Layer (`src/services/plantApiService.ts`, `src/lib/careGamification.ts`, `src/hooks/useCareCardGamification.ts`, `src/hooks/useSupabasePlantify.ts`)**
   - Clean API wrapper functions for AI chat, RAG indexing, catalog search, and local weather.
   - Reversible watering (`waterPlantWithUndo` + `undoWaterPlant`) paired with a 12-stamp Care Card (`+10` coins per water, `+25` completion bonus) and live `WaterUndoToast`.
2. **Postage Stamp Plant Cards & Dashboard (`src/components/PostageStampPlantCard.tsx`, `src/components/CareCardTracker.tsx`, `src/components/DashboardView.tsx`, `src/components/PlantsCollectionView.tsx`)**
   - Common-Name-First perforated postage stamp cards (`9D · PLANTIFY POST`) with accurate photos, nickname & room label, watering countdown (`Overdue` / `Water today` / `In Xd`), **"Listen"** audio, **`Water`** with falling droplet & plant-bounce animations, and 3D-flip **`Details`** showing plain-language watering/light/soil/fertilizer notes, expandable **"Why this scientific name?"**, and care history.
   - Greeting header, butter/amber Weather Card (`#F9E8B2`) with practical tips, Needs Care Now banner, and interactive Room Filter Pills (`All rooms`, `Balcony`, `Bathroom`, `Bedroom`, `Hallway`, `Kitchen`, `Living room`) with drag-and-drop stamp reassignment and warm cream/sage skeleton loaders.
3. **Browse Catalog — Plant Type Categories & Tailored Tips (`src/lib/catalogCategories.ts`, `src/components/PlantCatalogBrowser.tsx`, `src/data/plantsCatalogSeed.ts`)**
   - Filter strip with live counts (`All`, `Fruits`, `Vegetables`, `Flowers`, `Indoor / Foliage`, `Herbs`, `Succulents & Cacti`) paired with room/light/difficulty/pet-safe filters, 237 seeded home & kitchen-garden plants, and plain-language EN/HI tips for sun hours, watering, fruiting/harvest/blooming, and soil.
4. **Simple Common Names First & 12-Hour Clock (`AM` / `PM`) Everywhere (`src/lib/botanicalPlainLanguage.ts`, `src/components/ScientificDetailsToggle.tsx`, `src/lib/timeFormat.ts`)**
   - Everyday Common Names always lead across catalog cards, postage stamps, camera scan results, candidate cards, and schedules; Latin/scientific names remain collapsed under `"Simple meaning / Scientific name"`.
   - All user-facing clocks, daily planner sessions, calendar slots, availability timelines, quiet hours, weather timestamps, and snooze/reschedule notices display 12-hour `AM` / `PM` formatting (`formatTime12h`), while preserving internal `'HH:MM'` scheduling and `<input type="time">` values.
5. **Plant Helper Drawer & Voice Assistant (`src/components/PlantHelperDrawer.tsx`, `src/components/PlantAssistantView.tsx`, `src/components/ExplainSimplyButton.tsx`, `src/components/VoiceAssistantModal.tsx`, `src/lib/voiceIntent.ts`)**
   - Slide-over drawer triggered by **"Ask Plant Helper"** on Dashboard, plus header Voice Assistant modal.
   - Play/Pause/Resume/Stop controls for `window.speechSynthesis`, **Tap to Speak** mic (`SpeechRecognition` / `webkitSpeechRecognition`), pgvector `Used from your garden` badges, and clickable Google Search web links.
6. **Smart Watering Schedule Engine & Daily Planner (`src/lib/smartWateringEngine.ts`, `src/lib/scheduler.ts`, `src/hooks/useSupabasePlantify.ts`, `src/components/DailyPlannerView.tsx`, `src/components/WaterUndoToast.tsx`)**
   - Adapts watering schedules using live Open-Meteo weather (rain delays/skips, heatwaves, dry air, high humidity, cool/damp air), room/outdoor placement (`Balcony`, `Bathroom`, `Hallway`, `Kitchen`, `Bedroom`, `Living room`), and plant categories (`Fruits`, `Vegetables`, `Flowers`, `Indoor`, `Herbs`, `Succulents & Cacti`) with beginner-friendly EN/HI explanations (`getLocalizedAdjustmentReason`).
   - Schedules tasks inside editable weekday/weekend free-time windows (`Edit windows` drawer) rather than awkward hours, always displaying next-due, last-watered, notification, and snooze times in a **12-hour (`AM`/`PM`) clock**.
   - Supports one-tap **Water Now**, **Snooze** (`1 hour later`, `Tonight at 6:30 PM`, `Tomorrow morning`, or custom), and **Keep Original Schedule** overrides, all persisted with reversible **Toast Undo**.
7. **Camera Studio & Emergency Caretaker (`src/components/IdentifyPlantView.tsx`, `src/components/EmergencyCaretakerPanel.tsx`)**
   - Progressive Identify-First camera flow, top-3 candidates, disease diagnosis, WhatsApp Emergency Caretaker handoff, and offline-first Dexie sync.
8. **Multi-Device Mobile-First Responsive Layout (`index.html`, `src/index.css`, `src/main.tsx`, `src/App.tsx`, `src/components/MobileBottomSheet.tsx`, `docs/RESPONSIVE_CHECKLIST.md`)**
   - Tested and structured for `320px`, `360px`, `390px`, `768px`, `1024px`, `1440px`, and landscape phones (`<= 480px` height) with zero horizontal scroll (`overflow-x: clip`), `100dvh` / `85dvh` dynamic viewport sizing, safe-area insets (`.pt-safe`, `.pb-safe`, `.px-safe`), `16px` mobile inputs to prevent iOS Safari auto-zoom, and soft-keyboard `focusin` scroll protection (`interactive-widget=resizes-content`, `scroll-padding-bottom: 120px`).
   - Fixed 5-tab mobile bottom nav (`< lg`) with `>= 44px` touch targets, sticky desktop sidebar (`>= lg`) + centered `max-w-7xl` container, and reflowing grids (`1 col` phone -> `2 col` tablet -> `3–4 col` desktop).
9. **Dashboard Weather Alert Badge & AI Auto-Fill Plant Care Guides (`server/careGuide.ts`, `POST /api/ai/care-guide`, `src/components/AiCareGuideCard.tsx`, `src/lib/smartWateringEngine.ts`, `docs/SUPABASE_SCHEMA.sql`)**
   - Clickable **Weather Alert Badge** on the dashboard header (and `sm+` top bar shortcut) whenever heavy rain (`>= 70%` chance, `>= 12 mm`, or heavy rain/storm code) or extreme heat (`>= 35°C` current / `>= 36°C` max) is forecasted, surfacing actionable balcony/heat tips and linking directly to the Today Planner.
   - **AI Auto-Fill Plant Care Guides (`POST /api/ai/care-guide`)** powered by `callGemini()` (`gemini-4-hydrogen` -> `gemini-3.5-flash-lite`) with split Google Search grounding + Zod-validated structured JSON and Supabase caching (`public.plant_care_guides_cache` + session cache).
   - Zero-manual-typing UX across **Catalog Detail**, **Add Plant** modal (debounced + 1-tap auto-fill), **Camera Identify / Diagnose**, and **Plant Profile** Overview, always leading with Common Name, keeping Botanical/Theory Notes collapsible, and offering **"Refresh AI Care Guide"** everywhere.
10. **Strict Owner Name vs. Emergency Caretaker Separation (`src/lib/profileName.ts`, `src/hooks/useSupabasePlantify.ts`, `src/components/SettingsSecurityView.tsx`, `src/components/DashboardView.tsx`, `src/components/EmergencyCaretakerPanel.tsx`, `docs/SUPABASE_SCHEMA.sql`)**
    - Separate `profiles.full_name` (owner name, synced with Supabase Auth `user_metadata.full_name`) from `caretaker_name` / `caretaker_phone`.
    - `saveCaretakerDetails` and `removeCaretakerDetails` update ONLY `caretaker_name` and `caretaker_phone`—never modifying `full_name`—and `resolveOwnerName` never reads `caretaker_name` or guesses fallback names.
    - Dashboard greeting, mobile header, sidebar, and the `Owner:` line in WhatsApp checklist messages (`buildWhatsAppChecklistMessage`) read exclusively from owner's name.
    - **Settings > Profile** includes a **"My name"** field (`saveOwnerName`) and Dashboard shows a calm **one-time prompt** when the owner's name is empty.
11. **Real Month & Week Care Calendar (`src/lib/calendarUtils.ts`, `src/components/CalendarView.tsx`)**
    - Month-view default with Month/Week segmented toggle, localized EN/HI month title & weekday headers (`Intl.DateTimeFormat`), dimmed leading/trailing neighboring-month cells, timezone-aware `today` highlight (`getLocalTodayYYYYMMDD`), distinct selected-day outline, and left/right touch swipe month navigation.
    - Day cell task markers: up to 3 color-coded dots (`water` blue, `fertilize` green, `prune`/other orange) + `+N` overflow, red overdue indicator, and all-done green check mark, with `>= 44px` cells cleanly responsive from `320px` width in both light & dark themes.
    - Plant filter dropdown, color legend, and selected-day / week-agenda task rows showing plant photo, common name, room, 12-hour `AM`/`PM` time, and `>= 44px` **Watered / Done** & **Snooze** buttons.

## Environment Variables (`.env.example`)
Only the following 6 application environment variables are used:
- `GEMINI_API_KEY`, `APP_URL`, `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY`, `SUPABASE_URL`, `SUPABASE_ANON_KEY`.

## Latest Updates (Calendar, Layout & Card Flip)
1. **Multi-Type Care Calendar**: Fixed single-task watering limitation in `useSupabasePlantify.ts` & `calendarUtils.ts` by generating 60-day Water, Fertilize, Prune, Mist, Repot, and Pest check schedules inside free-time windows (safe defaults marked `Estimated`), merged per plant per day with past `careLogs` history, distinct colors+icons, legend, type filters, and per-type next-due-date completion (`completeCareTask` / `snoozeCareTask`).
2. **Zero-Empty-Space Calendar Layout & Fixed-Size 3D Card Flip**: Removed oversized calendar cell heights in `CalendarView.tsx` (Phone: Grid -> Day -> `Up next`; `lg+`: Grid left, Day + `Up next` right) and refactored `PostageStampPlantCard.tsx` + `src/index.css` to a fixed-size in-place `rotateY(180deg)` flip with `backface-visibility: hidden`, internal back-face scrolling, zero Framer Motion `layout` animations, keyboard `Escape`/focus/`inert`, and `prefers-reduced-motion` support.

## Test & Verification Suites
- `npm test`: Runs Vitest across 15 test files (`tests/calendar-and-card-flip.test.ts` added alongside existing 14 suites).
