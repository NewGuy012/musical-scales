import {
	type AccidentalPreference,
	type ChordQuality,
	FLAT_CHROMATIC,
	type KeyAnalysis,
	type KeyMode,
	SHARP_CHROMATIC,
	analyzeKey,
	mod12,
	normalizeAccidentals,
	noteToPitchClass,
	pcToCircleIndex,
	resolveSlotVariant,
	splitChordSymbol,
} from "../theory/circleOfFifths";
import {
	CHORD_INTERVAL_MAP,
	CHORD_VARIATION_BY_KIND,
	type GuitarChordKind,
	buildChordVariation,
} from "../theory/guitarFretboard";

interface WeightedPitchEvent {
	midi: number;
	offsetTicks: number;
	durationTicks: number;
}

export interface InferredHarmony {
	chordSymbol: string;
	roman: string;
	quality: ChordQuality;
	guitarKind: GuitarChordKind;
	chordNotes: string[];
	circleDegree: number;
	circleSlotIndex: number;
}

// Krumhansl-Schmuckler major & minor key-profile weights (C = index 0)
const MAJOR_PROFILE = [
	6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88,
] as const;
const MINOR_PROFILE = [
	6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17,
] as const;

const CHORD_TEMPLATES: readonly {
	kind: GuitarChordKind;
	intervals: readonly number[];
	requiredPcs: readonly number[];
	complexityPenalty: number;
}[] = (
	[
		{ kind: "major", requiredPcs: [0, 4], complexityPenalty: 0 },
		{ kind: "minor", requiredPcs: [0, 3], complexityPenalty: 0 },
		{ kind: "7", requiredPcs: [0, 4, 10], complexityPenalty: 0.14 },
		{ kind: "maj7", requiredPcs: [0, 4, 11], complexityPenalty: 0.2 },
		{ kind: "m7", requiredPcs: [0, 3, 10], complexityPenalty: 0.16 },
		{ kind: "diminished", requiredPcs: [0, 3, 6], complexityPenalty: 0.15 },
		{ kind: "dim7", requiredPcs: [0, 3, 6, 9], complexityPenalty: 0.28 },
		{ kind: "m7♭5", requiredPcs: [0, 3, 6, 10], complexityPenalty: 0.25 },
		{ kind: "add9", requiredPcs: [0, 4, 2], complexityPenalty: 0.25 },
		{ kind: "sus4", requiredPcs: [0, 5, 7], complexityPenalty: 0.24 },
		{ kind: "sus2", requiredPcs: [0, 2, 7], complexityPenalty: 0.26 },
		{ kind: "aug", requiredPcs: [0, 4, 8], complexityPenalty: 0.3 },
	] as const
).map((spec) => ({
	...spec,
	intervals: Object.keys(CHORD_INTERVAL_MAP[spec.kind]).map(Number),
}));

function pearsonCorrelation(
	hist: readonly number[],
	profile: readonly number[],
	shift: number,
): number {
	let sumX = 0;
	let sumY = 0;
	for (let i = 0; i < 12; i++) {
		sumX += hist[(i + shift) % 12];
		sumY += profile[i];
	}
	const meanX = sumX / 12;
	const meanY = sumY / 12;
	let num = 0;
	let denX = 0;
	let denY = 0;
	for (let i = 0; i < 12; i++) {
		const dx = hist[(i + shift) % 12] - meanX;
		const dy = profile[i] - meanY;
		num += dx * dy;
		denX += dx * dx;
		denY += dy * dy;
	}
	const den = Math.sqrt(denX * denY);
	return den > 1e-9 ? num / den : 0;
}

interface KeySignatureResolution {
	keySlot: number;
	keyMode: KeyMode;
	keyLabel: string;
}

interface DetectKeyOptions {
	harmonies?: readonly { chordSymbol: string }[];
	candidates?: ReadonlyArray<{ rootPc: number; mode: KeyMode }>;
}

export function resolveKeySignatureFromRootPc(
	rootPc: number,
	mode: KeyMode,
	preferFlatsOrPref: boolean | AccidentalPreference = false,
): KeySignatureResolution {
	const keySlot = pcToCircleIndex(mod12(rootPc), mode);
	const pref: AccidentalPreference =
		typeof preferFlatsOrPref === "string"
			? preferFlatsOrPref
			: preferFlatsOrPref
				? "flats"
				: "standard";
	const variant = resolveSlotVariant(keySlot, pref);
	const root = mode === "major" ? variant.majorRoot : variant.minorRoot;
	return {
		keySlot,
		keyMode: mode,
		keyLabel: `${root} ${mode === "major" ? "Major" : "Minor"}`,
	};
}

