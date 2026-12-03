import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { playTimedSequence } from "../src/react-app/audio/synth";
import { BowedFingerboard } from "../src/react-app/components/BowedFingerboard";
import { GuitarFretboard } from "../src/react-app/components/GuitarFretboard";
import { PianoKeyboard } from "../src/react-app/components/PianoKeyboard";
import { SongExamplesPanel } from "../src/react-app/components/SongExamplesPanel";
import { compileMusicXml } from "../src/react-app/musicxml";
import {
	SONG_CATALOG,
	clearSongCache,
	createCatalogStubSong,
	getCatalogEntriesForInstrument,
	loadSongById,
	subscribeSongCatalogUpdates,
} from "../src/react-app/songs/songCatalog";
import {
	type SongDocument,
	clampSongLoopRange,
	filterFlattenedStepsByHand,
	findPlaybackEventAtTime,
	flattenSongPlaybackSteps,
	formatSongTime,
	getSongBarStartTimes,
	getSongLoopBoundsMs,
	getSongMidiRange,
	hydrateSong,
	resolveSubBarChordIndex,
	scaleSongExampleSpeed,
	songHasPianoHands,
} from "../src/react-app/songs/songRuntime";
import { getBowedVoicings } from "../src/react-app/theory/celloFingerboard";
import { analyzeKey } from "../src/react-app/theory/circleOfFifths";
import {
	STANDARD_TUNING,
	getGuitarVoicings,
} from "../src/react-app/theory/guitarFretboard";

const noop = () => {};

function renderSongPanel(
	overrides: Partial<ComponentProps<typeof SongExamplesPanel>> & {
		songs: ComponentProps<typeof SongExamplesPanel>["songs"];
	},
) {
	return renderToStaticMarkup(
		<SongExamplesPanel
			playingSongId={null}
			activeChordStepIndex={null}
			activeNoteLabel={null}
			selectedPreviewStepId={null}
			onTogglePlaySong={noop}
			onSelectSongChordStep={noop}
			{...overrides}
		/>,
	);
}

function buildSampleCelloXml(barsCount = 16): string {
	const measures = Array.from({ length: barsCount }, (_, i) => {
		const isFirst = i === 0;
		const attrs = isFirst
			? `<attributes>
        <divisions>4</divisions>
        <key><fifths>1</fifths><mode>major</mode></key>
        <time><beats>4</beats><beat-type>4</beat-type></time>
        <clef><sign>F</sign><line>4</line></clef>
      </attributes>
      <direction><sound tempo="96"/></direction>`
			: "";
		const rehearsal =
			i === 0
				? `<direction><direction-type><rehearsal>Opening</rehearsal></direction-type></direction>`
				: i === 8
					? `<direction><direction-type><rehearsal>Development</rehearsal></direction-type></direction>`
					: "";
		return `<measure number="${i + 1}">
      ${attrs}
      ${rehearsal}
      <note><pitch><step>G</step><octave>2</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>B</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note>
      <note><pitch><step>A</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note>
    </measure>`;
	}).join("\n");

	return `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <work><work-title>Cello Suite Prelude Sample</work-title></work>
  <identification><creator type="composer">J.S. Bach</creator></identification>
  <part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list>
  <part id="P1">${measures}</part>
</score-partwise>`;
}

