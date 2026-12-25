import {
	ChordQuality,
	FLAT_CHROMATIC,
	KeyAnalysis,
	READABLE_CHROMATIC,
	SHARP_CHROMATIC,
	ascendingNotesToMidi,
	buildModeScale,
	mod12,
	noteOffset,
	noteToPitchClass,
	pcToCircleIndex,
	spellNoteOffset,
} from "./circleOfFifths";
import {
	GuitarChordKind,
	buildChordVariation,
	inferGuitarChordKind,
} from "./guitarFretboard";

export interface HarmonyChordSpec {
	id: string;
	symbol: string;
	romanLabel: string;
	root: string;
	quality: ChordQuality;
	guitarKind: GuitarChordKind;
	notes: string[];
	midi: number[];
	circleIndex: number;
	roleTag?: string;
	borrowedNotes: string[];
}

export interface ColorHarmonyPattern {
	id: string;
	title: string;
	kindLabel: string;
	explanation: string;
	steps: HarmonyChordSpec[];
	targetStepIndex: number;
}

interface SecondaryDominantEntry {
	id: string;
	romanLabel: string;
	targetRoman: string;
	dominantChord: HarmonyChordSpec;
	targetChord: HarmonyChordSpec;
	resolutionSteps: HarmonyChordSpec[];
	leadingToneMove: string;
	circleMotionNote: string;
}

export interface TritoneSubPair {
	id: string;
	label: string;
	sharedTritoneNotes: [string, string];
	originalDominant: HarmonyChordSpec;
	tritoneSubChord: HarmonyChordSpec;
	originalProgression: HarmonyChordSpec[];
	subProgression: HarmonyChordSpec[];
	bassMotionComparison: string;
	tritoneMathNote: string;
}

export interface ModeHarmonyEntry {
	id: string;
	name: string;
	family: "diatonic" | "minor-variant";
	brightnessTag: string;
	parentKeyLabel: string;
	formula: string;
	characteristicDegree: string;
	characteristicNote: string;
	scaleNotes: string[];
	scaleMidi: number[];
	moodNote: string;
	vampSteps: HarmonyChordSpec[];
}

export interface ColorHarmonyAnalysis {
	chromaticPassing: {
		overview: string;
		patterns: ColorHarmonyPattern[];
	};
	diminishedHarmony: {
		overview: string;
		symmetryFamilyTitle: string;
		symmetryNote: string;
		symmetryFamilyChords: HarmonyChordSpec[];
		patterns: ColorHarmonyPattern[];
	};
	secondaryDominants: {
		overview: string;
		items: SecondaryDominantEntry[];
	};
	tritoneSubstitutions: {
		overview: string;
		primary: TritoneSubPair;
		secondarySubs: TritoneSubPair[];
	};
	modalInterchange: {
		overview: string;
		patterns: ColorHarmonyPattern[];
	};
	modes: {
		overview: string;
		items: ModeHarmonyEntry[];
	};
	chromaticMediants: {
		overview: string;
		patterns: ColorHarmonyPattern[];
	};
}

/** Picks a clean chord root without double-accidentals. */
function cleanRoot(
	pc: number,
	bias: "sharp" | "flat" | "readable-sharp",
): string {
	const norm = mod12(pc);
	if (bias === "flat") return FLAT_CHROMATIC[norm];
	if (bias === "readable-sharp") return READABLE_CHROMATIC[norm];
	return SHARP_CHROMATIC[norm];
}

/** Alters a diatonic note by delta semitones if it stays within single accidentals, otherwise respells cleanly. */
function alterChordRoot(
	baseNote: string,
	delta: number,
	fallbackBias: "sharp" | "flat" | "readable-sharp",
): string {
	const nextOffset = noteOffset(baseNote) + delta;
	const targetPc = mod12(noteToPitchClass(baseNote) + delta);
	if (Math.abs(nextOffset) <= 1) {
		const spelled = spellNoteOffset(baseNote[0], nextOffset);
		if (
			spelled &&
			spelled !== "B♯" &&
			spelled !== "E♯" &&
			spelled !== "F♭" &&
			spelled !== "C♭"
		) {
			return spelled;
		}
	}
	return cleanRoot(targetPc, fallbackBias);
}

function normalizePracticalChordRoot(
	note: string,
	bias: "sharp" | "flat",
): string {
	const offset = noteOffset(note);
	const pc = noteToPitchClass(note);
	if (
		Math.abs(offset) <= 1 &&
		note !== "B♯" &&
		note !== "E♯" &&
		note !== "F♭" &&
		note !== "C♭" &&
		note !== "A♯" &&
		note !== "D♯"
	) {
		return note;
	}
	return bias === "flat" ? FLAT_CHROMATIC[pc] : READABLE_CHROMATIC[pc];
}

function makeChordSpec(params: {
	id: string;
	root: string;
	kind: GuitarChordKind;
	romanLabel: string;
	keyScalePcs: Set<number>;
	preferFlats?: boolean;
	roleTag?: string;
}): HarmonyChordSpec {
	const {
		id,
		root,
		kind,
		romanLabel,
		keyScalePcs,
		preferFlats = root.includes("♭"),
		roleTag,
	} = params;
	const built = buildChordVariation(root, kind, preferFlats);
	const borrowedNotes = built.notes.filter(
		(n) => !keyScalePcs.has(noteToPitchClass(n)),
	);

	return {
		id,
		symbol: built.symbol,
		romanLabel,
		root,
		quality: built.quality,
		guitarKind: kind,
		notes: built.notes,
		midi: built.midi,
		circleIndex: pcToCircleIndex(noteToPitchClass(root), built.quality),
		roleTag,
		borrowedNotes,
	};
}

function diatonicSeventhSpec(
	analysis: KeyAnalysis,
	degreeIdx: number,
	keyScalePcs: Set<number>,
	idPrefix: string,
): HarmonyChordSpec {
	const c = analysis.chords[degreeIdx];
	return {
		id: `${idPrefix}-${c.symbol}-${c.degree}`,
		symbol: c.seventhSymbol,
		romanLabel: c.seventhSymbol.startsWith(c.root)
			? c.roman + c.seventhSymbol.slice(c.root.length)
			: c.roman,
		root: c.root,
		quality: c.quality,
		guitarKind: inferGuitarChordKind(c, c.quality, true),
		notes: [...c.seventhNotes],
		midi: [...c.seventhMidi],
		circleIndex: c.circleIndex,
		borrowedNotes: c.seventhNotes.filter(
			(n) => !keyScalePcs.has(noteToPitchClass(n)),
		),
	};
}

