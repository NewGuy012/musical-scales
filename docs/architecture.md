# Architecture & MusicXML Ingestion

> New to the codebase? Start with the [Onboarding Architecture Overview](./onboarding.md) for a high-level visual tour before using this reference.

**Musical Scales** (`musical-scales`) is an interactive music theory studio, instrument visualizer, Web Audio synthesizer, and MusicXML repertoire player.

- **Frontend**: React 19, TypeScript, custom SVG visualizers, CSS variables (dark/light themes)
- **Audio**: Native Web Audio API procedural synthesis (zero external sample files)
- **Scores**: Zero-dependency isomorphic MusicXML (`.musicxml`, `.xml`, `.mxl`) parser and compiler
- **Edge & Tooling**: Cloudflare Workers (`src/worker/index.ts`), Bun, Wrangler

---

## Directory Layout

```text
musical-scales/
├── docs/
│   ├── architecture.md          # Module reference, DSP notes & MusicXML spec
│   ├── onboarding.md            # High-level visual guide for new contributors
│   └── images/                  # README screenshots
├── public/
│   ├── _headers                 # Cloudflare static asset security headers
│   ├── favicon.svg
│   └── logo.png
├── scripts/
│   ├── dev.ts                   # Initial song sync + --watch + Bun --hot server
│   ├── ingest-songs.ts          # CLI song compiler, source mirror, watch & WAV preview
│   └── preview.ts               # Local production preview (dist/client + _headers + Worker)
├── songs/
│   ├── musicxml/                # Source .musicxml / .xml / .mxl scores (+ .meta.json)
│   ├── overrides.json           # Curated metadata, bpm, key & barHarmonies overrides
│   └── annotations.json         # Curated multi-section study guides & landmark bar notes
├── src/
│   ├── react-app/
│   │   ├── App.tsx              # Root state container, layout & audio/playback orchestration
│   │   ├── audio/synth.ts       # Web Audio synthesizer, tonic drone, lookahead & WAV renderer
│   │   ├── components/          # Wheel, staff, chord panels, instruments & Music Teacher UI
│   │   ├── musicxml/            # Lazy-loaded isomorphic MusicXML engine (browser + CLI)
│   │   ├── songs/               # SongDocument hydrator, catalog & generated song chunks
│   │   ├── state/studioState.ts # SSR-safe localStorage prefs & URL query state
│   │   └── theory/              # Scales, harmony, bar coaching & string voicing engines
│   └── worker/index.ts          # Cloudflare Worker security headers & /api 404/405 handler
└── tests/                       # Bun test suite (theory, DSP, MusicXML, UI & Worker)
```

---

## Data Flow

`App.tsx` owns studio state, calls the pure TypeScript engines, passes view props down to SVG components, and routes all interactive notes and song playback through `synth.ts`.

```mermaid
flowchart TD
    URL["studioState.ts (URL Params + localStorage)"] --> State["App.tsx (Key, Mode, Instrument, Playback)"]
    State --> Theory["theory/ (circleOfFifths, chromaticHarmony, barTheoryAnalyzer)"]
    State --> Voicings["theory/ (guitarFretboard, celloFingerboard)"]
    State --> Songs["songs/ (songCatalog, songRuntime)"]
    State -.->|"Lazy import on file drop"| MusicXML["musicxml/ (In-Browser Compiler)"]

    Theory --> Left["CircleWheel.tsx"]
    Theory --> Panels["KeySignatureStaff, FifthsFourthsPanel, ChordsPanel, ColorHarmonyPanel"]
    Songs --> Teacher["MusicTeacherSection.tsx + SongExamplesPanel.tsx"]
    MusicXML --> Teacher

    State --> Instruments["PianoKeyboard, GuitarFretboard, BowedFingerboard"]
    Voicings --> Instruments
    State --> Synth["audio/synth.ts (Web Audio API + Tonic Drone)"]
```

---

## Core Subsystems

