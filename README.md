<div align="center">
  <img src="./public/logo.png" alt="Musical Scales Logo" width="96" height="96" />
  <h1>Musical Scales</h1>
  <p>
    <strong>Interactive music theory studio &amp; multi-instrument companion</strong><br />
    Explore the Circle of Fifths, build chords and progressions, study MusicXML scores, and hear live voicings on <strong>Piano</strong>, <strong>Guitar</strong>, <strong>Violin</strong>, and <strong>Cello</strong> with built-in Web Audio synthesis.
  </p>

  <p>
    <a href="https://musical-scales.juyoung-m-yoo.workers.dev/">
      <img src="https://img.shields.io/badge/Live_Demo-Launch_App-2563eb?style=for-the-badge&logo=cloudflareworkers&logoColor=white" alt="Launch Live Demo" />
    </a>
  </p>

  <p>
    <img src="https://img.shields.io/badge/Bun-%3E%3D1.5.0-FBF0DF?style=flat&logo=bun&logoColor=white" alt="Bun >=1.5.0" />
    <img src="https://img.shields.io/badge/TypeScript-strict-3178C6?style=flat&logo=typescript&logoColor=white" alt="TypeScript strict" />
    <img src="https://img.shields.io/badge/React-%3E%3D19.3.1-61DAFB?style=flat&logo=react&logoColor=white" alt="React >=19.3.1" />
    <img src="https://img.shields.io/badge/Web_Audio_API-Synth-0D9488?style=flat" alt="Web Audio API Synth" />
    <img src="https://img.shields.io/badge/MusicXML-.musicxml_%C2%B7_.mxl-7C3AED?style=flat" alt="MusicXML (.musicxml / .mxl)" />
    <img src="https://img.shields.io/badge/Wrangler-%3E%3D4.177.0-F38020?style=flat&logo=cloudflareworkers&logoColor=white" alt="Wrangler >=4.177.0" />
  </p>

  <p>
    <a href="https://musical-scales.juyoung-m-yoo.workers.dev/">Live App</a> ·
    <a href="#features">Features</a> ·
    <a href="#instruments">Instruments</a> ·
    <a href="#musicxml-songs">MusicXML Songs</a> ·
    <a href="#keyboard-shortcuts">Shortcuts</a> ·
    <a href="#run-locally">Run Locally</a>
  </p>
</div>

<br />

<p align="center">
  <img src="./docs/images/circle-of-fifths-wheel.jpg" alt="Musical Scales Circle of Fifths interactive wheel" width="520" />
  <br />
  <sub>Interactive <strong>Circle of Fifths</strong> with relative minor inner ring, 4th/5th navigation, and instant tonic playback.</sub>
</p>

---

## Features

- **Circle of Fifths** — Click the outer **Major** or inner **Relative Minor** ring to switch keys and hear the tonic chord. Toggle **C Pinned** or **Key at 12:00** to keep `C` fixed or rotate the active key to the top.
- **Instruments** — Switch live between **Piano**, **Guitar**, **Violin**, and **Cello**, click notes directly on the keyboard or neck, audition 15 chord variations (triads, 7ths, `m(maj7)`, `m6`, `dim`, `aug`, `add9`, `sus`), or enable a continuous **Tonic Drone** (`D`).
- **Neighbors** — Compare adjacent **4th** and **5th** keys side by side (`6/7` shared notes, one half-step difference) and audition `I–IV–I` / `I–V–I` cadences.
- **Chords** _(collapsible)_ — Key signature staff, enharmonic toggles (`B/C♭`, `F♯/G♭`, `D♭/C♯`), 7-note scales, diatonic triads & 7ths (block or arpeggio), progressions, and **Advanced Harmony** (chromatic passing, `dim7` families, secondary dominants, tritone subs, modal interchange, modes, and chromatic mediants).
- **Music Teacher** _(collapsible)_ — Study scores in **Learn with Real Songs** with bar-by-bar harmony, study guides, `0.5x–2x` speed, `Shift+Click` A–B bar loops, and live syncing to the active instrument and wheel.