export function parseExplicitKeyOption(
	keyRaw: string,
): KeySignatureResolution | null {
	const cleaned = normalizeAccidentals(keyRaw);
	const match = /^([A-G][♯♭]?)\s*(major|maj|minor|min|m)?$/i.exec(cleaned);
	if (!match) return null;
	const [, rootToken, modeToken] = match;
	const rootName = rootToken[0].toUpperCase() + rootToken.slice(1);
	const modeLower = (modeToken ?? "").toLowerCase();
	const mode: KeyMode =
		modeLower === "m" || modeLower === "min" || modeLower === "minor"
			? "minor"
			: "major";
	const rootPc = noteToPitchClass(rootName);
	const pref: AccidentalPreference = rootName.includes("♯")
		? "sharps"
		: rootName.includes("♭")
			? "flats"
			: "standard";
	return resolveKeySignatureFromRootPc(rootPc, mode, pref);
}

interface ClassifiedHarmonyForKey {
	rootPc: number;
	quality: ChordQuality;
	isPowerOrSus: boolean;
}

function scoreHarmoniesForKeyCandidate(
	harmonies: readonly ClassifiedHarmonyForKey[],
	tonicPc: number,
	mode: KeyMode,
): number {
	if (harmonies.length === 0) return 0;
	const ka = analyzeKey(pcToCircleIndex(tonicPc, mode), mode);
	const diatonicQualityByPc = new Map<number, ChordQuality>();
	for (const chord of ka.chords) {
		diatonicQualityByPc.set(noteToPitchClass(chord.root), chord.quality);
	}

	let sum = 0;
	for (const h of harmonies) {
		const offset = mod12(h.rootPc - tonicPc);
		if (offset === 0 && (h.isPowerOrSus || h.quality === mode)) {
			sum += h.isPowerOrSus ? 0.6 : 1.0;
		} else if (offset === 7 && (h.quality === "major" || h.isPowerOrSus)) {
			sum += h.isPowerOrSus ? 0.4 : 0.65;
		} else if (offset === 5 && (h.quality === mode || h.isPowerOrSus)) {
			sum += 0.45;
		} else {
			const diatonicQuality = diatonicQualityByPc.get(h.rootPc);
			if (
				diatonicQuality === h.quality ||
				(h.isPowerOrSus && diatonicQuality !== undefined)
			) {
				sum += 0.3;
			}
		}
	}

	let anchor = 0;
	const first = harmonies[0];
	const last = harmonies[harmonies.length - 1];
	if (first && first.rootPc === tonicPc) {
		if (first.quality === mode && !first.isPowerOrSus) anchor += 0.35;
		else if (first.isPowerOrSus) anchor += 0.2;
	}
	if (last && last.rootPc === tonicPc) {
		if (last.quality === mode && !last.isPowerOrSus) anchor += 0.25;
		else if (last.isPowerOrSus) anchor += 0.15;
	}

	return sum / harmonies.length + anchor;
}

export function detectKeyFromEvents(
	events: readonly WeightedPitchEvent[],
	preferFlats = false,
	options?: DetectKeyOptions,
): KeySignatureResolution {
	const hist = new Array<number>(12).fill(0);
	for (const ev of events) {
		const weight = Math.max(1, ev.durationTicks) * (ev.midi < 55 ? 1.25 : 1);
		hist[mod12(ev.midi)] += weight;
	}
	const total = hist.reduce((s, v) => s + v, 0);

	const parsedHarmonies: ClassifiedHarmonyForKey[] = [];
	for (const mark of options?.harmonies ?? []) {
		const parsed = parseChordSymbolBase(mark.chordSymbol);
		if (!parsed) continue;
		const isPowerOrSus =
			parsed.suffix === "5" || parsed.suffix.startsWith("sus");
		const quality = CHORD_VARIATION_BY_KIND[parsed.kind].quality;
		parsedHarmonies.push({
			rootPc: parsed.rootPc,
			quality,
			isPowerOrSus,
		});
	}

	const candidates =
		options?.candidates && options.candidates.length > 0
			? options.candidates
			: Array.from({ length: 12 }, (_, pc) => [
					{ rootPc: pc, mode: "major" as const },
					{ rootPc: pc, mode: "minor" as const },
				]).flat();

	if (total <= 0 && parsedHarmonies.length === 0) {
		const first = candidates[0] ?? { rootPc: 0, mode: "major" as const };
		return resolveKeySignatureFromRootPc(first.rootPc, first.mode, preferFlats);
	}

	let bestScore = -Infinity;
	let bestPc = candidates[0]?.rootPc ?? 0;
	let bestMode: KeyMode = candidates[0]?.mode ?? "major";

	for (const cand of candidates) {
		const pc = mod12(cand.rootPc);
		const pitchScore =
			total > 0
				? pearsonCorrelation(
						hist,
						cand.mode === "major" ? MAJOR_PROFILE : MINOR_PROFILE,
						pc,
					)
				: 0;
		const harmonyScore = scoreHarmoniesForKeyCandidate(
			parsedHarmonies,
			pc,
			cand.mode,
		);
		const score = pitchScore + harmonyScore;
		if (score > bestScore) {
			bestScore = score;
			bestPc = pc;
			bestMode = cand.mode;
		}
	}

	return resolveKeySignatureFromRootPc(bestPc, bestMode, preferFlats);
}