function diatonicTriadSpec(
	analysis: KeyAnalysis,
	degreeIdx: number,
	idPrefix: string,
): HarmonyChordSpec {
	const c = analysis.chords[degreeIdx];
	return {
		id: `${idPrefix}-${c.symbol}-${c.degree}`,
		symbol: c.symbol,
		romanLabel: c.roman,
		root: c.root,
		quality: c.quality,
		guitarKind: c.quality,
		notes: [...c.triadNotes],
		midi: [...c.triadMidi],
		circleIndex: c.circleIndex,
		borrowedNotes: [],
	};
}

function describeTritoneTone(
	origNote: string,
	subNote: string | undefined,
): string {
	if (!subNote || subNote === origNote) return origNote;
	return `${origNote}/${subNote}`;
}

function sharedNoteNames(a: HarmonyChordSpec, b: HarmonyChordSpec): string[] {
	const aPcs = new Set(a.notes.map(noteToPitchClass));
	return b.notes.filter((n) => aPcs.has(noteToPitchClass(n)));
}

function describeBassMotionForTritone(
	prep: HarmonyChordSpec,
	origDom: HarmonyChordSpec,
	sub: HarmonyChordSpec,
	target: HarmonyChordSpec,
): string {
	const dPrepSub = mod12(
		noteToPitchClass(sub.root) - noteToPitchClass(prep.root),
	);
	const dSubTarget = mod12(
		noteToPitchClass(target.root) - noteToPitchClass(sub.root),
	);
	if (dPrepSub === 11 && dSubTarget === 11) {
		return `Replaces ${origDom.root} → ${target.root} fifth leap with continuous chromatic bass descent (${prep.root} → ${sub.root} → ${target.root}).`;
	}
	if (dSubTarget === 11) {
		return `Replaces ${origDom.root} → ${target.root} fifth leap with a half-step descent into target (${sub.root} → ${target.root}) after ${prep.root}.`;
	}
	return `Replaces ${origDom.root} → ${target.root} with ${prep.root} → ${sub.root} → ${target.root}.`;
}

const MODE_DEFS: readonly {
	id: string;
	name: string;
	family: "diatonic" | "minor-variant";
	brightnessTag: string;
	circleOffset: number | null;
	intervals: readonly number[];
	formula: string;
	charIndex: number;
	charDegree: string;
	moodNote: string;
	vamp: (
		root: string,
		scale: string[],
		keyScalePcs: Set<number>,
		preferFlats: boolean,
	) => HarmonyChordSpec[];
}[] = [
	{
		id: "lydian",
		name: "Lydian",
		family: "diatonic",
		brightnessTag: "+1 step ↻ (Brightest)",
		circleOffset: -1,
		intervals: [0, 2, 4, 6, 7, 9, 11],
		formula: "1 · 2 · 3 · ♯4 · 5 · 6 · 7",
		charIndex: 3,
		charDegree: "♯4",
		moodNote:
			"Raised ♯4 removes the 4th-degree tension against the major 3rd — dreamy, expansive, and cinematic.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-lyd-1",
				root,
				kind: "maj7",
				romanLabel: "Imaj7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-lyd-2",
				root: scale[1],
				kind: "major",
				romanLabel: "II (♯4)",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♯4 Color",
			}),
		],
	},
	{
		id: "ionian",
		name: "Ionian (Major)",
		family: "diatonic",
		brightnessTag: "0 (Major Home)",
		circleOffset: 0,
		intervals: [0, 2, 4, 5, 7, 9, 11],
		formula: "1 · 2 · 3 · 4 · 5 · 6 · 7",
		charIndex: 6,
		charDegree: "7",
		moodNote:
			"Standard major scale balancing stable 1–3–5 rest against the leading tone (7 → 1).",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-ion-1",
				root,
				kind: "maj7",
				romanLabel: "Imaj7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-ion-4",
				root: scale[3],
				kind: "maj7",
				romanLabel: "IVmaj7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-ion-5",
				root: scale[4],
				kind: "7",
				romanLabel: "V7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
		],
	},
	{
		id: "mixolydian",
		name: "Mixolydian",
		family: "diatonic",
		brightnessTag: "−1 step ↺",
		circleOffset: 1,
		intervals: [0, 2, 4, 5, 7, 9, 10],
		formula: "1 · 2 · 3 · 4 · 5 · 6 · ♭7",
		charIndex: 6,
		charDegree: "♭7",
		moodNote:
			"Major triad softened by ♭7 — classic rock, blues, folk, and groove-dominant warmth.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-mix-1",
				root,
				kind: "7",
				romanLabel: "I7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-mix-7",
				root: scale[6],
				kind: "major",
				romanLabel: "♭VII",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♭7 Color",
			}),
		],
	},
	{
		id: "dorian",
		name: "Dorian",
		family: "diatonic",
		brightnessTag: "−2 steps ↺",
		circleOffset: 2,
		intervals: [0, 2, 3, 5, 7, 9, 10],
		formula: "1 · 2 · ♭3 · 4 · 5 · 6 · ♭7",
		charIndex: 5,
		charDegree: "♮6",
		moodNote:
			"Minor scale brightened by a natural 6th — soulful jazz, funk, Celtic, and fusion lift.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-dor-1",
				root,
				kind: "m7",
				romanLabel: "i7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-dor-4",
				root: scale[3],
				kind: "7",
				romanLabel: "IV7 (♮6)",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♮6 Color",
			}),
		],
	},
	{
		id: "aeolian",
		name: "Aeolian (Natural Minor)",
		family: "diatonic",
		brightnessTag: "−3 steps ↺",
		circleOffset: 3,
		intervals: [0, 2, 3, 5, 7, 8, 10],
		formula: "1 · 2 · ♭3 · 4 · 5 · ♭6 · ♭7",
		charIndex: 5,
		charDegree: "♭6",
		moodNote:
			"Standard natural minor — reflective and poignant with its lowered ♭6 and subtonic ♭7.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-aeo-1",
				root,
				kind: "minor",
				romanLabel: "i",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-aeo-6",
				root: scale[5],
				kind: "major",
				romanLabel: "♭VI",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♭6 Color",
			}),
			makeChordSpec({
				id: "mode-aeo-7",
				root: scale[6],
				kind: "major",
				romanLabel: "♭VII",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
		],
	},
	{
		id: "phrygian",
		name: "Phrygian",
		family: "diatonic",
		brightnessTag: "−4 steps ↺",
		circleOffset: 4,
		intervals: [0, 1, 3, 5, 7, 8, 10],
		formula: "1 · ♭2 · ♭3 · 4 · 5 · ♭6 · ♭7",
		charIndex: 1,
		charDegree: "♭2",
		moodNote:
			"Half-step drop from ♭2 → 1 gives unmistakable Spanish, flamenco, and dark cinematic bite.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-phr-1",
				root,
				kind: "minor",
				romanLabel: "i",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-phr-2",
				root: scale[1],
				kind: "maj7",
				romanLabel: "♭IImaj7",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♭2 Color",
			}),
		],
	},
	{
		id: "locrian",
		name: "Locrian",
		family: "diatonic",
		brightnessTag: "−5 steps ↺ (Darkest)",
		circleOffset: 5,
		intervals: [0, 1, 3, 5, 6, 8, 10],
		formula: "1 · ♭2 · ♭3 · 4 · ♭5 · ♭6 · ♭7",
		charIndex: 4,
		charDegree: "♭5",
		moodNote:
			"Unstable tonic m7♭5 triad without a perfect 5th — eerie, tense, and useful over half-diminished iiø7 chords.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-loc-1",
				root,
				kind: "m7♭5",
				romanLabel: "iø7",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♭5 Color",
			}),
			makeChordSpec({
				id: "mode-loc-2",
				root: scale[1],
				kind: "maj7",
				romanLabel: "♭IImaj7",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
		],
	},
	{
		id: "harmonic-minor",
		name: "Harmonic Minor",
		family: "minor-variant",
		brightnessTag: "Minor + ♮7",
		circleOffset: null,
		intervals: [0, 2, 3, 5, 7, 8, 11],
		formula: "1 · 2 · ♭3 · 4 · 5 · ♭6 · 7",
		charIndex: 6,
		charDegree: "♮7",
		moodNote:
			"Raises the 7th for a strong V7 → i leading tone, creating the iconic augmented 2nd leap (♭6 ↔ ♮7).",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-hm-1",
				root,
				kind: "m(maj7)",
				romanLabel: "i(maj7)",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-hm-5",
				root: scale[4],
				kind: "7",
				romanLabel: "V7 (♮7)",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♮7 Pull",
			}),
		],
	},
	{
		id: "melodic-minor",
		name: "Melodic Minor (Jazz)",
		family: "minor-variant",
		brightnessTag: "Minor + ♮6, ♮7",
		circleOffset: null,
		intervals: [0, 2, 3, 5, 7, 9, 11],
		formula: "1 · 2 · ♭3 · 4 · 5 · 6 · 7",
		charIndex: 5,
		charDegree: "♮6 & ♮7",
		moodNote:
			"Smooths harmonic minor's leap with both ♮6 and ♮7 — the bright jazz-minor parent of Altered & Lydian Dominant scales.",
		vamp: (root, scale, pcs, flats) => [
			makeChordSpec({
				id: "mode-mm-1",
				root,
				kind: "m(maj7)",
				romanLabel: "i(maj7)",
				keyScalePcs: pcs,
				preferFlats: flats,
			}),
			makeChordSpec({
				id: "mode-mm-4",
				root: scale[3],
				kind: "7",
				romanLabel: "IV7",
				keyScalePcs: pcs,
				preferFlats: flats,
				roleTag: "♮6 Color",
			}),
		],
	},
];

