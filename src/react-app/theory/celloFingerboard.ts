import { mod12, noteToPitchClass } from "./circleOfFifths";
import {
	GuitarChordKind,
	createPitchClassNameResolver,
	getIntervalLabel,
} from "./guitarFretboard";

export type BowedInstrument = "cello" | "violin";
export type BowedFinger = 0 | 1 | 2 | 3 | 4 | "T";
type BowedSemitoneTuple = [number, number, number, number];

interface BowedStringInfo {
	stringNumber: 4 | 3 | 2 | 1; // 4 = lowest string, 1 = highest string
	label: string;
	openMidi: number;
	openPc: number;
}

interface BowedVoicingNote {
	stringIndex: number; // 0 (lowest string) .. 3 (highest string)
	semitone: number; // -1 = unplayed, 0 = open, 1..14 = fingered
	finger: BowedFinger | null; // 0 = open, 1..4 / "T" = left-hand finger, null = unplayed
	midi: number | null;
	pc: number | null;
	intervalLabel: string;
	noteName: string | null;
}

export interface BowedVoicing {
	id: string;
	name: string;
	positionLabel: string;
	handBaseSemitone: number;
	frameSpanSemitones: number;
	semitones: BowedSemitoneTuple;
	notes: BowedVoicingNote[];
	soundingMidi: number[];
}

export const MAX_BOWED_SEMITONE = 14;
export const MAX_SONG_BOWED_SEMITONE = 24;

// Perfect-fifths tunings: Cello C2-G2-D3-A3, Violin G3-D4-A4-E5
export const CELLO_TUNING: BowedStringInfo[] = [
	{ stringNumber: 4, label: "C", openMidi: 36, openPc: 0 },
	{ stringNumber: 3, label: "G", openMidi: 43, openPc: 7 },
	{ stringNumber: 2, label: "D", openMidi: 50, openPc: 2 },
	{ stringNumber: 1, label: "A", openMidi: 57, openPc: 9 },
];

export const VIOLIN_TUNING: BowedStringInfo[] = [
	{ stringNumber: 4, label: "G", openMidi: 55, openPc: 7 },
	{ stringNumber: 3, label: "D", openMidi: 62, openPc: 2 },
	{ stringNumber: 2, label: "A", openMidi: 69, openPc: 9 },
	{ stringNumber: 1, label: "E", openMidi: 76, openPc: 4 },
];

export const BOWED_TUNINGS: Record<
	BowedInstrument,
	readonly BowedStringInfo[]
> = {
	cello: CELLO_TUNING,
	violin: VIOLIN_TUNING,
};

/** Max left-hand finger frame span: Cello closed minor 3rd (3st), Violin perfect 4th (5st). */
export function getBowedFrameSpan(instrument: BowedInstrument): number {
	return instrument === "violin" ? 5 : 3;
}

function getPositionLabel(
	instrument: BowedInstrument,
	minNonZero: number,
	hasOpen: boolean,
): string {
	if (minNonZero === 0) return "Open";
	const prefix = hasOpen ? "Open + " : "";
	if (minNonZero === 1) return `${prefix}Half Pos`;
	if (minNonZero === 2) return `${prefix}1st Pos`;
	if (minNonZero <= 4) return `${prefix}2nd Pos`;
	if (minNonZero <= 6) return `${prefix}3rd Pos`;
	if (minNonZero === 7) return `${prefix}4th Pos`;
	if (instrument === "cello" && minNonZero >= 12) return `${prefix}Thumb Pos`;
	return `${prefix}Upper Pos`;
}