const MAJOR_ROMAN_UPPER_BY_OFFSET: Record<number, string> = {
	0: "I",
	1: "♭II",
	2: "II",
	3: "♭III",
	4: "III",
	5: "IV",
	6: "♯IV",
	7: "V",
	8: "♭VI",
	9: "VI",
	10: "♭VII",
	11: "VII",
};

const MINOR_ROMAN_UPPER_BY_OFFSET: Record<number, string> = {
	0: "I",
	1: "♭II",
	2: "II",
	3: "♭III",
	4: "III",
	5: "IV",
	6: "♯IV",
	7: "V",
	8: "♭VI",
	9: "VI",
	10: "♭VII",
	11: "VII",
};

const DEGREE_NUMERALS_UPPER = [
	"I",
	"II",
	"III",
	"IV",
	"V",
	"VI",
	"VII",
] as const;

const CHROMATIC_OFFSETS = new Set([1, 3, 6, 8, 10]);

function toLowerRomanPreservingAccidentals(romanUpper: string): string {
	return romanUpper.replace(/[IV]+/g, (m) => m.toLowerCase());
}

/** Respells a note against a preferred list (e.g. chord tones or key scale notes) if enharmonically equal. */
function respellByPitchClass(
	note: string,
	preferredNotes: readonly string[],
): string {
	const pc = noteToPitchClass(note);
	const exact = preferredNotes.find((n) => n === note);
	if (exact) return exact;
	return preferredNotes.find((n) => noteToPitchClass(n) === pc) ?? note;
}

function resolveBaseUpperRoman(
	offset: number,
	keyMode: KeyMode,
	quality: ChordQuality,
	rootName?: string,
	keyAnalysis?: KeyAnalysis,
): string {
	if (keyMode === "minor") {
		if (offset === 1 && quality === "diminished") return "♯I";
		if (offset === 4 && quality === "diminished") return "♯III";
		if (offset === 6 && quality === "diminished") return "♯IV";
		if (offset === 8 && quality === "diminished") return "♯V";
		if (offset === 11) return "VII";
		if (offset === 3) return "♭III";
		if (offset === 8) return "♭VI";
		if (offset === 10) return "♭VII";
		return MINOR_ROMAN_UPPER_BY_OFFSET[offset] ?? "I";
	}
	if (rootName && keyAnalysis && CHROMATIC_OFFSETS.has(offset)) {
		const rootLetter = rootName[0];
		const degIdx = keyAnalysis.scaleNotes.findIndex((n) => n[0] === rootLetter);
		if (degIdx >= 0) {
			const scalePc = noteToPitchClass(keyAnalysis.scaleNotes[degIdx]);
			const delta = mod12(
				offset - mod12(scalePc - noteToPitchClass(keyAnalysis.root)),
			);
			if (delta === 1) return `♯${DEGREE_NUMERALS_UPPER[degIdx]}`;
			if (delta === 11) return `♭${DEGREE_NUMERALS_UPPER[degIdx]}`;
		}
	}
	if (offset === 1 && quality === "diminished") return "♯I";
	if (offset === 8 && quality === "diminished") return "♯V";
	return MAJOR_ROMAN_UPPER_BY_OFFSET[offset] ?? "I";
}

