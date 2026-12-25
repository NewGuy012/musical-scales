# Onboarding Architecture Overview

Welcome to **Musical Scales** (`musical-scales`) — an interactive music theory explorer, multi-instrument visualizer (**Piano**, **Guitar**, **Violin**, **Cello**), procedural Web Audio synthesizer, and MusicXML song player.

This guide gives you a high-level mental model of how the repository fits together so you can navigate and contribute quickly. For low-level module specs, parser limits, and DSP details, see [`docs/architecture.md`](./architecture.md).

---

## Core Design Principles

1. **Zero external runtime dependencies (beyond React)** — Music theory math, Web Audio synthesis, XML parsing, `.mxl` ZIP extraction, and string fingering optimization are all written in pure TypeScript. There are no external audio sample packs or backend databases.
2. **Isomorphic MusicXML engine** — The exact same TypeScript compiler (`src/react-app/musicxml/`) runs both **offline at build time** (via Bun CLI to pre-compile the repertoire) and **on demand in the browser** (when a user drops a `.musicxml` or `.mxl` file into the UI).
3. **Code-split repertoire** — Curated scores live in `songs/musicxml/` and compile into separate per-song TypeScript chunks under `src/react-app/songs/generated/`, loaded lazily only when a user picks a song.
4. **Static-first edge deployment** — Production is a single-page React app served from Cloudflare Workers static assets (`dist/client/`), backed by a minimal security-hardened Worker (`src/worker/index.ts`).

---

## 1. Big-Picture System Architecture

At a high level, the repo separates into an **offline song-compilation & bundle pipeline** (powered by Bun) and a **self-contained browser runtime** (served via Cloudflare Workers).

```mermaid
flowchart LR
    subgraph Build["Build & Dev Pipeline (Bun)"]
        Raw["songs/musicxml/ + overrides.json + annotations.json"]
        Ingest["scripts/ingest-songs.ts"]
        Gen["src/react-app/songs/generated/*.ts + songCatalog.generated.ts"]
        Bundle["bun build ./index.html"]
        Dist["dist/client/ + public/_headers"]

        Raw --> Ingest --> Gen --> Bundle --> Dist
    end

    subgraph Prod["Runtime & Edge Hosting (Cloudflare Workers)"]
        Browser["React 19 SPA (UI + Theory + Web Audio Synth)"]
        Worker["src/worker/index.ts (Security Headers + /api 404/405)"]
        Drop["User-Dropped .musicxml / .mxl (Lazy-Loaded Compiler)"]

        Dist --> Browser
        Browser -.->|"Unmatched / API routes"| Worker
        Drop --> Browser
    end
```

- **Local development (`bun dev`)**: `scripts/dev.ts` runs an initial song sync, keeps an incremental `--watch` process running on `SONGS_SOURCE_DIR` (if configured), `songs/musicxml/`, `songs/overrides.json`, and `songs/annotations.json`, and starts Bun's `--hot` dev server at `http://localhost:5173`.
- **Production preview (`bun run preview`)**: `scripts/preview.ts` builds `dist/client/` and serves it locally via `Bun.serve` using the exact headers from `public/_headers` and route handling from `src/worker/index.ts`.

---

## 2. Frontend Architecture & UI Flow

[`src/react-app/App.tsx`](../src/react-app/App.tsx) is the central state container for the entire studio. On startup, [`studioState.ts`](../src/react-app/state/studioState.ts) hydrates user preferences from `localStorage` and deep-link overrides from URL query parameters (`?key=...&mode=...&inst=...&prog=...`).

From there, `App.tsx` passes state down into pure TypeScript engines and renders a two-column workspace:

```mermaid
flowchart TD
    Boot["studioState.ts (URL Params + localStorage)"] --> App["App.tsx (Key, Mode, Instrument, Active Chord, Song Playback)"]

    subgraph Engines["Pure TS Domain & Audio Engines"]
        Theory["theory/ (Scales, Chords, Voicings, Bar Coaching)"]
        Songs["songs/ (Lazy Catalog + Playback Flattener)"]
        MXML["musicxml/ (Lazy In-Browser Drop Compiler)"]
        Audio["audio/synth.ts (Web Audio API + Tonic Drone)"]
    end

    App <--> Theory
    App <--> Songs
    App <--> MXML
    App --> Audio

    subgraph Layout["Two-Column Studio Layout"]
        Left["Left Column: CircleWheel"]
        Dock["Right 1: Instruments Dock (Piano / Guitar / BowedFingerboard)"]
        Neighbors["Right 2: Neighbors (FifthsFourthsPanel)"]
        Chords["Right 3: Chords (KeySignatureStaff, ChordsPanel, ColorHarmonyPanel)"]
        Teacher["Right 4: Music Teacher (MusicTeacherSection + SongExamplesPanel)"]
    end

    App --> Left
    App --> Dock
    App --> Neighbors
    App --> Chords
    App --> Teacher
```

### How the UI Sections Map to Code

| Screen Area                       | Component(s)                                                                                                                                                                                                                 | Responsibility                                                                                                                                                                                                 |
| :-------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Left Column**                   | [`CircleWheel.tsx`](../src/react-app/components/CircleWheel.tsx)                                                                                                                                                             | Interactive 12-wedge Major / Relative Minor wheel with 4th/5th stepping and live chord highlights                                                                                                              |
| **Instruments Dock**              | [`PianoKeyboard.tsx`](../src/react-app/components/PianoKeyboard.tsx), [`GuitarFretboard.tsx`](../src/react-app/components/GuitarFretboard.tsx), [`BowedFingerboard.tsx`](../src/react-app/components/BowedFingerboard.tsx)   | Interactive note auditioning, 15 chord variations, CAGED/scale overlays, tonic drone, and live song highlights (Violin & Cello share `BowedFingerboard`)                                                       |
| **Neighbors** _(collapsible)_     | [`FifthsFourthsPanel.tsx`](../src/react-app/components/FifthsFourthsPanel.tsx)                                                                                                                                               | Compares the active key to its 4th and 5th neighbors (`6/7` shared notes) and auditions `I–IV–I` / `I–V–I` cadences                                                                                            |
| **Chords** _(collapsible)_        | [`KeySignatureStaff.tsx`](../src/react-app/components/KeySignatureStaff.tsx), [`ChordsPanel.tsx`](../src/react-app/components/ChordsPanel.tsx), [`ColorHarmonyPanel.tsx`](../src/react-app/components/ColorHarmonyPanel.tsx) | Key signature staff, 7-note scale strip, diatonic triads/7ths, curated progressions, plus Advanced Harmony (chromatic passing, `dim7`, `V7/x`, tritone subs, modal interchange, modes, and chromatic mediants) |
| **Music Teacher** _(collapsible)_ | [`MusicTeacherSection.tsx`](../src/react-app/components/MusicTeacherSection.tsx), [`SongExamplesPanel.tsx`](../src/react-app/components/SongExamplesPanel.tsx)                                                               | "Learn with Real Songs": bar-by-bar chord map, A–B & section looping, `0.5x–2x` speed control, Piano RH/LH hand isolation, Bar Theory Coach, and drag-and-drop MusicXML preview                                |

---

## 3. Core Subsystems Explained

### A. Music Theory & Voicing Engine (`src/react-app/theory/`)

Pure functions convert any Circle of Fifths slot (`0..11`) and mode (`major` / `minor`) into complete musical context:

- [`circleOfFifths.ts`](../src/react-app/theory/circleOfFifths.ts): Enharmonic spelling, scale construction, key signatures, diatonic triads/7ths, neighbor diffs, and curated progressions.
- [`chromaticHarmony.ts`](../src/react-app/theory/chromaticHarmony.ts): Advanced Harmony (7 topics) — chromatic passing tones, symmetric `dim7` families, secondary dominants, tritone subs, modal interchange, modes & brightness, and chromatic mediants.
- [`guitarFretboard.ts`](../src/react-app/theory/guitarFretboard.ts) & [`celloFingerboard.ts`](../src/react-app/theory/celloFingerboard.ts): Playable chord voicings across 15 chord qualities (incl. `m(maj7)`, `m6`) constrained by realistic left-hand spans (`celloFingerboard.ts` powers both Violin 5-st frames and Cello 3-st/thumb-position frames).
- [`barTheoryAnalyzer.ts`](../src/react-app/theory/barTheoryAnalyzer.ts): Compares each bar of a song against its surrounding bars (`Prev -> Current -> Next`) to generate plain-English coaching notes (merged with curated highlights from [`songs/annotations.json`](../songs/annotations.json)).

