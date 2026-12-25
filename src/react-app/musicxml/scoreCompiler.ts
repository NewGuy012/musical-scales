import type {
	BarTheoryOverride,
	InstrumentTab,
	SongBar,
	SongChordPaletteEntry,
	SongDocument,
	SongHand,
	SongNoteTechnique,
	SongNoteTuple,
	SongStopTuple,
	SongStudyGuide,
} from "../songs/songRuntime";
import type { BowedFinger } from "../theory/celloFingerboard";
import { analyzeKey } from "../theory/circleOfFifths";
import { type SolverOnsetGroup, solveInstrumentStops } from "./ergonomicSolver";
import {
	type InferredHarmony,
	detectKeyFromEvents,
	inferHarmonyForWindow,
	resolveExplicitChordSymbol,
} from "./harmonicAnalyzer";

const MAX_LINEARIZED_BARS = 4096;

interface ScoreTempoEvent {
	atTick: number;
	bpm: number;
}

export interface ScoreBarTempoChange {
	offsetTicks: number;
	bpm: number;
}

export interface ScoreHarmonyMark {
	offsetTicks: number;
	chordSymbol: string;
}

export interface ScoreNoteIR {
	midi: number;
	offsetTicks: number;
	durationTicks: number;
	velocity: number;
	stringIndex?: number;
	fret?: number;
	finger?: BowedFinger;
	technique?: SongNoteTechnique;
	slideFromMidi?: number;
	hand?: SongHand;
}

export interface ScoreBarIR {
	barNumber: number;
	cue?: string;
	sectionMarker?: string;
	timeSignature?: { numerator: number; denominator: number };
	durationTicks?: number;
	repeatStart?: boolean;
	repeatEndCount?: number;
	endingNumbers?: number[];
	notes: ScoreNoteIR[];
	harmonies?: ScoreHarmonyMark[];
	tempoChanges?: ScoreBarTempoChange[];
}

export interface ScoreTrackIR {
	id: string;
	title: string;
	composerOrSource: string;
	subtitle?: string;
	instrument: InstrumentTab;
	tuningMidi?: number[];
	capo?: number;
	ticksPerQuarter: number;
	tempoEvents: ScoreTempoEvent[];
	keySignature?: {
		keySlot: number;
		keyMode: "major" | "minor";
		keyLabel: string;
	};
	bars: ScoreBarIR[];
}

export type BarHarmonyOverride =
	| string
	| Array<[offsetQuarters: number, chordSymbol: string]>;

export interface CompileScoreOptions {
	id?: string;
	idPrefix?: string;
	title?: string;
	composerOrSource?: string;
	subtitle?: string;
	bpm?: number;
	splitHalfBarHarmony?: boolean;
	theorySummary?: string;
	studyGuide?: SongStudyGuide;
	barNotes?: Record<string, BarTheoryOverride>;
	barHarmonies?: Record<string, BarHarmonyOverride>;
}

/** Unrolls repeat signs and 1st/2nd endings (voltas) into playback order. */
export function linearizeRepeatedBars(
	bars: readonly ScoreBarIR[],
): ScoreBarIR[] {
	if (bars.length === 0) return [];
	const out: ScoreBarIR[] = [];
	let repeatAnchorIdx = 0;
	const repeatCounters = new Map<number, number>();
	let currentPass = 1;
	let inVoltaEnding = false;
	let i = 0;
	let guard = 0;
	const maxSteps = Math.min(MAX_LINEARIZED_BARS * 2, bars.length * 6);

	while (
		i < bars.length &&
		guard < maxSteps &&
		out.length < MAX_LINEARIZED_BARS
	) {
		guard++;
		const bar = bars[i];
		if (bar.repeatStart && i !== repeatAnchorIdx) {
			repeatAnchorIdx = i;
			currentPass = 1;
			inVoltaEnding = false;
		}
		const hasEnding = Boolean(
			bar.endingNumbers && bar.endingNumbers.length > 0,
		);
		if (hasEnding) {
			if (!bar.endingNumbers!.includes(currentPass)) {
				i++;
				continue;
			}
			inVoltaEnding = true;
		} else if (inVoltaEnding) {
			currentPass = 1;
			inVoltaEnding = false;
		}
		out.push(bar);

		if (bar.repeatEndCount && bar.repeatEndCount > 1) {
			const done = (repeatCounters.get(i) ?? 0) + 1;
			repeatCounters.set(i, done);
			if (done < bar.repeatEndCount) {
				currentPass = done + 1;
				inVoltaEnding = false;
				i = repeatAnchorIdx;
				continue;
			}
			currentPass = 1;
			inVoltaEnding = false;
		}
		i++;
	}
	return out;
}