### 1. Music Theory & Voicings (`src/react-app/theory/`)

| Module                                                                 | Responsibility                                                                                                                                                                                                                                |
| :--------------------------------------------------------------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`circleOfFifths.ts`](../src/react-app/theory/circleOfFifths.ts)       | 12 Circle slots (`5/6/7` enharmonic twins), letter-unique 7-note scales, `C4–B5` MIDI mapping, diatonic chords (major-referenced minor Romans: `i, ii°, ♭III, iv, v, ♭VI, ♭VII`), 6/7 neighbor diffs, 21 progressions (11 Major, 10 Minor).   |
| [`chromaticHarmony.ts`](../src/react-app/theory/chromaticHarmony.ts)   | Advanced Harmony (7 topics): chromatic passing, symmetric `dim7` families, secondary dominants (`V7/x`), tritone subs (`♭II7`), modal interchange, modes & brightness, and chromatic mediants.                                                |
| [`barTheoryAnalyzer.ts`](../src/react-app/theory/barTheoryAnalyzer.ts) | Contextual `Prev → Current → Next` bar analyzer generating inversion, cadence, pedal/bass-line, and three-lens coaching notes merged with `annotations.json`.                                                                                 |
| [`guitarFretboard.ts`](../src/react-app/theory/guitarFretboard.ts)     | Standard tuning (`E2–E4`), 15 frets (`22` for songs), 15 chord variations (incl. `m(maj7)`, `m6`), playable CAGED voicings (`<= 4` fret span), pentatonics & chromatic guides.                                                                |
| [`celloFingerboard.ts`](../src/react-app/theory/celloFingerboard.ts)   | Shared 4-string fifths engine for Cello (`C2–A3`) and Violin (`G3–E5`) up to `14` semitones (`24` for songs) with Violin 5-semitone frames (`0–4`), Cello 3-semitone closed frames (`0–4`), and Cello thumb position (`T`) above semitone 12. |

### 2. Song Runtime & Catalog (`src/react-app/songs/`)

- **[`songRuntime.ts`](../src/react-app/songs/songRuntime.ts)**: Hydrates compact tick-based `SongDocument` v2 scores (`tpq = 960`, `tempoMap`, chord palette, bar-reuse `form[]`, guitar/bowed stops, piano `"rh" | "lh"` hand tags), clamps practice speed (`0.25x..2.5x`), flattens bar steps, filters piano hands, and resolves A–B loop bounds and binary-searched playback cursors.
- **[`songCatalog.ts`](../src/react-app/songs/songCatalog.ts)** & **[`songCatalog.generated.ts`](../src/react-app/songs/songCatalog.generated.ts)**: Exposes repertoire metadata generated from `songs/musicxml/` and lazily imports per-song chunks from `src/react-app/songs/generated/` on demand.

### 3. Web Audio Synthesizer (`src/react-app/audio/synth.ts`)

All voices are procedurally synthesized in browser Web Audio with zero external samples:

| Voice              | Synthesis & DSP Architecture                                                                                                                                                                                                                              |
| :----------------- | :-------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Piano**          | Triangle fundamental + detuned sawtooth + decaying `2.0012x` octave sine partial, dynamic low-pass, `230 Hz` board resonance & hammer noise.                                                                                                              |
| **Guitar**         | Extended Karplus-Strong waveguide (`synthesizeGuitarPluckSamples`) with pick-position comb filtering, Thiran fractional-delay tuning, spruce/cavity resonance & articulations (`palmMute`, `harmonic`, `hammer`, `pull`, `slide`, `letRing`, `staccato`). |
| **Violin & Cello** | Bowed sawtooth + triangle oscillators (`scheduleBowedVoice`), vibrato LFO, rosin attack noise, body formants (`278/490/980/2450 Hz` violin; `78/195/490/1150 Hz` cello) & articulations (`pizzicato`, `portamento`, `harmonic`, `staccato`, `slur`).      |
| **Warm Pad**       | Detuned triangle/sine oscillator pair shaped by a velocity-scaled low-pass filter and soft attack/release envelope.                                                                                                                                       |
| **Tonic Drone**    | Isolated root + fifth drone (`updateTonicDrone` / `stopTonicDrone`) that glides smoothly across key and instrument register changes.                                                                                                                      |

