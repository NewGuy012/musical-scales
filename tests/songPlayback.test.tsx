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

function expectTokens(html: string, tokens: readonly string[]) {
	for (const token of tokens) expect(html).toContain(token);
}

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
		const attrs =
			i === 0
				? `<attributes><divisions>4</divisions><key><fifths>1</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes><direction><sound tempo="96"/></direction>`
				: "";
		const reh =
			i === 0
				? `<direction><direction-type><rehearsal>Opening</rehearsal></direction-type></direction>`
				: i === 8
					? `<direction><direction-type><rehearsal>Development</rehearsal></direction-type></direction>`
					: "";
		return `<measure number="${i + 1}">${attrs}${reh}<note><pitch><step>G</step><octave>2</octave></pitch><duration>4</duration><type>quarter</type></note><note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note><note><pitch><step>B</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note><note><pitch><step>A</step><octave>3</octave></pitch><duration>4</duration><type>quarter</type></note></measure>`;
	}).join("");
	return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>Cello Suite Prelude Sample</work-title></work><identification><creator type="composer">J.S. Bach</creator></identification><part-list><score-part id="P1"><part-name>Cello</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`;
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
		expect(findPlaybackEventAtTime(flat.events, 700).eventIndex).toBe(1);
		expect(
			findPlaybackEventAtTime(flat.events, barStarts[9]).event?.chordStepIndex,
		).toBe(9);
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

	test("SongExamplesPanel renders empty prompt, transport, coach drawer, loop bar, and speed scaling", async () => {
		const emptyHtml = renderSongPanel({
			songs: [],
			activeInstrumentLabel: "Guitar",
			otherInstrumentsWithSongs: [
				{ instrument: "piano", label: "Piano", count: 2 },
			],
			onSelectInstrument: noop,
		});
		expectTokens(emptyHtml, [
			"No Guitar scores yet",
			".musicxml, .xml, or .mxl",
			"Piano (2)",
		]);
		expect(emptyHtml).not.toContain("Load MusicXML File");

		const { songDoc } = await compileMusicXml(
			new TextEncoder().encode(buildSampleCelloXml(16)),
		);
		const celloSong = { ...hydrateSong(songDoc), isLocalPreview: true };
		const flat = flattenSongPlaybackSteps(celloSong);
		const barStarts = getSongBarStartTimes(celloSong);

		const idleHtml = renderSongPanel({
			songs: [celloSong],
			playbackSpeed: 0.75,
			onRemoveLocalPreview: noop,
			onChangePlaybackSpeed: noop,
			onStopSong: noop,
			onSeekSong: noop,
			onSkipSongBar: noop,
			onPlayFromSongBar: noop,
		});
		expectTokens(idleHtml, [
			"16 Bars",
			"Local Preview",
			"Remove",
			"song-scrubber",
			"Bar 1/16",
			`0:00 / ${formatSongTime(flat.totalDurationMs)}`,
			"song-timeline is-long",
			"song-speed-select",
			'<option value="0.75" selected="">0.75x</option>',
			"0.5x",
			"2x",
			"song-step-role",
		]);
		expect(idleHtml).not.toContain("song-live-coach");
		expect(idleHtml).not.toContain(">G (I)<");

		const playingHtml = renderSongPanel({
			songs: [celloSong],
			playingSongId: celloSong.id,
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[4],
			activeChordStepIndex: 4,
			activeNoteLabel: "D3 (Open II)",
		});
		expectTokens(playingHtml, [
			"song-card is-playing",
			"❚❚ Pause",
			"Bar 5/16",
			"Note: D3 (Open II)",
			"song-live-coach is-collapsed",
			"Show Theory",
			'aria-expanded="false"',
		]);
		expect(playingHtml).not.toContain("What it&#x27;s doing");

		const expandedPlayingHtml = renderSongPanel({
			songs: [celloSong],
			playingSongId: celloSong.id,
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[4],
			activeChordStepIndex: 4,
			activeNoteLabel: "D3 (Open II)",
			initialCoachCollapsed: false,
		});
		expectTokens(expandedPlayingHtml, [
			"Hide Theory",
			"drawer-toggle-btn is-open",
			'aria-expanded="true"',
			"What it&#x27;s doing",
			"Bigger picture",
			"Why it works",
		]);

		const pausedHtml = renderSongPanel({
			songs: [celloSong],
			cuedSongId: celloSong.id,
			songPositionMs: barStarts[8],
			activeChordStepIndex: 8,
			activeNoteLabel: "B3",
		});
		expectTokens(pausedHtml, [
			"song-card is-paused",
			"▶ Resume",
			"Bar 9/16",
			"song-live-coach is-paused is-collapsed",
		]);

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
		});
		expectTokens(loopedHtml, [
			"song-loop-btn is-loop-on",
			"song-scrubber-loop-range",
			"Loop: Bars 2–5",
			"is-in-loop",
			"Loop Section",
			'aria-label="Clear song loop"',
		]);

		const previewHtml = renderSongPanel({
			songs: [celloSong],
			selectedPreviewStepId: celloSong.steps[2].id,
			initialCoachCollapsed: false,
			onPlayFromSongBar: noop,
		});
		expectTokens(previewHtml, [
			"Previewing",
			"Play from Bar 3",
			"Sound &amp; Feel",
			"Harmony Hook",
			"Practice Tips",
			"Jump to Bar 2",
			"Jump to Bar 4",
		]);

		const chopinSong = await loadSongById(
			"prelude-in-c-minor-op-28-no-20-piano",
		);
		const chopinHtml = renderSongPanel({
			songs: [chopinSong],
			playingSongId: chopinSong.id,
			cuedSongId: chopinSong.id,
			songPositionMs:
				(getSongBarStartTimes(chopinSong)[0] ?? 0) +
				Math.round((2 * 60_000) / chopinSong.bpm) +
				100,
			activeChordStepIndex: 0,
			activeNoteLabel: "G4",
			initialCoachCollapsed: false,
		});
		expectTokens(chopinHtml, [
			"Inside this bar:",
			'coach-subbar-chip is-current-sub">G (V)',
			"→ Fm7 → G → Cm",
		]);

		for (const speed of [0.5, 1.5, 2]) {
			const scaled = scaleSongExampleSpeed(celloSong, speed);
			expect(scaled.bpm).toBe(Math.round(celloSong.bpm * speed));
			expect(flattenSongPlaybackSteps(scaled).totalDurationMs).toBeCloseTo(
				flat.totalDurationMs / speed,
				-1,
			);
		}
	});

	test("instrument visualizers render live song-hit markers, harmonics, extended ranges, and dynamic guitar tunings", () => {
		const gMajor = analyzeKey(1, "major", "standard");
		const celloVoicings = getBowedVoicings(
			"cello",
			"G",
			"major",
			["G", "B", "D"],
			false,
		);
		expectTokens(
			renderToStaticMarkup(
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
			),
			["is-song-hit", "song-hit-halo"],
		);

		const dMajor = analyzeKey(2, "major", "standard");
		const violinVoicings = getBowedVoicings(
			"violin",
			"D",
			"major",
			["D", "F♯", "A"],
			false,
		);
		expectTokens(
			renderToStaticMarkup(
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
			),
			["is-song-hit", "is-harmonic", "song-hit-harmonic"],
		);

		// Piano: sub-C4 folding when no C4..B5 key is struck, plus expanded 4-octave hand isolation
		const bassOnlyHtml = renderToStaticMarkup(
			<PianoKeyboard
				activeMidiNotes={[]}
				activeSongMidi={[49, 56]}
				activeQuality="major"
				scalePitchClasses={[]}
				activeNoteNamesByMidi={{ 61: "D♭", 68: "A♭" }}
				onPlayNote={noop}
			/>,
		);
		expectTokens(bassOnlyHtml, ["is-song-hit", ">D♭</text>", ">A♭</text>"]);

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

		const expandedPianoHtml = renderToStaticMarkup(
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
		expectTokens(expandedPianoHtml, [
			"piano-svg is-expanded",
			"Interactive 4-octave piano keyboard C2 to B5",
			'aria-label="Piano key C2"',
			'aria-label="Piano key E5"',
			"is-hand-lh",
			"is-hand-rh",
			"Right hand",
			"Left hand",
			'aria-label="Piano hand isolation"',
			"Click any key to play (C2–B5)",
		]);

		// Guitar: harmonic diamond, extended 19-fret neck, and dynamic Drop-D + capo labels
		const eMajor = analyzeKey(4, "major");
		const voicings = getGuitarVoicings("E", "major", ["E", "G♯", "B"], false);
		const guitarHtml = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="major"
				chordNotes={["E", "G♯", "B"]}
				chordKind="major"
				voicings={voicings}
				selectedVoicing={voicings[0] ?? null}
				activeSongMidi={[40, 76, 83]}
				activeSongStops={[
					{ stringIndex: 0, fret: 0 },
					{ stringIndex: 5, fret: 12, technique: "harmonic" },
					{ stringIndex: 5, fret: 19 },
				]}
				tuningMidi={[38, 45, 50, 55, 59, 64]}
				capo={2}
				scalePitchClasses={[4, 6, 8, 9, 11, 1, 3]}
				scaleNoteNames={eMajor.scaleNotes}
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expectTokens(guitarHtml, [
			"song-hit-halo",
			"is-harmonic",
			"song-hit-harmonic",
			">19<",
			"19-fret guitar fretboard in E B E A C♯ F♯ (capo 2)",
			">F♯</text>",
		]);
	});

	test("playTimedSequence supports startOffsetMs, onProgress updates, cancellation, and looping", async () => {
		const seenSteps: number[] = [];
		const progressValues: number[] = [];
		let doneCount = 0;

		await new Promise<void>((resolve) => {
			playTimedSequence(
				[
					{ midi: [60], atMs: 0, durationSec: 0.02 },
					{ midi: [62], atMs: 25, durationSec: 0.02 },
					{ midi: [64], atMs: 50, durationSec: 0.02 },
				],
				{
					preset: "muted",
					totalDurationMs: 75,
					startOffsetMs: 20,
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
		expect(progressValues[progressValues.length - 1]).toBe(75);

		let cancelledDone = false;
		const cancel = playTimedSequence(
			[{ midi: [60], atMs: 0, durationSec: 0.04 }],
			{
				preset: "muted",
				totalDurationMs: 40,
				onDone: () => {
					cancelledDone = true;
				},
			},
		);
		cancel();
		await new Promise((r) => setTimeout(r, 60));
		expect(cancelledDone).toBe(false);

		const loopSteps: number[] = [];
		const loopProgress: number[] = [];
		let loopDoneCount = 0;
		const cancelLoop = playTimedSequence(
			[
				{ midi: [60], atMs: 0, durationSec: 0.02 },
				{ midi: [62], atMs: 20, durationSec: 0.02 },
				{ midi: [64], atMs: 40, durationSec: 0.02 },
				{ midi: [67], atMs: 60, durationSec: 0.02 },
			],
			{
				preset: "muted",
				totalDurationMs: 80,
				startOffsetMs: 20,
				loopRange: { startMs: 20, endMs: 60 },
				onStep: (idx) => loopSteps.push(idx),
				onProgress: (ms) => loopProgress.push(ms),
				onDone: () => {
					loopDoneCount++;
				},
			},
		);
		await new Promise((r) => setTimeout(r, 125));
		cancelLoop();
		expect(loopDoneCount).toBe(0);
		expect(loopSteps.length).toBeGreaterThanOrEqual(4);
		expect(loopSteps.every((idx) => idx === 1 || idx === 2)).toBe(true);
		expect(loopProgress.every((ms) => ms >= 20 && ms < 60)).toBe(true);
	});

	test("hydrates polyphonic SongDocument with custom tunings, stops, speed clamping, and catalog stubs", async () => {
		const guitarHarmonicXml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Guitar</part-name></score-part></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions><clef><sign>TAB</sign><line>5</line></clef></attributes><note><pitch><step>E</step><octave>2</octave></pitch><duration>4</duration><type>quarter</type><notations><technical><string>6</string><fret>0</fret></technical></notations></note><note><pitch><step>E</step><octave>5</octave></pitch><duration>4</duration><type>quarter</type><notations><technical><harmonic><natural/></harmonic><string>1</string><fret>12</fret></technical></notations></note><note><pitch><step>G</step><alter>1</alter><octave>4</octave></pitch><duration>8</duration><type>half</type><notations><technical><hammer-on type="stop"/><string>1</string><fret>4</fret></technical></notations></note></measure></part></score-partwise>`;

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
				expect(evt.midi[idx]).toBe(
					STANDARD_TUNING[stop.stringIndex].openMidi + stop.fret,
				);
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
		const stub = createCatalogStubSong(SONG_CATALOG[0]);
		expect(stub.barCount).toBe(SONG_CATALOG[0].barCount);
		expect(stub.steps).toEqual([]);
	});

	test("computes song loop bounds, MIDI range, and RH/LH piano hand filtering accurately", async () => {
		const bach = await loadSongById("prelude-in-c-major-bwv-846-piano");
		const chopin = await loadSongById("prelude-in-c-minor-op-28-no-20-piano");
		const schubert = await loadSongById(
			"moment-musicaux-no-3-op-94-d-780-piano",
		);

		expect(songHasPianoHands(bach)).toBe(true);
		expect(songHasPianoHands(chopin)).toBe(true);
		expect(songHasPianoHands(schubert)).toBe(true);
		expect(getSongMidiRange(bach)).toEqual({ minMidi: 36, maxMidi: 81 });
		expect(getSongMidiRange(chopin)).toEqual({ minMidi: 24, maxMidi: 75 });
		expect(getSongMidiRange(schubert)).toEqual({ minMidi: 36, maxMidi: 82 });

		expect(
			clampSongLoopRange(bach, { startStepIndex: 10, endStepIndex: 2 }),
		).toEqual({ startStepIndex: 2, endStepIndex: 10 });
		expect(
			clampSongLoopRange(bach, { startStepIndex: -3, endStepIndex: 999 }),
		).toEqual({ startStepIndex: 0, endStepIndex: bach.steps.length - 1 });

		const barStarts = getSongBarStartTimes(bach);
		expect(
			getSongLoopBoundsMs(bach, { startStepIndex: 1, endStepIndex: 3 }),
		).toEqual({ startMs: barStarts[1], endMs: barStarts[4] });

		const flatBach = flattenSongPlaybackSteps(bach);
		const rhOnly = filterFlattenedStepsByHand(flatBach.events, "rh");
		const lhOnly = filterFlattenedStepsByHand(flatBach.events, "lh");
		expect(rhOnly).toHaveLength(flatBach.events.length);
		expect(lhOnly[0].midi).toEqual([60]);
		expect(rhOnly[0].midi).toEqual([]);
		expect(rhOnly[2].midi).toEqual([67]);
		expect(lhOnly[2].midi).toEqual([]);

		// Schubert Bar 1 contains left-hand accompaniment only; RH isolation empties it while LH keeps it
		expect(schubert.steps[0].events.length).toBeGreaterThan(0);
		const flatSchubert = flattenSongPlaybackSteps(schubert);
		const schubertRh = filterFlattenedStepsByHand(flatSchubert.events, "rh");
		const schubertLh = filterFlattenedStepsByHand(flatSchubert.events, "lh");
		expect(schubertRh[0].midi).toEqual([]);
		expect(schubertLh[0].midi.length).toBeGreaterThan(0);
		expect(
			schubertRh.some((ev) => ev.chordStepIndex === 2 && ev.midi.length > 0),
		).toBe(true);

		// Synthetic single-staff piano fixture covers songHasPianoHands === false
		const singleStaffPiano = hydrateSong({
			version: 2,
			id: "single-staff-piano",
			idPrefix: "ssp",
			title: "Single Staff Piano",
			composerOrSource: "Test",
			instruments: ["piano"],
			tpq: 480,
			keySlot: 0,
			keyMode: "major",
			keyLabel: "C Major",
			timeSignature: "4/4",
			tempoMap: [[0, 120]],
			theorySummary: "Single-staff fixture",
			chords: {
				C: {
					roman: "I",
					quality: "major",
					notes: ["C", "E", "G"],
					degree: 1,
					slot: 0,
				},
			},
			bars: [
				{
					barTicks: 1920,
					harmony: [[0, "C"]],
					cue: "Melody only",
					notes: [[0, 480, 60, 80]],
				},
			],
		});
		expect(songHasPianoHands(singleStaffPiano)).toBe(false);
		const flatSingle = flattenSongPlaybackSteps(singleStaffPiano);
		expect(filterFlattenedStepsByHand(flatSingle.events, "rh")).toEqual(
			flatSingle.events,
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