function inferRomanNumeral(
	tonicPc: number,
	keyMode: KeyMode,
	rootPc: number,
	quality: ChordQuality,
	kind: GuitarChordKind,
	options?: {
		rootName?: string;
		keyAnalysis?: KeyAnalysis;
		isPower?: boolean;
		isSus?: boolean;
	},
): { roman: string; circleDegree: number; effectiveQuality: ChordQuality } {
	const offset = mod12(rootPc - tonicPc);
	const degreeMap: Record<number, number> = {
		0: 1,
		1: 2,
		2: 2,
		3: 3,
		4: 3,
		5: 4,
		6: 4,
		7: 5,
		8: 6,
		9: 6,
		10: 7,
		11: 7,
	};
	const circleDegree = degreeMap[offset] ?? 1;

	// Power chords (5) and suspended chords (sus4/sus2) have no 3rd; align
	// their UI quality and Roman case with minor-key tonic/subdominant context.
	const isThirdless = Boolean(options?.isPower || options?.isSus);
	let effectiveQuality: ChordQuality = quality;
	if (isThirdless && keyMode === "minor" && (offset === 0 || offset === 5)) {
		effectiveQuality = "minor";
	}

	const baseUpper = resolveBaseUpperRoman(
		offset,
		keyMode,
		effectiveQuality,
		options?.rootName,
		options?.keyAnalysis,
	);

	if (options?.isPower) {
		const stem =
			effectiveQuality === "minor"
				? toLowerRomanPreservingAccidentals(baseUpper)
				: baseUpper;
		return { roman: `${stem}5`, circleDegree, effectiveQuality };
	}

	if (options?.isSus) {
		const susSuffix = kind === "sus2" ? "sus2" : "sus4";
		const stem =
			effectiveQuality === "minor"
				? toLowerRomanPreservingAccidentals(baseUpper)
				: baseUpper;
		return { roman: `${stem}${susSuffix}`, circleDegree, effectiveQuality };
	}

	if (effectiveQuality === "diminished") {
		const dimSuffix = kind === "dim7" ? "°7" : kind === "m7♭5" ? "ø7" : "°";
		return {
			roman: `${toLowerRomanPreservingAccidentals(baseUpper)}${dimSuffix}`,
			circleDegree,
			effectiveQuality,
		};
	}

	if (effectiveQuality === "minor") {
		const minorSuffix =
			kind === "m7"
				? "7"
				: kind === "m(maj7)"
					? "(maj7)"
					: kind === "m6"
						? "6"
						: "";
		return {
			roman: `${toLowerRomanPreservingAccidentals(baseUpper)}${minorSuffix}`,
			circleDegree,
			effectiveQuality,
		};
	}

	// Secondary dominants (V/x, V7/x) are promoted contextually in barTheoryAnalyzer
	// when the chord actually resolves down a fifth (avoiding false positives like C♯7 -> D).
	const majorSuffix =
		kind === "7" ? "7" : kind === "maj7" ? "maj7" : kind === "aug" ? "+" : "";
	return {
		roman: `${baseUpper}${majorSuffix}`,
		circleDegree,
		effectiveQuality,
	};
}

export interface InferHarmonyOptions {
	/** Window length in ticks — clamps cross-bar ties/anticipations to what sounds inside this window. */
	windowDurationTicks?: number;
	/** Previous chord for harmonic continuity on sparse or ambiguous windows. */
	prevHarmony?: InferredHarmony | null;
}

interface WindowPitchFeatures {
	normalized: number[];
	soundingPcCount: number;
	lowestPc: number;
	openingBassPc: number;
}

interface ScoredCandidate {
	rootPc: number;
	kind: GuitarChordKind;
	score: number;
}

const PRESENCE_THRESHOLD = 0.035;

function extractWindowFeatures(
	events: readonly WeightedPitchEvent[],
	windowStartTicks: number,
	ticksPerQuarter: number,
	windowDurationTicks?: number,
): WindowPitchFeatures | null {
	const pcWeights = new Array<number>(12).fill(0);
	let lowestMidi = Infinity;
	let lowestPc = 0;
	let openingLowestMidi = Infinity;
	let openingBassPc = 0;
	const openingSpanTicks =
		windowDurationTicks !== undefined
			? Math.min(ticksPerQuarter * 1.5, windowDurationTicks / 2)
			: ticksPerQuarter * 1.5;

	let hasSound = false;
	for (const ev of events) {
		const relTicks = Math.max(0, ev.offsetTicks - windowStartTicks);
		const effectiveDur =
			windowDurationTicks !== undefined
				? Math.min(
						ev.durationTicks,
						Math.max(0, windowDurationTicks - relTicks),
					)
				: ev.durationTicks;
		if (effectiveDur <= 0) continue;

		hasSound = true;
		const beatWeight = relTicks % ticksPerQuarter === 0 ? 1.35 : 1.0;
		const downbeatWeight = relTicks === 0 ? 1.45 : 1.0;
		// Cap pedal duration weight at 2 quarters so one held bass note doesn't drown out upper arpeggios.
		const durWeight = Math.min(
			2.0,
			Math.max(0.25, effectiveDur / ticksPerQuarter),
		);
		const pc = mod12(ev.midi);
		pcWeights[pc] += durWeight * beatWeight * downbeatWeight;

		if (ev.midi < lowestMidi) {
			lowestMidi = ev.midi;
			lowestPc = pc;
		}
		if (relTicks < openingSpanTicks && ev.midi < openingLowestMidi) {
			openingLowestMidi = ev.midi;
			openingBassPc = pc;
		}
	}

	if (!hasSound) return null;
	if (openingLowestMidi === Infinity) openingBassPc = lowestPc;

	const totalWeight = pcWeights.reduce((a, b) => a + b, 0) || 1;
	const normalized = pcWeights.map((w) => w / totalWeight);
	let soundingPcCount = 0;
	for (let pc = 0; pc < 12; pc++) {
		if (normalized[pc] > PRESENCE_THRESHOLD) soundingPcCount++;
	}
	return { normalized, soundingPcCount, lowestPc, openingBassPc };
}