export function analyzeColorHarmony(
	analysis: KeyAnalysis,
): ColorHarmonyAnalysis {
	const tonicNote = analysis.scaleNotes[0] ?? analysis.root;
	const tonicPc = noteToPitchClass(tonicNote);
	const keyIsFlat = analysis.accidentalsCount < 0;
	const keyBias = keyIsFlat ? "flat" : "readable-sharp";
	const keyScalePcs = new Set(analysis.scaleNotes.map(noteToPitchClass));
	const isMajor = analysis.mode === "major";

	const tonicMaj7 = diatonicSeventhSpec(
		analysis,
		0,
		keyScalePcs,
		"color-tonic",
	);
	const tonicTriad = diatonicTriadSpec(analysis, 0, "color-tonic-tri");

	// Keep dominant symbol & chord tones 100% aligned (e.g. E♯7 = E♯·G𝄪·B♯·D♯ in A♯ minor)
	const getDominantV7 = (id: string, roleTag?: string): HarmonyChordSpec => {
		if (!isMajor && analysis.harmonicMinorV) {
			const vRoot = analysis.harmonicMinorV.root;
			return makeChordSpec({
				id,
				root: vRoot,
				kind: "7",
				romanLabel: "V7",
				keyScalePcs,
				preferFlats: keyIsFlat || vRoot.includes("♭"),
				roleTag,
			});
		}
		return diatonicSeventhSpec(analysis, 4, keyScalePcs, id);
	};

	const s4Root = alterChordRoot(analysis.scaleNotes[3], 1, "readable-sharp");
	const s4Pass = makeChordSpec({
		id: "pass-sivm7b5",
		root: s4Root,
		kind: "m7♭5",
		romanLabel: "♯ivm7♭5",
		keyScalePcs,
		preferFlats: s4Root.includes("♭"),
		roleTag: "Passing",
	});

	// --- 1. Chromatic Passing Chords ---
	const chromaticPassingPatterns: ColorHarmonyPattern[] = [];

	if (isMajor) {
		const ii7 = diatonicSeventhSpec(analysis, 1, keyScalePcs, "pass-ii");
		const iii7 = diatonicSeventhSpec(analysis, 2, keyScalePcs, "pass-iii");
		const ivMaj7 = diatonicSeventhSpec(analysis, 3, keyScalePcs, "pass-iv");
		const v7 = diatonicSeventhSpec(analysis, 4, keyScalePcs, "pass-v");

		const b3Root = alterChordRoot(analysis.scaleNotes[2], -1, "flat");
		const b3Pass = makeChordSpec({
			id: "pass-biiim7",
			root: b3Root,
			kind: "m7",
			romanLabel: "♭iiim7",
			keyScalePcs,
			preferFlats: b3Root.includes("♭"),
			roleTag: "Passing",
		});

		const ivRoot = normalizePracticalChordRoot(analysis.chords[3].root, "flat");
		const minorIvPass = makeChordSpec({
			id: "pass-ivm7",
			root: ivRoot,
			kind: "m7",
			romanLabel: "ivm7",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Borrowed Minor",
		});

		chromaticPassingPatterns.push(
			{
				id: "maj-m7-slide",
				title: "Parallel m7 Half-Step Slide",
				kindLabel: "Chromatic Planing",
				explanation: `Shifts the exact same m7 voicing down 1 semitone (${iii7.root} → ${b3Pass.root} → ${ii7.root}) to link iiim7 smoothly into iim7.`,
				steps: [iii7, b3Pass, ii7, tonicMaj7],
				targetStepIndex: 1,
			},
			{
				id: "maj-bass-climb",
				title: "Chromatic 4 → ♯4 → 5 Walkup",
				kindLabel: "Bass Walkup",
				explanation: `Raises the 4th degree by 1 semitone (${ivMaj7.root} → ${s4Pass.root} → ${v7.root}) for classic gospel, soul & jazz momentum into V7.`,
				steps: [ivMaj7, s4Pass, v7, tonicMaj7],
				targetStepIndex: 1,
			},
			{
				id: "maj-minor-plagal",
				title: "Chromatic Minor Plagal Line (6 → ♭6 → 5)",
				kindLabel: "Inner Voice Line",
				explanation: `Flips IV to minor ivm7 before resolving home, pulling degree 6 chromatically down through ♭6 onto the 5th of ${tonicMaj7.symbol}.`,
				steps: [ivMaj7, minorIvPass, tonicMaj7],
				targetStepIndex: 1,
			},
		);
	} else {
		const iv7 = diatonicSeventhSpec(analysis, 3, keyScalePcs, "min-pass-iv");
		const v7Min = diatonicSeventhSpec(analysis, 4, keyScalePcs, "min-pass-v");
		const harmonicV = getDominantV7("min-pass-domV", "Harmonic V7");

		// Authentic Minor Line Cliché: i → i(maj7) → i7 → i6 (1 → ♮7 → ♭7 → ♮6)
		const lineClicheMaj7 = makeChordSpec({
			id: "min-line-immaj7",
			root: tonicNote,
			kind: "m(maj7)",
			romanLabel: "i(maj7)",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "♮7 Line",
		});
		const lineCliche6 = makeChordSpec({
			id: "min-line-i6",
			root: tonicNote,
			kind: "m6",
			romanLabel: "i6",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "♮6 Line",
		});

		const flatVRoot = alterChordRoot(analysis.scaleNotes[4], -1, "flat");
		const flatVPass = makeChordSpec({
			id: "min-pass-bvm7",
			root: flatVRoot,
			kind: "m7",
			romanLabel: "♭vm7",
			keyScalePcs,
			preferFlats: flatVRoot.includes("♭"),
			roleTag: "Passing",
		});

		chromaticPassingPatterns.push(
			{
				id: "min-line-cliche",
				title: "Minor Line Cliché (1 → ♮7 → ♭7 → ♮6)",
				kindLabel: "Inner Chromatic Line",
				explanation: `Keeps ${tonicTriad.notes.join("·")} ringing while an inner voice descends chromatically: ${tonicNote} → ${lineClicheMaj7.notes[3]} → ${tonicMaj7.notes[3]} → ${lineCliche6.notes[3]}.`,
				steps: [tonicTriad, lineClicheMaj7, tonicMaj7, lineCliche6],
				targetStepIndex: 1,
			},
			{
				id: "min-m7-slide",
				title: "Parallel m7 Slide (vm7 → ♭vm7 → ivm7)",
				kindLabel: "Chromatic Planing",
				explanation: `Glides down 1 semitone (${v7Min.root} → ${flatVPass.root} → ${iv7.root}) using the same movable m7 voicing.`,
				steps: [v7Min, flatVPass, iv7, tonicMaj7],
				targetStepIndex: 1,
			},
			{
				id: "min-bass-climb",
				title: "Chromatic Climb into V7 (4 → ♯4 → 5)",
				kindLabel: "Bass Walkup",
				explanation: `Uses ${s4Pass.symbol} to bridge degree 4 chromatically up to the harmonic dominant ${harmonicV.symbol}.`,
				steps: [iv7, s4Pass, harmonicV, tonicTriad],
				targetStepIndex: 1,
			},
		);
	}

	// --- 2. Diminished Chords (Symmetrical Dim7 & Passing Bridges) ---
	const dimAnchorPc = isMajor ? mod12(tonicPc + 1) : mod12(tonicPc + 11);
	const symmetryRoots = [0, 3, 6, 9].map((step) =>
		step === 0
			? cleanRoot(dimAnchorPc, !isMajor && keyIsFlat ? "flat" : "sharp")
			: cleanRoot(
					dimAnchorPc + step,
					step % 2 === 1 ? "flat" : "readable-sharp",
				),
	);

	const symmetryFamilyChords = symmetryRoots.map((root, idx) =>
		makeChordSpec({
			id: `dim-sym-${idx}-${root}`,
			root,
			kind: "dim7",
			romanLabel: idx === 0 ? (isMajor ? "♯i°7" : "vii°7") : `+${idx * 3}st`,
			keyScalePcs,
			preferFlats: idx > 0 && root.includes("♭"),
			roleTag: idx === 0 ? "Root Dim7" : `+${idx * 3}st`,
		}),
	);

	const sharp4DimRoot = alterChordRoot(analysis.scaleNotes[3], 1, "sharp");
	const sharp4Dim = makeChordSpec({
		id: `dim-s4-${sharp4DimRoot}`,
		root: sharp4DimRoot,
		kind: "dim7",
		romanLabel: "♯iv°7",
		keyScalePcs,
		preferFlats: sharp4DimRoot.includes("♭"),
		roleTag: "Passing Dim7",
	});

	const dimPatterns: ColorHarmonyPattern[] = [];
	if (isMajor) {
		const ii7 = diatonicSeventhSpec(analysis, 1, keyScalePcs, "dim-ii");
		const ivMaj7 = diatonicSeventhSpec(analysis, 3, keyScalePcs, "dim-iv");
		const v7 = diatonicSeventhSpec(analysis, 4, keyScalePcs, "dim-v");

		const sharp1Dim = symmetryFamilyChords[0];
		const viiDimRoot = normalizePracticalChordRoot(
			analysis.chords[6].root,
			keyIsFlat ? "flat" : "sharp",
		);
		const viiDim7 = makeChordSpec({
			id: `dim-vii-${viiDimRoot}`,
			root: viiDimRoot,
			kind: "dim7",
			romanLabel: "vii°7 (rootless V7♭9)",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Dominant Proxy",
		});

		dimPatterns.push(
			{
				id: "dim-maj-s1",
				title: "♯i°7 Passing (I → ♯i°7 → iim7)",
				kindLabel: "Ascending Bass",
				explanation: `Connects ${tonicMaj7.root} up by half step through ${sharp1Dim.symbol} into ${ii7.symbol}. Stacked minor 3rds create symmetrical inward tension.`,
				steps: [tonicMaj7, sharp1Dim, ii7],
				targetStepIndex: 1,
			},
			{
				id: "dim-maj-s4",
				title: "♯iv°7 Bridge (IV → ♯iv°7 → V7)",
				kindLabel: "Gospel / Jazz Walk",
				explanation: `Chromatic ${ivMaj7.root} → ${sharp4Dim.root} → ${v7.root} bass walk into the dominant — a signature turnaround engine in gospel, Broadway & jazz standards.`,
				steps: [ivMaj7, sharp4Dim, v7, tonicMaj7],
				targetStepIndex: 1,
			},
			{
				id: "dim-maj-vii",
				title: "vii°7 as Rootless V7♭9",
				kindLabel: "Dominant Substitute",
				explanation: `${viiDim7.symbol} contains the upper 4 tones of ${v7.symbol}♭9 (${viiDim7.notes.join("·")}) — dramatic tension resolving a half step up to ${tonicMaj7.symbol}.`,
				steps: [v7, viiDim7, tonicMaj7],
				targetStepIndex: 1,
			},
		);
	} else {
		const b3Maj7 = diatonicSeventhSpec(analysis, 2, keyScalePcs, "dim-biii");
		const iv7 = diatonicSeventhSpec(analysis, 3, keyScalePcs, "dim-iv");
		const harmonicV = getDominantV7("dim-harmV");

		const viiDim7 = symmetryFamilyChords[0];
		const sharp3DimRoot = alterChordRoot(analysis.scaleNotes[2], 1, "sharp");
		const sharp3Dim = makeChordSpec({
			id: `dim-s3-${sharp3DimRoot}`,
			root: sharp3DimRoot,
			kind: "dim7",
			romanLabel: "♯iii°7",
			keyScalePcs,
			preferFlats: sharp3DimRoot.includes("♭"),
			roleTag: "Passing Dim7",
		});

		dimPatterns.push(
			{
				id: "dim-min-vii",
				title: "vii°7 Leading Tension (Rootless V7♭9)",
				kindLabel: "Minor Cadence",
				explanation: `${viiDim7.symbol} contains the upper 4 tones of ${harmonicV.symbol}♭9 (${viiDim7.notes.join("·")}) — resolving a half step up to ${tonicTriad.symbol}.`,
				steps: [iv7, viiDim7, tonicTriad],
				targetStepIndex: 1,
			},
			{
				id: "dim-min-s4",
				title: "♯iv°7 Approach (iv7 → ♯iv°7 → V7)",
				kindLabel: "Ascending Bass",
				explanation: `Climbs chromatically from ${iv7.root} through ${sharp4Dim.symbol} straight onto the harmonic dominant ${harmonicV.symbol}.`,
				steps: [iv7, sharp4Dim, harmonicV, tonicTriad],
				targetStepIndex: 1,
			},
			{
				id: "dim-min-s3",
				title: "♭III → ♯iii°7 → iv7 Relative Bridge",
				kindLabel: "Passing Dim7",
				explanation: `Walks smoothly from the relative major (${b3Maj7.symbol}) through ${sharp3Dim.symbol} into ${iv7.symbol}.`,
				steps: [b3Maj7, sharp3Dim, iv7],
				targetStepIndex: 1,
			},
		);
	}

	// --- 3. Secondary Dominants ---
	const secondarySpecList: {
		targetDegIdx: number;
		targetRoman: string;
		romanLabel: string;
		resolveHomeAfter?: boolean;
		useHarmonicVTarget?: boolean;
	}[] = isMajor
		? [
				{
					targetDegIdx: 4,
					targetRoman: "V",
					romanLabel: "V7/V",
					resolveHomeAfter: true,
				},
				{ targetDegIdx: 5, targetRoman: "vi", romanLabel: "V7/vi" },
				{ targetDegIdx: 3, targetRoman: "IV", romanLabel: "V7/IV" },
				{
					targetDegIdx: 1,
					targetRoman: "ii",
					romanLabel: "V7/ii",
					resolveHomeAfter: true,
				},
				{ targetDegIdx: 2, targetRoman: "iii", romanLabel: "V7/iii" },
			]
		: [
				{
					targetDegIdx: 3,
					targetRoman: "iv",
					romanLabel: "V7/iv",
					resolveHomeAfter: true,
				},
				{
					targetDegIdx: 4,
					targetRoman: "V",
					romanLabel: "V7/V",
					resolveHomeAfter: true,
					useHarmonicVTarget: true,
				},
				{ targetDegIdx: 5, targetRoman: "♭VI", romanLabel: "V7/♭VI" },
				{ targetDegIdx: 6, targetRoman: "♭VII", romanLabel: "V7/♭VII" },
				{ targetDegIdx: 2, targetRoman: "♭III", romanLabel: "V7/♭III" },
			];

	const secondaryItems: SecondaryDominantEntry[] = secondarySpecList.map(
		(entry) => {
			const targetChordSpec = entry.useHarmonicVTarget
				? getDominantV7(`sec-target-${entry.targetRoman}`, "Harmonic V7")
				: diatonicSeventhSpec(
						analysis,
						entry.targetDegIdx,
						keyScalePcs,
						`sec-target-${entry.targetRoman}`,
					);
			const targetPc = noteToPitchClass(targetChordSpec.root);
			const domPc = mod12(targetPc + 7);
			const domRoot = cleanRoot(domPc, keyIsFlat ? "flat" : "readable-sharp");
			const dominantChord = makeChordSpec({
				id: `sec-dom-${entry.targetRoman}-${domRoot}`,
				root: domRoot,
				kind: "7",
				romanLabel: entry.romanLabel,
				keyScalePcs,
				preferFlats: keyIsFlat || domRoot.includes("♭"),
				roleTag: entry.romanLabel,
			});

			const vChordForChain = getDominantV7(`sec-chain-v-${entry.targetRoman}`);
			let resolutionSteps: HarmonyChordSpec[];
			if (entry.resolveHomeAfter && entry.targetDegIdx === 4) {
				resolutionSteps = [
					dominantChord,
					targetChordSpec,
					isMajor ? tonicMaj7 : tonicTriad,
				];
			} else if (
				entry.resolveHomeAfter &&
				(entry.targetDegIdx === 1 || entry.targetDegIdx === 3)
			) {
				resolutionSteps = [
					dominantChord,
					targetChordSpec,
					vChordForChain,
					isMajor ? tonicMaj7 : tonicTriad,
				];
			} else {
				resolutionSteps = [dominantChord, targetChordSpec];
			}

			const thirdNote = dominantChord.notes[1] ?? "";
			const seventhNote = dominantChord.notes[3] ?? "";
			const hasBorrowedNote = dominantChord.borrowedNotes.length > 0;
			const leadingToneMove = hasBorrowedNote
				? `Borrowed ${dominantChord.borrowedNotes.join(" & ")} inside ${dominantChord.symbol} (tritone: ${thirdNote} & ${seventhNote}) pulls inward into ${targetChordSpec.symbol}.`
				: `Diatonic dominant 7th: its ${thirdNote} & ${seventhNote} tritone resolves naturally into ${targetChordSpec.symbol} (no out-of-key tones needed).`;

			return {
				id: `secdom-${entry.targetRoman}`,
				romanLabel: entry.romanLabel,
				targetRoman: entry.targetRoman,
				dominantChord,
				targetChord: targetChordSpec,
				resolutionSteps,
				leadingToneMove,
				circleMotionNote:
					domPc === tonicPc
						? `Turns tonic ${tonicNote} into dominant tension pushing counter-clockwise by 5th (up a 4th) to ${targetChordSpec.root}.`
						: `Steps clockwise to ${dominantChord.root} on the Circle, then falls counter-clockwise by 5th into ${targetChordSpec.root}.`,
			};
		},
	);

	// --- 4. Tritone Substitutions ---
	const buildTritonePair = (params: {
		id: string;
		label: string;
		prepChord: HarmonyChordSpec;
		origDom: HarmonyChordSpec;
		targetChord: HarmonyChordSpec;
		subRoman: string;
	}): TritoneSubPair => {
		const { id, label, prepChord, origDom, targetChord, subRoman } = params;
		const origPc = noteToPitchClass(origDom.root);
		const subPc = mod12(origPc + 6);
		const subRoot = cleanRoot(subPc, "flat");
		const tritoneSubChord = makeChordSpec({
			id: `tritone-${id}-${subRoot}`,
			root: subRoot,
			kind: "7",
			romanLabel: subRoman,
			keyScalePcs,
			preferFlats: true,
			roleTag: "Tritone Sub",
		});

		const orig3rd = origDom.notes[1] ?? "";
		const orig7th = origDom.notes[3] ?? "";
		const sub3rd = tritoneSubChord.notes[1] ?? "";
		const sub7th = tritoneSubChord.notes[3] ?? "";

		const sharedTritoneNotes: [string, string] = [
			describeTritoneTone(orig3rd, sub7th),
			describeTritoneTone(orig7th, sub3rd),
		];

		return {
			id,
			label,
			sharedTritoneNotes,
			originalDominant: origDom,
			tritoneSubChord,
			originalProgression: [prepChord, origDom, targetChord],
			subProgression: [prepChord, tritoneSubChord, targetChord],
			bassMotionComparison: describeBassMotionForTritone(
				prepChord,
				origDom,
				tritoneSubChord,
				targetChord,
			),
			tritoneMathNote: `${origDom.symbol} (${orig3rd} & ${orig7th}) and ${tritoneSubChord.symbol} (${sub7th} & ${sub3rd}) share the exact same tritone — placed 180° opposite across the Circle of Fifths.`,
		};
	};

	const prepChordPrimary = diatonicSeventhSpec(
		analysis,
		1,
		keyScalePcs,
		isMajor ? "tri-ii" : "tri-min-ii",
	);
	const origPrimaryV7 = getDominantV7("tri-orig-v");

	const primaryTritoneSub = buildTritonePair({
		id: "primary-bII7",
		label: `Primary ♭II7 → ${isMajor ? "Imaj7" : "im7"}`,
		prepChord: prepChordPrimary,
		origDom: origPrimaryV7,
		targetChord: tonicMaj7,
		subRoman: "♭II7 (subV)",
	});

	const secondarySubSpecs = isMajor
		? [
				{
					targetRoman: "V",
					id: "sub-of-v",
					label: "subV7/V (♭VI7 → V7)",
					subRoman: "♭VI7 (subV/V)",
					prepChord: diatonicSeventhSpec(analysis, 5, keyScalePcs, "tri-vi"),
				},
				{
					targetRoman: "ii",
					id: "sub-of-ii",
					label: "subV7/ii (♭III7 → iim7)",
					subRoman: "♭III7 (subV/ii)",
					prepChord: diatonicSeventhSpec(analysis, 2, keyScalePcs, "tri-iii"),
				},
				{
					targetRoman: "vi",
					id: "sub-of-vi",
					label: "subV7/vi (♭VII7 → vim7)",
					subRoman: "♭VII7 (subV/vi)",
					prepChord: tonicMaj7,
				},
			]
		: [
				{
					targetRoman: "iv",
					id: "min-sub-of-iv",
					label: "subV7/iv (♭V7 → ivm7)",
					subRoman: "♭V7 (subV/iv)",
					prepChord: diatonicSeventhSpec(analysis, 4, keyScalePcs, "tri-min-v"),
				},
				{
					targetRoman: "V",
					id: "min-sub-of-v",
					label: "subV7/V (♭VI7 → V7)",
					subRoman: "♭VI7 (subV/V)",
					prepChord: diatonicSeventhSpec(
						analysis,
						5,
						keyScalePcs,
						"tri-min-bvi",
					),
				},
			];

	const secondarySubs: TritoneSubPair[] = secondarySubSpecs.flatMap((spec) => {
		const sec = secondaryItems.find((s) => s.targetRoman === spec.targetRoman);
		if (!sec) return [];
		return [
			buildTritonePair({
				id: spec.id,
				label: spec.label,
				prepChord: spec.prepChord,
				origDom: sec.dominantChord,
				targetChord: sec.targetChord,
				subRoman: spec.subRoman,
			}),
		];
	});

	// --- 5. Modal Interchange (Borrowed Chords) ---
	const modalInterchangePatterns: ColorHarmonyPattern[] = [];
	const bIIRoot = alterChordRoot(analysis.scaleNotes[1], -1, "flat");
	const bII = makeChordSpec({
		id: "mi-bii",
		root: bIIRoot,
		kind: "major",
		romanLabel: "♭II",
		keyScalePcs,
		preferFlats: true,
		roleTag: "Phrygian",
	});

	if (isMajor) {
		const iv7 = makeChordSpec({
			id: "mi-iv7",
			root: normalizePracticalChordRoot(analysis.chords[3].root, "flat"),
			kind: "m7",
			romanLabel: "iv7",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Aeolian",
		});
		const bVII7Root = alterChordRoot(analysis.scaleNotes[6], -1, "flat");
		const bVII7 = makeChordSpec({
			id: "mi-bvii7",
			root: bVII7Root,
			kind: "7",
			romanLabel: "♭VII7",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Backdoor",
		});
		const bVI = makeChordSpec({
			id: "mi-bvi",
			root: alterChordRoot(analysis.scaleNotes[5], -1, "flat"),
			kind: "major",
			romanLabel: "♭VI",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Aeolian",
		});
		const bVII = makeChordSpec({
			id: "mi-bvii",
			root: bVII7Root,
			kind: "major",
			romanLabel: "♭VII",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Mixolydian",
		});
		const bIII = makeChordSpec({
			id: "mi-biii",
			root: alterChordRoot(analysis.scaleNotes[2], -1, "flat"),
			kind: "major",
			romanLabel: "♭III",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Aeolian",
		});
		const ivTriad = makeChordSpec({
			id: "mi-iv",
			root: analysis.chords[3].root,
			kind: "minor",
			romanLabel: "iv",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Borrowed iv",
		});
		const IVTriad = diatonicTriadSpec(analysis, 3, "mi-IV");
		const V7 = diatonicSeventhSpec(analysis, 4, keyScalePcs, "mi-V7");

		modalInterchangePatterns.push(
			{
				id: "mi-backdoor",
				title: "Backdoor Cadence (iv7 → ♭VII7 → Imaj7)",
				kindLabel: "Jazz / Soul",
				explanation: `Borrows iv7 and ♭VII7 from parallel minor, lifting a whole step (${bVII7.root} → ${tonicMaj7.root}) home instead of jumping from V7.`,
				steps: [iv7, bVII7, tonicMaj7],
				targetStepIndex: 1,
			},
			{
				id: "mi-aeolian-epic",
				title: "Aeolian Fanfare (♭VI → ♭VII → I)",
				kindLabel: "Rock / Film",
				explanation: `Parallel-minor major chords (${bVI.symbol} and ${bVII.symbol}) march upward by whole step onto bright major tonic ${tonicTriad.symbol}.`,
				steps: [bVI, bVII, tonicTriad],
				targetStepIndex: 0,
			},
			{
				id: "mi-biii-iv",
				title: "Borrowed ♭III & Minor Plagal (I → ♭III → IV → iv → I)",
				kindLabel: "Pop / Indie",
				explanation: `Pairs gritty ${bIII.symbol} from parallel minor with the bittersweet IV → iv → I minor plagal close.`,
				steps: [tonicTriad, bIII, IVTriad, ivTriad, tonicTriad],
				targetStepIndex: 1,
			},
			{
				id: "mi-neapolitan",
				title: "Neapolitan ♭II Approach (I → ♭II → V7 → I)",
				kindLabel: "Phrygian / Classical",
				explanation: `Introduces lowered ${bII.symbol} a half-step above tonic, dropping a bold tritone/diminished-3rd onto ${V7.symbol} → ${tonicTriad.symbol}.`,
				steps: [tonicTriad, bII, V7, tonicTriad],
				targetStepIndex: 1,
			},
		);
	} else {
		const i7 = diatonicSeventhSpec(analysis, 0, keyScalePcs, "mi-min-i7");
		const iiHalfDim = diatonicSeventhSpec(
			analysis,
			1,
			keyScalePcs,
			"mi-min-iiø7",
		);
		const ivTriad = diatonicTriadSpec(analysis, 3, "mi-min-iv");
		const harmonicV7 = getDominantV7("mi-min-V7", "Harmonic V7");
		const dorianIV7 = makeChordSpec({
			id: "mi-dorian-iv7",
			root: analysis.chords[3].root,
			kind: "7",
			romanLabel: "IV7",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Dorian ♮6",
		});
		const picardyI = makeChordSpec({
			id: "mi-picardy-I",
			root: tonicNote,
			kind: "major",
			romanLabel: "I (Picardy)",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Picardy ♮3",
		});

		modalInterchangePatterns.push(
			{
				id: "mi-min-dorian",
				title: "Dorian Bright IV (i7 → IV7 → i7)",
				kindLabel: "Dorian Borrow",
				explanation: `Raises ♭6 to ♮6 inside ${dorianIV7.symbol}, trading natural minor's dark iv for warm folk, funk & Schubertian lift.`,
				steps: [i7, dorianIV7, i7],
				targetStepIndex: 1,
			},
			{
				id: "mi-min-phrygian",
				title: "Phrygian Neapolitan ♭II (i → ♭II → V7 → i)",
				kindLabel: "Phrygian / Classical",
				explanation: `Places ${bII.symbol} a half step above tonic ${tonicTriad.symbol} for dramatic minor pre-dominant pull into ${harmonicV7.symbol}.`,
				steps: [tonicTriad, bII, harmonicV7, tonicTriad],
				targetStepIndex: 1,
			},
			{
				id: "mi-min-picardy",
				title: "Picardy Third Ending (iv → V7 → I)",
				kindLabel: "Baroque Close",
				explanation: `Resolves minor-key tension onto a radiant parallel-major ${picardyI.symbol} triad (raising ♭3 to ♮3 at the final cadence).`,
				steps: [ivTriad, harmonicV7, picardyI],
				targetStepIndex: 2,
			},
			{
				id: "mi-min-harmonic",
				title: "Harmonic Minor Cadence (iiø7 → V7 → i)",
				kindLabel: "Leading-Tone Pull",
				explanation: `Pairs half-diminished ${iiHalfDim.symbol} with raised-7th dominant ${harmonicV7.symbol} to lock solidly onto ${tonicTriad.symbol}.`,
				steps: [iiHalfDim, harmonicV7, tonicTriad],
				targetStepIndex: 1,
			},
		);
	}

	// --- 6. Modes & Brightness on the Circle ---
	const modeItems: ModeHarmonyEntry[] = MODE_DEFS.map((def) => {
		const scaleNotes = buildModeScale(tonicNote, def.intervals);
		const scaleMidi = ascendingNotesToMidi(scaleNotes, 60, true);
		const parentKeyLabel =
			def.circleOffset === null
				? def.id === "harmonic-minor"
					? `${tonicNote} Natural Minor + ♮7`
					: `${tonicNote} Natural Minor + ♮6, ♮7`
				: (() => {
						const parentRoot = cleanRoot(
							mod12(
								tonicPc -
									[0, 2, 4, 5, 7, 9, 11][
										[
											"ionian",
											"dorian",
											"phrygian",
											"lydian",
											"mixolydian",
											"aeolian",
											"locrian",
										].indexOf(def.id)
									],
							),
							keyBias,
						);
						return def.id === "ionian"
							? `${tonicNote} Major`
							: `Same notes as ${parentRoot} Major`;
					})();
		return {
			id: `mode-${def.id}`,
			name: `${tonicNote} ${def.name}`,
			family: def.family,
			brightnessTag: def.brightnessTag,
			parentKeyLabel,
			formula: def.formula,
			characteristicDegree: def.charDegree,
			characteristicNote:
				def.id === "melodic-minor"
					? `${scaleNotes[5]} & ${scaleNotes[6]}`
					: scaleNotes[def.charIndex],
			scaleNotes,
			scaleMidi,
			moodNote: def.moodNote,
			vampSteps: def.vamp(tonicNote, scaleNotes, keyScalePcs, keyIsFlat),
		};
	});

	// --- 7. Chromatic Mediants & Film Harmony ---
	const makeMediantPattern = (
		id: string,
		title: string,
		kindLabel: string,
		steps: HarmonyChordSpec[],
		noteSuffix: string,
	): ColorHarmonyPattern => {
		const common = sharedNoteNames(steps[0], steps[1]);
		return {
			id,
			title,
			kindLabel,
			explanation: `Shares ${common.join(" & ")} as a common-tone pivot between ${steps[0].symbol} and ${steps[1].symbol}. ${noteSuffix}`,
			steps,
			targetStepIndex: 1,
		};
	};

	const chromaticMediantPatterns: ColorHarmonyPattern[] = [];
	if (isMajor) {
		const bVI = makeChordSpec({
			id: "cm-maj-bvi",
			root: alterChordRoot(analysis.scaleNotes[5], -1, "flat"),
			kind: "major",
			romanLabel: "♭VI",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Flat Mediant",
		});
		const bIII = makeChordSpec({
			id: "cm-maj-biii",
			root: alterChordRoot(analysis.scaleNotes[2], -1, "flat"),
			kind: "major",
			romanLabel: "♭III",
			keyScalePcs,
			preferFlats: true,
			roleTag: "Flat Mediant",
		});
		const majIII = makeChordSpec({
			id: "cm-maj-iii",
			root: analysis.scaleNotes[2],
			kind: "major",
			romanLabel: "III",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Sharp Mediant",
		});
		const majVI = makeChordSpec({
			id: "cm-maj-vi",
			root: analysis.scaleNotes[5],
			kind: "major",
			romanLabel: "VI",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Sharp Mediant",
		});
		const IV = diatonicTriadSpec(analysis, 3, "cm-IV");
		const V7 = diatonicSeventhSpec(analysis, 4, keyScalePcs, "cm-V7");

		chromaticMediantPatterns.push(
			makeMediantPattern(
				"cm-maj-lower-flat",
				"Lower Flat Mediant (I → ♭VI → I)",
				"Heroic / Wonder",
				[tonicTriad, bVI, tonicTriad],
				"Major 3rd drop adds sweeping cinematic awe while preserving the tonic pitch.",
			),
			makeMediantPattern(
				"cm-maj-upper-flat",
				"Upper Flat Mediant (I → ♭III → ♭VI → V7 → I)",
				"Adventure Fanfare",
				[tonicTriad, bIII, bVI, V7, tonicTriad],
				"Bold brass-style lift through parallel flat mediants before returning home via V7.",
			),
			makeMediantPattern(
				"cm-maj-upper-sharp",
				"Upper Sharp Mediant (I → III → IV → I)",
				"Radiant Lift",
				[tonicTriad, majIII, IV, tonicTriad],
				"Raises the minor 3rd of iii into bright major III — nostalgic, uplifting Romantic shift.",
			),
			makeMediantPattern(
				"cm-maj-lower-sharp",
				"Lower Sharp Mediant (I → VI → IV → V7 → I)",
				"Lush Swell",
				[tonicTriad, majVI, IV, V7, tonicTriad],
				"Turns vi major for a gleaming sudden shift into sharp territory.",
			),
		);
	} else {
		const bviMin = makeChordSpec({
			id: "cm-min-bvi",
			root: analysis.scaleNotes[5],
			kind: "minor",
			romanLabel: "♭vi",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Dark Mediant",
		});
		const biiiMin = makeChordSpec({
			id: "cm-min-biii",
			root: analysis.scaleNotes[2],
			kind: "minor",
			romanLabel: "♭iii",
			keyScalePcs,
			preferFlats: keyIsFlat,
			roleTag: "Dark Mediant",
		});
		const sharpIIIMin = makeChordSpec({
			id: "cm-min-iii",
			root: alterChordRoot(analysis.scaleNotes[2], 1, "sharp"),
			kind: "minor",
			romanLabel: "iii",
			keyScalePcs,
			preferFlats: false,
			roleTag: "Chromatic Mediant",
		});
		const sharpVIMin = makeChordSpec({
			id: "cm-min-vi",
			root: alterChordRoot(analysis.scaleNotes[5], 1, "sharp"),
			kind: "minor",
			romanLabel: "vi",
			keyScalePcs,
			preferFlats: false,
			roleTag: "Chromatic Mediant",
		});
		const iv = diatonicTriadSpec(analysis, 3, "cm-min-iv");
		const harmV7 = getDominantV7("cm-min-V7", "Harmonic V7");

		chromaticMediantPatterns.push(
			makeMediantPattern(
				"cm-min-bvi",
				"Dark Lower Mediant (i → ♭vi → i)",
				"Shadow / Sci-Fi",
				[tonicTriad, bviMin, tonicTriad],
				"Classic film-score minor-3rd shadow that preserves the home key's ♭3 across both chords.",
			),
			makeMediantPattern(
				"cm-min-biii",
				"Upper Minor Mediant (i → ♭iii → i)",
				"Mystery / Drama",
				[tonicTriad, biiiMin, tonicTriad],
				"Lifts a minor 3rd to a dark minor triad — ominous, floating, and unmoored.",
			),
			makeMediantPattern(
				"cm-min-iii",
				"Sharp Upper Mediant (i → iii → i)",
				"Distant Tension",
				[tonicTriad, sharpIIIMin, tonicTriad],
				"Moves a major 3rd up to another minor chord — anchored solely by the shared 5th.",
			),
			makeMediantPattern(
				"cm-min-vi",
				"Sharp Lower Mediant (i → vi → iv → V7 → i)",
				"Noir / Romantic",
				[tonicTriad, sharpVIMin, iv, harmV7, tonicTriad],
				"Steps down a minor 3rd while keeping tonic on top, then resolves cleanly through iv → V7.",
			),
		);
	}

	return {
		chromaticPassing: {
			overview:
				"Chromatic passing chords insert non-diatonic shapes one semitone away from stable chords so bass or inner voices glide smoothly instead of jumping.",
			patterns: chromaticPassingPatterns,
		},
		diminishedHarmony: {
			overview:
				"Symmetrical dim7 chords (stacked minor 3rds: 0·3·6·9) create unstable pulling tension — either walking chromatically upward by half step or acting as a rootless V7♭9 dominant.",
			symmetryFamilyTitle: `3-Semitone Symmetry Family (${symmetryRoots.map((r) => `${r}°7`).join(" = ")})`,
			symmetryNote:
				"All four diminished 7th chords below use the exact same 4 pitch classes — shifting every note up 3 semitones (a minor 3rd) simply puts the next chord tone on bottom.",
			symmetryFamilyChords,
			patterns: dimPatterns,
		},
		secondaryDominants: {
			overview:
				"Turn any diatonic chord into a temporary target by placing a Dominant 7th one fifth clockwise above it on the Circle of Fifths — creating a strong dominant-to-target tritone pull.",
			items: secondaryItems,
		},
		tritoneSubstitutions: {
			overview:
				"Replace any Dominant 7th with the Dominant 7th directly opposite on the Circle of Fifths (+6 semitones / a tritone). Because both chords share the same 3rd & ♭7 tension pair, the fifth leap becomes a smooth chromatic half-step resolution.",
			primary: primaryTritoneSub,
			secondarySubs,
		},
		modalInterchange: {
			overview:
				"Borrow chords directly from parallel modes sharing the same tonic root (e.g. parallel natural minor, Dorian, Phrygian, or major) for instant emotional contrast without leaving home.",
			patterns: modalInterchangePatterns,
		},
		modes: {
			overview:
				"All seven diatonic modes ordered brightest → darkest around the Circle of Fifths on the same root, plus Harmonic and Melodic Minor — each defined by one signature color tone.",
			items: modeItems,
		},
		chromaticMediants: {
			overview:
				"Connect chords whose roots lie a major or minor 3rd apart and share the same quality (major↔major or minor↔minor). One shared common tone glues together bold, cinematic harmonic leaps.",
			patterns: chromaticMediantPatterns,
		},
	};
}