function defaultBarTicks(
	ticksPerQuarter: number,
	ts: { numerator: number; denominator: number },
): number {
	return Math.round((ticksPerQuarter * 4 * ts.numerator) / ts.denominator);
}

function inferSectionGuide(
	bars: readonly {
		barNumber: number;
		sectionMarker?: string;
		harmony: InferredHarmony;
	}[],
	title: string,
	keyLabel: string,
	instrument: InstrumentTab,
): SongStudyGuide {
	const sections: SongStudyGuide["sections"] = [];
	const hasExplicitMarkers = bars.some(
		(b, idx) => idx > 0 && Boolean(b.sectionMarker),
	);

	const flushSection = (
		secIdx: number,
		secTitle: string,
		secStart: number,
		endIdx: number,
	) => {
		const slice = bars.slice(secStart, endIdx + 1);
		const progs: string[] = [];
		const romans: string[] = [];
		for (const b of slice) {
			if (progs[progs.length - 1] !== b.harmony.chordSymbol) {
				progs.push(b.harmony.chordSymbol);
				romans.push(b.harmony.roman);
			}
		}
		const hasSecondary = romans.some((r) => r.includes("/"));
		const secRole = hasSecondary
			? "introduces secondary dominant pull around the Circle of Fifths"
			: `weaves through ${progs.slice(0, 4).join(" → ")} in ${keyLabel}`;
		sections.push({
			id: `imp-sec-${secIdx}`,
			title: secTitle,
			barRange:
				secStart === endIdx
					? `Bar ${secStart + 1}`
					: `Bars ${secStart + 1}–${endIdx + 1}`,
			startStepIndex: secStart,
			endStepIndex: endIdx,
			progressionTag: progs.slice(0, 6).join(" – "),
			insight: `Measures ${secStart + 1}–${endIdx + 1} (${romans.slice(0, 5).join(" – ")}) ${secRole}.`,
		});
	};

	if (hasExplicitMarkers) {
		let secStart = 0;
		let secTitle = bars[0]?.sectionMarker || "1. Opening";
		let secIdx = 1;
		for (let i = 1; i < bars.length; i++) {
			const marker = bars[i].sectionMarker;
			if (marker && marker !== secTitle) {
				flushSection(secIdx, secTitle, secStart, i - 1);
				secIdx++;
				secStart = i;
				secTitle = `${secIdx}. ${marker}`;
			}
		}
		if (bars.length > 0) {
			flushSection(secIdx, secTitle, secStart, bars.length - 1);
		}
	} else if (bars.length >= 16) {
		const targetSections = bars.length >= 48 ? 4 : bars.length >= 28 ? 3 : 2;
		const idealLen = Math.ceil(bars.length / targetSections);
		const names = [
			"1. Opening Theme",
			"2. Development",
			"3. Bridge / Contrast",
			"4. Recap & Finale",
		];
		let secStart = 0;
		let secIdx = 1;
		while (secStart < bars.length) {
			if (
				secIdx >= targetSections ||
				bars.length - secStart <= Math.ceil(idealLen * 1.25)
			) {
				flushSection(
					secIdx,
					secIdx === targetSections
						? `${secIdx}. Closing Section`
						: (names[secIdx - 1] ?? `${secIdx}. Section`),
					secStart,
					bars.length - 1,
				);
				break;
			}
			const minEnd = Math.min(
				bars.length - 2,
				secStart + Math.max(4, idealLen - 2),
			);
			const maxEnd = Math.min(bars.length - 2, secStart + idealLen + 2);
			let splitIdx = Math.min(bars.length - 2, secStart + idealLen - 1);
			for (let k = minEnd; k <= maxEnd; k++) {
				const r = bars[k].harmony.roman;
				const nextR = bars[k + 1]?.harmony.roman;
				if (
					(r.startsWith("V") && nextR?.startsWith("I")) ||
					r === "I" ||
					r === "i"
				) {
					splitIdx = k;
					break;
				}
			}
			flushSection(
				secIdx,
				names[secIdx - 1] ?? `${secIdx}. Section`,
				secStart,
				splitIdx,
			);
			secStart = splitIdx + 1;
			secIdx++;
		}
	} else if (bars.length > 0) {
		flushSection(
			1,
			bars[0]?.sectionMarker || "1. Main Theme",
			0,
			bars.length - 1,
		);
	}

	const uniqueRomans = [...new Set(bars.map((b) => b.harmony.roman))];
	const secondaryList = uniqueRomans.filter((r) => r.includes("/")).slice(0, 3);
	const harmonyHook =
		secondaryList.length > 0
			? `Tracks ${keyLabel} harmony bar-by-bar, spotlighting applied tension (${secondaryList.join(", ")}) around the Circle of Fifths.`
			: `Follows ${keyLabel} chord functions (${uniqueRomans.slice(0, 5).join(" · ")}) bar-by-bar on the Circle of Fifths.`;

	return {
		vibeAndSound: `MusicXML ${instrument} arrangement of ${title} in ${keyLabel} with polyphonic timing, dynamics, and instrument fingerings.`,
		harmonyHook,
		practiceTips: [
			"Click any bar to open the Bar Theory Coach and see what the chord is doing, how it connects, and why the voice leading works.",
			instrument === "piano"
				? "Follow left-hand accompaniment shapes and right-hand voice leading across the keyboard."
				: "Watch the highlighted fretboard/fingerboard markers to keep left-hand position shifts economical.",
			"Use the Circle of Fifths wheel to spot secondary dominants, borrowed chords, and bass pedals.",
		],
		sections,
	};
}