function scoreChordCandidate(
	rootPc: number,
	tmpl: (typeof CHORD_TEMPLATES)[number],
	features: WindowPitchFeatures,
	scalePcSet: ReadonlySet<number>,
	prevInfo: { rootPc: number; kind: GuitarChordKind } | null,
	allowIncompleteExtended = false,
): number {
	const { normalized, soundingPcCount, lowestPc, openingBassPc } = features;
	const toneSet = new Set(tmpl.intervals.map((i) => mod12(rootPc + i)));

	let presentReq = 0;
	for (const req of tmpl.requiredPcs) {
		if (normalized[mod12(rootPc + req)] > PRESENCE_THRESHOLD) presentReq++;
	}
	const missingReq = tmpl.requiredPcs.length - presentReq;
	// Never hallucinate 7th/dim/aug/add9/sus chords when a defining required tone is absent.
	if (
		!allowIncompleteExtended &&
		tmpl.requiredPcs.length >= 3 &&
		missingReq > 0
	) {
		return -Infinity;
	}
	const rootPresent = normalized[rootPc] > PRESENCE_THRESHOLD;

	// Complete dominant 7th chords treat their natural 9th (+2) as a consonant extension (e.g. A9 / D9).
	const ninthPc =
		tmpl.kind === "7" && missingReq === 0 ? mod12(rootPc + 2) : -1;

	let inChordWeight = 0;
	let outDiatonicWeight = 0;
	let outChromaticWeight = 0;
	for (let pc = 0; pc < 12; pc++) {
		if (toneSet.has(pc)) inChordWeight += normalized[pc];
		else if (pc === ninthPc) inChordWeight += normalized[pc] * 0.85;
		else if (scalePcSet.has(pc)) outDiatonicWeight += normalized[pc];
		else outChromaticWeight += normalized[pc];
	}

	const coverageBonus = (presentReq / tmpl.requiredPcs.length) * 0.45;
	const missingRootPenalty = rootPresent ? 0 : 0.45;
	const nonRootMissing = rootPresent ? missingReq : Math.max(0, missingReq - 1);
	const missingReqPenalty = nonRootMissing * 0.26;

	// Weight opening-half bass above overall lowest note so beat-3 alternating bass (5th) won't hijack root.
	const openingBassBonus =
		rootPc === openingBassPc ? 0.26 : toneSet.has(openingBassPc) ? 0.11 : -0.05;
	const lowestBassBonus =
		rootPc === lowestPc ? 0.11 : toneSet.has(lowestPc) ? 0.05 : -0.02;

	let unplayedChromaticCount = 0;
	for (const interval of tmpl.intervals) {
		const pc = mod12(rootPc + interval);
		if (!scalePcSet.has(pc) && normalized[pc] <= PRESENCE_THRESHOLD) {
			unplayedChromaticCount++;
		}
	}
	const diatonicBonus = scalePcSet.has(rootPc) ? 0.1 : 0;
	const unplayedChromaticPenalty = unplayedChromaticCount * 0.2;

	let continuityBonus = 0;
	if (prevInfo && rootPc === prevInfo.rootPc) {
		if (tmpl.kind === prevInfo.kind) {
			continuityBonus =
				soundingPcCount <= 2 && inChordWeight >= 0.8 ? 0.12 : 0.04;
		} else {
			continuityBonus = 0.02;
		}
	}

	return (
		inChordWeight * 1.25 -
		outDiatonicWeight * 0.65 -
		outChromaticWeight * 1.15 +
		coverageBonus -
		missingRootPenalty -
		missingReqPenalty +
		openingBassBonus +
		lowestBassBonus +
		diatonicBonus -
		unplayedChromaticPenalty +
		continuityBonus -
		tmpl.complexityPenalty
	);
}

function parsePrevHarmonyInfo(
	prevHarmony?: InferredHarmony | null,
): { rootPc: number; kind: GuitarChordKind } | null {
	if (!prevHarmony) return null;
	const { rootName } = splitChordSymbol(prevHarmony.chordSymbol);
	if (!rootName) return null;
	return {
		rootPc: noteToPitchClass(rootName),
		kind: prevHarmony.guitarKind,
	};
}

