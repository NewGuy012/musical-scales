export type KeyMode = "major" | "minor";
export type AccidentalPreference = "standard" | "sharps" | "flats";
export type ChordQuality = "major" | "minor" | "diminished";
export type EnharmonicSide = "sharp" | "flat";

interface KeyVariant {
	majorRoot: string;
	minorRoot: string;
	accidentalsCount: number; // positive = sharps, negative = flats, 0 = natural
	side: EnharmonicSide | "neutral";
}

interface CircleSlot {
	index: number; // 0..11 clockwise starting at C (12 o'clock)
	primary: KeyVariant;
	enharmonic?: KeyVariant;
}

export interface DiatonicChord {
	degree: number; // 1..7
	roman: string;
	root: string;
	quality: ChordQuality;
	symbol: string;
	seventhSymbol: string;
	triadNotes: [string, string, string];
	seventhNotes: [string, string, string, string];
	triadMidi: [number, number, number];
	seventhMidi: [number, number, number, number];
	circleIndex: number;
	functionLabel: string;
}

interface KeyNeighborInfo {
	direction: "fourth" | "fifth";
	slotIndex: number;
	mode: KeyMode;
	root: string;
	shortName: string;
	name: string;
	accidentalsCount: number;
	signatureDeltaLabel: string;
	sharedCount: number;
	removedNote: string;
	addedNote: string;
	chordRoman: string;
	chordSymbol: string;
}

export type ProgressionCategory =
	| "Classics & Cadences"
	| "Pop & Rock"
	| "Jazz & Circle"
	| "Classical & Sequence";

export interface ChordProgression {
	id: string;
	name: string;
	label: string;
	category: ProgressionCategory;
	description: string;
	degrees: number[]; // 1-based degrees; -5 indicates Harmonic Minor V
}

interface TonicChordPair {
	major: {
		symbol: string;
		notes: [string, string, string];
		midi: [number, number, number];
		noteLabel?: string;
	};
	minor: {
		symbol: string;
		notes: [string, string, string];
		midi: [number, number, number];
		noteLabel?: string;
	};
}

export interface KeyAnalysis {
	slotIndex: number;
	mode: KeyMode;
	root: string;
	shortName: string;
	name: string;
	accidentalsCount: number;
	accidentals: string[];
	signatureLabel: string;
	scaleNotes: string[];
	scaleMidi: number[];
	chords: DiatonicChord[];
	majorChords: DiatonicChord[];
	minorChords: DiatonicChord[];
	diminishedChord: DiatonicChord;
	harmonicMinorV: DiatonicChord | null;
	tonicPair: TonicChordPair;
	relativeKey: {
		slotIndex: number;
		mode: KeyMode;
		root: string;
		shortName: string;
		name: string;
	};
	parallelKey: {
		slotIndex: number;
		mode: KeyMode;
		root: string;
		shortName: string;
		name: string;
	};
	enharmonicTwin: {
		side: EnharmonicSide;
		root: string;
		shortName: string;
		name: string;
		accidentalsCount: number;
	} | null;
	fourthNeighbor: KeyNeighborInfo;
	fifthNeighbor: KeyNeighborInfo;
	progressions: ChordProgression[];
}

export const LETTERS = ["C", "D", "E", "F", "G", "A", "B"] as const;
export const NATURAL_PC: Record<string, number> = {
	C: 0,
	D: 2,
	E: 4,
	F: 5,
	G: 7,
	A: 9,
	B: 11,
};

export const SHARP_CHROMATIC = [
	"C",
	"C♯",
	"D",
	"D♯",
	"E",
	"F",
	"F♯",
	"G",
	"G♯",
	"A",
	"A♯",
	"B",
] as const;

export const FLAT_CHROMATIC = [
	"C",
	"D♭",
	"D",
	"E♭",
	"E",
	"F",
	"G♭",
	"G",
	"A♭",
	"A",
	"B♭",
	"B",
] as const;

