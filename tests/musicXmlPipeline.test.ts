import { describe, expect, test } from "bun:test";
import { mkdir, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import {
	loadCuratedOverrides,
	mirrorSourceMusicXml,
	resolveImportOptions,
	syncFromMusicXmlFolder,
} from "../scripts/ingest-songs";
import {
	type ScoreBarIR,
	compileMusicXml,
	compileScoreTrackToSongDocument,
	detectKeyFromEvents,
	formatSongDocumentModule,
	inferHalfBarHarmonies,
	inferHarmonyForWindow,
	inspectMusicXml,
	isMxlBuffer,
	linearizeRepeatedBars,
	parseXml,
	readMusicXmlTextFromBytes,
	resolveExplicitChordSymbol,
	solveInstrumentStops,
} from "../src/react-app/musicxml";
import {
	SONG_CATALOG,
	getCatalogEntriesForInstrument,
	loadSongById,
} from "../src/react-app/songs/songCatalog";
import {
	compareSongCatalogOrder,
	getSongBarStartTimes,
	hydrateSong,
} from "../src/react-app/songs/songRuntime";
import {
	CELLO_TUNING,
	MAX_SONG_BOWED_SEMITONE,
} from "../src/react-app/theory/celloFingerboard";
import { MAX_SONG_GUITAR_FRET } from "../src/react-app/theory/guitarFretboard";

const enc = (s: string) => new TextEncoder().encode(s);

function wrapScoreXml(
	measures: string,
	opts: {
		title?: string;
		composer?: string;
		movement?: string;
		partName?: string;
	} = {},
): string {
	const work = opts.title
		? `<work><work-title>${opts.title}</work-title></work>`
		: "";
	const mov = opts.movement
		? `<movement-title>${opts.movement}</movement-title>`
		: "";
	const ident = opts.composer
		? `<identification><creator type="composer">${opts.composer}</creator></identification>`
		: "";
	return `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1">${work}${mov}${ident}<part-list><score-part id="P1"><part-name>${opts.partName ?? "Part"}</part-name></score-part></part-list><part id="P1">${measures}</part></score-partwise>`;
}

function xmlNote(
	step: string,
	octave: number,
	dur: number,
	extra = "",
): string {
	return `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${dur}</duration>${extra}</note>`;
}

function tabNote(
	step: string,
	octave: number,
	dur: number,
	str: number,
	fret: number,
	extra = "",
): string {
	return `<note><pitch><step>${step}</step><octave>${octave}</octave></pitch><duration>${dur}</duration>${extra}<notations><technical><string>${str}</string><fret>${fret}</fret></technical></notations></note>`;
}

function tuningXml(lines: readonly [string, number][]): string {
	return `<staff-lines>${lines.length}</staff-lines>${lines
		.map(
			([step, oct], i) =>
				`<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step><tuning-octave>${oct}</tuning-octave></staff-tuning>`,
		)
		.join("")}`;
}

async function deflateRaw(input: Uint8Array): Promise<Uint8Array> {
	const cs = new CompressionStream("deflate-raw");
	const writer = cs.writable.getWriter();
	const reader = cs.readable.getReader();
	const chunks: Uint8Array[] = [];
	await Promise.all([
		writer.write(input).then(() => writer.close()),
		(async () => {
			while (true) {
				const { done, value } = await reader.read();
				if (done) break;
				if (value) chunks.push(value);
			}
		})(),
	]);
	const out = new Uint8Array(chunks.reduce((s, c) => s + c.byteLength, 0));
	let off = 0;
	for (const c of chunks) {
		out.set(c, off);
		off += c.byteLength;
	}
	return out;
}

async function buildTestMxlArchive(
	entries: Array<{ name: string; content: string; compress?: boolean }>,
): Promise<Uint8Array> {
	const localChunks: Uint8Array[] = [];
	const centralChunks: Uint8Array[] = [];
	let offset = 0;

	for (const entry of entries) {
		const nameBytes = enc(entry.name);
		const rawBytes = enc(entry.content);
		const method = entry.compress ? 8 : 0;
		const payload = entry.compress ? await deflateRaw(rawBytes) : rawBytes;

		const localHeader = new Uint8Array(30 + nameBytes.length);
		const lv = new DataView(localHeader.buffer);
		lv.setUint32(0, 0x04034b50, true);
		lv.setUint16(4, 20, true);
		lv.setUint16(8, method, true);
		lv.setUint32(18, payload.length, true);
		lv.setUint32(22, rawBytes.length, true);
		lv.setUint16(26, nameBytes.length, true);
		localHeader.set(nameBytes, 30);

		const centralHeader = new Uint8Array(46 + nameBytes.length);
		const cv = new DataView(centralHeader.buffer);
		cv.setUint32(0, 0x02014b50, true);
		cv.setUint16(4, 20, true);
		cv.setUint16(6, 20, true);
		cv.setUint16(10, method, true);
		cv.setUint32(20, payload.length, true);
		cv.setUint32(24, rawBytes.length, true);
		cv.setUint16(28, nameBytes.length, true);
		cv.setUint32(42, offset, true);
		centralHeader.set(nameBytes, 46);

		localChunks.push(localHeader, payload);
		centralChunks.push(centralHeader);
		offset += localHeader.length + payload.length;
	}

	const cdSize = centralChunks.reduce((s, c) => s + c.length, 0);
	const eocd = new Uint8Array(22);
	const ev = new DataView(eocd.buffer);
	ev.setUint32(0, 0x06054b50, true);
	ev.setUint16(8, entries.length, true);
	ev.setUint16(10, entries.length, true);
	ev.setUint32(12, cdSize, true);
	ev.setUint32(16, offset, true);

	const all = [...localChunks, ...centralChunks, eocd];
	const archive = new Uint8Array(all.reduce((s, c) => s + c.length, 0));
	let pos = 0;
	for (const c of all) {
		archive.set(c, pos);
		pos += c.length;
	}
	return archive;
}

describe("MusicXML parser, .mxl unpacker, and compiler", () => {
	test("parseXml handles DOCTYPE internal subsets, comments, CDATA, and XML entities", () => {
		const xml = `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE score-partwise PUBLIC "-//Recordare//DTD MusicXML 3.1 Partwise//EN" "http://www.musicxml.org/dtds/partwise.dtd" [<!ENTITY copy "&#xA9;">]>
<!-- sample comment -->
<score-partwise version="3.1" __proto__="polluted">
  <work><work-title><![CDATA[Prelude & Fugue]]> &#x266F;1 &#x110000;&#0;</work-title></work>
</score-partwise>`;

		const root = parseXml(xml);
		expect(root.tag).toBe("score-partwise");
		expect(Object.getPrototypeOf(root.attrs)).toBeNull();
		expect(root.attrs.version).toBe("3.1");
		expect(root.children[0]?.children[0]?.text.trim()).toBe(
			"Prelude & Fugue ♯1 &#x110000;&#0;",
		);
	});

	test("readMusicXmlTextFromBytes extracts compressed .mxl via META-INF/container.xml", async () => {
		const innerScore = wrapScoreXml(
			`<measure number="1"><attributes><divisions>1</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>${xmlNote("A", 4, 4, "<type>whole</type>")}</measure>`,
			{ title: "Compressed MXL Piece", partName: "Violin" },
		);
		const mxlBytes = await buildTestMxlArchive([
			{
				name: "META-INF/container.xml",
				content: `<container><rootfiles><rootfile full-path="score/main.musicxml" media-type="application/vnd.recordare.musicxml+xml"/></rootfiles></container>`,
			},
			{ name: "score/main.musicxml", content: innerScore, compress: true },
		]);

		expect(isMxlBuffer(mxlBytes)).toBe(true);
		expect(await readMusicXmlTextFromBytes(mxlBytes)).toContain(
			"Compressed MXL Piece",
		);
		const { songDoc } = await compileMusicXml(mxlBytes);
		expect(songDoc.title).toBe("Compressed MXL Piece");
		expect(songDoc.instruments).toEqual(["violin"]);
		expect(songDoc.bars[0].notes[0][2]).toBe(69);
	});

	test("linearizeRepeatedBars, form deduplication, and tempo shifts align cleanly", () => {
		const bars: ScoreBarIR[] = [
			{
				barNumber: 1,
				repeatStart: true,
				notes: [
					{ midi: 55, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
			{
				barNumber: 2,
				endingNumbers: [1],
				repeatEndCount: 2,
				notes: [
					{ midi: 57, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
			{
				barNumber: 3,
				endingNumbers: [2],
				notes: [
					{ midi: 59, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
		];
		expect(linearizeRepeatedBars(bars).map((b) => b.barNumber)).toEqual([
			1, 2, 1, 3,
		]);

		// Subsequent volta sections must reset to pass 1 rather than keeping pass 2
		const twoVoltaSections: ScoreBarIR[] = [
			...bars,
			{
				barNumber: 4,
				repeatStart: true,
				notes: [
					{ midi: 60, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
			{
				barNumber: 5,
				endingNumbers: [1],
				repeatEndCount: 2,
				notes: [
					{ midi: 62, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
			{
				barNumber: 6,
				endingNumbers: [2],
				notes: [
					{ midi: 64, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
				],
			},
		];
		expect(
			linearizeRepeatedBars(twoVoltaSections).map((b) => b.barNumber),
		).toEqual([1, 2, 1, 3, 4, 5, 4, 6]);

		const doc = compileScoreTrackToSongDocument({
			id: "tempo-shift",
			title: "Tempo Shift",
			composerOrSource: "Test",
			instrument: "cello",
			ticksPerQuarter: 480,
			tempoEvents: [
				{ atTick: 0, bpm: 120 },
				{ atTick: 1920, bpm: 60 },
			],
			bars: [
				{
					barNumber: 1,
					durationTicks: 1920,
					repeatStart: true,
					repeatEndCount: 2,
					notes: [
						{ midi: 48, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
					],
				},
				{
					barNumber: 2,
					durationTicks: 1920,
					notes: [
						{ midi: 50, offsetTicks: 0, durationTicks: 480, velocity: 0.8 },
					],
				},
			],
		});
		expect(doc.bars).toHaveLength(2);
		expect(doc.form).toEqual([0, 0, 1]);
		const hydrated = hydrateSong(doc);
		expect(getSongBarStartTimes(hydrated)).toEqual([0, 2000, 6000]);
		expect(hydrated.steps[1].barDurationMs).toBe(4000);
		expect(formatSongDocumentModule(doc, "TEMPO_SHIFT_SPEC")).toContain(
			"export const TEMPO_SHIFT_SPEC: SongDocument",
		);
	});

	test("Viterbi guitar and cello solvers respect Drop-D + capo and thumb position", () => {
		const guitarSolved = solveInstrumentStops(
			[69, 72, 71, 69].map((midi) => ({ notes: [{ midi }] })),
			"guitar",
		);
		expect(guitarSolved).toHaveLength(4);
		const frets = guitarSolved.map((g) => g[0].fret);
		expect(Math.min(...frets)).toBeGreaterThanOrEqual(0);
		expect(Math.max(...frets)).toBeLessThanOrEqual(MAX_SONG_GUITAR_FRET);
		expect(Math.max(...frets) - Math.min(...frets)).toBeLessThanOrEqual(4);

		const dropDCapo2 = solveInstrumentStops(
			[{ notes: [{ midi: 40 }, { midi: 59 }] }],
			"guitar",
			[38, 45, 50, 55, 59, 64],
			2,
		);
		expect(dropDCapo2[0][0]).toEqual({ stringIndex: 0, fret: 0 });

		const celloSolved = solveInstrumentStops(
			[
				{ notes: [{ midi: 43 }] },
				{ notes: [{ midi: 50 }] },
				{ notes: [{ midi: 59 }] },
				{ notes: [{ midi: 57 }] },
				{ notes: [{ midi: 74 }] },
				{ notes: [{ midi: 43 }, { midi: 59 }] },
			],
			"cello",
		);
		expect(celloSolved[0][0]).toEqual({ stringIndex: 1, fret: 0, finger: 0 });
		expect(celloSolved[1][0]).toEqual({ stringIndex: 2, fret: 0, finger: 0 });
		expect(celloSolved[3][0]).toEqual({ stringIndex: 3, fret: 0, finger: 0 });
		expect(celloSolved[4][0].stringIndex).toBe(3);
		expect(celloSolved[4][0].fret).toBe(74 - CELLO_TUNING[3].openMidi);
		expect(celloSolved[4][0].fret).toBeLessThanOrEqual(MAX_SONG_BOWED_SEMITONE);
		expect(celloSolved[5][0].stringIndex).not.toBe(
			celloSolved[5][1].stringIndex,
		);
		expect(
			solveInstrumentStops([{ notes: [{ midi: 36 }] }], "cello", []),
		).toEqual([[{ stringIndex: 0, fret: 0, finger: 0 }]]);
		// Equal high stops above semitone 12 anchor thumb position with "T".
		expect(
			solveInstrumentStops(
				[{ notes: [{ midi: 67 }, { midi: 74 }] }],
				"cello",
			)[0].every((stop) => stop.fret >= 12 && stop.finger === "T"),
		).toBe(true);
	});

	test("harmonic analyzer detects keys, bar chords, and explicit slash symbols", () => {
		const key = detectKeyFromEvents([
			{ midi: 43, offsetTicks: 0, durationTicks: 960 },
			{ midi: 59, offsetTicks: 0, durationTicks: 480 },
			{ midi: 62, offsetTicks: 480, durationTicks: 480 },
			{ midi: 66, offsetTicks: 960, durationTicks: 480 },
			{ midi: 55, offsetTicks: 1440, durationTicks: 960 },
		]);
		expect(key).toEqual({ keySlot: 1, keyMode: "major", keyLabel: "G Major" });

		const e7 = inferHarmonyForWindow(
			[
				{ midi: 40, offsetTicks: 0, durationTicks: 480 },
				{ midi: 56, offsetTicks: 0, durationTicks: 480 },
				{ midi: 59, offsetTicks: 480, durationTicks: 480 },
				{ midi: 62, offsetTicks: 480, durationTicks: 480 },
			],
			1,
			"major",
			0,
			480,
		);
		expect(e7.chordSymbol).toBe("E7");
		expect(e7.quality).toBe("major");

		expect(resolveExplicitChordSymbol("C#dim7", 1, "major")).toMatchObject({
			chordSymbol: "C♯dim7",
			quality: "diminished",
			roman: "♯iv°7",
		});
		expect(resolveExplicitChordSymbol("F#7", 1, "major")).toMatchObject({
			roman: "VII7",
			quality: "major",
		});
		// Enharmonic key & chord-tone respelling fixes clashes while keeping borrowings
		expect(resolveExplicitChordSymbol("A♭m7", 5, "major")).toMatchObject({
			chordSymbol: "G♯m7",
			roman: "vi7",
		});
		expect(resolveExplicitChordSymbol("F♯7/B♭", 4, "major")).toMatchObject({
			chordSymbol: "F♯7/A♯",
		});
		expect(resolveExplicitChordSymbol("A♭7♭5", 9, "minor")).toMatchObject({
			chordSymbol: "A♭7♭5",
			chordNotes: ["A♭", "C", "D", "G♭"],
			roman: "♭VI7",
		});
		expect(resolveExplicitChordSymbol("D#dim", 1, "major")).toMatchObject({
			roman: "♯v°",
			quality: "diminished",
		});
		expect(resolveExplicitChordSymbol("A5", 0, "minor")).toMatchObject({
			roman: "i5",
			quality: "minor",
			chordNotes: ["A", "E"],
			circleSlotIndex: 0,
		});
		expect(resolveExplicitChordSymbol("D7", 0, "minor")?.roman).toBe("IV7");
		expect(resolveExplicitChordSymbol("D7/F#", 1, "major")).toMatchObject({
			chordSymbol: "D7/F♯",
			guitarKind: "7",
			roman: "V7",
		});

		// Alternating-bass dominant 9th (A2 beat 1, E2 beat 3 + C♯/E/G/B) infers A7 and resists false split
		const a9AltBass = [
			{ midi: 45, offsetTicks: 0, durationTicks: 240 },
			{ midi: 71, offsetTicks: 0, durationTicks: 240 },
			{ midi: 61, offsetTicks: 240, durationTicks: 240 },
			{ midi: 64, offsetTicks: 240, durationTicks: 240 },
			{ midi: 55, offsetTicks: 480, durationTicks: 240 },
			{ midi: 71, offsetTicks: 720, durationTicks: 240 },
			{ midi: 40, offsetTicks: 960, durationTicks: 480 },
			{ midi: 55, offsetTicks: 1440, durationTicks: 480 },
		];
		expect(
			inferHarmonyForWindow(a9AltBass, 1, "major", 0, 480, undefined, {
				windowDurationTicks: 1920,
			}).chordSymbol,
		).toBe("A7");
		expect(inferHalfBarHarmonies(a9AltBass, 1, "major", 1920, 480)).toBeNull();

		// Genuine half-bar harmonic change (C -> G7) splits cleanly
		const cToG7 = [
			{ midi: 48, offsetTicks: 0, durationTicks: 960 },
			{ midi: 64, offsetTicks: 0, durationTicks: 480 },
			{ midi: 67, offsetTicks: 480, durationTicks: 480 },
			{ midi: 43, offsetTicks: 960, durationTicks: 960 },
			{ midi: 59, offsetTicks: 960, durationTicks: 480 },
			{ midi: 62, offsetTicks: 1440, durationTicks: 480 },
			{ midi: 65, offsetTicks: 1440, durationTicks: 480 },
		];
		const splitCtoG7 = inferHalfBarHarmonies(cToG7, 0, "major", 1920, 480);
		expect(splitCtoG7?.h1.chordSymbol).toBe("C");
		expect(splitCtoG7?.h2.chordSymbol).toBe("G7");

		// Clamping cross-bar tied anticipation keeps E Major over a beat-4.5 Am tie
		const tiedAnticipation = [
			{ midi: 40, offsetTicks: 0, durationTicks: 480 },
			{ midi: 59, offsetTicks: 480, durationTicks: 480 },
			{ midi: 64, offsetTicks: 480, durationTicks: 480 },
			{ midi: 68, offsetTicks: 480, durationTicks: 480 },
			{ midi: 40, offsetTicks: 960, durationTicks: 480 },
			{ midi: 60, offsetTicks: 1680, durationTicks: 2160 },
			{ midi: 69, offsetTicks: 1680, durationTicks: 2160 },
			{ midi: 64, offsetTicks: 1680, durationTicks: 2160 },
		];
		expect(
			inferHarmonyForWindow(tiedAnticipation, 0, "minor", 0, 480, undefined, {
				windowDurationTicks: 1920,
			}).chordSymbol,
		).toBe("E");

		// Never hallucinate extended chords missing required tones, and preserve single-note continuity
		const sparseNoThird = inferHarmonyForWindow(
			[
				{ midi: 70, offsetTicks: 0, durationTicks: 240 },
				{ midi: 68, offsetTicks: 240, durationTicks: 480 },
				{ midi: 67, offsetTicks: 720, durationTicks: 240 },
			],
			8,
			"minor",
			0,
			480,
		);
		expect(sparseNoThird.chordSymbol).not.toBe("B♭7");
		expect(sparseNoThird.chordSymbol).not.toBe("A♭add9");
		const prevAb = resolveExplicitChordSymbol("A♭", 8, "minor");
		expect(
			inferHarmonyForWindow(
				[{ midi: 72, offsetTicks: 0, durationTicks: 960 }],
				8,
				"minor",
				0,
				480,
				undefined,
				{ prevHarmony: prevAb },
			).chordSymbol,
		).toBe("A♭");
	});

	test("compiles Drop-D guitar, non-TAB cello, and grand-staff/timewise piano MusicXML", async () => {
		const guitarXml = wrapScoreXml(
			`<measure number="1">
        <attributes><divisions>4</divisions><key><fifths>2</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef><staff-details>${tuningXml(
					[
						["D", 2],
						["A", 2],
						["D", 3],
						["G", 3],
						["B", 3],
						["E", 4],
					],
				)}</staff-details></attributes>
        <barline location="left"><repeat direction="forward"/></barline><direction><sound tempo="120"/></direction>
        <note><pitch><step>D</step><octave>2</octave></pitch><duration>4</duration><tie type="start"/><notations><tied type="start"/><technical><string>6</string><fret>0</fret></technical></notations></note>
        <note><pitch><step>D</step><octave>2</octave></pitch><duration>4</duration><tie type="stop"/><notations><tied type="stop"/><technical><string>6</string><fret>0</fret></technical></notations></note>
        <note><pitch><step>D</step><octave>3</octave></pitch><duration>4</duration><notations><technical><harmonic><natural/></harmonic><string>6</string><fret>12</fret></technical></notations></note>
        <note><pitch><step>F</step><alter>1</alter><octave>4</octave></pitch><duration>4</duration><notations><technical><string>1</string><fret>2</fret></technical></notations></note>
      </measure>
      <measure number="2"><barline location="left"><ending number="1" type="start"/></barline>${tabNote("A", 2, 16, 5, 0)}<barline location="right"><ending number="1" type="stop"/><repeat direction="backward"/></barline></measure>
      <measure number="3"><barline location="left"><ending number="2" type="start"/></barline>${tabNote("D", 2, 16, 6, 0)}<barline location="right"><ending number="2" type="stop"/></barline></measure>`,
			{
				title: "Drop D Study",
				composer: "Test Suite",
				partName: "Acoustic Guitar",
			},
		);
		const guitarBytes = enc(guitarXml);
		const inspected = await inspectMusicXml(guitarBytes);
		expect(inspected.parts[0]).toMatchObject({
			isStringed: true,
			suggestedInstrument: "guitar",
		});

		const guitarRes = await compileMusicXml(guitarBytes, {
			id: "drop-d-study",
		});
		expect(guitarRes.songDoc).toMatchObject({
			version: 2,
			tuning: [38, 45, 50, 55, 59, 64],
			keyLabel: "D Major",
			form: [0, 1, 0, 2],
		});
		expect(guitarRes.trackIr.bars[0].notes).toHaveLength(3);
		expect(guitarRes.trackIr.bars[0].notes[0].durationTicks).toBe(1920);
		expect(guitarRes.trackIr.bars[0].notes[1].technique).toBe("harmonic");

		// Retargeting 6-string Drop-D TAB to cello or piano drops incompatible guitar tuning, capo & string hints
		const celloRetarget = await compileMusicXml(guitarBytes, {
			id: "drop-d-as-cello",
			instrument: "cello",
		});
		expect(celloRetarget.songDoc.tuning).toBeUndefined();
		expect(celloRetarget.songDoc.capo).toBeUndefined();
		const celloRetargetSong = hydrateSong(celloRetarget.songDoc);
		expect(celloRetargetSong.steps[0].events[0].celloStops?.[0]).toEqual({
			stringIndex: 0,
			semitone: 2,
			finger: 2,
		});
		const capoGuitarXml = wrapScoreXml(
			`<measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef><staff-details><capo>2</capo></staff-details></attributes>${tabNote("F", 2, 16, 6, 0)}</measure>`,
			{ partName: "Acoustic Guitar" },
		);
		const pianoRetarget = await compileMusicXml(enc(capoGuitarXml), {
			id: "capo-as-piano",
			instrument: "piano",
		});
		expect(pianoRetarget.songDoc.tuning).toBeUndefined();
		expect(pianoRetarget.songDoc.capo).toBeUndefined();

		// Cello thumb position + explicit slash chord + staccato
		const celloXml = wrapScoreXml(
			`<measure number="1">
        <attributes><divisions>4</divisions><key><fifths>1</fifths><mode>major</mode></key><time><beats>3</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes>
        <direction><sound tempo="96"/></direction>
        <harmony><root><root-step>D</root-step></root><kind>dominant</kind><bass><bass-step>F</bass-step><bass-alter>1</bass-alter></bass></harmony>
        ${xmlNote("G", 2, 4)}${xmlNote("D", 4, 4, "<notations><articulations><staccato/></articulations></notations>")}${xmlNote("D", 5, 4)}
      </measure>`,
			{ title: "Cello Thumb Position Test", partName: "Violoncello" },
		);
		const celloRes = await compileMusicXml(enc(celloXml));
		expect(celloRes.trackIr.instrument).toBe("cello");
		const celloSong = hydrateSong(celloRes.songDoc);
		expect(celloSong.steps[0].chordSymbol).toBe("D7/F♯");
		expect(celloSong.steps[0].events[2].celloStops?.[0]).toMatchObject({
			stringIndex: 3,
			semitone: 17,
			finger: 2,
		});
		expect(celloSong.steps[0].events[1].notes?.[0].technique).toBe("staccato");

		// Grand-staff Piano with pedal sustain and hand tags
		const pianoXml = wrapScoreXml(
			`<measure number="1">
        <attributes><divisions>4</divisions><key><fifths>0</fifths><mode>major</mode></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes>
        <direction><sound tempo="108"/></direction>
        <direction><direction-type><pedal type="start"/></direction-type><staff>2</staff></direction>
        ${xmlNote("C", 5, 8, "<voice>1</voice><staff>1</staff>")}
        <note><chord/><pitch><step>E</step><octave>5</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
        ${xmlNote("G", 5, 8, "<voice>1</voice><staff>1</staff>")}
        <backup><duration>16</duration></backup>
        ${xmlNote("C", 3, 4, "<voice>2</voice><staff>2</staff>")}
        <forward><duration>8</duration></forward>
        <direction><direction-type><pedal type="stop"/></direction-type><staff>2</staff></direction>
      </measure>`,
			{ title: "Grand Staff Prelude", partName: "Piano" },
		);
		const pianoRes = await compileMusicXml(enc(pianoXml));
		expect(
			pianoRes.trackIr.bars[0].notes.find((n) => n.midi === 48)?.durationTicks,
		).toBe(2880);
		const pianoSong = hydrateSong(pianoRes.songDoc);
		expect(pianoSong.steps[0].events[0].midi).toEqual([48, 72, 76]);
		expect(pianoSong.steps[0].events[0].notes?.map((n) => n.hand)).toEqual([
			"lh",
			"rh",
			"rh",
		]);

		// Braced two-part piano merges RH and LH by default, while explicit part selection isolates one hand
		const bracedPianoXml = `<?xml version="1.0" encoding="UTF-8"?><score-partwise version="3.1"><work><work-title>Braced Piano Study</work-title></work><part-list><part-group number="1" type="start"><group-symbol>brace</group-symbol></part-group><score-part id="P1"><part-name>Piano</part-name></score-part><score-part id="P2"><part-name>Piano</part-name></score-part><part-group number="1" type="stop"/></part-list><part id="P1"><measure number="1"><attributes><divisions>4</divisions><key><fifths>-4</fifths><mode>minor</mode></key><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>G</sign><line>2</line></clef></attributes><direction><sound tempo="80"/></direction><note><rest measure="yes"/><duration>8</duration></note></measure><measure number="2">${xmlNote("A", 4, 8)}</measure></part><part id="P2"><measure number="1"><attributes><divisions>4</divisions><key><fifths>-4</fifths><mode>minor</mode></key><time><beats>2</beats><beat-type>4</beat-type></time><clef><sign>F</sign><line>4</line></clef></attributes>${xmlNote("F", 3, 4)}${xmlNote("C", 4, 4)}</measure><measure number="2">${xmlNote("F", 3, 8)}</measure></part></score-partwise>`;
		const bracedBytes = enc(bracedPianoXml);
		const bracedMerged = await compileMusicXml(bracedBytes);
		expect(bracedMerged.trackIr.bars[0].notes.map((n) => n.hand)).toEqual([
			"lh",
			"lh",
		]);
		expect(
			bracedMerged.trackIr.bars[1].notes.map((n) => [n.midi, n.hand]),
		).toEqual([
			[53, "lh"],
			[69, "rh"],
		]);
		const bracedIsoIdx = await compileMusicXml(bracedBytes, { partIndex: 0 });
		expect(bracedIsoIdx.trackIr.bars[0].notes).toEqual([]);
		expect(bracedIsoIdx.trackIr.bars[1].notes.map((n) => n.midi)).toEqual([69]);
		const bracedIsoId = await compileMusicXml(bracedBytes, { partId: "P2" });
		expect(bracedIsoId.trackIr.bars[0].notes.map((n) => n.midi)).toEqual([
			53, 60,
		]);
		expect(
			bracedIsoId.trackIr.bars[0].notes.every((n) => n.hand === undefined),
		).toBe(true);

		// score-timewise + chromatic transposition + pickup measure
		const timewiseXml = `<?xml version="1.0" encoding="UTF-8"?><score-timewise version="3.1"><work><work-title>Timewise Pickup</work-title></work><part-list><score-part id="P1"><part-name>Violin</part-name></score-part></part-list><measure number="0" implicit="yes"><part id="P1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><transpose><chromatic>-2</chromatic></transpose></attributes><direction><sound tempo="120"/></direction>${xmlNote("B", 4, 4)}</part></measure></score-timewise>`;
		const tw = await compileMusicXml(enc(timewiseXml));
		expect(tw.trackIr.instrument).toBe("violin");
		expect(tw.songDoc.bars[0].barTicks).toBe(960);
		expect(tw.songDoc.bars[0].notes[0][2]).toBe(69);
	});

	test("XML parser and .mxl unpacker reject malformed roots, declarations, oversized trees, path escapes, and corrupt ZIP bounds", async () => {
		expect(() => parseXml("<score-partwise/><extra/>")).toThrow(/extra root/i);
		expect(() => parseXml("<!ENTITY x 'y'><score-partwise/>")).toThrow(
			/Unsupported XML declaration/i,
		);
		expect(() => parseXml(`<r>${"<a/>".repeat(250_005)}</r>`)).toThrow(
			/element limit/i,
		);

		for (const badPath of ["C:\\score.musicxml", "sub/../../escape.musicxml"]) {
			const badZip = await buildTestMxlArchive([
				{ name: badPath, content: "<score-partwise/>" },
			]);
			await expect(readMusicXmlTextFromBytes(badZip)).rejects.toThrow(
				/unsafe path/i,
			);
		}

		const validZip = await buildTestMxlArchive([
			{ name: "score.musicxml", content: "<score-partwise/>" },
		]);
		const trailingGarbage = new Uint8Array(validZip.length + 4);
		trailingGarbage.set(validZip, 0);
		await expect(readMusicXmlTextFromBytes(trailingGarbage)).rejects.toThrow(
			/End of Central Directory/i,
		);

		// Inflated EOCD central-directory size out of bounds
		const badCdSize = validZip.slice();
		new DataView(badCdSize.buffer).setUint32(badCdSize.length - 10, 9999, true);
		await expect(readMusicXmlTextFromBytes(badCdSize)).rejects.toThrow(
			/central directory out of bounds/i,
		);

		// Stored entry (method 0) with mismatched compressed vs uncompressed size
		const badStoredSize = validZip.slice();
		const cdOffset = new DataView(badStoredSize.buffer).getUint32(
			badStoredSize.length - 6,
			true,
		);
		new DataView(badStoredSize.buffer).setUint32(cdOffset + 24, 999, true);
		await expect(readMusicXmlTextFromBytes(badStoredSize)).rejects.toThrow(
			/size mismatch/i,
		);
	});

	test("linked notation+TAB emits Staff 2, inherits dynamics, preserves unisons, honors add9 and P.M. spans", async () => {
		const linkedTabXml = wrapScoreXml(
			`<measure number="1">
        <attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef><transpose number="1"><chromatic>0</chromatic><octave-change>-1</octave-change></transpose><staff-details number="2">${tuningXml(
					[
						["E", 2],
						["A", 2],
						["D", 3],
						["G", 3],
						["B", 3],
						["E", 4],
					],
				)}</staff-details></attributes>
        <harmony><root><root-step>E</root-step></root><kind>major</kind><degree><degree-value>9</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree></harmony>
        <forward><duration>8</duration></forward>
        <harmony><root><root-step>A</root-step></root><kind>minor</kind><degree><degree-value>9</degree-value><degree-alter>0</degree-alter><degree-type>add</degree-type></degree></harmony>
        <backup><duration>8</duration></backup>
        <direction><direction-type><dynamics><p/></dynamics></direction-type><staff>1</staff></direction>
        ${xmlNote("E", 5, 8, "<voice>1</voice><staff>1</staff>")}
        <note><chord/><pitch><step>E</step><octave>5</octave></pitch><duration>8</duration><voice>1</voice><staff>1</staff></note>
        <direction><direction-type><dynamics><f/></dynamics></direction-type><staff>1</staff></direction>
        ${xmlNote("B", 4, 8, "<voice>1</voice><staff>1</staff>")}
        <backup><duration>16</duration></backup>
        ${xmlNote("A", 3, 16, "<voice>2</voice><staff>1</staff>")}
        <backup><duration>16</duration></backup>
        ${tabNote("E", 4, 8, 2, 5, "<voice>5</voice><staff>2</staff>")}
        <note><chord/><pitch><step>E</step><octave>4</octave></pitch><duration>8</duration><voice>5</voice><staff>2</staff><notations><technical><string>1</string><fret>0</fret></technical></notations></note>
        ${tabNote("B", 3, 8, 2, 0, "<voice>5</voice><staff>2</staff>")}
        <backup><duration>16</duration></backup>
        ${tabNote("A", 2, 16, 5, 0, "<voice>6</voice><staff>2</staff>")}
      </measure>`,
			{ title: "Linked TAB Study", partName: "Acoustic Guitar" },
		);

		const bytes = enc(linkedTabXml);
		expect((await inspectMusicXml(bytes)).parts[0].noteCount).toBe(4);
		const { trackIr, songDoc } = await compileMusicXml(bytes);
		expect(trackIr.bars[0].notes).toHaveLength(4);
		expect(trackIr.bars[0].harmonies?.map((h) => h.chordSymbol)).toEqual([
			"Eadd9",
			"Am(add9)",
		]);
		const atBeat1 = trackIr.bars[0].notes.filter((n) => n.offsetTicks === 0);
		const atBeat3 = trackIr.bars[0].notes.filter((n) => n.offsetTicks === 1920);
		expect(atBeat1.every((n) => Math.abs(n.velocity - 0.48) < 0.01)).toBe(true);
		expect(atBeat3[0].velocity).toBeCloseTo(0.86, 2);

		const hydrated = hydrateSong(songDoc);
		expect(hydrated.steps[0].chordSymbol).toBe("Eadd9");
		expect(hydrated.steps[0].subBarChords?.[1].chordSymbol).toBe("Am(add9)");
		expect(hydrated.steps[0].events[0].guitarStops).toEqual([
			{ stringIndex: 1, fret: 0 },
			{ stringIndex: 4, fret: 5 },
			{ stringIndex: 5, fret: 0 },
		]);

		// P.M. without release applies per-onset only; P.M. + open toggles spans
		const perOnset = await compileMusicXml(
			enc(
				wrapScoreXml(
					`<measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>TAB</sign><line>5</line></clef></attributes>${xmlNote("A", 3, 4, "<voice>1</voice><staff>1</staff>")}<direction><direction-type><words>P.M.</words></direction-type></direction>${xmlNote("C", 4, 4, "<voice>1</voice><staff>1</staff>")}${xmlNote("E", 4, 8, "<voice>1</voice><staff>1</staff>")}<backup><duration>16</duration></backup>${tabNote("A", 2, 4, 5, 0, "<voice>5</voice><staff>2</staff>")}${tabNote("C", 3, 4, 5, 3, "<voice>5</voice><staff>2</staff>")}${tabNote("E", 3, 8, 4, 2, "<voice>5</voice><staff>2</staff>")}</measure><measure number="2">${xmlNote("A", 3, 16, "<voice>1</voice><staff>1</staff>")}<backup><duration>16</duration></backup>${tabNote("A", 2, 16, 5, 0, "<voice>5</voice><staff>2</staff>")}</measure>`,
					{ partName: "Guitar" },
				),
			),
		);
		expect(perOnset.trackIr.bars[0].notes.map((n) => n.technique)).toEqual([
			undefined,
			"palmMute",
			undefined,
		]);
		expect(perOnset.trackIr.bars[1].notes[0].technique).toBeUndefined();

		const toggled = await compileMusicXml(
			enc(
				wrapScoreXml(
					`<measure number="1"><attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef></attributes><direction><direction-type><words>P.M.</words></direction-type></direction>${tabNote("E", 2, 4, 6, 0)}${tabNote("G", 2, 4, 6, 3)}<direction><direction-type><words>open</words></direction-type></direction>${tabNote("A", 2, 8, 5, 0)}</measure>`,
					{ partName: "Guitar" },
				),
			),
		);
		expect(toggled.trackIr.bars[0].notes.map((n) => n.technique)).toEqual([
			"palmMute",
			"palmMute",
			undefined,
		]);
	});

	test("resolves relative keys, TAB <fifths>0</fifths> placeholders, key overrides, and sanitizes metadata", async () => {
		const chopinRes = await compileMusicXml(
			enc(
				wrapScoreXml(
					`<measure number="1"><attributes><divisions>4</divisions><key><fifths>-3</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><staves>2</staves><clef number="1"><sign>G</sign><line>2</line></clef><clef number="2"><sign>F</sign><line>4</line></clef></attributes><harmony><root><root-step>C</root-step></root><kind>minor</kind></harmony>${xmlNote("C", 5, 8, "<staff>1</staff>")}${xmlNote("G", 4, 8, "<staff>1</staff>")}<backup><duration>16</duration></backup>${xmlNote("C", 3, 16, "<staff>2</staff>")}</measure><measure number="2"><harmony><root><root-step>G</root-step></root><kind>dominant</kind></harmony><forward><duration>8</duration></forward><harmony><root><root-step>C</root-step></root><kind>minor</kind></harmony><backup><duration>8</duration></backup>${xmlNote("B", 4, 8, "<staff>1</staff>")}${xmlNote("C", 5, 8, "<staff>1</staff>")}<backup><duration>16</duration></backup>${xmlNote("G", 2, 8, "<staff>2</staff>")}${xmlNote("C", 3, 8, "<staff>2</staff>")}</measure>`,
					{
						title: "Prelude Op. 28 No. 20",
						movement: "chopin_prelude_op28_no20_c_minor.mxl",
						composer: "Music21",
						partName: "Piano",
					},
				),
			),
		);
		expect(chopinRes.songDoc.keyLabel).toBe("C Minor");
		expect(chopinRes.songDoc.composerOrSource).toBe("MusicXML Score");
		expect(chopinRes.trackIr.subtitle).toBeUndefined();
		expect(chopinRes.songDoc.subtitle).toBe("C Minor (4/4) · piano MusicXML");

		const tabBytes = enc(
			wrapScoreXml(
				`<measure number="1"><attributes><divisions>4</divisions><key><fifths>0</fifths></key><time><beats>4</beats><beat-type>4</beat-type></time><clef><sign>TAB</sign><line>5</line></clef></attributes><harmony><root><root-step>A</root-step></root><kind>minor</kind></harmony>${tabNote("A", 2, 8, 5, 0)}${tabNote("E", 4, 8, 1, 0)}</measure><measure number="2"><attributes><key><fifths>3</fifths></key></attributes><harmony><root><root-step>E</root-step></root><kind>dominant</kind></harmony>${tabNote("E", 2, 8, 6, 0)}<note><pitch><step>G</step><alter>1</alter><octave>3</octave></pitch><duration>8</duration><notations><technical><string>3</string><fret>1</fret></technical></notations></note></measure><measure number="3"><harmony><root><root-step>A</root-step></root><kind>minor</kind></harmony>${tabNote("A", 2, 16, 5, 0)}</measure>`,
				{ partName: "Guitar" },
			),
		);
		expect((await compileMusicXml(tabBytes)).songDoc.keyLabel).toBe("A Minor");
		expect(
			(await compileMusicXml(tabBytes, { key: "F# Minor" })).songDoc.keyLabel,
		).toBe("F♯ Minor");
	});

	test("mirrors *.musicxml, prunes safely, validates cache & overrides, and sorts catalog ascending by bars", async () => {
		const tmpRoot = await mkdtemp(join(tmpdir(), "musicxml-sync-test-"));
		try {
			const sourceDir = join(tmpRoot, "source");
			const musicXmlDir = join(tmpRoot, "songs", "musicxml");
			const overridesPath = join(tmpRoot, "songs", "overrides.json");
			const generatedDir = join(tmpRoot, "generated");
			const catalogPath = join(tmpRoot, "songCatalog.generated.ts");
			await mkdir(sourceDir, { recursive: true });
			await mkdir(musicXmlDir, { recursive: true });

			const makeScore = (title: string, step: string, bars = 1) =>
				wrapScoreXml(
					Array.from({ length: bars }, (_, idx) => {
						const attrs =
							idx === 0
								? `<attributes><divisions>4</divisions><time><beats>4</beats><beat-type>4</beat-type></time></attributes>`
								: "";
						return `<measure number="${idx + 1}">${attrs}${xmlNote(step, 4, 16)}</measure>`;
					}).join(""),
					{ title, partName: "Piano" },
				);

			await writeFile(
				join(sourceDir, "alpha_piece.musicxml"),
				makeScore("Short Classical", "C", 2),
			);
			await writeFile(
				join(sourceDir, "beta_piece.musicxml"),
				makeScore("Long Modern", "D", 6),
			);
			await writeFile(join(sourceDir, "raw_ignore.mxl"), "zip");
			await writeFile(join(sourceDir, "raw_ignore.gp5"), "gp5");
			await writeFile(
				join(musicXmlDir, "manual_score.musicxml"),
				makeScore("Long Classical", "E", 4),
			);
			await writeFile(
				overridesPath,
				JSON.stringify({
					alpha_piece: { title: "Curated Alpha", category: "classical" },
					beta_piece: { title: "Curated Beta", category: "modern" },
					manual_score: { category: "classical" },
				}),
			);
			await writeFile(
				join(musicXmlDir, "beta_piece.meta.json"),
				JSON.stringify({ title: "Sidecar Beta" }),
			);

			const loadedOverrides = await loadCuratedOverrides(overridesPath);
			expect(
				(
					await resolveImportOptions(
						join(musicXmlDir, "beta_piece.musicxml"),
						loadedOverrides,
						{ title: "CLI Beta" },
					)
				).title,
			).toBe("CLI Beta");

			const syncOpts = {
				sourceDir,
				musicXmlDir,
				overridesPath,
				generatedSongsDir: generatedDir,
				generatedCatalogPath: catalogPath,
			};
			const sync1 = await syncFromMusicXmlFolder(syncOpts);
			expect(sync1.mirror).toEqual({
				skipped: false,
				copied: 2,
				unchanged: 0,
				pruned: 0,
			});
			expect(sync1.compiledCount).toBe(3);

			const mirroredEntries = await readdir(musicXmlDir);
			expect(mirroredEntries).toContain("alpha_piece.musicxml");
			expect(mirroredEntries).toContain("manual_score.musicxml");
			expect(mirroredEntries).not.toContain("raw_ignore.mxl");
			expect(mirroredEntries).not.toContain("raw_ignore.gp5");

			const generatedCatalogText = await Bun.file(catalogPath).text();
			expect(
				[...generatedCatalogText.matchAll(/id:\s*"([^"]+)"/g)].map((m) => m[1]),
			).toEqual([
				"curated-alpha-piano",
				"long-classical-piano",
				"sidecar-beta-piano",
			]);

			// No-op rerun hits cache completely
			const sync2 = await syncFromMusicXmlFolder(syncOpts);
			expect(sync2).toMatchObject({
				compiledCount: 0,
				cachedCount: 3,
				catalogUpdated: false,
			});

			// Poisoned cache entry with unsafe moduleFile is rejected and recompiled safely
			const cachePath = join(generatedDir, ".ingest-cache.json");
			const cacheJson = JSON.parse(await Bun.file(cachePath).text());
			cacheJson.entries["alpha_piece.musicxml"].moduleFile = "../evil.ts";
			await writeFile(cachePath, JSON.stringify(cacheJson));
			const syncPoison = await syncFromMusicXmlFolder(syncOpts);
			expect(syncPoison.compiledCount).toBe(1);
			expect(syncPoison.cachedCount).toBe(2);

			// Delete source file -> pruned from musicXmlDir, manual file preserved
			await rm(join(sourceDir, "beta_piece.musicxml"));
			const sync3 = await syncFromMusicXmlFolder(syncOpts);
			expect(sync3.mirror.pruned).toBe(1);
			expect(sync3.removedCount).toBe(1);
			expect(await readdir(musicXmlDir)).toContain("manual_score.musicxml");
			expect(await readdir(musicXmlDir)).not.toContain("beta_piece.musicxml");

			// Missing sourceDir skips mirroring without pruning
			expect(
				(await mirrorSourceMusicXml(join(tmpRoot, "missing"), musicXmlDir))
					.skipped,
			).toBe(true);

			// Override schema validation
			for (const [name, payload, errRe] of [
				[
					"bad-cat.json",
					{ bad: { category: "baroque" } },
					/Invalid --category/,
				],
				[
					"bad-bar.json",
					{ bad: { barNotes: { notANum: {} } } },
					/Invalid bar number/,
				],
				[
					"bad-q.json",
					{ bad: { quantizeSubdivision: -4 } },
					/Invalid quantizeSubdivision/,
				],
			] as const) {
				const p = join(tmpRoot, "songs", name);
				await writeFile(p, JSON.stringify(payload));
				await expect(loadCuratedOverrides(p)).rejects.toThrow(errRe);
			}
		} finally {
			await rm(tmpRoot, { recursive: true, force: true });
		}
	});

	test("synced catalog orders classical before modern ascending by bar count and preserves harmonies", async () => {
		expect(SONG_CATALOG.length).toBeGreaterThan(0);
		for (const inst of ["piano", "guitar", "violin", "cello"] as const) {
			const entries = getCatalogEntriesForInstrument(inst);
			expect(entries.length).toBeGreaterThan(0);
			expect(entries).toEqual([...entries].sort(compareSongCatalogOrder));
		}
		expect(SONG_CATALOG).toEqual(
			[...SONG_CATALOG].sort(compareSongCatalogOrder),
		);

		expect((await loadSongById("lagrima-guitar")).steps[0].chordSymbol).toBe(
			"Eadd9",
		);

		const classicalGas = await loadSongById("classical-gas-guitar");
		const cgNotes = classicalGas.steps.flatMap((s) =>
			s.events.flatMap((ev) => ev.notes ?? []),
		);
		const cgPalmMuted = cgNotes.filter((n) => n.technique === "palmMute");
		expect(cgPalmMuted.length).toBeGreaterThan(0);
		expect(cgPalmMuted.length).toBeLessThan(cgNotes.length * 0.15);
		expect(
			classicalGas.steps.some(
				(s) =>
					s.chordSymbol.includes("add9") ||
					s.subBarChords?.some((sc) => sc.chordSymbol.includes("add9")),
			),
		).toBe(true);

		const windyAndWarm = await loadSongById("windy-and-warm-guitar");
		const unisonEvents = windyAndWarm.steps.flatMap((s) =>
			s.events.filter(
				(ev) =>
					(ev.guitarStops?.length ?? 0) >= 2 &&
					new Set(ev.midi).size < ev.midi.length,
			),
		);
		expect(unisonEvents.length).toBeGreaterThanOrEqual(4);
	});
});