function findBestCandidate(
	features: WindowPitchFeatures,
	scalePcSet: ReadonlySet<number>,
	prevInfo: { rootPc: number; kind: GuitarChordKind } | null,
): ScoredCandidate {
	let bestScore = -Infinity;
	let bestRootPc = features.openingBassPc;
	let bestKind: GuitarChordKind = "major";

	for (let rootPc = 0; rootPc < 12; rootPc++) {
		for (const tmpl of CHORD_TEMPLATES) {
			const score = scoreChordCandidate(
				rootPc,
				tmpl,
				features,
				scalePcSet,
				prevInfo,
			);
			if (score > bestScore) {
				bestScore = score;
				bestRootPc = rootPc;
				bestKind = tmpl.kind;
			}
		}
	}

	return { rootPc: bestRootPc, kind: bestKind, score: bestScore };
}

function buildInferredHarmony(
	rootPc: number,
	kind: GuitarChordKind,
	keyAnalysis: KeyAnalysis,
	keyMode: KeyMode,
): InferredHarmony {
	const tonicPc = noteToPitchClass(keyAnalysis.root);
	const preferFlats = keyAnalysis.accidentalsCount < 0;
	const scaleSpellMap = new Map<number, string>();
	keyAnalysis.scaleNotes.forEach((n) =>
		scaleSpellMap.set(noteToPitchClass(n), n),
	);
	const fallbackPalette = preferFlats ? FLAT_CHROMATIC : SHARP_CHROMATIC;
	const rootName = scaleSpellMap.get(rootPc) ?? fallbackPalette[rootPc];
	const variation = buildChordVariation(rootName, kind, preferFlats);
	const { roman, circleDegree, effectiveQuality } = inferRomanNumeral(
		tonicPc,
		keyMode,
		rootPc,
		variation.quality,
		kind,
		{
			rootName,
			keyAnalysis,
			isSus: kind === "sus4" || kind === "sus2",
		},
	);
	return {
		chordSymbol: variation.symbol,
		roman,
		quality: effectiveQuality,
		guitarKind: kind,
		chordNotes: variation.notes,
		circleDegree,
		circleSlotIndex: pcToCircleIndex(rootPc, effectiveQuality),
	};
}

export function inferHarmonyForWindow(
	events: readonly WeightedPitchEvent[],
	keySlot: number,
	keyMode: KeyMode,
	windowStartTicks: number,
	ticksPerQuarter: number,
	precomputedKey?: KeyAnalysis,
	options?: InferHarmonyOptions,
): InferredHarmony {
	const keyAnalysis = precomputedKey ?? analyzeKey(keySlot, keyMode);
	const features = extractWindowFeatures(
		events,
		windowStartTicks,
		ticksPerQuarter,
		options?.windowDurationTicks,
	);
	if (!features) {
		const tonic = keyAnalysis.chords[0];
		return {
			chordSymbol: tonic.symbol,
			roman: tonic.roman,
			quality: tonic.quality,
			guitarKind: tonic.quality,
			chordNotes: [...tonic.triadNotes],
			circleDegree: 1,
			circleSlotIndex: tonic.circleIndex,
		};
	}

	// A single-pitch-class bar (e.g. a held melody note) keeps previous harmony if the pitch belongs to it.
	if (
		features.soundingPcCount === 1 &&
		options?.prevHarmony &&
		options.prevHarmony.chordNotes.some(
			(n) => noteToPitchClass(n) === features.openingBassPc,
		)
	) {
		return options.prevHarmony;
	}

	const scalePcSet = new Set(keyAnalysis.scaleNotes.map(noteToPitchClass));
	const prevInfo = parsePrevHarmonyInfo(options?.prevHarmony);
	const best = findBestCandidate(features, scalePcSet, prevInfo);
	return buildInferredHarmony(best.rootPc, best.kind, keyAnalysis, keyMode);
}

function candidatePitchCoverage(
	rootPc: number,
	tmpl: (typeof CHORD_TEMPLATES)[number],
	normalized: readonly number[],
): number {
	const tones = new Set(tmpl.intervals.map((i) => mod12(rootPc + i)));
	const ninthPc = tmpl.kind === "7" ? mod12(rootPc + 2) : -1;
	let covered = 0;
	for (let pc = 0; pc < 12; pc++) {
		if (tones.has(pc) || pc === ninthPc) covered += normalized[pc];
	}
	return covered;
}

/**
 * Splits a bar into two half-bar harmonies only when the split significantly
 * improves harmonic fit over a single whole-bar chord (preventing alternating-bass false splits).
 */