export const READABLE_CHROMATIC = [
	"C",
	"C♯",
	"D",
	"E♭",
	"E",
	"F",
	"F♯",
	"G",
	"G♯",
	"A",
	"B♭",
	"B",
] as const;

const ACCIDENTAL_BY_OFFSET: Record<number, string> = {
	[-2]: "𝄫",
	[-1]: "♭",
	0: "",
	1: "♯",
	2: "𝄪",
};

const SHARP_ORDER = ["F♯", "C♯", "G♯", "D♯", "A♯", "E♯", "B♯"] as const;
const FLAT_ORDER = ["B♭", "E♭", "A♭", "D♭", "G♭", "C♭", "F♭"] as const;

// Circle offsets from tonic slot for scale degrees 1..7 (mode-specific)
const MAJOR_CIRCLE_OFFSETS = [0, 11, 1, 11, 1, 0, 5] as const;
const MINOR_CIRCLE_OFFSETS = [0, 5, 0, 11, 1, 11, 1] as const;

export const CIRCLE_SLOTS: CircleSlot[] = [
	{
		index: 0,
		primary: {
			majorRoot: "C",
			minorRoot: "A",
			accidentalsCount: 0,
			side: "neutral",
		},
	},
	{
		index: 1,
		primary: {
			majorRoot: "G",
			minorRoot: "E",
			accidentalsCount: 1,
			side: "sharp",
		},
	},
	{
		index: 2,
		primary: {
			majorRoot: "D",
			minorRoot: "B",
			accidentalsCount: 2,
			side: "sharp",
		},
	},
	{
		index: 3,
		primary: {
			majorRoot: "A",
			minorRoot: "F♯",
			accidentalsCount: 3,
			side: "sharp",
		},
	},
	{
		index: 4,
		primary: {
			majorRoot: "E",
			minorRoot: "C♯",
			accidentalsCount: 4,
			side: "sharp",
		},
	},
	{
		index: 5,
		primary: {
			majorRoot: "B",
			minorRoot: "G♯",
			accidentalsCount: 5,
			side: "sharp",
		},
		enharmonic: {
			majorRoot: "C♭",
			minorRoot: "A♭",
			accidentalsCount: -7,
			side: "flat",
		},
	},
	{
		index: 6,
		primary: {
			majorRoot: "F♯",
			minorRoot: "D♯",
			accidentalsCount: 6,
			side: "sharp",
		},
		enharmonic: {
			majorRoot: "G♭",
			minorRoot: "E♭",
			accidentalsCount: -6,
			side: "flat",
		},
	},
	{
		index: 7,
		primary: {
			majorRoot: "D♭",
			minorRoot: "B♭",
			accidentalsCount: -5,
			side: "flat",
		},
		enharmonic: {
			majorRoot: "C♯",
			minorRoot: "A♯",
			accidentalsCount: 7,
			side: "sharp",
		},
	},
	{
		index: 8,
		primary: {
			majorRoot: "A♭",
			minorRoot: "F",
			accidentalsCount: -4,
			side: "flat",
		},
	},
	{
		index: 9,
		primary: {
			majorRoot: "E♭",
			minorRoot: "C",
			accidentalsCount: -3,
			side: "flat",
		},
	},
	{
		index: 10,
		primary: {
			majorRoot: "B♭",
			minorRoot: "G",
			accidentalsCount: -2,
			side: "flat",
		},
	},
	{
		index: 11,
		primary: {
			majorRoot: "F",
			minorRoot: "D",
			accidentalsCount: -1,
			side: "flat",
		},
	},
];