/** Assigns physically valid bowed-string fingers (adjacent barres only, no collisions, Cello "T" >= 12). */
function assignBowedFingers(
	instrument: BowedInstrument,
	semitones: BowedSemitoneTuple,
	minNonZero: number,
): (BowedFinger | null)[] | null {
	const pool: readonly BowedFinger[] =
		instrument === "cello" && minNonZero >= 12 ? ["T", 1, 2, 3] : [1, 2, 3, 4];
	const stops = semitones
		.map((semitone, stringIndex) => ({ stringIndex, semitone }))
		.filter((s) => s.semitone > 0);
	if (stops.length === 0) {
		return semitones.map((s) => (s === 0 ? 0 : null));
	}

	const preferredSlot = (semi: number): number => {
		const offset = semi - minNonZero;
		if (instrument === "cello") return Math.min(3, Math.max(0, offset));
		if (offset <= 0) return 0;
		if (offset <= 2) return 1;
		if (offset <= 4) return 2;
		return 3;
	};

	const result: (BowedFinger | null)[] = semitones.map((s) =>
		s === 0 ? 0 : null,
	);
	const initialSlots = new Map<number, number>();
	let initialValid = true;
	const semiBySlot = new Map<number, number>();
	const strsBySlot = new Map<number, number[]>();

	for (const st of stops) {
		const slot = preferredSlot(st.semitone);
		initialSlots.set(st.stringIndex, slot);
		const prevSemi = semiBySlot.get(slot);
		if (prevSemi !== undefined && prevSemi !== st.semitone) {
			initialValid = false;
			break;
		}
		semiBySlot.set(slot, st.semitone);
		const list = strsBySlot.get(slot) ?? [];
		list.push(st.stringIndex);
		strsBySlot.set(slot, list);
	}

	if (initialValid) {
		for (const strs of strsBySlot.values()) {
			if (strs.length >= 2) {
				strs.sort((a, b) => a - b);
				for (let k = 1; k < strs.length; k++) {
					if (strs[k] !== strs[k - 1] + 1) {
						initialValid = false;
						break;
					}
				}
			}
			if (!initialValid) break;
		}
	}

	if (initialValid) {
		for (const st of stops) {
			result[st.stringIndex] = pool[initialSlots.get(st.stringIndex)!];
		}
		return result;
	}

	// Fallback: allocate distinct consecutive fingers in ascending semitone order,
	// sharing a finger only across strictly adjacent strings on the exact same semitone.
	const sorted = [...stops].sort(
		(a, b) => a.semitone - b.semitone || a.stringIndex - b.stringIndex,
	);
	let nextPoolIdx = 0;
	let prevStop: { stringIndex: number; semitone: number } | null = null;
	let prevPoolIdx = 0;

	for (const st of sorted) {
		const canShare =
			prevStop !== null &&
			prevStop.semitone === st.semitone &&
			Math.abs(st.stringIndex - prevStop.stringIndex) === 1;
		if (canShare) {
			result[st.stringIndex] = pool[prevPoolIdx];
		} else {
			if (nextPoolIdx >= pool.length) return null;
			result[st.stringIndex] = pool[nextPoolIdx];
			prevPoolIdx = nextPoolIdx;
			nextPoolIdx++;
		}
		prevStop = st;
	}
	return result;
}

function buildBowedVoicing(
	instrument: BowedInstrument,
	tuning: readonly BowedStringInfo[],
	maxSemitone: number,
	id: string,
	name: string,
	semitones: BowedSemitoneTuple,
	rootPc: number,
	kind: GuitarChordKind,
	resolveNoteName: (pc: number) => string,
): BowedVoicing | null {
	if (Math.max(0, ...semitones) > maxSemitone) return null;
	if (semitones.some((s) => s < -1)) return null;

	// Require contiguous played strings so a bow roll never skips a silent middle string
	const playedStrs = semitones
		.map((s, idx) => (s >= 0 ? idx : -1))
		.filter((idx) => idx >= 0);
	if (
		playedStrs.length >= 2 &&
		playedStrs[playedStrs.length - 1] - playedStrs[0] + 1 !== playedStrs.length
	) {
		return null;
	}

	const frameSpan = getBowedFrameSpan(instrument);
	const nonZero = semitones.filter((s) => s > 0);
	const hasOpen = semitones.includes(0);
	const minNonZero = nonZero.length > 0 ? Math.min(...nonZero) : 0;
	if (nonZero.length > 0 && Math.max(...nonZero) - minNonZero > frameSpan) {
		return null;
	}

	const fingers = assignBowedFingers(instrument, semitones, minNonZero);
	if (!fingers) return null;

	const notes: BowedVoicingNote[] = semitones.map((semitone, stringIndex) => {
		if (semitone < 0) {
			return {
				stringIndex,
				semitone,
				finger: null,
				midi: null,
				pc: null,
				intervalLabel: "×",
				noteName: null,
			};
		}
		const info = tuning[stringIndex];
		const midi = info.openMidi + semitone;
		const pc = mod12(info.openPc + semitone);
		return {
			stringIndex,
			semitone,
			finger: fingers[stringIndex],
			midi,
			pc,
			intervalLabel: getIntervalLabel(rootPc, pc, kind) ?? "?",
			noteName: resolveNoteName(pc),
		};
	});

	return {
		id,
		name,
		positionLabel: getPositionLabel(instrument, minNonZero, hasOpen),
		handBaseSemitone: minNonZero,
		frameSpanSemitones: frameSpan,
		semitones,
		notes,
		soundingMidi: notes
			.filter((n): n is BowedVoicingNote & { midi: number } => n.midi !== null)
			.map((n) => n.midi),
	};
}

