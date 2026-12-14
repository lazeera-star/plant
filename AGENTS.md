# AGENTS.md — Plantify Engineering Rules (Ponytail Principles)

Adapted from [Ponytail](https://github.com/DietrichGebert/ponytail) (*"The best code is the code you never wrote"*) for **Plantify** in Google AI Studio Build mode.

---

## 1. Core Philosophy & Decision Ladder

Read the relevant existing files first. Before writing any new code, climb this ladder in order and **stop at the first rung that fully solves the task**:

1. **YAGNI** — Does this abstraction, wrapper, option, or helper actually need to exist right now? If not, skip it.
2. **Reuse** — Does a component, hook, utility, or server module in Plantify already do this (or nearly this)? Extend or reuse it instead of creating a duplicate.
3. **Standard Library & Native Platform APIs** — Can JavaScript/TypeScript built-ins or native browser/Node APIs solve it cleanly? Prefer them over custom helpers or packages.
4. **Already-Installed Dependencies** — Can a dependency already in `package.json` solve it? Never add a new npm package without a clear gap.
5. **One-Line / Surgical Change** — Prefer the smallest localized edit over rewriting a file or introducing a new layer.
6. **Minimum Viable Code** — Only when rungs 1–5 fail, write the smallest clear implementation that meets the requirement.

---

## 2. Existing Stack & Architecture (Do Not Change)

- **Frontend:** React 19, TypeScript, Vite 8, Tailwind CSS v4, `motion/react`, `lucide-react`, `react-i18next` (`en` / `hi`), Dexie (`IndexedDB`), Workbox PWA (`vite-plugin-pwa`).
- **Backend:** Express (`server.ts` + `server/*`) running on Node.js ESM (`npm run dev` via `tsx server.ts`, `npm start` via `node server.ts`), Zod v4 (`server/apiSchemas.ts`), server-side `@google/genai` (`server/gemini.ts`).
- **Database & Auth:** Supabase Auth + PostgreSQL with Row-Level Security + private `plant-photos` storage bucket (anon key + verified user Bearer JWT only; **never** a service role key). SQL scripts live in `docs/` (`SUPABASE_SCHEMA.sql`, `BETA.sql`, `GAME.sql`).
- **Testing & Checks:** `npm run lint` (`tsc --noEmit`), `npm run build` (`vite build`), `npm test` (`vitest run`).

---

## 3. Reuse Before Creating (Plantify Module Map)

Check these existing modules before adding new files or helpers:

- **Frontend UI (`src/components/`):** `PlantImage` (all plant photos + fallback), `PostageStampPlantCard` (in-place flip card), `MobileBottomSheet`, `ErrorBoundary`, `EmergencyCaretakerPanel`, `WaterUndoToast`, `PrivacyNoticePage`, `AiCareGuideCard`, `PlantCatalogBrowser`, `CalendarView`, `DashboardView`, `PlantsCollectionView`, `IdentifyPlantView`, `SettingsSecurityView`.
- **State & Hooks (`src/hooks/`):** `useSupabasePlantify` (primary auth, plants, profile, sync), `useGameProgress`, `useCareCardGamification`, `usePWA`.
- **Client Utilities (`src/lib/`, `src/services/`):** `apiClient.ts` (`apiFetchJson`, error sanitization), `supabase.ts` (client, auth headers, date & WhatsApp formatting), `plantPhotoStorage.ts` (private bucket upload & signed URLs), `plantImageResolver.ts`, `calendarUtils.ts`, `scheduler.ts`, `smartWateringEngine.ts`, `plantCollectionFilters.ts`, `profileName.ts`, `sound.ts`, `localReminders.ts`, `timeFormat.ts`, `gameEngine.ts`, `services/plantApiService.ts`.
- **Server Modules (`server/`):** `auth.ts` (`requireAuth`), `apiSchemas.ts` (Zod schemas), `security.ts` (headers, Origin check, magic-byte image checks, text sanitization), `gemini.ts` / `geminiConfig.ts` / `geminiErrors.ts` (retry & model fallback), `geminiQuota.ts` (per-user daily quota & global cap), `supabaseCache.ts` (`plant_care_guides_cache`, `plant_catalog`, plant lookup), `plantRag.ts`, `invites.ts`, `accountPrivacy.ts`, `weather.ts`, `vision.ts`, `careGuide.ts`.

Avoid duplicate implementations: one source of truth for date formatting, image resolution, auth headers, Gemini calls, and error formatting.

---

## 4. Native Browser & Platform APIs First

Prefer standard platform capabilities over third-party libraries or heavy wrappers:

- **Formatting & i18n helpers:** `Intl.DateTimeFormat`, `Intl.NumberFormat`, `Intl.RelativeTimeFormat`.
- **Network & timing:** Native `fetch`, `AbortController` / `AbortSignal.timeout`, `URL` / `URLSearchParams`.
- **Browser capabilities:** Web Audio API (`src/lib/sound.ts`), `Notification` API (`src/lib/localReminders.ts`), `crypto.randomUUID()`, `matchMedia` (theme & reduced motion), `IntersectionObserver`, CSS `mask` and Tailwind utilities, native HTML form validation (`required`, `minLength`, `type="email"`).
- **Avoid unnecessary dependencies:** Do not install utility libraries (e.g., date, animation, state, HTTP, or icon duplicates) when native APIs or existing `package.json` packages already cover the need.

---

## 5. Efficient Database Queries & API Calls

- **Select only required columns** (reuse `BASE_PLANT_COLUMNS`, `PLANT_COLUMNS_WITH_IMAGE`, `PROFILE_COLUMNS_WITH_FULL_NAME` instead of broad reads on hot paths).
- **Query indexed columns:** Filter and sort on indexed columns (`user_id`, `next_due_date`, `created_at`, `(user_id, language, plant_key)`, `lower(common_name)` / `lower(scientific_name)`). Avoid N+1 queries; batch or parallelize independent reads with `Promise.all`.
- **Respect caches and quotas:** Reuse `server/supabaseCache.ts` (memory LRU → `plant_care_guides_cache` → `plant_catalog` → Gemini → safe defaults) and always route Gemini calls through `server/gemini.ts` + `geminiDailyQuotaMiddleware`.
- **Bounded loading states:** Every async fetch and image load must settle cleanly (success, error with Retry, or timeout fallback — never infinite skeletons).

---

## 6. Non-Negotiable Quality & Safety Boundaries

Minimalism **never** excuses cutting security, validation, reliability, accessibility, or tests:

### Security & Auth
- Every `/api/*` route except `/api/health` (and server-invite-checked `POST /api/auth/signup`) must require `requireAuth` and derive `userId` exclusively from `req.authUser.uid` — never from request bodies, query params, or headers.
- Register all `/api/*` routes **before** Vite middleware, static serving, and the SPA catch-all, with a JSON `404` (`{ ok: false, error: { code: 'not_found' } }`) for unknown `/api/*` paths.
- Keep all private secrets server-side (`process.env`), never print secret values, never add unrequested env vars, and never use a Supabase service role key.
- Keep user photos in the private `plant-photos` bucket accessed via signed URLs; preserve CSP, HSTS, `nosniff`, frame protection, `trust proxy`, rate limits, and `APP_URL` Origin checks.
- Database changes (when explicitly requested) must be additive, idempotent SQL in `docs/` with strict RLS (`to authenticated`, `auth.uid()`, no `anon` grants on private tables).

### Input Validation & Error Handling
- Validate every API endpoint payload and query with strict Zod schemas in `server/apiSchemas.ts`.
- Validate image uploads by real magic bytes and MIME match (`server/security.ts`) and keep body limits tight (`100kb` default, `8mb` on image routes only).
- Always return structured JSON `{ ok, data }` / `{ ok: false, error: { code, message } }` from `/api/*` — never HTML or stack traces. Sanitize client-facing errors (`sanitizeClientErrorMessage`).

### Accessibility & Responsive Design
- Maintain zero horizontal scroll from **320px to 1440px** and at least **48px touch targets** on interactive controls.
- Use semantic elements (`button`, `label`, `nav`, `main`, `dialog`, `role="alert"`/`"status"`), accessible labels, keyboard navigation, and visible focus states.
- Preserve existing Plantify UX invariants: 4 mobile bottom tabs (`Plants`, `Schedule`, `Scan`, `Settings`), all calendar task types (`water`, `fertilize`, `prune`, `mist`, `repot`, `pest check`), in-place flipping plant cards, owner name kept strictly separate from emergency caretaker name, manual WhatsApp handoff with consent, notification center, English/Hindi i18n, and light/dark mode.

### Automated Testing
- Add or update focused Vitest tests in `tests/` whenever changing non-trivial logic: branching business rules, schedulers, filters, parsers, auth/invite checks, quotas, or API route contracts.
- Skip redundant boilerplate tests for trivial pass-through UI.
- Verify changes with `npm run lint`, `npm run build`, and `npm test` before finishing.

---

## 7. Scope Guardrails (AI Studio Build Mode)

- **Do not** rewrite the app, change frameworks, remove existing features, alter the database schema unprompted, modify environment variables, or change deployment/start configuration.
- **Do not** refactor unrelated working files during a focused task; keep diffs tight and directly tied to the user's request.
- When existing code could be simplified later, note it briefly rather than refactoring outside scope.