- **Lookahead & Safety**: `playTimedSequence()` drives audio and UI progress via a `0.13s` lookahead scheduler (`requestAnimationFrame` + `setInterval`), handles loop wrapping and throttled-tab catch-up, validates MIDI (`0..127`), and disconnects finished nodes on `onended`.
- **Offline WAV Export**: `renderTimedSequenceOfflineSamples()` + `encodeWavPcm16()` mirror live voices offline (`8000–96000 Hz`, max `600s`) for test assertions and CLI `--wav` verification.

### 4. UI & State (`src/react-app/`)

- **[`studioState.ts`](../src/react-app/state/studioState.ts)**: Persists theme, instrument, accidental preference, sound mode, wheel rotation, voicing mode, and arpeggio setting under `musical-scales:prefs:v1`, overridden by URL query params (`?key=...&mode=...&inst=...&prog=...`).
- **[`App.tsx`](../src/react-app/App.tsx)**: Single source of truth driving the left-column [`CircleWheel.tsx`](../src/react-app/components/CircleWheel.tsx) (shortest-path `±180°` wheel rotation) and the right-column stack: **Instruments** (`#section-instruments`) plus collapsible **Neighbors** (`#section-neighbors`), **Chords** (`#section-chords`), and **Music Teacher** (`#section-music-teacher`).

---

## MusicXML Ingestion Pipeline

**MusicXML (`.musicxml`, `.xml`, `.mxl`)** is the single score format. Both build-time ingestion and in-browser file drops run through the same zero-dependency compiler in [`src/react-app/musicxml/`](../src/react-app/musicxml/):