export function inferHalfBarHarmonies(
	events: readonly WeightedPitchEvent[],
	keySlot: number,
	keyMode: KeyMode,
	barDurationTicks: number,
	ticksPerQuarter: number,
	precomputedKey?: KeyAnalysis,
	options?: { prevHarmony?: InferredHarmony | null },
): { h1: InferredHarmony; h2: InferredHarmony } | null {
	const halfOffset = Math.round(barDurationTicks / 2);
	const firstHalf = events.filter((n) => n.offsetTicks < halfOffset);
	const secondHalf = events.filter(
		(n) =>
			n.offsetTicks >= halfOffset ||
			n.offsetTicks + n.durationTicks > halfOffset,
	);
	const secondOnsets = events.filter((n) => n.offsetTicks >= halfOffset);
	if (firstHalf.length === 0 || secondOnsets.length === 0) return null;

	const keyAnalysis = precomputedKey ?? analyzeKey(keySlot, keyMode);
	const scalePcSet = new Set(keyAnalysis.scaleNotes.map(noteToPitchClass));
	const prevInfo = parsePrevHarmonyInfo(options?.prevHarmony);

	const wholeFeatures = extractWindowFeatures(
		events,
		0,
		ticksPerQuarter,
		barDurationTicks,
	);
	const firstFeatures = extractWindowFeatures(
		firstHalf,
		0,
		ticksPerQuarter,
		halfOffset,
	);
	const secondFeatures = extractWindowFeatures(
		secondHalf,
		halfOffset,
		ticksPerQuarter,
		barDurationTicks - halfOffset,
	);
	if (!wholeFeatures || !firstFeatures || !secondFeatures) return null;

	const wholeBest = findBestCandidate(wholeFeatures, scalePcSet, prevInfo);
	const h1Best = findBestCandidate(firstFeatures, scalePcSet, prevInfo);
	const h2Best = findBestCandidate(secondFeatures, scalePcSet, {
		rootPc: h1Best.rootPc,
		kind: h1Best.kind,
	});

	if (h1Best.rootPc === h2Best.rootPc && h1Best.kind === h2Best.kind) {
		return null;
	}

	const h1Tmpl = CHORD_TEMPLATES.find((t) => t.kind === h1Best.kind);
	const h2Tmpl = CHORD_TEMPLATES.find((t) => t.kind === h2Best.kind);
	const wholeTmpl = CHORD_TEMPLATES.find((t) => t.kind === wholeBest.kind);
	if (!h1Tmpl || !h2Tmpl || !wholeTmpl) return null;

	// Guard against alternating-bass prolongation (e.g., Travis picking moving to the 5th on beat 3).
	const h1Tones = new Set(
		h1Tmpl.intervals.map((i) => mod12(h1Best.rootPc + i)),
	);
	const secondCoveredByH1 = candidatePitchCoverage(
		h1Best.rootPc,
		h1Tmpl,
		secondFeatures.normalized,
	);
	if (secondCoveredByH1 >= 0.85 && h1Tones.has(secondFeatures.openingBassPc)) {
		return null;
	}

	// Require at least one half to gain genuinely better chord-tone coverage over the whole-bar chord.
	const firstCovGain =
		candidatePitchCoverage(h1Best.rootPc, h1Tmpl, firstFeatures.normalized) -
		candidatePitchCoverage(
			wholeBest.rootPc,
			wholeTmpl,
			firstFeatures.normalized,
		);
	const secondCovGain =
		candidatePitchCoverage(h2Best.rootPc, h2Tmpl, secondFeatures.normalized) -
		candidatePitchCoverage(
			wholeBest.rootPc,
			wholeTmpl,
			secondFeatures.normalized,
		);
	if (Math.max(firstCovGain, secondCovGain) < 0.18) {
		return null;
	}

	const wholeOnFirst = scoreChordCandidate(
		wholeBest.rootPc,
		wholeTmpl,
		firstFeatures,
		scalePcSet,
		prevInfo,
		true,
	);
	const wholeOnSecond = scoreChordCandidate(
		wholeBest.rootPc,
		wholeTmpl,
		secondFeatures,
		scalePcSet,
		{ rootPc: wholeBest.rootPc, kind: wholeBest.kind },
		true,
	);
	const splitGain =
		(h1Best.score + h2Best.score) / 2 - (wholeOnFirst + wholeOnSecond) / 2;
	if (splitGain < 0.32) return null;

	return {
		h1: buildInferredHarmony(h1Best.rootPc, h1Best.kind, keyAnalysis, keyMode),
		h2: buildInferredHarmony(h2Best.rootPc, h2Best.kind, keyAnalysis, keyMode),
	};
}