const MAJOR_PROGRESSIONS: ChordProgression[] = [
	{
		id: "maj-1451",
		name: "I – IV – V – I",
		label: "Classic Fifths & Fourths",
		category: "Classics & Cadences",
		description:
			"Moves counter-clockwise to the 4th, clockwise to the 5th, and resolves home.",
		degrees: [1, 4, 5, 1],
	},
	{
		id: "maj-1415",
		name: "I – IV – I – V",
		label: "Folk & Country Turnaround",
		category: "Classics & Cadences",
		description:
			"Balances plagal (IV) warmth against dominant (V) tension around the tonic.",
		degrees: [1, 4, 1, 5],
	},
	{
		id: "maj-1564",
		name: "I – V – vi – IV",
		label: "Pop Anthem Loop",
		category: "Pop & Rock",
		description:
			"Alternates between major tonic/dominant/subdominant and the relative minor.",
		degrees: [1, 5, 6, 4],
	},
	{
		id: "maj-6415",
		name: "vi – IV – I – V",
		label: "Modern Ballad / Sensitive Loop",
		category: "Pop & Rock",
		description:
			"Starts on the relative minor before lifting brightly into IV, I, and V.",
		degrees: [6, 4, 1, 5],
	},
	{
		id: "maj-1645",
		name: "I – vi – IV – V",
		label: "50s Doo-Wop Progression",
		category: "Pop & Rock",
		description:
			"Drops to the relative minor before climbing through IV and V.",
		degrees: [1, 6, 4, 5],
	},
	{
		id: "maj-1465",
		name: "I – IV – vi – V",
		label: "Acoustic Anthem",
		category: "Pop & Rock",
		description:
			"Opens with the warm 4th neighbor and delays the 5th until the turnaround.",
		degrees: [1, 4, 6, 5],
	},
	{
		id: "maj-251",
		name: "ii – V – I",
		label: "Jazz Circle Cadence",
		category: "Jazz & Circle",
		description:
			"Walks counter-clockwise by fifths (descending 5ths) from ii through V back to I.",
		degrees: [2, 5, 1],
	},
	{
		id: "maj-1625",
		name: "I – vi – ii – V",
		label: "Rhythm Changes Turnaround",
		category: "Jazz & Circle",
		description:
			"Classic standard turnaround cycling down in fifths through vi, ii, and V.",
		degrees: [1, 6, 2, 5],
	},
	{
		id: "maj-36251",
		name: "iii – vi – ii – V – I",
		label: "Extended Circle Descent",
		category: "Jazz & Circle",
		description:
			"Falls around the Circle of Fifths step by step back to the tonic.",
		degrees: [3, 6, 2, 5, 1],
	},
	{
		id: "maj-4536",
		name: "IV – V – iii – vi",
		label: "Royal Road Progression",
		category: "Classical & Sequence",
		description:
			"Lifting progression beloved in J-Pop, anime, modern pop, and film scoring.",
		degrees: [4, 5, 3, 6],
	},
	{
		id: "maj-canon",
		name: "I – V – vi – iii – IV – I – IV – V",
		label: "Pachelbel Canon Sequence",
		category: "Classical & Sequence",
		description:
			"Baroque descending sequence weaving smoothly across every diatonic triad.",
		degrees: [1, 5, 6, 3, 4, 1, 4, 5],
	},
];