```text
.musicxml / .xml / .mxl Score
  ├──▶ CLI (`bun run ingest-songs`)
  │      ├── Optionally mirrors `*.musicxml` from `SONGS_SOURCE_DIR`
  │      ├── Reads `songs/musicxml/`, `overrides.json`, `annotations.json` & `.meta.json`
  │      └── Incrementally writes `src/react-app/songs/generated/*.ts` & `songCatalog.generated.ts`
  │
  └──▶ Browser Drop (Music Teacher -> Learn with Real Songs)
         ├── Lazy-loads `src/react-app/musicxml/` on demand
         └── Runs `compileMusicXml()` in-memory for instant playback & coaching
```

### Supported MusicXML Elements

| Layer             | Elements Read                                                                                                                                                                         | Fallback When Omitted                                                            |
| :---------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | :------------------------------------------------------------------------------- |
| **Container**     | Uncompressed `.musicxml`/`.xml` (`score-partwise` or `score-timewise`) & compressed `.mxl` (`META-INF/container.xml`)                                                                 | Filename used for song slug/title if `<work-title>` / `<movement-title>` missing |
| **Instrument**    | `<score-part>`, `<part-name>`, `<instrument-sound>`, `<midi-program>` (1-based GM), `<staves>`, `<staff-tuning>`, `<capo>`                                                            | Inferred from clef, staff count (`>= 2` → Piano), pitch range, or `--instrument` |
| **Timing**        | `<divisions>`, `<time>`, `<note><duration>`, `<backup>`, `<forward>`, `<chord/>`, `<rest/>`, `<grace/>`, `<tie>`/`<tied>`, `<measure implicit="yes">`, `<sound tempo>`, `<metronome>` | Normalized to `tpq = 960`; defaults to `4/4` at `120 BPM`                        |
| **Transposition** | `<attributes><transpose><chromatic>` and `<octave-change>`                                                                                                                            | Concert pitch assumed                                                            |
| **Key & Harmony** | `<key><fifths>/<mode>` and `<harmony>` (`<root>`, `<kind>`, `<bass>`, `<offset>`)                                                                                                     | Krumhansl-Schmuckler key detection + weighted bar/half-bar Roman inference       |
| **Piano**         | `<staves>2</staves>` (`staff 1` → `"rh"`, `staff 2` → `"lh"`) and `<pedal type="start\|change\|stop"/>`                                                                               | Single-staff notes omit hand tags; natural note durations used                   |
| **Strings / TAB** | `<staff-tuning>`, `<capo>`, `<technical><string>` (`1` = top), `<fret>`, `<fingering>`, `<open-string/>`                                                                              | Viterbi DP solver computes guitar frets (`0..22`) or bowed stops (`0..24`)       |
| **Expression**    | `<harmonic>`, `<hammer-on>`, `<pull-off>`, `<slide>`/`<glissando>`, `<staccato>`, `<slur>`, `<words>` (`pizz.`, `arco`, `P.M.`, `let ring`), `<dynamics>`                             | Standard `"normal"` articulation and `0.78` velocity                             |
| **Form**          | `<barline><repeat>`, `<ending>` (voltas), `<rehearsal>` section markers                                                                                                               | Repeats linearized & deduplicated into `form[]`; section guide auto-grouped      |

### Pipeline Modules (`src/react-app/musicxml/`)

| Module                                                                 | Role                                                                                                                                                     |
| :--------------------------------------------------------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [`xmlParser.ts`](../src/react-app/musicxml/xmlParser.ts)               | Dependency-free XML parser supporting UTF-8/UTF-16 BOMs, `<!DOCTYPE>`, comments, `CDATA`, and entity checks.                                             |
| [`mxlUnpack.ts`](../src/react-app/musicxml/mxlUnpack.ts)               | Bounded `.mxl` ZIP reader (`DecompressionStream("deflate-raw")`) extracting `container.xml` and the root score.                                          |
| [`musicXmlToIr.ts`](../src/react-app/musicxml/musicXmlToIr.ts)         | Converts `score-partwise` / `score-timewise` into canonical `ScoreTrackIR`; exposes `parseMusicXmlDocument()`, `inspectMusicXml()`, `compileMusicXml()`. |
| [`harmonicAnalyzer.ts`](../src/react-app/musicxml/harmonicAnalyzer.ts) | Krumhansl-Schmuckler tonal center detector and weighted bar/sub-bar Roman numeral & chord symbol analyzer.                                               |
| [`ergonomicSolver.ts`](../src/react-app/musicxml/ergonomicSolver.ts)   | Viterbi DP solver minimizing position shifts and string crossings when TAB or bowed stops are omitted.                                                   |
| [`scoreCompiler.ts`](../src/react-app/musicxml/scoreCompiler.ts)       | Linearizes repeats/voltas, aligns tempo changes, deduplicates identical bars into `form[]`, and emits `SongDocument`.                                    |

### CLI Workflow (`scripts/ingest-songs.ts`)

- **Batch sync**: Drop scores into `songs/musicxml/` (optionally with `<name>.meta.json` sidecars or entries in `songs/overrides.json`), then run `bun run ingest-songs`. Incremental hashing (`.ingest-cache.json`) skips unchanged scores.
- **Single-file inspect, copy & WAV check**:

```bash
bun run ingest-songs --input path/to/score.mxl --list-parts
bun run ingest-songs --input path/to/score.mxl --instrument guitar --copy --wav /tmp/preview.wav
```

---

## Edge Worker, Headers & Safety Bounds

- **Cloudflare Worker ([`src/worker/index.ts`](../src/worker/index.ts))**: Attaches strict API security headers (`HSTS`, `COOP`/`CORP`, `X-Frame-Options: DENY`, `nosniff`, `Permissions-Policy`, `CSP: default-src 'none'`) and returns `Cache-Control: no-store` JSON `405` (`Allow: GET, HEAD` on `/api/*`) or `404` on unmatched routes.
- **Static Assets ([`public/_headers`](../public/_headers))**: Applies matching `HSTS`, `COOP`/`CORP`, framing, and strict client `CSP` (`default-src 'self'`, `script-src 'self'`, `style-src 'self'`, `img-src 'self'`) to `dist/client/`, mirrored locally by [`scripts/preview.ts`](../scripts/preview.ts).

### Parser & Tooling Bounds

| Boundary           | Enforced Limits & Validation                                                                                                                                   |
| :----------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Browser Upload** | `.musicxml` / `.xml` / `.mxl` files capped at `10 MB`; stale async imports cancelled automatically.                                                            |
| **XML Parser**     | `MAX_XML_CHARS = 16M chars`, `MAX_XML_DEPTH = 64`, `MAX_XML_NODES = 250,000`; rejects multi-root & unknown `<!...` declarations.                               |
| **`.mxl` ZIP**     | `128` entries max, `256 KB` `container.xml`, `16 MB` decompressed score, ZIP bounds & path-traversal checks (`..`, leading slashes, drive letters).            |
| **Score & Audio**  | `MAX_LINEARIZED_BARS = 4,096`; offline WAV renderer clamps sample rate (`8000–96000 Hz`) and duration (`MAX_OFFLINE_RENDER_SEC = 600`).                        |
| **CLI & URLs**     | Null-prototype attribute maps, URL key length bounds, schema-checked CLI flags & `.meta.json`, regex-checked cache/catalog names, and path-containment checks. |

---

## Verification & Test Suite (`tests/`)

Run all tests and formatting checks via `bun run test` (plus `bun check -b` for strict typecheck and `bun lint` for linting):

| Test File                                                         | Coverage                                                                                                                                 |
| :---------------------------------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------- |
| [`circleOfFifths.test.ts`](../tests/circleOfFifths.test.ts)       | Enharmonic spelling, `6/7` neighbor invariants, diatonic chords, progressions & `C4..B5` MIDI bounds.                                    |
| [`chromaticHarmony.test.ts`](../tests/chromaticHarmony.test.ts)   | All 7 Advanced Harmony topics across all 12 slots (passing, `dim7`, `V7/x`, tritone subs, modal interchange, modes, chromatic mediants). |
| [`barTheoryAnalyzer.test.ts`](../tests/barTheoryAnalyzer.test.ts) | Catalog-wide bar theory invariants, landmark pieces & zero-annotation MusicXML imports.                                                  |
| [`guitarFretboard.test.ts`](../tests/guitarFretboard.test.ts)     | Playable voicings across 15 roots × 15 qualities, CAGED pockets & pentatonic/passing guides.                                             |
| [`celloFingerboard.test.ts`](../tests/celloFingerboard.test.ts)   | Instrument-aware 3- and 4-string stops (Violin 5-st, Cello 3-st & thumb pos) across 15 roots × 15 qualities.                             |
| [`synth.test.ts`](../tests/synth.test.ts)                         | `A4 = 440 Hz`, Karplus-Strong `E2–E5` pitch & decay, tonic drone lifecycle & offline WAV output.                                         |
| [`studioState.test.ts`](../tests/studioState.test.ts)             | SSR safety, malformed `localStorage` fallback & shareable URL parsing across all 12 slots.                                               |
| [`musicXmlPipeline.test.ts`](../tests/musicXmlPipeline.test.ts)   | XML/`.mxl` parsing, security limit rejections, Viterbi TAB/bowed solving, repeats & CLI sync.                                            |
| [`songPlayback.test.tsx`](../tests/songPlayback.test.tsx)         | `SongDocument` hydration, loop bounds, hand filtering, lookahead playback & HMR cache invalidation.                                      |
| [`appRender.test.tsx`](../tests/appRender.test.tsx)               | Full app & instrument SVG rendering, Music Teacher layout & Worker `404`/`405` security headers.                                         |