describe("songPlayback helpers and synchronized UI", () => {
	test("bar start times, binary search lookup, and time formatting stay aligned", async () => {
		const { songDoc } = await compileMusicXml(
			new TextEncoder().encode(buildSampleCelloXml(16)),
		);
		const celloSong = hydrateSong(songDoc);
		const flat = flattenSongPlaybackSteps(celloSong);
		const barStarts = getSongBarStartTimes(celloSong);

		expect(barStarts).toHaveLength(16);
		expect(barStarts[0]).toBe(0);
		for (let i = 1; i < barStarts.length; i++) {
			expect(barStarts[i]).toBeGreaterThan(barStarts[i - 1]);
		}

		expect(findPlaybackEventAtTime([], 500)).toEqual({
			eventIndex: -1,
			event: null,
		});
		expect(findPlaybackEventAtTime(flat.events, -20).eventIndex).toBe(0);

		const midBar1 = findPlaybackEventAtTime(flat.events, 700);
		expect(midBar1.eventIndex).toBe(1);
		expect(midBar1.event?.chordStepIndex).toBe(0);

		const bar10 = findPlaybackEventAtTime(flat.events, barStarts[9]);
		expect(bar10.event?.chordStepIndex).toBe(9);

		const pastEnd = findPlaybackEventAtTime(
			flat.events,
			flat.totalDurationMs + 5000,
		);
		expect(pastEnd.eventIndex).toBe(flat.events.length - 1);
		expect(pastEnd.event?.chordStepIndex).toBe(15);

		expect(formatSongTime(0)).toBe("0:00");
		expect(formatSongTime(-400)).toBe("0:00");
		expect(formatSongTime(65400)).toBe("1:05");
		expect(formatSongTime(flat.totalDurationMs)).toMatch(/^\d+:\d{2}$/);
	});

	test("SongExamplesPanel renders empty MusicXML prompt, transport bar, local preview badge, and speed controls", async () => {
		const emptyHtml = renderSongPanel({
			songs: [],
			activeInstrumentLabel: "Guitar",
			otherInstrumentsWithSongs: [
				{ instrument: "piano", label: "Piano", count: 2 },
			],
			onSelectInstrument: noop,
		});
		expect(emptyHtml).toContain("No Guitar scores yet");
		expect(emptyHtml).toContain(".musicxml, .xml, or .mxl");
		expect(emptyHtml).not.toContain("Load MusicXML File");
		expect(emptyHtml).toContain("Piano (2)");

		const { songDoc } = await compileMusicXml(
			new TextEncoder().encode(buildSampleCelloXml(16)),
		);
		const celloSong = { ...hydrateSong(songDoc), isLocalPreview: true };
		const flat = flattenSongPlaybackSteps(celloSong);
		const barStarts = getSongBarStartTimes(celloSong);

		const idleHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: null,
			songPositionMs: 0,
			playbackSpeed: 0.75,
			onRemoveLocalPreview: noop,
			onChangePlaybackSpeed: noop,
			onStopSong: noop,
			onSeekSong: noop,
			onSkipSongBar: noop,
			onPlayFromSongBar: noop,
		});
		expect(idleHtml).toContain("16 Bars");
		expect(idleHtml).toContain("Local Preview");
		expect(idleHtml).toContain("Remove");
		expect(idleHtml).toContain('type="range"');
		expect(idleHtml).toContain("song-scrubber");
		expect(idleHtml).toContain("Bar 1/16");
		expect(idleHtml).toContain(
			`0:00 / ${formatSongTime(flat.totalDurationMs)}`,
		);
		expect(idleHtml).toContain("song-timeline is-long");
		expect(idleHtml).toContain("<select");
		expect(idleHtml).toContain("song-speed-select");
		expect(idleHtml).toContain("practice speed");
		expect(idleHtml).toContain(
			'<option value="0.75" selected="">0.75x</option>',
		);
		expect(idleHtml).toContain("0.5x");
		expect(idleHtml).toContain("0.75x");
		expect(idleHtml).toContain("1.25x");
		expect(idleHtml).toContain("1.5x");
		expect(idleHtml).toContain("1.75x");
		expect(idleHtml).toContain("2x");
		// Bar Theory Coach stays collapsed while idle until user clicks a bar or presses Play
		expect(idleHtml).not.toContain("song-live-coach");
		expect(idleHtml).not.toContain("What it&#x27;s doing");
		expect(idleHtml).toContain("song-step-role");
		expect(idleHtml).not.toContain(">G (I)<");

		const fastHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: null,
			songPositionMs: 0,
			playbackSpeed: 2,
			onChangePlaybackSpeed: noop,
		});
		expect(fastHtml).toContain('title="Practice speed 2x"');
		expect(fastHtml).toContain('<option value="2" selected="">2x</option>');

		const playingHtml = renderSongPanel({
			songs: [celloSong],
			playingSongId: celloSong.id,
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[4],
			activeChordStepIndex: 4,
			activeNoteLabel: "D3 (Open II)",
		});
		expect(playingHtml).toContain("song-card is-playing");
		expect(playingHtml).toContain("❚❚ Pause");
		expect(playingHtml).toContain("Playing");
		expect(playingHtml).toContain("Bar 5");
		expect(playingHtml).toContain("Bar 5/16");
		expect(playingHtml).toContain("Note: D3 (Open II)");
		expect(playingHtml).toContain("song-live-coach");
		expect(playingHtml).toContain("song-live-coach is-collapsed");
		expect(playingHtml).toContain("Show Theory");
		expect(playingHtml).toContain('aria-expanded="false"');
		expect(playingHtml).not.toContain("What it&#x27;s doing");
		expect(playingHtml).not.toContain("Bigger picture");
		expect(playingHtml).not.toContain("Why it works");

		const expandedPlayingHtml = renderSongPanel({
			songs: [celloSong],
			playingSongId: celloSong.id,
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[4],
			activeChordStepIndex: 4,
			activeNoteLabel: "D3 (Open II)",
			initialCoachCollapsed: false,
		});
		expect(expandedPlayingHtml).toContain("Hide Theory");
		expect(expandedPlayingHtml).toContain('aria-expanded="true"');
		expect(expandedPlayingHtml).not.toContain("song-live-coach is-collapsed");
		expect(expandedPlayingHtml).toContain("What it&#x27;s doing");
		expect(expandedPlayingHtml).toContain("Bigger picture");
		expect(expandedPlayingHtml).toContain("Why it works");

		const pausedHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[8],
			activeChordStepIndex: 8,
			activeNoteLabel: "B3",
		});
		expect(pausedHtml).toContain("song-card is-paused");
		expect(pausedHtml).toContain("▶ Resume");
		expect(pausedHtml).toContain("Paused");
		expect(pausedHtml).toContain("Bar 9/16");
		expect(pausedHtml).toContain("song-live-coach is-paused is-collapsed");
		expect(pausedHtml).toContain("Show Theory");

		const loopedHtml = renderSongPanel({
			songs: [celloSong],
			playingSongId: celloSong.id,
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[1],
			activeChordStepIndex: 1,
			loopRange: { startStepIndex: 1, endStepIndex: 4 },
			onToggleLoop: noop,
			onSetLoopRange: noop,
			onLoopSection: noop,
			onPlayFromSongBar: noop,
		});
		expect(loopedHtml).toContain("song-loop-btn is-loop-on");
		expect(loopedHtml).toContain("song-scrubber-loop-range");
		expect(loopedHtml).toContain("Loop: Bars 2–5");
		expect(loopedHtml).toContain("is-in-loop");
		expect(loopedHtml).toContain("Loop Section");
		expect(loopedHtml).toContain('aria-label="Clear song loop"');

		const previewHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: null,
			songPositionMs: 0,
			selectedPreviewStepId: celloSong.steps[2].id,
			onPlayFromSongBar: noop,
		});
		expect(previewHtml).toContain("Previewing");
		expect(previewHtml).toContain("Play from Bar 3");
		expect(previewHtml).toContain("Sound &amp; Feel");
		expect(previewHtml).toContain("Harmony Hook");
		expect(previewHtml).toContain("Practice Tips");
		expect(previewHtml).toContain("Show Theory");
		expect(previewHtml).not.toContain("What it&#x27;s doing");
		expect(previewHtml).not.toContain("Jump to Bar 2");

		const expandedPreviewHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: null,
			songPositionMs: 0,
			selectedPreviewStepId: celloSong.steps[2].id,
			initialCoachCollapsed: false,
			onPlayFromSongBar: noop,
		});
		expect(expandedPreviewHtml).toContain("Hide Theory");
		expect(expandedPreviewHtml).toContain("What it&#x27;s doing");
		expect(expandedPreviewHtml).toContain("Jump to Bar 2");
		expect(expandedPreviewHtml).toContain("Jump to Bar 4");

		const chopinSong = await loadSongById(
			"prelude-in-c-minor-op-28-no-20-piano",
		);
		const chopinBarStarts = getSongBarStartTimes(chopinSong);
		const chopinBeat3Ms = (chopinBarStarts[0] ?? 0) + 1100;
		const chopinHtml = renderSongPanel({
			songs: [chopinSong],
			playingSongId: chopinSong.id,
			cuedSongId: chopinSong.id,
			songPositionMs: chopinBeat3Ms,
			activeChordStepIndex: 0,
			activeNoteLabel: "G4",
			initialCoachCollapsed: false,
		});
		expect(chopinHtml).toContain("Inside this bar:");
		expect(chopinHtml).toContain('coach-subbar-chip is-current-sub">G (V)');
		expect(chopinHtml).toContain("→ Fm7 → G → Cm");

		const slowSong = scaleSongExampleSpeed(celloSong, 0.5);
		expect(slowSong.bpm).toBe(Math.round(celloSong.bpm * 0.5));
		expect(flattenSongPlaybackSteps(slowSong).totalDurationMs).toBeCloseTo(
			flat.totalDurationMs * 2,
			-1,
		);

		const fastSong = scaleSongExampleSpeed(celloSong, 1.5);
		expect(fastSong.bpm).toBe(Math.round(celloSong.bpm * 1.5));
		expect(flattenSongPlaybackSteps(fastSong).totalDurationMs).toBeCloseTo(
			flat.totalDurationMs / 1.5,
			-1,
		);

		const doubleSpeedSong = scaleSongExampleSpeed(celloSong, 2);
		expect(doubleSpeedSong.bpm).toBe(Math.round(celloSong.bpm * 2));
		expect(
			flattenSongPlaybackSteps(doubleSpeedSong).totalDurationMs,
		).toBeCloseTo(flat.totalDurationMs / 2, -1);
	});

	test("instrument visualizers render live song-hit markers and halos", () => {
		const gMajor = analyzeKey(1, "major", "standard");
		const celloVoicings = getBowedVoicings(
			"cello",
			"G",
			"major",
			["G", "B", "D"],
			false,
		);
		const celloHtml = renderToStaticMarkup(
			<BowedFingerboard
				instrument="cello"
				chordLabel="G (I)"
				chordQuality="major"
				chordKind="major"
				chordNotes={["G", "B", "D"]}
				scaleNotes={gMajor.scaleNotes}
				preferFlats={false}
				voicings={celloVoicings}
				activeVoicing={celloVoicings[0] ?? null}
				activeSongStops={[{ stringIndex: 3, semitone: 10, finger: 4 }]}
				onSelectVoicing={noop}
				onRollVoicing={noop}
				onPlayNote={noop}
			/>,
		);
		expect(celloHtml).toContain("is-song-hit");
		expect(celloHtml).toContain("song-hit-halo");

		const pianoHtml = renderToStaticMarkup(
			<PianoKeyboard
				activeMidiNotes={[60, 64, 67]}
				activeSongMidi={[62]}
				activeQuality="major"
				scalePitchClasses={[0, 2, 4, 5, 7, 9, 11]}
				onPlayNote={noop}
			/>,
		);
		expect(pianoHtml).toContain("is-song-hit");

		const guitarVoicings = getGuitarVoicings(
			"G",
			"major",
			["G", "B", "D"],
			false,
		);
		const guitarHtml = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="major"
				chordNotes={["G", "B", "D"]}
				chordKind="major"
				voicings={guitarVoicings}
				selectedVoicing={guitarVoicings[0] ?? null}
				activeSongMidi={[52]}
				scalePitchClasses={[2, 4, 6, 7, 9, 11, 0]}
				scaleNoteNames={gMajor.scaleNotes}
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expect(guitarHtml).toContain("is-song-hit");
		expect(guitarHtml).toContain("song-hit-halo");

		const dMajor = analyzeKey(2, "major", "standard");
		const violinVoicings = getBowedVoicings(
			"violin",
			"D",
			"major",
			["D", "F♯", "A"],
			false,
		);
		const violinHtml = renderToStaticMarkup(
			<BowedFingerboard
				instrument="violin"
				chordLabel="D (I)"
				chordQuality="major"
				chordKind="major"
				chordNotes={["D", "F♯", "A"]}
				scaleNotes={dMajor.scaleNotes}
				preferFlats={false}
				voicings={violinVoicings}
				activeVoicing={violinVoicings[0] ?? null}
				activeSongStops={[
					{ stringIndex: 3, semitone: 14, finger: 3, technique: "harmonic" },
				]}
				onSelectVoicing={noop}
				onRollVoicing={noop}
				onPlayNote={noop}
			/>,
		);
		expect(violinHtml).toContain("is-song-hit");
		expect(violinHtml).toContain("is-harmonic");
		expect(violinHtml).toContain("song-hit-harmonic");
	});

	test("playTimedSequence supports startOffsetMs, onProgress updates, and cancellation", async () => {
		const seenSteps: number[] = [];
		const progressValues: number[] = [];
		let doneCount = 0;

		await new Promise<void>((resolve) => {
			playTimedSequence(
				[
					{ midi: [60], atMs: 0, durationSec: 0.04 },
					{ midi: [62], atMs: 40, durationSec: 0.04 },
					{ midi: [64], atMs: 80, durationSec: 0.04 },
				],
				{
					preset: "muted",
					totalDurationMs: 120,
					startOffsetMs: 30,
					onStep: (idx) => seenSteps.push(idx),
					onProgress: (ms) => progressValues.push(ms),
					onDone: () => {
						doneCount++;
						resolve();
					},
				},
			);
		});

		expect(seenSteps).toEqual([0, 1, 2]);
		expect(doneCount).toBe(1);
		expect(progressValues.length).toBeGreaterThanOrEqual(2);
		expect(progressValues[progressValues.length - 1]).toBe(120);

		let cancelledDone = false;
		const cancel = playTimedSequence(
			[{ midi: [60], atMs: 0, durationSec: 0.08 }],
			{
				preset: "muted",
				totalDurationMs: 80,
				onDone: () => {
					cancelledDone = true;
				},
			},
		);
		cancel();
		await new Promise((r) => setTimeout(r, 110));
		expect(cancelledDone).toBe(false);

		const loopSteps: number[] = [];
		const loopProgress: number[] = [];
		let loopDoneCount = 0;
		const cancelLoop = playTimedSequence(
			[
				{ midi: [60], atMs: 0, durationSec: 0.03 },
				{ midi: [62], atMs: 30, durationSec: 0.03 },
				{ midi: [64], atMs: 60, durationSec: 0.03 },
				{ midi: [67], atMs: 90, durationSec: 0.03 },
			],
			{
				preset: "muted",
				totalDurationMs: 120,
				startOffsetMs: 30,
				loopRange: { startMs: 30, endMs: 90 },
				onStep: (idx) => loopSteps.push(idx),
				onProgress: (ms) => loopProgress.push(ms),
				onDone: () => {
					loopDoneCount++;
				},
			},
		);
		await new Promise((r) => setTimeout(r, 185));
		cancelLoop();
		expect(loopDoneCount).toBe(0);
		// Only steps 1 and 2 belong to [30, 90) and should repeat across multiple cycles
		expect(loopSteps.length).toBeGreaterThanOrEqual(4);
		expect(loopSteps.every((idx) => idx === 1 || idx === 2)).toBe(true);
		expect(loopProgress.every((ms) => ms >= 30 && ms < 90)).toBe(true);
	});

	test("PianoKeyboard folds sub-C4 arpeggio events only when no key in C4..B5 is struck and preserves flat labels", () => {
		const dbMajor = analyzeKey(7, "major");
		const bassOnlyHtml = renderToStaticMarkup(
			<PianoKeyboard
				activeMidiNotes={[]}
				activeSongMidi={[49, 56]}
				activeQuality="major"
				scalePitchClasses={dbMajor.scaleNotes.map(() => 0)}
				activeNoteNamesByMidi={{ 61: "D♭", 68: "A♭" }}
				onPlayNote={noop}
			/>,
		);
		expect(bassOnlyHtml).toContain("is-song-hit");
		expect(bassOnlyHtml).toContain(">D♭</text>");
		expect(bassOnlyHtml).toContain(">A♭</text>");

		const mixedHtml = renderToStaticMarkup(
			<PianoKeyboard
				activeMidiNotes={[]}
				activeSongMidi={[49, 68]}
				activeQuality="major"
				scalePitchClasses={[]}
				activeNoteNamesByMidi={{ 61: "D♭", 68: "A♭" }}
				onPlayNote={noop}
			/>,
		);
		expect(mixedHtml).toContain(">A♭</text>");
		expect(mixedHtml).not.toContain(">D♭</text>");

		const expandedHtml = renderToStaticMarkup(
			<PianoKeyboard
				activeMidiNotes={[60, 64, 67]}
				activeSongNotes={[
					{ midi: 36, hand: "lh" },
					{ midi: 76, hand: "rh" },
				]}
				songMidiRange={{ minMidi: 36, maxMidi: 81 }}
				hasSongHands={true}
				handFilter="rh"
				onChangeHandFilter={noop}
				activeQuality="major"
				scalePitchClasses={[0, 2, 4, 5, 7, 9, 11]}
				activeNoteNamesByMidi={{ 60: "C", 64: "E", 67: "G" }}
				onPlayNote={noop}
			/>,
		);
		expect(expandedHtml).toContain("piano-svg is-expanded");
		expect(expandedHtml).toContain(
			"Interactive 4-octave piano keyboard C2 to B5",
		);
		expect(expandedHtml).toContain('aria-label="Piano key C2"');
		expect(expandedHtml).toContain('aria-label="Piano key E5"');
		expect(expandedHtml).toContain("is-hand-lh");
		expect(expandedHtml).toContain("is-hand-rh");
		expect(expandedHtml).toContain("Right hand");
		expect(expandedHtml).toContain("Left hand");
		expect(expandedHtml).toContain('aria-label="Piano hand isolation"');
		expect(expandedHtml).toContain("Click any key to play (C2–B5)");
	});

	test("GuitarFretboard renders explicit activeSongStops including diamond harmonic markers and extended frets", () => {
		const eMajor = analyzeKey(4, "major");
		const voicings = getGuitarVoicings("E", "major", ["E", "G♯", "B"], false);
		const harmonicHtml = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="major"
				chordNotes={["E", "G♯", "B"]}
				chordKind="major"
				voicings={voicings}
				selectedVoicing={voicings[0] ?? null}
				activeSongMidi={[40, 76]}
				activeSongStops={[
					{ stringIndex: 0, fret: 0 },
					{ stringIndex: 5, fret: 12, technique: "harmonic" },
				]}
				scalePitchClasses={[4, 6, 8, 9, 11, 1, 3]}
				scaleNoteNames={eMajor.scaleNotes}
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expect(harmonicHtml).toContain("song-hit-halo");
		expect(harmonicHtml).toContain("is-harmonic");
		expect(harmonicHtml).toContain("song-hit-harmonic");

		const extendedGuitarHtml = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="major"
				chordNotes={["E", "G♯", "B"]}
				chordKind="major"
				voicings={voicings}
				selectedVoicing={voicings[0] ?? null}
				activeSongMidi={[83]}
				activeSongStops={[{ stringIndex: 5, fret: 19 }]}
				scalePitchClasses={[4, 6, 8, 9, 11, 1, 3]}
				scaleNoteNames={eMajor.scaleNotes}
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expect(extendedGuitarHtml).toContain(">19<");
		expect(extendedGuitarHtml).toContain("is-song-hit");
	});

	test("hydrates polyphonic SongDocument with custom tunings, stops, catalog stubs, and harmonic descriptions", async () => {
		const guitarHarmonicXml = `<?xml version="1.0" encoding="UTF-8"?>
<score-partwise version="3.1">
  <part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list>
  <part id="P1">
    <measure number="1">
      <attributes>
        <divisions>4</divisions><clef><sign>TAB</sign><line>5</line></clef>
      </attributes>
      <note><pitch><step>E</step><octave>2</octave></pitch><duration>4</duration><type>quarter</type><notations><technical><string>6</string><fret>0</fret></technical></notations></note>
      <note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type><notations><technical><harmonic><natural/></harmonic><string>1</string><fret>12</fret></technical></notations></note>
      <note><pitch><step>G</step><alter>1</alter><octave>4</octave></pitch><duration>8</duration><type>half</type><notations><technical><hammer-on type="stop"/><string>1</string><fret>4</fret></technical></notations></note>
    </measure>
  </part>
</score-partwise>`;

		const { songDoc } = await compileMusicXml(
			new TextEncoder().encode(guitarHarmonicXml),
		);
		const harmonicSong = hydrateSong(songDoc);
		const stops = harmonicSong.steps[0].events.flatMap(
			(e) => e.guitarStops ?? [],
		);
		expect(stops.some((st) => st.technique === "harmonic")).toBe(true);
		expect(stops.some((st) => st.technique === "hammer")).toBe(true);
		for (const evt of harmonicSong.steps[0].events) {
			expect(evt.guitarStops?.length).toBe(evt.midi.length);
			evt.guitarStops?.forEach((stop, idx) => {
				const openMidi = STANDARD_TUNING[stop.stringIndex].openMidi;
				const offset =
					stop.technique === "harmonic" && stop.fret === 12 ? 12 : stop.fret;
				expect(evt.midi[idx]).toBe(openMidi + offset);
			});
		}

		const polyDoc: SongDocument = {
			version: 2,
			id: "poly-test",
			idPrefix: "pt",
			title: "Poly Test",
			composerOrSource: "Test",
			instruments: ["guitar"],
			tpq: 480,
			keySlot: 1,
			keyMode: "major",
			keyLabel: "G Major",
			timeSignature: "4/4",
			tempoMap: [[0, 120]],
			tuning: [38, 45, 50, 55, 59, 64],
			capo: 2,
			theorySummary: "Polyphonic SongDocument",
			chords: {
				G: {
					roman: "I",
					quality: "major",
					notes: ["G", "B", "D"],
					degree: 1,
					slot: 1,
				},
				D7: {
					roman: "V7",
					quality: "major",
					notes: ["D", "F♯", "A", "C"],
					degree: 5,
					slot: 2,
					guitarKind: "7",
				},
			},
			bars: [
				{
					barTicks: 1440,
					harmony: [
						[0, "G"],
						[720, "D7"],
					],
					cue: "Polyphonic bass + melody",
					notes: [
						[0, 240, 43, 55, "palmMute", [0, 5]],
						[0, 864, 67, 92, "letRing", [5, 3]],
						[720, 480, 62, 85, null, [3, 2]],
					],
				},
				{
					barTicks: 960,
					harmony: [[0, "G"]],
					cue: "Mixed stops",
					notes: [
						[0, 480, 40, 80, "normal"],
						[0, 480, 76, 80, "harmonic", [0, 12]],
					],
				},
			],
		};

		const polySong = hydrateSong(polyDoc);
		expect(getSongBarStartTimes(polySong)).toEqual([0, 1500]);
		expect(resolveSubBarChordIndex(polySong.steps[0], 0)).toBe(0);
		expect(resolveSubBarChordIndex(polySong.steps[0], 750)).toBe(1);
		expect(resolveSubBarChordIndex(polySong.steps[1], 0)).toBe(-1);
		expect(getSongBarStartTimes(hydrateSong(polyDoc, { speed: 99 }))).toEqual(
			getSongBarStartTimes(hydrateSong(polyDoc, { speed: 2.5 })),
		);
		expect(getSongBarStartTimes(hydrateSong(polyDoc, { speed: -5 }))).toEqual(
			getSongBarStartTimes(hydrateSong(polyDoc, { speed: 0.25 })),
		);
		expect(
			getSongBarStartTimes(hydrateSong(polyDoc, { speed: Number.NaN })),
		).toEqual(getSongBarStartTimes(polySong));
		const flat = flattenSongPlaybackSteps(polySong);
		expect(flat.totalDurationMs).toBe(2500);
		expect(flat.events[0].midi).toEqual([43, 67]);
		expect(flat.events[0].notes?.map((n) => n.technique)).toEqual([
			"palmMute",
			"letRing",
		]);
		expect(flat.events[1].subBarChord?.chordSymbol).toBe("D7");
		expect(polySong.steps[1].events[0].guitarStops).toEqual([
			{ stringIndex: 0, fret: 12, technique: "harmonic" },
		]);

		expect(getCatalogEntriesForInstrument("piano")).toEqual(
			SONG_CATALOG.filter((e) => e.instruments.includes("piano")),
		);
		const stub = createCatalogStubSong({
			id: "sample-stub",
			title: "Sample Stub",
			composerOrSource: "MusicXML",
			subtitle: "C Major",
			instruments: ["piano"],
			keySlot: 0,
			keyMode: "major",
			keyLabel: "C Major",
			timeSignature: "4/4",
			bpm: 120,
			barCount: 16,
			theorySummary: "Stub summary",
		});
		expect(stub.barCount).toBe(16);
		expect(stub.steps).toEqual([]);

		const guitarStubs = getCatalogEntriesForInstrument("guitar").map(
			createCatalogStubSong,
		);
		const guitarSelectHtml = renderSongPanel({ songs: guitarStubs });
		for (const [idx, stub] of guitarStubs.entries()) {
			expect(guitarSelectHtml).toContain(`${idx + 1}. ${stub.title}`);
		}
	});

	test("computes song loop bounds, MIDI range, and RH/LH piano hand filtering accurately", async () => {
		const bach = await loadSongById("prelude-in-c-major-bwv-846-piano");
		const chopin = await loadSongById("prelude-in-c-minor-op-28-no-20-piano");
		const schubert = await loadSongById(
			"moment-musicaux-no-3-op-94-d-780-piano",
		);

		expect(songHasPianoHands(bach)).toBe(true);
		expect(songHasPianoHands(chopin)).toBe(true);
		expect(songHasPianoHands(schubert)).toBe(false);

		expect(getSongMidiRange(bach)).toEqual({ minMidi: 36, maxMidi: 81 });
		expect(getSongMidiRange(chopin)).toEqual({ minMidi: 24, maxMidi: 75 });

		expect(
			clampSongLoopRange(bach, { startStepIndex: 10, endStepIndex: 2 }),
		).toEqual({ startStepIndex: 2, endStepIndex: 10 });
		expect(
			clampSongLoopRange(bach, { startStepIndex: -3, endStepIndex: 999 }),
		).toEqual({ startStepIndex: 0, endStepIndex: bach.steps.length - 1 });

		const barStarts = getSongBarStartTimes(bach);
		const loopBounds = getSongLoopBoundsMs(bach, {
			startStepIndex: 1,
			endStepIndex: 3,
		});
		expect(loopBounds).not.toBeNull();
		expect(loopBounds?.startMs).toBe(barStarts[1]);
		expect(loopBounds?.endMs).toBe(barStarts[4]);

		const flatBach = flattenSongPlaybackSteps(bach);
		const rhOnly = filterFlattenedStepsByHand(flatBach.events, "rh");
		const lhOnly = filterFlattenedStepsByHand(flatBach.events, "lh");

		expect(rhOnly).toHaveLength(flatBach.events.length);
		expect(lhOnly).toHaveLength(flatBach.events.length);
		// Bar 1 beat 1 is LH C4 (MIDI 60); beat 2 is RH G4 (MIDI 67)
		expect(lhOnly[0].midi).toEqual([60]);
		expect(rhOnly[0].midi).toEqual([]);
		expect(rhOnly[0].noteLabel).toBe("");
		expect(rhOnly[0].chordStepIndex).toBe(0);
		expect(rhOnly[2].midi).toEqual([67]);
		expect(lhOnly[2].midi).toEqual([]);

		// Single-staff scores pass through untouched when filtering by hand
		const flatSchubert = flattenSongPlaybackSteps(schubert);
		expect(filterFlattenedStepsByHand(flatSchubert.events, "rh")).toEqual(
			flatSchubert.events,
		);
	});

	test("invalidates song cache cleanly and compiles direct Bun HMR calls without indirectHot access", async () => {
		let notifications = 0;
		const unsubscribe = subscribeSongCatalogUpdates(() => {
			notifications++;
		});
		const firstPromise = loadSongById("lagrima-guitar");
		expect(loadSongById("lagrima-guitar")).toBe(firstPromise);

		clearSongCache();
		expect(notifications).toBe(1);
		const reloadedPromise = loadSongById("lagrima-guitar");
		expect(reloadedPromise).not.toBe(firstPromise);
		await reloadedPromise;

		unsubscribe();
		clearSongCache();
		expect(notifications).toBe(1);

		const htmlEntryPath = "../index.html";
		const { default: indexHtml } = (await import(htmlEntryPath)) as {
			default: Parameters<typeof Bun.serve>[0] extends {
				routes?: Record<string, infer R>;
			}
				? R
				: never;
		};
		const server = Bun.serve({
			port: 0,
			routes: { "/": indexHtml },
			development: { hmr: true },
		});
		try {
			const html = await (await fetch(server.url)).text();
			const scriptMatch = html.match(/src="(\/_bun\/client\/[^"]+)"/);
			expect(scriptMatch).not.toBeNull();
			if (!scriptMatch) return;

			const bundleJs = await (
				await fetch(new URL(scriptMatch[1], server.url))
			).text();
			expect([...bundleJs.matchAll(/indirectHot\s*\??\./g)]).toHaveLength(0);
			expect(bundleJs).toContain("hmr.dispose?.(");
			expect(bundleJs).toContain('hmr.on?.("bun:beforeUpdate"');
			expect(bundleJs).toContain('hmr.on?.("bun:afterUpdate"');
		} finally {
			await server.stop(true);
		}
	});
});