interface PreparedOnsetBatch {
	barIdx: number;
	offsetTicks: number;
	notes: ScoreNoteIR[];
}

interface PreparedBarPlan {
	barStartTick: number;
	barDurationTicks: number;
	ts: { numerator: number; denominator: number };
	onsetBatches: PreparedOnsetBatch[];
	stopsPerBatch: ReturnType<typeof solveInstrumentStops>;
	primaryHarmony: InferredHarmony;
	harmonyMarks: Array<{ offsetTicks: number; harmony: InferredHarmony }>;
}

function registerChordInPalette(
	palette: Record<string, SongChordPaletteEntry>,
	harmony: InferredHarmony,
): string {
	const base = harmony.chordSymbol;
	const existing = Object.hasOwn(palette, base) ? palette[base] : undefined;
	if (
		existing &&
		existing.roman === harmony.roman &&
		existing.quality === harmony.quality &&
		existing.notes.join(",") === harmony.chordNotes.join(",")
	) {
		return base;
	}
	let key = base;
	if (existing) {
		key = `${base} (${harmony.roman})`;
	}
	if (!Object.hasOwn(palette, key)) {
		Object.defineProperty(palette, key, {
			value: {
				roman: harmony.roman,
				quality: harmony.quality,
				notes: harmony.chordNotes,
				degree: harmony.circleDegree,
				...(harmony.circleSlotIndex !== undefined
					? { slot: harmony.circleSlotIndex }
					: {}),
				...(harmony.guitarKind !== harmony.quality
					? { guitarKind: harmony.guitarKind }
					: {}),
			},
			enumerable: true,
			configurable: true,
			writable: true,
		});
	}
	return key;
}