const MINOR_PROGRESSIONS: ChordProgression[] = [
	{
		id: "min-1451",
		name: "i – iv – v – i",
		label: "Natural Minor Cadence",
		category: "Classics & Cadences",
		description:
			"Explores the minor 4th and minor 5th neighbors around the tonic minor.",
		degrees: [1, 4, 5, 1],
	},
	{
		id: "min-251",
		name: "ii° – V – i",
		label: "Harmonic Minor Cadence",
		category: "Jazz & Circle",
		description:
			"Uses the diminished ii° and raised major V to pull strongly back to i.",
		degrees: [2, -5, 1],
	},
	{
		id: "min-1637",
		name: "i – ♭VI – ♭III – ♭VII",
		label: "Epic Minor Loop",
		category: "Pop & Rock",
		description:
			"Weaves between minor tonic and the three bright relative major chords.",
		degrees: [1, 6, 3, 7],
	},
	{
		id: "min-1374",
		name: "i – ♭III – ♭VII – iv",
		label: "Acoustic Minor Folk",
		category: "Pop & Rock",
		description:
			"Lifts to the relative major before stepping down through ♭VII and iv.",
		degrees: [1, 3, 7, 4],
	},
	{
		id: "min-1767",
		name: "i – ♭VII – ♭VI – ♭VII",
		label: "Aeolian Rock Riff",
		category: "Pop & Rock",
		description:
			"Driving natural-minor modal oscillation between i, ♭VII, and ♭VI.",
		degrees: [1, 7, 6, 7],
	},
	{
		id: "min-1473",
		name: "i – iv – ♭VII – ♭III",
		label: "Circle Minor Walk",
		category: "Jazz & Circle",
		description:
			"Steps counter-clockwise around the circle of fifths into the relative major.",
		degrees: [1, 4, 7, 3],
	},
	{
		id: "min-circle-full",
		name: "i – iv – ♭VII – ♭III – ♭VI – ii° – V – i",
		label: "Full Minor Circle Descent",
		category: "Jazz & Circle",
		description:
			"Cycles all the way around the diatonic circle with a harmonic V resolution.",
		degrees: [1, 4, 7, 3, 6, 2, -5, 1],
	},
	{
		id: "min-1765",
		name: "i – ♭VII – ♭VI – V",
		label: "Andalusian Cadence",
		category: "Classical & Sequence",
		description:
			"Descending Spanish / Baroque bass line resolving onto the raised major V.",
		degrees: [1, 7, 6, -5],
	},
	{
		id: "min-1645",
		name: "i – ♭VI – iv – V",
		label: "Dramatic Classical Minor",
		category: "Classical & Sequence",
		description:
			"Emotional minor progression building tension through iv into major V.",
		degrees: [1, 6, 4, -5],
	},
	{
		id: "min-1465",
		name: "i – iv – ♭VI – V",
		label: "Baroque Tension Cadence",
		category: "Classical & Sequence",
		description:
			"Pairs the minor subdominant with ♭VI and a strong harmonic minor dominant.",
		degrees: [1, 4, 6, -5],
	},
];

const MODE_SPECS: Record<
	KeyMode,
	{
		intervals: readonly number[];
		circleOffsets: readonly number[];
		romans: readonly string[];
		qualities: readonly ChordQuality[];
		seventhSuffixes: readonly string[];
		functions: readonly string[];
		progressions: ChordProgression[];
	}
> = {
	major: {
		intervals: [0, 2, 4, 5, 7, 9, 11],
		circleOffsets: MAJOR_CIRCLE_OFFSETS,
		romans: ["I", "ii", "iii", "IV", "V", "vi", "vii°"],
		qualities: [
			"major",
			"minor",
			"minor",
			"major",
			"major",
			"minor",
			"diminished",
		],
		seventhSuffixes: ["maj7", "m7", "m7", "maj7", "7", "m7", "m7♭5"],
		functions: [
			"Tonic",
			"Supertonic",
			"Mediant",
			"Subdominant · 4th",
			"Dominant · 5th",
			"Submediant · Rel. Minor",
			"Leading Tone",
		],
		progressions: MAJOR_PROGRESSIONS,
	},
	minor: {
		intervals: [0, 2, 3, 5, 7, 8, 10],
		circleOffsets: MINOR_CIRCLE_OFFSETS,
		romans: ["i", "ii°", "♭III", "iv", "v", "♭VI", "♭VII"],
		qualities: [
			"minor",
			"diminished",
			"major",
			"minor",
			"minor",
			"major",
			"major",
		],
		seventhSuffixes: ["m7", "m7♭5", "maj7", "m7", "m7", "maj7", "7"],
		functions: [
			"Tonic",
			"Supertonic",
			"Relative Major",
			"Subdominant · 4th",
			"Minor Dominant · 5th",
			"Submediant",
			"Subtonic",
		],
		progressions: MINOR_PROGRESSIONS,
	},
};

export function mod12(n: number): number {
	return ((n % 12) + 12) % 12;
}