### B. Dual-Path MusicXML Pipeline (`src/react-app/musicxml/` & `scripts/ingest-songs.ts`)

Instead of maintaining separate converters for build-time songs and user-uploaded scores, both paths share the same 5-stage MusicXML compiler:

```mermaid
flowchart LR
    CLI["Build-Time CLI: songs/musicxml/ via ingest-songs.ts"] --> Stage1
    Browser["In-Browser Drop: MusicTeacherSection.tsx"] --> Stage1

    subgraph Compiler["Shared Isomorphic Engine (src/react-app/musicxml/)"]
        Stage1["1. Unpack & Parse XML (mxlUnpack + xmlParser)"]
        Stage2["2. Score IR (musicXmlToIr)"]
        Stage3["3. Key & Harmony Inference (harmonicAnalyzer)"]
        Stage4["4. String Fingering Solver (ergonomicSolver)"]
        Stage5["5. SongDocument Compiler (scoreCompiler)"]

        Stage1 --> Stage2 --> Stage3 --> Stage4 --> Stage5
    end

    Stage5 --> OutCLI["Lazy TS Chunks in songs/generated/"]
    Stage5 --> OutBrowser["In-Memory Preview Song"]
```

- **Why an IR + compiler?** MusicXML comes in two layouts (`score-partwise` and `score-timewise`) and may omit chords or guitar/bowed fingerings. Normalizing into an intermediate representation (`ScoreTrackIR`) lets the harmonic analyzer infer missing keys/chords, lets the Viterbi DP solver pick ergonomic fret/finger positions when TAB is omitted, and lets `scoreCompiler` linearize repeats/voltas into a compact tick-based `SongDocument`.
- **Incremental caching**: `scripts/ingest-songs.ts` hashes each score together with compiler/theory source files (`.ingest-cache.json`) so unchanged songs are skipped during `bun dev` and `bun run build`. It can also mirror `*.musicxml` files from an external `SONGS_SOURCE_DIR` (configured in `.env`) and render offline `.wav` previews via `--wav`.

### C. Song Catalog & Real-Time Playback Sync (`src/react-app/songs/` & `src/react-app/audio/synth.ts`)

When a user hits **Play** in **Learn with Real Songs**, audio scheduling and visual highlighting stay locked together via a lookahead Web Audio loop:

```mermaid
sequenceDiagram
    actor User
    participant Panel as SongExamplesPanel
    participant App as App.tsx State
    participant Catalog as Song Catalog & Runtime
    participant Synth as Web Audio Synth
    participant UI as Instrument & Wheel Views

    User->>Panel: Click Play, Scrub, or Loop
    Panel->>App: Request playback for songId
    App->>Catalog: Lazy-import song chunk via loadSongById
    Catalog-->>App: Hydrated SongExample
    App->>Catalog: Flatten bars, apply speed & hand filter
    App->>Synth: Start playTimedSequence with loop bounds
    loop Lookahead Audio Scheduler
        Synth->>Synth: Schedule Piano, Guitar, or Bowed voices
        Synth-->>App: Emit active step & positionMs
        App-->>UI: Highlight active keys, frets, stops, wheel & bar
    end
```

- **Instrument synthesis**: [`synth.ts`](../src/react-app/audio/synth.ts) procedurally synthesizes Piano, Acoustic Guitar (extended Karplus-Strong physical string model), Solo Violin, Solo Cello (bowed voices with body formant filters), Warm Pad, and a continuous Tonic Drone. It also exports an offline sample renderer (`renderTimedSequenceOfflineSamples` + `encodeWavPcm16`) used by tests and CLI `--wav` verification.