function encodeNoteTuple(
	note: ScoreNoteIR,
	instrument: InstrumentTab,
	stop: ReturnType<typeof solveInstrumentStops>[number][number] | undefined,
): SongNoteTuple {
	const velPct = Math.max(5, Math.min(100, Math.round(note.velocity * 100)));
	let tupleStop: SongStopTuple | undefined;
	if (stop) {
		tupleStop =
			instrument === "guitar"
				? [stop.stringIndex, stop.fret]
				: [stop.stringIndex, stop.fret, stop.finger ?? 1];
	} else if (instrument === "piano" && note.hand) {
		tupleStop = note.hand;
	}

	const tech =
		note.technique && note.technique !== "normal" ? note.technique : undefined;
	const base = [
		note.offsetTicks,
		Math.max(1, note.durationTicks),
		note.midi,
		velPct,
	] as const;
	if (note.slideFromMidi !== undefined) {
		return [...base, tech ?? null, tupleStop ?? null, note.slideFromMidi];
	}
	if (tupleStop !== undefined) {
		return [...base, tech ?? null, tupleStop];
	}
	if (tech !== undefined) {
		return [...base, tech];
	}
	return [...base];
}

function dedupeBarsToForm(bars: readonly SongBar[]): {
	uniqueBars: SongBar[];
	form?: number[];
} {
	const uniqueBars: SongBar[] = [];
	const indexBySignature = new Map<string, number>();
	const form: number[] = [];

	for (const bar of bars) {
		const sig = JSON.stringify(bar);
		let idx = indexBySignature.get(sig);
		if (idx === undefined) {
			idx = uniqueBars.length;
			indexBySignature.set(sig, idx);
			uniqueBars.push(bar);
		}
		form.push(idx);
	}

	return uniqueBars.length < bars.length
		? { uniqueBars, form }
		: { uniqueBars };
}