const EXPLICIT_SUFFIX_MAP: Readonly<Record<string, GuitarChordKind>> = {
	m: "minor",
	min: "minor",
	maj7: "maj7",
	Δ7: "maj7",
	M7: "maj7",
	m7: "m7",
	min7: "m7",
	"m(maj7)": "m(maj7)",
	mmaj7: "m(maj7)",
	mΔ7: "m(maj7)",
	"m7♭5": "m7♭5",
	ø7: "m7♭5",
	ø: "m7♭5",
	dim7: "dim7",
	"°7": "dim7",
	dim: "diminished",
	"°": "diminished",
	aug: "aug",
	"+": "aug",
	add9: "add9",
	madd9: "madd9",
	"m(add9)": "madd9",
	sus4: "sus4",
	sus: "sus4",
	sus2: "sus2",
	"6": "major",
	m6: "m6",
	min6: "m6",
	"5": "major",
};

function parseChordSymbolBase(symbolRaw: string): {
	normalized: string;
	rootName: string;
	rootPc: number;
	suffix: string;
	kind: GuitarChordKind;
	isPower: boolean;
	isSus: boolean;
} | null {
	const { normalized, baseSymbol, rootName, suffix } =
		splitChordSymbol(symbolRaw);
	if (!baseSymbol || !rootName) return null;
	const rootPc = noteToPitchClass(rootName);

	let kind: GuitarChordKind = Object.hasOwn(EXPLICIT_SUFFIX_MAP, suffix)
		? EXPLICIT_SUFFIX_MAP[suffix]
		: "major";
	if (!Object.hasOwn(EXPLICIT_SUFFIX_MAP, suffix)) {
		if (
			suffix.includes("maj9") ||
			suffix.includes("Δ9") ||
			suffix.includes("M9")
		) {
			kind = "maj7";
		} else if (/(?:7|9|11|13)/.test(suffix)) {
			kind = suffix.startsWith("m") ? "m7" : "7";
		} else if (suffix.startsWith("m")) {
			kind = "minor";
		}
	}

	return {
		normalized,
		rootName,
		rootPc,
		suffix,
		kind,
		isPower: suffix === "5",
		isSus: kind === "sus4" || kind === "sus2",
	};
}

export function resolveExplicitChordSymbol(
	symbolRaw: string,
	keySlot: number,
	keyMode: KeyMode,
	precomputedKey?: KeyAnalysis,
): InferredHarmony | null {
	const parsed = parseChordSymbolBase(symbolRaw);
	if (!parsed) return null;
	const { rootName: rawRoot, rootPc, suffix, kind, isPower, isSus } = parsed;
	const { bassNote: rawBass } = splitChordSymbol(symbolRaw);

	const keyAnalysis = precomputedKey ?? analyzeKey(keySlot, keyMode);
	const tonicPc = noteToPitchClass(keyAnalysis.root);
	// Auto-respell roots that clash enharmonically with a diatonic degree of the song's key
	// (e.g. A♭m7 -> G♯m7 in B Major, E♭7 -> D♯7 in B Major) while keeping intentional borrowings.
	const rootName = respellByPitchClass(rawRoot, keyAnalysis.scaleNotes);
	const variation = buildChordVariation(
		rootName,
		kind,
		keyAnalysis.accidentalsCount < 0 || rootName.includes("♭"),
	);
	const isFlat5Dom = kind === "7" && /♭5/.test(suffix);
	const chordNotes = isPower
		? [variation.notes[0], variation.notes[2] ?? variation.notes[1]].filter(
				(n): n is string => Boolean(n),
			)
		: isFlat5Dom
			? variation.notes.map((n, idx) =>
					idx === 2 ? FLAT_CHROMATIC[mod12(noteToPitchClass(n) - 1)] : n,
				)
			: variation.notes;

	// Spell chord-tone slash basses to match the chord itself (e.g. B♭m/D♭ in D Major)
	// before falling back to the key signature for non-chord-tone pedals.
	const bassNote = rawBass
		? (chordNotes.find(
				(n) => noteToPitchClass(n) === noteToPitchClass(rawBass),
			) ?? respellByPitchClass(rawBass, keyAnalysis.scaleNotes))
		: null;
	const displaySymbol = `${rootName}${suffix}${bassNote ? `/${bassNote}` : ""}`;

	const { roman, circleDegree, effectiveQuality } = inferRomanNumeral(
		tonicPc,
		keyMode,
		rootPc,
		variation.quality,
		kind,
		{
			rootName,
			keyAnalysis,
			isPower,
			isSus,
		},
	);
	return {
		chordSymbol: displaySymbol,
		roman,
		quality: effectiveQuality,
		guitarKind: kind,
		chordNotes,
		circleDegree,
		circleSlotIndex: pcToCircleIndex(rootPc, effectiveQuality),
	};
}