---

## Instruments

| Instrument | Interactive View                                                                                                         | Song Playback (`Learn with Real Songs`)                                            |
| :--------- | :----------------------------------------------------------------------------------------------------------------------- | :--------------------------------------------------------------------------------- |
| **Piano**  | 2-octave keyboard (`C4–B5`, expands up to `C1–B6`) with scale-tone dots & RH/LH colors                                   | Grand-staff merging, **Both / RH / LH** hand isolation, sustain pedal & dynamics   |
| **Guitar** | 6-string fretboard (15 frets, 22 for songs; custom tunings & capo) with CAGED & scale guides                             | TAB fret positions, custom tunings & capo, or automatic ergonomic fingering        |
| **Violin** | 4-string fretless neck (`G3–D4–A4–E5`, 14–24 semitones) with 5-semitone hand frames, fingers & `Bow Roll`                | Automatic position & finger solving, harmonics, portamento, pizzicato & slurs      |
| **Cello**  | 4-string fretless neck (`C2–G2–D3–A3`, 14–24 semitones) with 3-semitone closed frames, thumb position (`T`) & `Bow Roll` | Automatic thumb-position & closed-frame fingering, double stops, pizzicato & slurs |

---

## MusicXML Songs

- **Quick preview:** Drag and drop any `.musicxml`, `.xml`, or `.mxl` score into **Music Teacher → Learn with Real Songs** to play and study it immediately in the browser.
- **Add to built-in repertoire:** Place scores in [`songs/musicxml/`](./songs/musicxml/) (customize metadata, `bpm`, or `barHarmonies` in [`songs/overrides.json`](./songs/overrides.json)) and run `bun run ingest-songs`, or use `bun dev` to sync automatically.
- **Recommended score source:** [`transcribe-music`](https://github.com/NewGuy012/transcribe-music) works smoothly with **Learn with Real Songs** — set `SONGS_SOURCE_DIR` in `.env` (see [`.env.example`](./.env.example)) to mirror its converted `*.musicxml` files automatically.

---

## Keyboard Shortcuts

| Key     | Action                                  |
| :------ | :-------------------------------------- |
| `←`     | Step counter-clockwise to the **4th**   |
| `→`     | Step clockwise to the **5th**           |
| `M`     | Toggle **Major** / **Minor** mode       |
| `D`     | Toggle continuous **Tonic Drone**       |
| `Space` | Play the active **tonic chord**         |
| `Esc`   | Stop playback (or close shortcuts menu) |

---

## Run Locally

Requires [Bun](https://bun.sh/) (`bun@1.5.0` recommended).

```bash
git clone https://github.com/NewGuy012/musical-scales.git
cd musical-scales
bun install
bun dev       # open http://localhost:5173
```

<details>
<summary><strong>Developer scripts &amp; documentation</strong></summary>

<br />

| Command                | Description                                                          |
| :--------------------- | :------------------------------------------------------------------- |
| `bun dev`              | Sync MusicXML songs, watch for changes, and start the Bun dev server |
| `bun run test`         | Run unit, voicing, audio, MusicXML, UI tests, and format check       |
| `bun fmt`              | Format codebase with Bun                                             |
| `bun check -b`         | Typecheck app and Worker projects                                    |
| `bun lint`             | Lint JavaScript and TypeScript with Bun (`--fix` to autofix)         |
| `bun run build`        | Sync songs, typecheck, and build client bundle into `dist/client/`   |
| `bun run preview`      | Build and preview production bundle locally                          |
| `bun deploy`           | Deploy client bundle and Cloudflare Worker via Wrangler              |
| `bun run ingest-songs` | Mirror `SONGS_SOURCE_DIR` & compile `songs/musicxml/` chunks         |

- New to the codebase? Start with [`docs/onboarding.md`](./docs/onboarding.md) for a high-level visual tour.
- See [`docs/architecture.md`](./docs/architecture.md) for module details, Karplus-Strong guitar DSP notes, data-flow diagrams, and the MusicXML ingestion spec.

</details>