/** Compiles `ScoreTrackIR` into a normalized tick-based `SongDocument`. */
export function compileScoreTrackToSongDocument(
	track: ScoreTrackIR,
	options: CompileScoreOptions = {},
): SongDocument {
	const linearBars = linearizeRepeatedBars(track.bars);
	const tpq = Math.max(1, track.ticksPerQuarter);

	let activeTs = linearBars[0]?.timeSignature ?? {
		numerator: 4,
		denominator: 4,
	};
	const firstTs = `${activeTs.numerator}/${activeTs.denominator}`;

	const allNotes = linearBars.flatMap((bar) => bar.notes);
	const allHarmonies = linearBars.flatMap((bar) => bar.harmonies ?? []);
	const keyInfo =
		track.keySignature ??
		detectKeyFromEvents(allNotes, false, {
			harmonies: allHarmonies,
		});
	const keyAnalysis = analyzeKey(keyInfo.keySlot, keyInfo.keyMode);

	const barMetaList: {
		barStartTick: number;
		barDurationTicks: number;
		ts: { numerator: number; denominator: number };
		onsetBatches: PreparedOnsetBatch[];
	}[] = [];
	const allOnsetGroups: SolverOnsetGroup[] = [];
	const barTempoEvents: ScoreTempoEvent[] = [];
	let curBarTick = 0;

	linearBars.forEach((bar, barIdx) => {
		if (bar.timeSignature) activeTs = bar.timeSignature;
		const barDurTicks = bar.durationTicks ?? defaultBarTicks(tpq, activeTs);
		for (const tc of bar.tempoChanges ?? []) {
			if (Number.isFinite(tc.bpm) && tc.bpm > 0) {
				barTempoEvents.push({
					atTick: curBarTick + Math.max(0, tc.offsetTicks),
					bpm: tc.bpm,
				});
			}
		}

		const sortedNotes = [...bar.notes].sort(
			(a, b) => a.offsetTicks - b.offsetTicks || a.midi - b.midi,
		);
		const batches: PreparedOnsetBatch[] = [];
		for (const note of sortedNotes) {
			const prevBatch = batches[batches.length - 1];
			if (
				prevBatch &&
				Math.abs(prevBatch.offsetTicks - note.offsetTicks) <= 2
			) {
				prevBatch.notes.push(note);
			} else {
				batches.push({
					barIdx,
					offsetTicks: note.offsetTicks,
					notes: [note],
				});
			}
		}
		for (const batch of batches) {
			allOnsetGroups.push({
				notes: batch.notes.map((n) => ({
					midi: n.midi,
					stringIndex: n.stringIndex,
					fret: n.fret,
					finger: n.finger,
				})),
			});
		}
		barMetaList.push({
			barStartTick: curBarTick,
			barDurationTicks: barDurTicks,
			ts: activeTs,
			onsetBatches: batches,
		});
		curBarTick += barDurTicks;
	});

	const mergedTempos = [...track.tempoEvents, ...barTempoEvents].filter(
		(t) => Number.isFinite(t.bpm) && t.bpm > 0,
	);
	const tempoByTick = new Map<number, number>();
	for (const ev of mergedTempos) {
		tempoByTick.set(Math.max(0, Math.round(ev.atTick)), ev.bpm);
	}
	const sortedTempos = Array.from(tempoByTick.entries()).sort(
		(a, b) => a[0] - b[0],
	);
	const overrideBpm =
		options.bpm !== undefined && Number.isFinite(options.bpm) && options.bpm > 0
			? Math.round(options.bpm)
			: undefined;
	const initialBpm = overrideBpm ?? Math.round(sortedTempos[0]?.[1] ?? 120);
	const tempoMap: Array<[number, number]> = overrideBpm
		? [[0, overrideBpm]]
		: sortedTempos.length === 0
			? [[0, 120]]
			: sortedTempos[0][0] > 0
				? [[0, initialBpm], ...sortedTempos]
				: sortedTempos;

	const solvedStops = solveInstrumentStops(
		allOnsetGroups,
		track.instrument,
		track.tuningMidi,
		track.capo ?? 0,
	);
	let globalBatchCursor = 0;

	const guideInput: Array<{
		barNumber: number;
		sectionMarker?: string;
		harmony: InferredHarmony;
	}> = [];
	const preparedBars: PreparedBarPlan[] = linearBars.map((bar, idx) => {
		const meta = barMetaList[idx];
		const stopsPerBatch = meta.onsetBatches.map(
			() => solvedStops[globalBatchCursor++] ?? [],
		);

		const barKey = String(idx + 1);
		const barHarmonyOverride =
			options.barHarmonies && Object.hasOwn(options.barHarmonies, barKey)
				? options.barHarmonies[barKey]
				: undefined;
		const explicitMarks = barHarmonyOverride
			? typeof barHarmonyOverride === "string"
				? [{ offsetTicks: 0, chordSymbol: barHarmonyOverride }]
				: barHarmonyOverride.map(([offsetQ, chordSymbol]) => ({
						offsetTicks: Math.max(0, Math.round(offsetQ * tpq)),
						chordSymbol,
					}))
			: (bar.harmonies ?? []);
		let primaryHarmony =
			(explicitMarks.length > 0
				? resolveExplicitChordSymbol(
						explicitMarks[0].chordSymbol,
						keyInfo.keySlot,
						keyInfo.keyMode,
						keyAnalysis,
					)
				: null) ??
			inferHarmonyForWindow(
				bar.notes,
				keyInfo.keySlot,
				keyInfo.keyMode,
				0,
				tpq,
				keyAnalysis,
			);

		let harmonyMarks: Array<{
			offsetTicks: number;
			harmony: InferredHarmony;
		}> = [{ offsetTicks: 0, harmony: primaryHarmony }];

		if (explicitMarks.length > 1) {
			harmonyMarks = explicitMarks.map((mark) => ({
				offsetTicks: Math.max(0, mark.offsetTicks),
				harmony:
					resolveExplicitChordSymbol(
						mark.chordSymbol,
						keyInfo.keySlot,
						keyInfo.keyMode,
						keyAnalysis,
					) ?? primaryHarmony,
			}));
		} else if (
			options.splitHalfBarHarmony &&
			meta.barDurationTicks >= tpq * 2 &&
			bar.notes.length >= 4
		) {
			const halfOffset = Math.round(meta.barDurationTicks / 2);
			const firstHalf = bar.notes.filter((n) => n.offsetTicks < halfOffset);
			const secondHalf = bar.notes.filter((n) => n.offsetTicks >= halfOffset);
			if (firstHalf.length > 0 && secondHalf.length > 0) {
				const h1 = inferHarmonyForWindow(
					firstHalf,
					keyInfo.keySlot,
					keyInfo.keyMode,
					0,
					tpq,
					keyAnalysis,
				);
				const h2 = inferHarmonyForWindow(
					secondHalf,
					keyInfo.keySlot,
					keyInfo.keyMode,
					halfOffset,
					tpq,
					keyAnalysis,
				);
				if (h1.chordSymbol !== h2.chordSymbol) {
					primaryHarmony = h1;
					harmonyMarks = [
						{ offsetTicks: 0, harmony: h1 },
						{ offsetTicks: halfOffset, harmony: h2 },
					];
				}
			}
		}

		guideInput.push({
			barNumber: idx + 1,
			sectionMarker: bar.sectionMarker,
			harmony: primaryHarmony,
		});

		return {
			barStartTick: meta.barStartTick,
			barDurationTicks: meta.barDurationTicks,
			ts: meta.ts,
			onsetBatches: meta.onsetBatches,
			stopsPerBatch,
			primaryHarmony,
			harmonyMarks,
		};
	});

	const title = options.title ?? track.title;
	const id = options.id ?? track.id;
	const idPrefix =
		options.idPrefix ??
		(id
			.replace(/[^a-zA-Z0-9]/g, "")
			.slice(0, 6)
			.toLowerCase() ||
			"song");
	const chords: Record<string, SongChordPaletteEntry> = {};

	const rawBars: SongBar[] = linearBars.map((bar, idx) => {
		const meta = preparedBars[idx];
		const harmony: Array<[number, string]> = meta.harmonyMarks.map((mark) => [
			mark.offsetTicks,
			registerChordInPalette(chords, mark.harmony),
		]);
		const notes: SongNoteTuple[] = [];
		meta.onsetBatches.forEach((batch, bIdx) => {
			const stops = meta.stopsPerBatch[bIdx] ?? [];
			batch.notes.forEach((n, nIdx) => {
				notes.push(encodeNoteTuple(n, track.instrument, stops[nIdx]));
			});
		});

		const barTs = `${meta.ts.numerator}/${meta.ts.denominator}`;
		const expectedTicks = defaultBarTicks(tpq, meta.ts);
		const customCue = bar.cue;

		return {
			...(barTs !== firstTs ? { ts: barTs } : {}),
			...(meta.barDurationTicks !== expectedTicks
				? { barTicks: meta.barDurationTicks }
				: {}),
			harmony,
			...(customCue ? { cue: customCue } : {}),
			notes,
		};
	});

	const { uniqueBars, form } = dedupeBarsToForm(rawBars);

	return {
		version: 2,
		id,
		idPrefix,
		title,
		composerOrSource: options.composerOrSource ?? track.composerOrSource,
		subtitle:
			options.subtitle ??
			track.subtitle ??
			`${keyInfo.keyLabel} (${firstTs}) · ${track.instrument} MusicXML`,
		instruments: [track.instrument],
		tpq,
		keySlot: keyInfo.keySlot,
		keyMode: keyInfo.keyMode,
		keyLabel: keyInfo.keyLabel,
		timeSignature: firstTs,
		tempoMap,
		...(track.tuningMidi ? { tuning: track.tuningMidi } : {}),
		...(track.capo ? { capo: track.capo } : {}),
		theorySummary:
			options.theorySummary ??
			`Ingested from MusicXML in ${keyInfo.keyLabel} (${firstTs}, ${initialBpm} BPM) with polyphonic timing, dynamics, and ergonomic ${track.instrument} fingerings.`,
		studyGuide:
			options.studyGuide ??
			inferSectionGuide(guideInput, title, keyInfo.keyLabel, track.instrument),
		...(options.barNotes && Object.keys(options.barNotes).length > 0
			? { barNotes: options.barNotes }
			: {}),
		chords,
		...(form ? { form } : {}),
		bars: uniqueBars,
	};
}

export function formatSongDocumentModule(
	doc: SongDocument,
	exportName = "SONG_DOC",
	runtimeImportPath = "../songRuntime",
): string {
	if (!/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(exportName)) {
		throw new Error(`Invalid TypeScript export identifier "${exportName}".`);
	}
	return `import type { SongDocument } from ${JSON.stringify(runtimeImportPath)};\n\nexport const ${exportName}: SongDocument = ${JSON.stringify(doc, null, "\t")};\n`;
}