const minSemi = (semi: number, floor: number) =>
	semi < floor ? semi + 12 : semi;

/** Generates playable voicings for 4-string fifths-tuned bowed instruments. */
function getBowedFifthsVoicings(
	instrument: BowedInstrument,
	tuning: readonly BowedStringInfo[],
	maxSemitone: number,
	rootNote: string,
	kind: GuitarChordKind,
	chordNotes: string[],
	preferFlats = false,
): BowedVoicing[] {
	const rootPc = noteToPitchClass(rootNote);
	const basePc = tuning[0].openPc;
	const secondPc = tuning[1].openPc;
	const secondStrLabel = tuning[1].label;
	const resolveName = createPitchClassNameResolver(chordNotes, [], preferFlats);
	const candidates: [string, string, BowedSemitoneTuple][] = [];

	const f4 = mod12(rootPc - basePc); // String IV offset
	const f3 = mod12(rootPc - secondPc); // String III offset
	const t4 = mod12(rootPc - basePc + 4);
	const m4 = mod12(rootPc - basePc + 3);
	const m3 = mod12(rootPc - secondPc + 3);
	const s4Pos = minSemi(mod12(rootPc - basePc + 7), 2);

	switch (kind) {
		case "major": {
			const t3 = mod12(rootPc - secondPc + 4);
			candidates.push(
				[
					"root-4str",
					f4 === 0 ? "Open 4-Str" : "4-Str Root",
					[f4, f4, f4 + 2, f4 + 3],
				],
				[
					"root-g3str",
					f3 === 0 ? `Open ${secondStrLabel}-Str` : "Upper 3-Str",
					[-1, f3, f3, f3 + 2],
				],
				["root-c3str", "Low 3-Str", [f4, f4, f4 + 2, -1]],
				["inv1-4str", "1st Inv (3rd Bass)", [t4, t4 + 1, t4 + 1, t4 + 3]],
				["inv1-3str", "Upper 1st Inv", [-1, t3, t3 + 1, t3 + 1]],
			);
			break;
		}
		case "minor":
			candidates.push(
				[
					"root-4str",
					f4 === 0 ? "Open 4-Str" : "4-Str Root",
					[f4, f4, f4 + 1, f4 + 3],
				],
				[
					"root-g3str",
					f3 === 0 ? `Open ${secondStrLabel}-Str` : "Upper 3-Str",
					[-1, f3, f3, f3 + 1],
				],
				["root-c3str", "Low 3-Str", [f4, f4, f4 + 1, -1]],
				["inv1-4str", "1st Inv (♭3 Bass)", [m4, m4 + 2, m4 + 2, m4 + 3]],
				["inv1-3str", "Upper 1st Inv", [-1, m3, m3 + 2, m3 + 2]],
			);
			break;
		case "maj7": {
			const j4 = minSemi(f4, 3);
			const t4Pos = minSemi(t4, 1);
			const g7Pos = minSemi(t4, 2);
			candidates.push(
				[
					"root-4str-maj7",
					f4 === 0 ? "Open Maj7" : "4-Str Root",
					[f4, f4, f4 + 2, f4 + 2],
				],
				["jazz-maj7", "Close R-3-7-5", [j4, j4 - 3, j4 - 3, j4 - 2]],
				...(f3 === 0
					? ([
							["open-g-maj7", `Open ${secondStrLabel} Maj7`, [-1, 0, 4, 2]],
						] as [string, string, BowedSemitoneTuple][])
					: []),
				["inv1-maj7", "1st Inv Maj7", [t4Pos, t4Pos, t4Pos + 1, t4Pos - 1]],
				["inv3-g-maj7", "Upper 7th-Bass", [-1, g7Pos, g7Pos - 2, g7Pos - 1]],
			);
			break;
		}
		case "7":
			candidates.push(
				[
					"root-4str-7",
					f4 === 0 ? "Open Dom7" : "4-Str Root",
					[f4, f4, f4 + 2, f4 + 1],
				],
				["inv2-dom7", "5th-Bass Dom7", [s4Pos, s4Pos - 2, s4Pos + 1, s4Pos]],
				["shell-g-7", "Upper Shell (R-♭7-3)", [-1, f3, f3 + 3, f3 + 2]],
				...(instrument === "violin"
					? ([
							[
								"vln-dom7-spread",
								"4-Str Spread",
								[
									minSemi(f4, 5),
									minSemi(f4, 5) - 3,
									minSemi(f4, 5) - 4,
									minSemi(f4, 5) - 2,
								],
							],
						] as [string, string, BowedSemitoneTuple][])
					: []),
			);
			break;
		case "m7":
			candidates.push(
				[
					"root-4str-m7",
					f4 === 0 ? "Open m7" : "4-Str Root",
					[f4, f4, f4 + 1, f4 + 1],
				],
				["inv2-m7", "5th-Bass m7", [s4Pos, s4Pos - 2, s4Pos + 1, s4Pos - 1]],
				["shell-g-m7", "Upper Shell (R-♭7-♭3)", [-1, f3, f3 + 3, f3 + 1]],
			);
			break;
		case "m(maj7)": {
			const j4 = minSemi(mod12(rootPc - basePc + 11), 3);
			const j3 = minSemi(mod12(rootPc - secondPc + 11), 4);
			candidates.push(
				[
					"mmaj7-4str",
					f4 === 0 ? "Open m(maj7)" : "4-Str Root",
					[f4, f4, f4 + 1, f4 + 2],
				],
				["mmaj7-inv1", "♭3-Bass m(maj7)", [m4, m4 + 1, m4 + 2, m4]],
				["mmaj7-inv3", "7th-Bass m(maj7)", [j4, j4 - 3, j4 - 1, j4 - 1]],
				["mmaj7-upper", "Upper 3-Str", [-1, j3, j3 - 3, j3 - 1]],
			);
			break;
		}
		case "m6": {
			const s6Pos = minSemi(mod12(rootPc - basePc + 9), 1);
			candidates.push(
				[
					"m6-4str",
					f4 === 0 ? "Open m6" : "4-Str Root",
					[f4, f4, f4 + 1, f4],
				],
				["m6-low3", "Low 3-Str m6", [f4, f4 + 2, f4 + 1, -1]],
				["m6-upper3", "Upper 3-Str m6", [-1, f3, f3 + 2, f3 + 1]],
				["m6-inv6", "6th-Bass m6", [s6Pos, s6Pos - 1, s6Pos + 1, s6Pos + 1]],
			);
			break;
		}
		case "diminished": {
			const d4 = minSemi(f4, 1);
			const d3 = minSemi(f3, 1);
			candidates.push(
				["dim-low", "Low Root Dim", [d4, d4 - 1, d4 + 1, -1]],
				["dim-upper", "Upper Root Dim", [-1, d3, d3 - 1, d3 + 1]],
				["dim-inv1-low", "1st Inv Dim", [m4, m4 + 2, m4 + 1, -1]],
				["dim-inv1-upper", "Upper 1st Inv", [-1, m3, m3 + 2, m3 + 1]],
			);
			break;
		}
		case "m7♭5": {
			const h4 = minSemi(f4, 1);
			const s7Pos = minSemi(mod12(rootPc - basePc + 10), 2);
			const b4Pos = minSemi(mod12(rootPc - basePc + 6), 1);
			candidates.push(
				["halfdim-root", "4-Str Root", [h4, h4 - 1, h4 + 1, h4 + 1]],
				["halfdim-inv3", "♭7-Bass m7♭5", [s7Pos, s7Pos - 2, s7Pos, s7Pos - 1]],
				["halfdim-inv2", "♭5-Bass m7♭5", [b4Pos, b4Pos - 1, b4Pos + 2, b4Pos]],
			);
			break;
		}
		case "aug": {
			candidates.push(
				["aug-4str", "4-Str Aug", [f4, f4 + 1, f4 + 2, f4 + 3]],
				["aug-low", "Low 3-Str Aug", [f4, f4 + 1, f4 + 2, -1]],
				["aug-upper", "Upper 3-Str Aug", [-1, f3, f3 + 1, f3 + 2]],
				["aug-inv1", "1st Inv (3rd Bass)", [t4, t4 + 1, t4 + 2, t4 + 3]],
			);
			break;
		}
		case "dim7": {
			const pRoot = minSemi(f4, 1);
			const pMin3 = minSemi(m4, 1);
			const pDim5Pos = minSemi(mod12(rootPc - basePc + 6), 1);
			const pDim7Pos = minSemi(mod12(rootPc - basePc + 9), 1);
			candidates.push(
				["dim7-root", "4-Str Root", [pRoot, pRoot - 1, pRoot + 1, pRoot]],
				["dim7-inv1", "♭3-Bass Dim7", [pMin3, pMin3 - 1, pMin3 + 1, pMin3]],
				[
					"dim7-inv2",
					"♭5-Bass Dim7",
					[pDim5Pos, pDim5Pos - 1, pDim5Pos + 1, pDim5Pos],
				],
				[
					"dim7-inv3",
					"𝄫7-Bass Dim7",
					[pDim7Pos, pDim7Pos - 1, pDim7Pos + 1, pDim7Pos],
				],
			);
			break;
		}
		case "add9": {
			const t3 = mod12(rootPc - secondPc + 4);
			const d2Pos = minSemi(mod12(rootPc - basePc + 2), 2);
			const f3Pos = minSemi(f3, 3);
			candidates.push(
				["add9-4str", "4-Str Add9", [t3 + 3, t3, t3 + 3, t3 + 1]],
				["add9-low", "Low 3-Str", [t3 + 3, t3, t3 + 3, -1]],
				["add9-upper", "Upper 3-Str", [-1, f3Pos, f3Pos - 3, f3Pos]],
				["add9-inv9", "9th-Bass Add9", [d2Pos, d2Pos - 2, d2Pos, d2Pos + 1]],
			);
			break;
		}
		case "madd9": {
			const d2 = mod12(rootPc - basePc + 2);
			const d2Pos = minSemi(d2, 2);
			const m4Pos = minSemi(m4, 3);
			candidates.push(
				["madd9-4str", "♭3-Bass m(add9)", [m4, m4 + 2, m4 + 2, m4 + 2]],
				[
					"madd9-drop-b3",
					"♭3-Bass Open-Mid",
					[m4Pos, m4Pos - 3, m4Pos - 3, m4Pos],
				],
				[
					"madd9-inv9",
					"9th-Bass m(add9)",
					[d2Pos, d2Pos - 2, d2Pos - 1, d2Pos + 1],
				],
				...(instrument === "violin"
					? ([
							[
								"vln-madd9-root",
								"4-Str Root Spread",
								[f4, f4, f4 + 1, f4 + 5],
							],
						] as [string, string, BowedSemitoneTuple][])
					: ([
							[
								"cello-madd9-invb3-hi",
								"♭3-Bass High",
								[m4 + 12, m4 + 14, m4 + 14, m4 + 14],
							],
						] as [string, string, BowedSemitoneTuple][])),
			);
			break;
		}
		case "sus4": {
			const u4 = mod12(rootPc - basePc + 5);
			candidates.push(
				["sus4-4str", "4-Str Sus4", [f4, f4, f4 + 3, f4 + 3]],
				["sus4-upper", "Upper 3-Str", [-1, f3, f3, f3 + 3]],
				["sus4-low", "Low 3-Str", [f4, f4, f4 + 3, -1]],
				["sus4-inv", "4th-Bass Sus4", [u4, u4, u4, u4 + 3]],
			);
			break;
		}
		case "sus2": {
			const d2Pos = minSemi(mod12(rootPc - basePc + 2), 2);
			candidates.push(
				["sus2-4str", "4-Str Sus2", [f4, f4, f4, f4 + 3]],
				["sus2-upper", "Upper 3-Str", [-1, f3, f3, f3]],
				["sus2-low", "Low 3-Str", [f4, f4, f4, -1]],
				["sus2-inv", "2nd-Bass Sus2", [d2Pos, d2Pos - 2, d2Pos - 2, d2Pos + 1]],
			);
			break;
		}
	}

	const seen = new Set<string>();
	const built: BowedVoicing[] = [];

	for (const [id, name, semitones] of candidates) {
		const key = semitones.join(",");
		if (seen.has(key)) continue;
		const voicing = buildBowedVoicing(
			instrument,
			tuning,
			maxSemitone,
			id,
			name,
			semitones,
			rootPc,
			kind,
			resolveName,
		);
		if (voicing) {
			seen.add(key);
			built.push(voicing);
		}
	}

	return built.sort((a, b) => a.handBaseSemitone - b.handBaseSemitone);
}

export function getBowedVoicings(
	instrument: BowedInstrument,
	rootNote: string,
	kind: GuitarChordKind,
	chordNotes: string[],
	preferFlats = false,
): BowedVoicing[] {
	return getBowedFifthsVoicings(
		instrument,
		BOWED_TUNINGS[instrument],
		MAX_BOWED_SEMITONE,
		rootNote,
		kind,
		chordNotes,
		preferFlats,
	);
}