export function pcToCircleIndex(pc: number, quality: ChordQuality): number {
	const base = mod12(pc * 7);
	return quality === "minor" ? mod12(base - 3) : base;
}

export function spellNoteOffset(letter: string, offset: number): string | null {
	const acc = Object.hasOwn(ACCIDENTAL_BY_OFFSET, offset)
		? ACCIDENTAL_BY_OFFSET[offset]
		: undefined;
	return acc !== undefined ? `${letter}${acc}` : null;
}

export function noteOffset(note: string): number {
	let offset = 0;
	for (const ch of note.slice(1)) {
		if (ch === "♯" || ch === "#") offset += 1;
		else if (ch === "♭" || ch === "b") offset -= 1;
		else if (ch === "𝄪") offset += 2;
		else if (ch === "𝄫") offset -= 2;
	}
	return offset;
}

export function normalizeAccidentals(raw: string): string {
	return raw.trim().replace(/#/g, "♯").replace(/b/g, "♭");
}

export function splitChordSymbol(raw: string): {
	normalized: string;
	baseSymbol: string;
	bassNote: string | null;
	rootName: string | null;
	suffix: string;
} {
	const normalized = normalizeAccidentals(raw);
	const [baseRaw, bassRaw] = normalized.split("/");
	const baseSymbol = baseRaw?.trim() || normalized;
	const bassNote = bassRaw?.trim() || null;
	const match = /^([A-G][♯♭]?)(.*)$/.exec(baseSymbol);
	return {
		normalized,
		baseSymbol,
		bassNote,
		rootName: match?.[1] ?? null,
		suffix: match?.[2] ?? "",
	};
}

const VALID_NOTE_NAME_RE = /^[A-G](?:[♯#]{1,2}|[♭b]{1,2}|[𝄪𝄫])?$/u;

export function tryNoteToPitchClass(note: string): number | null {
	if (!VALID_NOTE_NAME_RE.test(note)) return null;
	const key = note[0];
	return mod12(NATURAL_PC[key] + noteOffset(note));
}

export function noteToPitchClass(note: string): number {
	const pc = tryNoteToPitchClass(note);
	if (pc === null) {
		throw new Error(`Invalid note name: ${note}`);
	}
	return pc;
}

function formatKeyIdentity(root: string, mode: KeyMode) {
	return {
		root,
		shortName: mode === "major" ? root : `${root}m`,
		name: mode === "major" ? `${root} Major` : `${root} Minor`,
	};
}

export function getChordCardId(chord: DiatonicChord, suffix = ""): string {
	return `${chord.roman}-${chord.symbol}${suffix}`;
}

/** Builds a strictly letter-unique 7-note scale from a root note and semitone intervals. */
export function buildModeScale(
	root: string,
	intervals: readonly number[],
): string[] {
	const rootLetterIdx = LETTERS.indexOf(root[0] as (typeof LETTERS)[number]);
	if (rootLetterIdx === -1) {
		throw new Error(`Invalid root note: ${root}`);
	}
	const rootPc = noteToPitchClass(root);

	return intervals.map((semitones, idx) => {
		const letter = LETTERS[(rootLetterIdx + idx) % 7];
		const targetPc = mod12(rootPc + semitones);
		let diff = mod12(targetPc - NATURAL_PC[letter]);
		if (diff > 6) diff -= 12;
		return spellNoteOffset(letter, diff) ?? letter;
	});
}

export function buildScale(root: string, mode: KeyMode): string[] {
	return buildModeScale(root, MODE_SPECS[mode].intervals);
}

export function ascendingNotesToMidi(
	notes: readonly string[],
	baseMidi = 60,
	appendOctaveRoot = false,
): number[] {
	if (notes.length === 0) return [];
	const result = [baseMidi + noteToPitchClass(notes[0])];

	for (let i = 1; i < notes.length; i++) {
		const pc = noteToPitchClass(notes[i]);
		const prev = result[i - 1];
		const step = mod12(pc - mod12(prev)) || 12;
		result.push(prev + step);
	}
	if (appendOctaveRoot) {
		result.push(result[0] + 12);
	}
	return result;
}

function formatChordSymbol(root: string, quality: ChordQuality): string {
	if (quality === "major") return root;
	if (quality === "minor") return `${root}m`;
	return `${root}°`;
}

function formatKeySignatureLabel(accidentalsCount: number): string {
	if (accidentalsCount === 0) return "0 sharps / 0 flats";
	const abs = Math.abs(accidentalsCount);
	const unit = accidentalsCount > 0 ? "sharp" : "flat";
	return `${abs} ${unit}${abs === 1 ? "" : "s"}`;
}

export function formatShortSignature(accidentalsCount: number): string {
	if (accidentalsCount === 0) return "0";
	return `${Math.abs(accidentalsCount)}${accidentalsCount > 0 ? "♯" : "♭"}`;
}

function getSignatureAccidentals(accidentalsCount: number): string[] {
	if (accidentalsCount === 0) return [];
	return (accidentalsCount > 0 ? SHARP_ORDER : FLAT_ORDER).slice(
		0,
		Math.abs(accidentalsCount),
	);
}

export function resolveSlotVariant(
	slotIndex: number,
	preference: AccidentalPreference = "standard",
	slotSideOverrides: Partial<Record<number, EnharmonicSide>> = {},
): KeyVariant {
	const slot = CIRCLE_SLOTS[mod12(slotIndex)];
	if (!slot.enharmonic) return slot.primary;

	const targetSide =
		slotSideOverrides[slot.index] ??
		(preference === "sharps"
			? "sharp"
			: preference === "flats"
				? "flat"
				: null);

	if (targetSide) {
		return slot.primary.side === targetSide ? slot.primary : slot.enharmonic;
	}
	return slot.primary;
}

function alterNote(note: string, delta: number): string {
	return spellNoteOffset(note[0], noteOffset(note) + delta) ?? note;
}

function buildDiatonicChord(
	scaleNotes: string[],
	degreeIndex: number,
	mode: KeyMode,
	slotIndex: number,
): DiatonicChord {
	const spec = MODE_SPECS[mode];
	const root = scaleNotes[degreeIndex];
	const quality = spec.qualities[degreeIndex];
	const triadNotes: [string, string, string] = [
		root,
		scaleNotes[(degreeIndex + 2) % 7],
		scaleNotes[(degreeIndex + 4) % 7],
	];
	const seventhNotes: [string, string, string, string] = [
		...triadNotes,
		scaleNotes[(degreeIndex + 6) % 7],
	];

	return {
		degree: degreeIndex + 1,
		roman: spec.romans[degreeIndex],
		root,
		quality,
		symbol: formatChordSymbol(root, quality),
		seventhSymbol: `${root}${spec.seventhSuffixes[degreeIndex]}`,
		triadNotes,
		seventhNotes,
		triadMidi: ascendingNotesToMidi(triadNotes) as [number, number, number],
		seventhMidi: ascendingNotesToMidi(seventhNotes) as [
			number,
			number,
			number,
			number,
		],
		circleIndex: mod12(slotIndex + spec.circleOffsets[degreeIndex]),
		functionLabel: spec.functions[degreeIndex],
	};
}

function buildHarmonicMinorV(
	scaleNotes: string[],
	slotIndex: number,
): DiatonicChord {
	const root = scaleNotes[4];
	const triadNotes: [string, string, string] = [
		root,
		alterNote(scaleNotes[6], 1),
		scaleNotes[1],
	];
	const seventhNotes: [string, string, string, string] = [
		...triadNotes,
		scaleNotes[3],
	];

	return {
		degree: 5,
		roman: "V",
		root,
		quality: "major",
		symbol: root,
		seventhSymbol: `${root}7`,
		triadNotes,
		seventhNotes,
		triadMidi: ascendingNotesToMidi(triadNotes) as [number, number, number],
		seventhMidi: ascendingNotesToMidi(seventhNotes) as [
			number,
			number,
			number,
			number,
		],
		circleIndex: mod12(slotIndex + 1),
		functionLabel: "Harmonic Dominant · 5th",
	};
}

function computeNeighborInfo(
	direction: "fourth" | "fifth",
	currentSlotIndex: number,
	currentScaleNotes: string[],
	currentAccCount: number,
	mode: KeyMode,
	preference: AccidentalPreference,
	slotSideOverrides: Partial<Record<number, EnharmonicSide>>,
): KeyNeighborInfo {
	const targetSlotIndex = mod12(
		direction === "fifth" ? currentSlotIndex + 1 : currentSlotIndex - 1,
	);
	const targetVariant = resolveSlotVariant(
		targetSlotIndex,
		preference,
		slotSideOverrides,
	);
	const targetRoot =
		mode === "major" ? targetVariant.majorRoot : targetVariant.minorRoot;
	const targetScaleNotes = buildScale(targetRoot, mode);

	const currPcs = currentScaleNotes.map(noteToPitchClass);
	const targetPcs = targetScaleNotes.map(noteToPitchClass);

	const sharedCount = currPcs.filter((pc) => targetPcs.includes(pc)).length;
	const removedIdx = currPcs.findIndex((pc) => !targetPcs.includes(pc));
	const addedIdx = targetPcs.findIndex((pc) => !currPcs.includes(pc));

	const delta = targetVariant.accidentalsCount - currentAccCount;
	let signatureDeltaLabel: string;
	if (
		currentAccCount >= 0 &&
		targetVariant.accidentalsCount > currentAccCount
	) {
		signatureDeltaLabel = `+${delta}♯`;
	} else if (
		currentAccCount <= 0 &&
		targetVariant.accidentalsCount < currentAccCount
	) {
		signatureDeltaLabel = `+${Math.abs(delta)}♭`;
	} else if (delta === 1) {
		signatureDeltaLabel = "-1♭";
	} else if (delta === -1) {
		signatureDeltaLabel = "-1♯";
	} else {
		signatureDeltaLabel = `${formatShortSignature(currentAccCount)} → ${formatShortSignature(targetVariant.accidentalsCount)}`;
	}

	const identity = formatKeyIdentity(targetRoot, mode);
	const chordRoman =
		mode === "major"
			? direction === "fourth"
				? "IV"
				: "V"
			: direction === "fourth"
				? "iv"
				: "v";

	return {
		direction,
		slotIndex: targetSlotIndex,
		mode,
		...identity,
		accidentalsCount: targetVariant.accidentalsCount,
		signatureDeltaLabel,
		sharedCount,
		removedNote: currentScaleNotes[removedIdx] ?? "",
		addedNote: targetScaleNotes[addedIdx] ?? "",
		chordRoman,
		chordSymbol: identity.shortName,
	};
}

export function analyzeKey(
	slotIndex: number,
	mode: KeyMode,
	preference: AccidentalPreference = "standard",
	slotSideOverrides: Partial<Record<number, EnharmonicSide>> = {},
): KeyAnalysis {
	const idx = mod12(slotIndex);
	const slot = CIRCLE_SLOTS[idx];
	const variant = resolveSlotVariant(idx, preference, slotSideOverrides);
	const root = mode === "major" ? variant.majorRoot : variant.minorRoot;
	const identity = formatKeyIdentity(root, mode);
	const scaleNotes = buildScale(root, mode);
	const scaleMidi = ascendingNotesToMidi(scaleNotes, 60, true);

	const chords = scaleNotes.map((_, degreeIndex) =>
		buildDiatonicChord(scaleNotes, degreeIndex, mode, idx),
	);
	const majorChords = chords.filter((c) => c.quality === "major");
	const minorChords = chords.filter((c) => c.quality === "minor");
	const diminishedChord = chords.find((c) => c.quality === "diminished")!;
	const harmonicMinorV =
		mode === "minor" ? buildHarmonicMinorV(scaleNotes, idx) : null;

	const oppositeMode: KeyMode = mode === "major" ? "minor" : "major";
	const parallelSlotIdx = mod12(idx + (mode === "major" ? -3 : 3));
	const parallelSlot = CIRCLE_SLOTS[parallelSlotIdx];
	const parallelVariants = parallelSlot.enharmonic
		? [parallelSlot.primary, parallelSlot.enharmonic]
		: [parallelSlot.primary];
	const getOppRoot = (v: KeyVariant) =>
		oppositeMode === "major" ? v.majorRoot : v.minorRoot;
	const exactParallel =
		parallelVariants.find((v) => getOppRoot(v) === root) ?? null;
	const parallelRoot = getOppRoot(
		exactParallel ??
			parallelVariants.find((v) => v.side === variant.side) ??
			parallelSlot.primary,
	);

	const relativeRoot =
		oppositeMode === "major" ? variant.majorRoot : variant.minorRoot;

	const extractTriad = (scale: string[]): [string, string, string] => [
		scale[0],
		scale[2],
		scale[4],
	];

	const cleanMajorNotes =
		mode === "major"
			? chords[0].triadNotes
			: extractTriad(buildScale(parallelRoot, "major"));
	const cleanMinorNotes =
		mode === "minor"
			? chords[0].triadNotes
			: extractTriad(buildScale(parallelRoot, "minor"));

	const enharmonicVariant = slot.enharmonic
		? variant === slot.primary
			? slot.enharmonic
			: slot.primary
		: null;

	return {
		slotIndex: idx,
		mode,
		...identity,
		accidentalsCount: variant.accidentalsCount,
		accidentals: getSignatureAccidentals(variant.accidentalsCount),
		signatureLabel: formatKeySignatureLabel(variant.accidentalsCount),
		scaleNotes,
		scaleMidi,
		chords,
		majorChords,
		minorChords,
		diminishedChord,
		harmonicMinorV,
		tonicPair: {
			major: {
				symbol: mode === "minor" && !exactParallel ? parallelRoot : root,
				notes: cleanMajorNotes,
				midi: ascendingNotesToMidi(cleanMajorNotes) as [number, number, number],
				noteLabel:
					mode === "minor" && !exactParallel
						? `Respelling of ${root} (${parallelRoot})`
						: undefined,
			},
			minor: {
				symbol:
					mode === "major" && !exactParallel ? `${parallelRoot}m` : `${root}m`,
				notes: cleanMinorNotes,
				midi: ascendingNotesToMidi(cleanMinorNotes) as [number, number, number],
				noteLabel:
					mode === "major" && !exactParallel
						? `Respelling of ${root}m (${parallelRoot}m)`
						: undefined,
			},
		},
		relativeKey: {
			slotIndex: idx,
			mode: oppositeMode,
			...formatKeyIdentity(relativeRoot, oppositeMode),
		},
		parallelKey: {
			slotIndex: parallelSlotIdx,
			mode: oppositeMode,
			...formatKeyIdentity(parallelRoot, oppositeMode),
		},
		enharmonicTwin: enharmonicVariant
			? {
					side: enharmonicVariant.side as EnharmonicSide,
					...formatKeyIdentity(
						mode === "major"
							? enharmonicVariant.majorRoot
							: enharmonicVariant.minorRoot,
						mode,
					),
					accidentalsCount: enharmonicVariant.accidentalsCount,
				}
			: null,
		fourthNeighbor: computeNeighborInfo(
			"fourth",
			idx,
			scaleNotes,
			variant.accidentalsCount,
			mode,
			preference,
			slotSideOverrides,
		),
		fifthNeighbor: computeNeighborInfo(
			"fifth",
			idx,
			scaleNotes,
			variant.accidentalsCount,
			mode,
			preference,
			slotSideOverrides,
		),
		progressions: MODE_SPECS[mode].progressions,
	};
}