### D. Edge Worker & Security Headers (`src/worker/index.ts`, `public/_headers`)

- Static assets in `dist/client/` are served directly by Cloudflare Workers Assets (`wrangler.json` configures `not_found_handling: "single-page-application"`), with strict CSP, HSTS, COOP/CORP, and framing headers from [`public/_headers`](../public/_headers).
- Unmatched routes (such as `/api/*`) hit [`src/worker/index.ts`](../src/worker/index.ts), which returns `Cache-Control: no-store` JSON `405` (non-`GET`/`HEAD` on `/api/*`) or `404` responses with matching security headers.

---

## 4. Repo Map — "Where Do I Look to Change X?"

| Goal                                                                 | Start Here                                                                                                                                                    |
| :------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Change global layout, keyboard shortcuts, or cross-panel wiring      | [`src/react-app/App.tsx`](../src/react-app/App.tsx), [`src/react-app/App.css`](../src/react-app/App.css)                                                      |
| Change URL query params or persisted `localStorage` preferences      | [`src/react-app/state/studioState.ts`](../src/react-app/state/studioState.ts)                                                                                 |
| Modify scales, Circle of Fifths logic, chords, or progressions       | [`src/react-app/theory/circleOfFifths.ts`](../src/react-app/theory/circleOfFifths.ts), [`chromaticHarmony.ts`](../src/react-app/theory/chromaticHarmony.ts)   |
| Modify guitar/violin/cello chord voicings or fretboard guides        | [`src/react-app/theory/guitarFretboard.ts`](../src/react-app/theory/guitarFretboard.ts), [`celloFingerboard.ts`](../src/react-app/theory/celloFingerboard.ts) |
| Adjust bar-by-bar song theory explanations                           | [`src/react-app/theory/barTheoryAnalyzer.ts`](../src/react-app/theory/barTheoryAnalyzer.ts), [`songs/annotations.json`](../songs/annotations.json)            |
| Change an instrument SVG or panel UI                                 | [`src/react-app/components/`](../src/react-app/components/)                                                                                                   |
| Tune instrument sounds, drone, or lookahead timing                   | [`src/react-app/audio/synth.ts`](../src/react-app/audio/synth.ts)                                                                                             |
| Add/edit curated songs or metadata, `bpm` & `barHarmonies` overrides | [`songs/musicxml/`](../songs/musicxml/), [`songs/overrides.json`](../songs/overrides.json), then run `bun run ingest-songs`                                   |
| Change MusicXML parsing, harmony inference, or string solver         | [`src/react-app/musicxml/`](../src/react-app/musicxml/)                                                                                                       |
| Update HTTP security headers or Worker route responses               | [`public/_headers`](../public/_headers), [`src/worker/index.ts`](../src/worker/index.ts)                                                                      |

> [!NOTE]
> **Do not hand-edit generated song files.** Everything in `src/react-app/songs/generated/` and [`src/react-app/songs/songCatalog.generated.ts`](../src/react-app/songs/songCatalog.generated.ts) is automatically produced by `scripts/ingest-songs.ts` (and kept up to date automatically while `bun dev` is running).

---

## 5. First-Day Setup & Commands

Requires [Bun](https://bun.sh/) (`bun@1.5.0` recommended per `package.json`).

```bash
bun install          # Install dependencies
bun dev              # Sync songs, watch MusicXML changes, and start dev server (http://localhost:5173)
```

Before opening a PR or committing changes, run the standard verification commands:

```bash
bun run test         # Run all unit, theory, audio, MusicXML, UI tests, and format check
bun check -b         # Run strict TypeScript check (app + worker)
bun lint             # Lint JavaScript and TypeScript with Bun (--fix to autofix)
bun run build        # Compile songs, typecheck, and bundle production assets into dist/client/
bun run preview      # Locally serve the production build + Worker routes (http://localhost:4173)
```

### Next Reading

Once you have the high-level picture, head over to [`docs/architecture.md`](./architecture.md) for the complete MusicXML tag contract, Karplus-Strong synthesis notes, parser security bounds, and per-file test suite inventory.
