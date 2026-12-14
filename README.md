# 🌱 Plantify

**Smart plant care, Gemini AI plant identification & disease diagnosis, weather-adaptive watering schedules, multilingual care guidance, and holiday caretaker handoff — built as an offline-ready Progressive Web App.**

[![Try Plantify Live](https://img.shields.io/badge/Live%20Demo-🌱%20Try%20Plantify%20Live-1F4E3D?style=for-the-badge)](https://plantify-qjso.onrender.com/)
[![GitHub Repository](https://img.shields.io/badge/GitHub-lazeera--star%2Fplant-123524?style=for-the-badge&logo=github)](https://github.com/lazeera-star/plant)

> **Live Demo:** [🌱 Try Plantify Live](https://plantify-qjso.onrender.com/)  
> **Repository:** [github.com/lazeera-star/plant](https://github.com/lazeera-star/plant)

---

## 📖 Project Overview & Problem It Solves

Keeping houseplants, balcony pots, and kitchen gardens healthy often fails for practical, everyday reasons:

- **Guesswork on watering & care:** Generic schedules ignore local rain, heatwaves, indoor vs. balcony placement, and a gardener's actual daily availability.
- **Unfamiliar botanical jargon:** New plant parents struggle when apps lead with Latin taxonomy instead of plain-language care notes.
- **Missed early warning signs:** Leaf spots, yellowing, or pests go undiagnosed until a plant declines.
- **Travel & routine disruptions:** Handing plant care over to a family member or neighbor usually means writing out confusing instructions from scratch.

**Plantify** solves these problems in one place: it identifies plants and diagnoses symptoms from photos using Gemini Vision, adapts watering and care schedules around your real weekday/weekend time windows and live Open-Meteo weather, organizes tasks across a 60-day multi-type care calendar, works offline with IndexedDB + PWA caching, supports **English & Hindi**, and generates a ready-to-send **WhatsApp Emergency Caretaker checklist** when you are away.

---

## ✨ Key Features

| Feature Area | What Plantify Provides |
| :--- | :--- |
| 📷 **AI Plant Identification** | Camera/photo scan powered by server-side Gemini Vision returning top-3 species candidates, plain-language common names first, and automatic botanical image & attribution resolution. |
| 🩺 **Disease Detection & Health Scan** | Photo-based plant health diagnosis that surfaces probable issues, urgency, and structured recovery steps saved to each plant's care history. |
| 💧 **Smart Watering & Reminders** | Routine-aware daily planner that schedules **Water, Fertilize, Prune, Mist, Repot, and Pest Check** tasks inside your chosen weekday/weekend time windows, with 12-hour `AM`/`PM` formatting, snooze options, toast undo, quiet hours, and mobile-first browser/PWA push notifications. |
| 🤖 **Plant Care Assistant & Voice Helper** | Slide-over **Plant Helper** drawer and **Voice Assistant** (`SpeechRecognition` + `speechSynthesis`) combining **768-dim pgvector RAG** over your personal garden records with live Google Search grounding and one-tap **AI Care Guide** auto-fill. |
| 🌐 **Multilingual Support (EN / HI)** | Full **English** and **Hindi (`हिन्दी`)** support across the UI, botanical tips, catalog filters, weather-adjustment explanations, WhatsApp handoff messages, and AI responses. |
| 🌦️ **Live Weather Integration** | Real-time **Open-Meteo** weather forecasts (`LiveWeatherRadarWidget`), rain/heatwave schedule adjustments, and an interactive **Weather Alert Badge** with actionable balcony & heat protection tips. |
| 🌿 **Botanical Catalog & Care Sharing** | Seeded plant & Indian botanical catalog (fruits, vegetables, flowers, herbs, indoor foliage, succulents & cacti) with category filters, batch multi-add, and **WhatsApp Caretaker Checklist Sharing** with explicit consent. |
| ✈️ **Holiday & Caretaker Mode** | **Vacation Mode** schedule handling paired with an **Emergency Caretaker Panel** (strictly keeping owner name separate from caretaker contact details) to edit and send today's checklist or an all-done update via WhatsApp. |
| 🎖️ **Gamification & Postage Stamp Cards** | Perforated **Postage Stamp Plant Cards** that flip in place (`3D` flip) to show care notes & logs, plus a **12-stamp Care Card**, XP levels, watering streaks, collectible badges, weekly recaps, and unlockable garden themes, stamp frames, and Web Audio sound packs. |
| 📱 **Offline-First PWA & Demo OTP Access** | Installable Progressive Web App (`vite-plugin-pwa` + Workbox) backed by **Dexie (IndexedDB)** offline sync, Supabase Email/OTP authentication, and a built-in time-limited **Demo OTP** login flow when testing without external email delivery. |

---

## 🛠️ Technology Stack

| Layer | Technologies Used |
| :--- | :--- |
| **Frontend** | React 19, TypeScript, Vite 8, Tailwind CSS v4 (`@tailwindcss/vite`), `motion/react`, `lucide-react`, `react-i18next` / `i18next` |
| **Offline & PWA** | `dexie` (IndexedDB), `vite-plugin-pwa` (`injectManifest`), Workbox (`workbox-precaching`, `workbox-routing`, `workbox-strategies`) |
| **Backend Server** | Node.js (`>=22.12.0 <23`), Express 4, `tsx`, Zod v4 (`zod`) |
| **AI & Vector Search** | `@google/genai` (Gemini multimodal vision, Google Search grounding, `gemini-embedding-2` / `gemini-embedding-001` 768-dim embeddings) |
| **Database, Auth & Storage** | Supabase (`@supabase/supabase-js`) — Auth (JWT + Email/Demo OTP), PostgreSQL with Row-Level Security (RLS), `pgvector` (`match_plant_chunks`), private `plant-photos` storage bucket with signed URLs |
| **Weather & Botanical Data** | Open-Meteo Forecast API, Wikipedia / Wikimedia Commons image attribution backfill |
| **Testing & Tooling** | Vitest (`vitest`), TypeScript compiler (`tsc --noEmit`), `dotenv` |

---

## 🏗️ Architecture Overview

```text
┌─────────────────────────────────────────────────────────────────────────┐
│                       Client (React 19 + Vite PWA)                      │
│                                                                         │
│  • Postage Stamp Cards, 60-Day Calendar, Daily Planner & Catalog        │
│  • Plant Helper Drawer, Voice Assistant & Camera Identify/Diagnose      │
│  • i18next (EN / HI) + Dexie (IndexedDB) Offline Queue + Service Worker │
└───────────────┬─────────────────────────────────────┬───────────────────┘
                │ HTTPS + Bearer JWT                  │ Direct Auth / RLS
                ▼                                     ▼
┌───────────────────────────────────┐   ┌─────────────────────────────────┐
│   Express API Server (server.ts)  │   │      Supabase Platform          │
│                                   │   │                                 │
│ • Security headers, Origin check, │   │ • Auth (User JWT Sessions)      │
│   IP & per-user rate limiters     │   │ • PostgreSQL + RLS Policies     │
│ • /api/ai/*  -> Gemini Gateway    │   │ • pgvector (plant_knowledge_    │
│   (fallback chain + daily quota)  │   │   chunks & match_plant_chunks)  │
│ • /api/rag/* -> 768-dim Embeddings│   │ • Private Bucket: plant-photos  │
│ • /api/weather -> Open-Meteo      │   │   (signed URL access only)      │
│ • /api/notifications/* -> WebPush │   └─────────────────────────────────┘
│ • Serves Vite middleware (dev) or │
│   dist/ static bundle (prod)      │
└───────────────┬───────────────────┘
                │
                ▼
┌───────────────────────────────────┐
│   External AI & Weather Services  │
│ • Google Gemini API (@google/genai│
│   with Search grounding & vision) │
│ • Open-Meteo Weather API          │
└───────────────────────────────────┘
```

### Key Architectural Highlights

- **Single Server Entry Point (`server.ts`):** Registers all `/api/*` endpoints before Vite dev middleware or production `dist/` static serving, enforcing strict Zod input validation (`server/apiSchemas.ts`), magic-byte image validation (`server/security.ts`), rate limiting, and graceful `SIGTERM`/`SIGINT` shutdown.
- **Unified Gemini Gateway (`server/geminiConfig.ts`, `server/gemini.ts`):** Centralizes model calls, exponential-backoff retries, circuit-breaking, and daily per-user quota protection (`server/geminiQuota.ts`).
- **Garden-Aware RAG (`server/plantRag.ts`):** Indexes a user's saved plants, schedules, and scan diagnoses as 768-dimensional vectors in Supabase (`public.plant_knowledge_chunks`) with an in-memory cosine fallback, combining personal garden context with live Search grounding.
- **Privacy & Ownership Isolation:** All private `/api/*` routes verify the caller's Supabase Bearer token via `requireAuth` (`server/auth.ts`), keeping secrets strictly on the server and serving user-uploaded photos only through time-limited signed URLs (`server/accountPrivacy.ts`).

---

## 📸 Screenshots

> _Placeholder section — add screenshots captured from your running app or local `docs/` assets._

| View | Preview Placeholder | Description |
| :--- | :--- | :--- |
| **Dashboard & Stamp Cards** | `[Screenshot Placeholder: Dashboard with Weather Card, Needs Care Now banner, and Postage Stamp Plant Cards]` | Displays live weather advice, room filters, and flippable plant cards. |
| **Camera Scan & Diagnosis** | `[Screenshot Placeholder: AI Plant Identification & Disease Diagnosis Flow]` | Shows species candidates, health diagnosis, and care auto-fill. |
| **Care Calendar & Planner** | `[Screenshot Placeholder: Monthly Multi-Task Care Calendar & Daily Time-Window Planner]` | Shows color-coded tasks scheduled inside weekday/weekend windows. |
| **Plant Helper & Voice** | `[Screenshot Placeholder: Plant Helper Chat Drawer with Citations & Voice Assistant]` | Shows garden-context RAG badges, web links, and voice playback. |
| **Holiday & Caretaker Mode** | `[Screenshot Placeholder: Settings, Mobile Notifications & WhatsApp Caretaker Checklist]` | Shows Vacation Mode, reminder controls, and caretaker handoff. |

---

## 🚀 Installation & Local Setup

### Prerequisites

- **Node.js `22.x`** (`22.14.0` in `.node-version`, `>=22.12.0 <23` in `package.json`)
- **npm**
- A **Google Gemini API key** (`GEMINI_API_KEY`)
- A **Supabase project** (URL + anon key) for database persistence, storage, and authentication

### 1. Clone the Repository

```bash
git clone https://github.com/lazeera-star/plant.git
cd plant
```

### 2. Install Dependencies

```bash
npm install
```

### 3. Configure Environment Variables

Copy `.env.example` to `.env` and fill in your values (never commit `.env`):

```bash
cp .env.example .env
```

### 4. Set Up the Supabase Database (Optional for Full Persistence)

Run the SQL scripts located in `docs/` in your Supabase SQL Editor in order:

1. `docs/SUPABASE_SCHEMA.sql` — Core `profiles`, `plants`, `plant_knowledge_chunks` (`pgvector`), `plant_care_guides_cache`, and private `plant-photos` storage rules
2. `docs/GAME.sql` — Gamification columns & Care Card progress
3. `docs/BETA.sql` — Invite/signup helper tables & policies
4. `docs/PRODUCTION_P1.sql` — Bounded quota/rate-limit & production indexes
5. `docs/NOTIFICATIONS.sql` — Web Push subscription & schedule sync tables
6. `docs/PLANT_CATALOG_EXPANSION.sql` — Expanded Indian botanical catalog entries

### 5. Run Locally

Start the full-stack development server (Express + Vite middleware on port `3000`):

```bash
npm run dev
```

Open `http://localhost:3000` in your browser.

### Available Scripts

| Command | Purpose |
| :--- | :--- |
| `npm run dev` | Starts `server.ts` with `tsx` and Vite dev middleware on port `3000` |
| `npm run build` | Builds the production frontend & PWA service worker into `dist/` |
| `npm start` | Starts the production Express server (`tsx server.ts`) |
| `npm run lint` | Runs TypeScript type-checking (`tsc --noEmit`) |
| `npm test` | Runs the Vitest test suite (`vitest run`) |
| `npm run backfill:images` | Runs `scripts/fetch-plant-images.ts` to backfill Wikimedia/Wikipedia catalog images |

---

## 🔐 Environment Variables

Defined in `.env.example` (set real values only in your local `.env` or hosting provider dashboard — **never** commit secrets):

| Variable Name | Scope | Purpose |
| :--- | :--- | :--- |
| `GEMINI_API_KEY` | Server only | Google Gemini API key for Vision identification, disease diagnosis, AI Care Guides, RAG embeddings, and Plant Helper search grounding. |
| `APP_URL` | Server | Public origin URL of the running application (used for API `Origin` checks and server callbacks). |
| `VITE_SUPABASE_URL` | Client | Supabase project URL exposed to the Vite frontend. |
| `VITE_SUPABASE_ANON_KEY` | Client | Supabase public anonymous key exposed to the Vite frontend (protected by PostgreSQL RLS). |
| `SUPABASE_URL` | Server | Supabase project URL used by Express server routes. |
| `SUPABASE_ANON_KEY` | Server | Supabase public anonymous key used by Express server routes with user Bearer JWTs. |

---

## 🗺️ Future Improvements

- **Rich Visual Media & Guides:** Expand curated photography for remaining catalog species and add step-by-step seasonal repotting & propagation checklists.
- **Additional Regional Languages:** Extend `i18next` translations beyond English and Hindi to support more regional languages.
- **Shared Garden & Community Exchange:** Enable optional read-only garden snapshots, care tip sharing, or multi-member household watering handoffs.
- **Sensor & Smart Home Hooks:** Optional integration for soil-moisture sensors or smart plug misting triggers.
- **Expanded Automated E2E Coverage:** Add browser-level Playwright visual and PWA offline-sync regression suites alongside the existing Vitest unit/API suite.

---

<p align="center">
  Built with 🌿 for everyday plant parents — <a href="https://plantify-qjso.onrender.com/">🌱 Try Plantify Live</a>
</p>
