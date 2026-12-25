import {
	type InstrumentTab,
	type SongCategory,
	type SongDocument,
	type SongNoteTechnique,
	slugifyId,
} from "../songs/songRuntime";
import {
	type BowedFinger,
	CELLO_TUNING,
	VIOLIN_TUNING,
} from "../theory/celloFingerboard";
import {
	type KeyMode,
	NATURAL_PC,
	mod12,
	spellNoteOffset,
} from "../theory/circleOfFifths";
import { DEFAULT_GUITAR_TUNING_MIDI } from "../theory/guitarFretboard";
import {
	detectKeyFromEvents,
	parseExplicitKeyOption,
	resolveKeySignatureFromRootPc,
} from "./harmonicAnalyzer";
import { readMusicXmlTextFromBytes } from "./mxlUnpack";
import {
	type CompileScoreOptions,
	type ScoreBarIR,
	type ScoreBarTempoChange,
	type ScoreHarmonyMark,
	type ScoreNoteIR,
	type ScoreTrackIR,
	compileScoreTrackToSongDocument,
	linearizeRepeatedBars,
} from "./scoreCompiler";
import {
	type XmlNode,
	findChild,
	findChildren,
	getChildText,
	parseXml,
} from "./xmlParser";

const TARGET_TPQ = 960;
const STANDARD_CELLO_MIDI = CELLO_TUNING.map((s) => s.openMidi);
const STANDARD_VIOLIN_MIDI = VIOLIN_TUNING.map((s) => s.openMidi);

const DYNAMIC_VELOCITY_BY_TAG: Readonly<Record<string, number>> = {
	pppppp: 0.12,
	ppppp: 0.16,
	pppp: 0.2,
	ppp: 0.25,
	pp: 0.35,
	p: 0.48,
	mp: 0.62,
	mf: 0.75,
	f: 0.86,
	ff: 0.94,
	fff: 1.0,
	ffff: 1.0,
	fffff: 1.0,
	ffffff: 1.0,
	fp: 0.84,
	sf: 0.94,
	sfz: 0.95,
	sffz: 0.98,
	rf: 0.88,
	rfz: 0.9,
};

const BEAT_UNIT_QUARTERS: Readonly<Record<string, number>> = {
	maxima: 32,
	long: 16,
	breve: 8,
	whole: 4,
	half: 2,
	quarter: 1,
	eighth: 0.5,
	"16th": 0.25,
	"32nd": 0.125,
	"64th": 0.0625,
};

const MUSICXML_KIND_SUFFIX: Readonly<Record<string, string>> = {
	major: "",
	minor: "m",
	augmented: "aug",
	diminished: "dim",
	dominant: "7",
	"major-seventh": "maj7",
	"minor-seventh": "m7",
	"diminished-seventh": "dim7",
	"augmented-seventh": "7♯5",
	"half-diminished": "m7♭5",
	"major-minor": "m(maj7)",
	"major-sixth": "6",
	"minor-sixth": "m6",
	"dominant-ninth": "9",
	"major-ninth": "maj9",
	"minor-ninth": "m9",
	"dominant-11th": "11",
	"major-11th": "maj11",
	"minor-11th": "m11",
	"dominant-13th": "13",
	"major-13th": "maj13",
	"minor-13th": "m13",
	"suspended-second": "sus2",
	"suspended-fourth": "sus4",
	power: "5",
	none: "",
};

export interface MusicXmlPartSummary {
	index: number;
	partId: string;
	name: string;
	isPercussion: boolean;
	isStringed: boolean;
	stringCount: number;
	staffCount: number;
	midiProgram: number;
	noteCount: number;
	suggestedInstrument: InstrumentTab | null;
}

interface MusicXmlInspection {
	title: string;
	composerOrSource: string;
	subtitle?: string;
	tempo: number;
	parts: MusicXmlPartSummary[];
}

export interface MusicXmlImportOptions {
	partIndex?: number;
	partId?: string;
	instrument?: InstrumentTab;
	preferredInstrument?: InstrumentTab;
	category?: SongCategory;
	id?: string;
	title?: string;
	composerOrSource?: string;
	subtitle?: string;
	key?: string;
	bpm?: number;
	splitHalfBarHarmony?: boolean;
	/** Snap note offsets/durations to `4 / subdivision` quarter-note grid (0 = lossless). */
	quantizeSubdivision?: number;
	theorySummary?: string;
	studyGuide?: CompileScoreOptions["studyGuide"];
	barNotes?: CompileScoreOptions["barNotes"];
	barHarmonies?: CompileScoreOptions["barHarmonies"];
}

interface ImportedMusicXmlResult {
	trackIr: ScoreTrackIR;
	songDoc: SongDocument;
	selectedPart: MusicXmlPartSummary;
	availableParts: MusicXmlPartSummary[];
}

interface PartMetadata {
	id: string;
	name: string;
	instrumentSound: string;
	midiProgram: number;
	midiChannel: number;
}

function arraysEqual(a: readonly number[], b: readonly number[]): boolean {
	if (a.length !== b.length) return false;
	for (let i = 0; i < a.length; i++) {
		if (a[i] !== b[i]) return false;
	}
	return true;
}

function defaultTuningForInstrument(
	instrument: InstrumentTab,
): readonly number[] {
	switch (instrument) {
		case "cello":
			return STANDARD_CELLO_MIDI;
		case "violin":
			return STANDARD_VIOLIN_MIDI;
		case "guitar":
		default:
			return DEFAULT_GUITAR_TUNING_MIDI;
	}
}

function pitchToMidi(
	step: string,
	alter: number,
	octave: number,
): number | null {
	const key = step.toUpperCase();
	const basePc = Object.hasOwn(NATURAL_PC, key) ? NATURAL_PC[key] : undefined;
	if (basePc === undefined || !Number.isFinite(octave)) return null;
	return (octave + 1) * 12 + basePc + alter;
}

function parsePitchElement(
	node: XmlNode,
	stepTag = "step",
	alterTag = "alter",
	octaveTag = "octave",
	fallbackStep?: string,
): number | null {
	const step = getChildText(node, stepTag) ?? fallbackStep;
	if (!step) return null;
	const alter = Number.parseFloat(getChildText(node, alterTag) ?? "0");
	const octave = Number.parseInt(getChildText(node, octaveTag) ?? "4", 10);
	return pitchToMidi(
		step,
		Number.isFinite(alter) ? Math.round(alter) : 0,
		octave,
	);
}

function getTieFlags(
	noteNode: XmlNode,
	notations: XmlNode | undefined,
): { hasTieStart: boolean; hasTieStop: boolean } {
	const tieElements = [
		...findChildren(noteNode, "tie"),
		...(notations ? findChildren(notations, "tied") : []),
	];
	return {
		hasTieStart: tieElements.some((t) => t.attrs.type === "start"),
		hasTieStop: tieElements.some((t) => t.attrs.type === "stop"),
	};
}

function cloneNullAttrs(
	source?: Record<string, string>,
): Record<string, string> {
	return Object.assign(Object.create(null) as Record<string, string>, source);
}

interface NormalizedScore {
	partMetaList: PartMetadata[];
	bracedPartGroups: string[][];
	parts: XmlNode[];
	title: string;
	composerOrSource: string;
	subtitle?: string;
}

function isFilenameLikeTitle(value: string): boolean {
	const trimmed = value.trim();
	if (!trimmed) return false;
	if (/\.(?:musicxml|mxl|xml|mid|midi|gp\d?|gpx|gp)$/i.test(trimmed)) {
		return true;
	}
	return !/\s/.test(trimmed) && /_/.test(trimmed);
}

function normalizeScorePartwise(root: XmlNode): NormalizedScore {
	if (root.tag !== "score-partwise" && root.tag !== "score-timewise") {
		throw new Error(
			`Expected MusicXML <score-partwise> or <score-timewise>, found <${root.tag}>.`,
		);
	}

	const partListNode = findChild(root, "part-list");
	const partMetaList: PartMetadata[] = [];
	const bracedPartGroups: string[][] = [];
	if (partListNode) {
		const activeBracedGroups = new Map<string, string[]>();
		for (const child of partListNode.children) {
			if (child.tag === "part-group") {
				const groupNum = child.attrs.number || "1";
				const groupType = (child.attrs.type ?? "").toLowerCase();
				if (groupType === "start") {
					const symbol = (getChildText(child, "group-symbol") ?? "")
						.trim()
						.toLowerCase();
					if (symbol === "brace") {
						activeBracedGroups.set(groupNum, []);
					}
				} else if (groupType === "stop") {
					const members = activeBracedGroups.get(groupNum);
					if (members) {
						activeBracedGroups.delete(groupNum);
						if (members.length >= 2) bracedPartGroups.push(members);
					}
				}
				continue;
			}
			if (child.tag !== "score-part") continue;
			const id = child.attrs.id || `P${partMetaList.length + 1}`;
			for (const members of activeBracedGroups.values()) {
				members.push(id);
			}
			const scoreInst = findChild(child, "score-instrument");
			const midiInst = findChild(child, "midi-instrument");
			const partName =
				getChildText(child, "part-name") ||
				(scoreInst ? getChildText(scoreInst, "instrument-name") : undefined) ||
				`Part ${partMetaList.length + 1}`;
			const instrumentSound =
				(scoreInst ? getChildText(scoreInst, "instrument-sound") : undefined) ??
				"";
			const midiProgramRaw = midiInst
				? Number.parseInt(getChildText(midiInst, "midi-program") ?? "0", 10)
				: 0;
			const midiChannelRaw = midiInst
				? Number.parseInt(getChildText(midiInst, "midi-channel") ?? "0", 10)
				: 0;

			partMetaList.push({
				id,
				name: partName,
				instrumentSound,
				midiProgram: Number.isFinite(midiProgramRaw) ? midiProgramRaw : 0,
				midiChannel: Number.isFinite(midiChannelRaw) ? midiChannelRaw : 0,
			});
		}
	}

	let parts: XmlNode[];
	if (root.tag === "score-partwise") {
		parts = findChildren(root, "part");
	} else {
		// Convert <score-timewise> (<measure><part>...) into partwise <part><measure>...
		const timewiseMeasures = findChildren(root, "measure");
		const byPartId = new Map<string, XmlNode[]>();
		for (const m of timewiseMeasures) {
			for (const p of findChildren(m, "part")) {
				const pid = p.attrs.id || "P1";
				let list = byPartId.get(pid);
				if (!list) {
					list = [];
					byPartId.set(pid, list);
				}
				list.push({
					tag: "measure",
					attrs: cloneNullAttrs(m.attrs),
					children: p.children,
					text: p.text,
				});
			}
		}
		const orderedIds =
			partMetaList.length > 0
				? partMetaList.map((m) => m.id)
				: Array.from(byPartId.keys());
		parts = orderedIds.map((pid) => {
			const attrs = cloneNullAttrs();
			attrs.id = pid;
			return {
				tag: "part",
				attrs,
				children: byPartId.get(pid) ?? [],
				text: "",
			};
		});
	}

	const work = findChild(root, "work");
	const workTitle = work ? getChildText(work, "work-title") : undefined;
	const workNumber = work ? getChildText(work, "work-number") : undefined;
	const movementTitle = getChildText(root, "movement-title");
	const title = workTitle || movementTitle || "Imported MusicXML";
	const subtitle =
		workTitle &&
		movementTitle &&
		movementTitle !== workTitle &&
		!isFilenameLikeTitle(movementTitle)
			? movementTitle
			: workNumber;

	const identification = findChild(root, "identification");
	let composerOrSource = "MusicXML Score";
	if (identification) {
		const creators = findChildren(identification, "creator").filter((c) => {
			const trimmed = c.text.trim();
			return Boolean(trimmed) && !/^music21$/i.test(trimmed);
		});
		const composer =
			creators.find((c) => c.attrs.type === "composer") ??
			creators.find((c) => c.attrs.type === "arranger") ??
			creators[0];
		if (composer) {
			composerOrSource = composer.text.trim();
		}
	}

	return {
		partMetaList,
		bracedPartGroups,
		parts,
		title,
		composerOrSource,
		subtitle,
	};
}

function parseStaffTuningNode(staffDetails: XmlNode): number[] {
	const entries: Array<{ line: number; midi: number }> = [];
	for (const st of findChildren(staffDetails, "staff-tuning")) {
		const line = Number.parseInt(
			st.attrs.line ?? String(entries.length + 1),
			10,
		);
		const midi = parsePitchElement(
			st,
			"tuning-step",
			"tuning-alter",
			"tuning-octave",
		);
		if (midi !== null) {
			entries.push({
				line: Number.isFinite(line) ? line : entries.length + 1,
				midi,
			});
		}
	}
	if (entries.length === 0) return [];
	entries.sort((a, b) => a.line - b.line);
	const midiList = entries.map((e) => e.midi);
	// Normalize low-to-high string order
	if (midiList.length > 1 && midiList[0] > midiList[midiList.length - 1]) {
		midiList.reverse();
	}
	return midiList;
}

function inferInstrumentForPart(
	meta: PartMetadata,
	lowToHighTuning: readonly number[],
	isPercussion: boolean,
	staffCount: number,
	isStringed: boolean,
	minMidi: number,
	maxMidi: number,
): InstrumentTab | null {
	if (isPercussion) return null;

	if (lowToHighTuning.length === 4) {
		if (arraysEqual(lowToHighTuning, STANDARD_CELLO_MIDI)) return "cello";
		if (arraysEqual(lowToHighTuning, STANDARD_VIOLIN_MIDI)) return "violin";
	}
	if (lowToHighTuning.length >= 6) {
		return "guitar";
	}

	const combined = `${meta.name} ${meta.instrumentSound}`.toLowerCase();
	if (/\bcello\b|violoncello|\bvc\b|strings\.cello/.test(combined)) {
		return "cello";
	}
	if (/\bviolin\b|\bfiddle\b|\bvln\b|strings\.violin/.test(combined)) {
		return "violin";
	}
	if (
		/\bguitar\b|\bgtr\b|nylon|steel|fingerstyle|pluck\.guitar/.test(combined)
	) {
		return "guitar";
	}
	if (
		/\bpiano\b|keyboard|\bklavier\b|\bpno\b|\bgrand\b|\bharpsichord\b|\brhodes\b|keyboard\.piano/.test(
			combined,
		)
	) {
		return "piano";
	}

	if (!isStringed && staffCount >= 2) return "piano";
	// MusicXML <midi-program> is 1-based (1..128)
	if (meta.midiProgram >= 1 && meta.midiProgram <= 8) return "piano";
	if (meta.midiProgram >= 25 && meta.midiProgram <= 32) return "guitar";
	if (meta.midiProgram === 41) return "violin";
	if (meta.midiProgram === 43) return "cello";

	if (isStringed) return "guitar";
	if (Number.isFinite(minMidi) && Number.isFinite(maxMidi)) {
		if (minMidi < 55 && maxMidi <= 81) return "cello";
		if (minMidi >= 55 && maxMidi >= 76) return "violin";
	}
	return "piano";
}

interface AnalyzedPart {
	summary: MusicXmlPartSummary;
	linkedTabStaffNum?: number;
	fallbackDynamicStaff: number;
	hasTabClef: boolean;
}

function summarizePartWithLayout(
	partNode: XmlNode,
	index: number,
	partMetaList: readonly PartMetadata[],
): AnalyzedPart {
	const partId = partNode.attrs.id || `P${index + 1}`;
	const meta = partMetaList.find((m) => m.id === partId) ??
		partMetaList[index] ?? {
			id: partId,
			name: `Part ${index + 1}`,
			instrumentSound: "",
			midiProgram: 0,
			midiChannel: 0,
		};

	let isPercussion = meta.midiChannel === 10;
	let isStringed = false;
	let hasTabClef = false;
	let staffCount = 1;
	let tuning: number[] = [];
	let totalNoteCount = 0;
	let totalMinMidi = Infinity;
	let totalMaxMidi = -Infinity;

	const tabStaffNums = new Set<number>();
	const nonTabStaffNums = new Set<number>();
	const noteCountByStaff = new Map<number, number>();
	const minMidiByStaff = new Map<number, number>();
	const maxMidiByStaff = new Map<number, number>();

	for (const measure of findChildren(partNode, "measure")) {
		const attrs = findChild(measure, "attributes");
		if (attrs) {
			const stavesVal = Number.parseInt(
				getChildText(attrs, "staves") ?? "0",
				10,
			);
			if (stavesVal > staffCount) staffCount = stavesVal;

			for (const clef of findChildren(attrs, "clef")) {
				const clefStaff = Number.parseInt(clef.attrs.number ?? "1", 10) || 1;
				const sign = (getChildText(clef, "sign") ?? "").toUpperCase();
				if (sign === "TAB") {
					isStringed = true;
					hasTabClef = true;
					tabStaffNums.add(clefStaff);
				} else if (sign === "PERCUSSION") {
					isPercussion = true;
				} else if (sign) {
					nonTabStaffNums.add(clefStaff);
				}
			}

			for (const sd of findChildren(attrs, "staff-details")) {
				const parsedTuning = parseStaffTuningNode(sd);
				if (parsedTuning.length > 0 && tuning.length === 0) {
					tuning = parsedTuning;
					isStringed = true;
				}
			}
		}

		for (const note of findChildren(measure, "note")) {
			if (findChild(note, "unpitched")) isPercussion = true;
			if (findChild(note, "rest")) continue;
			const staffNum =
				Number.parseInt(getChildText(note, "staff") ?? "1", 10) || 1;
			const notations = findChild(note, "notations");
			const { hasTieStop } = getTieFlags(note, notations);
			if (!hasTieStop) {
				totalNoteCount++;
				noteCountByStaff.set(
					staffNum,
					(noteCountByStaff.get(staffNum) ?? 0) + 1,
				);
			}
			const pitch = findChild(note, "pitch");
			if (pitch) {
				const midi = parsePitchElement(pitch, "step", "alter", "octave", "C");
				if (midi !== null) {
					if (midi < totalMinMidi) totalMinMidi = midi;
					if (midi > totalMaxMidi) totalMaxMidi = midi;
					const staffMin = minMidiByStaff.get(staffNum) ?? Infinity;
					const staffMax = maxMidiByStaff.get(staffNum) ?? -Infinity;
					if (midi < staffMin) minMidiByStaff.set(staffNum, midi);
					if (midi > staffMax) maxMidiByStaff.set(staffNum, midi);
				}
			}
		}
	}

	let linkedTabStaffNum: number | undefined;
	let fallbackDynamicStaff = 1;
	if (staffCount >= 2 && tabStaffNums.size === 1) {
		const [candidateTab] = Array.from(tabStaffNums);
		const otherNonTab = Array.from(nonTabStaffNums).filter(
			(s) => s !== candidateTab,
		);
		if (
			otherNonTab.length > 0 &&
			(noteCountByStaff.get(candidateTab) ?? 0) > 0
		) {
			linkedTabStaffNum = candidateTab;
			fallbackDynamicStaff = otherNonTab[0];
		}
	}

	const noteCount =
		linkedTabStaffNum !== undefined
			? (noteCountByStaff.get(linkedTabStaffNum) ?? 0)
			: totalNoteCount;
	const minMidi =
		linkedTabStaffNum !== undefined
			? (minMidiByStaff.get(linkedTabStaffNum) ?? totalMinMidi)
			: totalMinMidi;
	const maxMidi =
		linkedTabStaffNum !== undefined
			? (maxMidiByStaff.get(linkedTabStaffNum) ?? totalMaxMidi)
			: totalMaxMidi;

	return {
		summary: {
			index,
			partId,
			name: meta.name,
			isPercussion,
			isStringed,
			stringCount: tuning.length,
			staffCount,
			midiProgram: meta.midiProgram,
			noteCount,
			suggestedInstrument: inferInstrumentForPart(
				meta,
				tuning,
				isPercussion,
				staffCount,
				isStringed,
				minMidi,
				maxMidi,
			),
		},
		linkedTabStaffNum,
		fallbackDynamicStaff,
		hasTabClef,
	};
}

function selectBestPart(
	parts: readonly MusicXmlPartSummary[],
	options: MusicXmlImportOptions,
): MusicXmlPartSummary {
	if (parts.length === 0) {
		throw new Error("MusicXML document contains no <part> elements.");
	}
	if (options.partId !== undefined) {
		const byId = parts.find((p) => p.partId === options.partId);
		if (!byId) {
			throw new Error(
				`Part ID "${options.partId}" not found (available: ${parts.map((p) => p.partId).join(", ")}).`,
			);
		}
		return byId;
	}
	if (options.partIndex !== undefined) {
		const byIdx = parts.find((p) => p.index === options.partIndex);
		if (!byIdx) {
			throw new Error(
				`Part index ${options.partIndex} out of range (available: 0..${parts.length - 1}).`,
			);
		}
		return byIdx;
	}

	const pitched = parts.filter((p) => !p.isPercussion && p.noteCount > 0);
	const nonEmpty = parts.filter((p) => p.noteCount > 0);
	const pool =
		pitched.length > 0 ? pitched : nonEmpty.length > 0 ? nonEmpty : parts;

	const preferredInstrument = options.instrument ?? options.preferredInstrument;
	if (preferredInstrument) {
		const matching = pool.filter(
			(p) => p.suggestedInstrument === preferredInstrument,
		);
		if (matching.length > 0) {
			return [...matching].sort((a, b) => {
				if (preferredInstrument === "guitar" && a.isStringed !== b.isStringed) {
					return a.isStringed ? -1 : 1;
				}
				return b.noteCount - a.noteCount;
			})[0];
		}
	}

	return [...pool].sort((a, b) => b.noteCount - a.noteCount)[0];
}

function parseHarmonyPitch(
	harmonyNode: XmlNode,
	tag: "root" | "bass",
): string | null {
	const node = findChild(harmonyNode, tag);
	const step = node ? getChildText(node, `${tag}-step`) : undefined;
	if (!node || !step) return null;
	const alter = Number.parseFloat(getChildText(node, `${tag}-alter`) ?? "0");
	const letter = step.toUpperCase();
	return (
		spellNoteOffset(letter, Number.isFinite(alter) ? Math.round(alter) : 0) ??
		letter
	);
}

function parseHarmonyNode(harmonyNode: XmlNode): string | null {
	const rootName = parseHarmonyPitch(harmonyNode, "root");
	if (!rootName) return null;

	const kindNode = findChild(harmonyNode, "kind");
	let suffix = "";
	let kindName = "";
	if (kindNode) {
		const textAttr = kindNode.attrs.text?.trim();
		kindName = kindNode.text.trim().toLowerCase();
		if (textAttr && textAttr.length <= 24 && kindName !== "none") {
			suffix = textAttr;
		} else if (Object.hasOwn(MUSICXML_KIND_SUFFIX, kindName)) {
			suffix = MUSICXML_KIND_SUFFIX[kindName];
		}
	}

	const hasAdd9 = findChildren(harmonyNode, "degree").some((deg) => {
		const val = Number.parseInt(getChildText(deg, "degree-value") ?? "0", 10);
		const alter = Number.parseInt(getChildText(deg, "degree-alter") ?? "0", 10);
		const degType = (getChildText(deg, "degree-type") ?? "add")
			.trim()
			.toLowerCase();
		return (
			degType === "add" && val === 9 && (Number.isNaN(alter) || alter === 0)
		);
	});
	if (hasAdd9) {
		if (kindName === "major" && (suffix === "" || suffix === "add9")) {
			suffix = "add9";
		} else if (
			kindName === "minor" &&
			(suffix === "m" || suffix === "madd9" || suffix === "m(add9)")
		) {
			suffix = "m(add9)";
		}
	}

	const bassName = parseHarmonyPitch(harmonyNode, "bass");
	const bassSuffix = bassName ? `/${bassName}` : "";

	return `${rootName}${suffix}${bassSuffix}`;
}

function parseMetronomeQuarterBpm(metronomeNode: XmlNode): number | null {
	const perMinRaw = getChildText(metronomeNode, "per-minute");
	if (!perMinRaw) return null;
	const perMin = Number.parseFloat(perMinRaw);
	if (!Number.isFinite(perMin) || perMin <= 0) return null;

	const beatUnit = (
		getChildText(metronomeNode, "beat-unit") ?? "quarter"
	).toLowerCase();
	const baseQuarters = Object.hasOwn(BEAT_UNIT_QUARTERS, beatUnit)
		? BEAT_UNIT_QUARTERS[beatUnit]
		: 1;
	const dotCount = findChildren(metronomeNode, "beat-unit-dot").length;
	let dotMult = 1;
	for (let d = 1; d <= dotCount; d++) {
		dotMult += 1 / 2 ** d;
	}
	return Math.round(perMin * baseQuarters * dotMult * 100) / 100;
}

function parseIntText(raw: string | undefined): number | null {
	if (!raw) return null;
	const parsed = Number.parseInt(raw, 10);
	return Number.isFinite(parsed) ? parsed : null;
}

function parseSoundTempo(node: XmlNode): number | null {
	const raw = node.attrs.tempo;
	if (!raw) return null;
	const bpm = Number.parseFloat(raw);
	return Number.isFinite(bpm) && bpm > 0 ? bpm : null;
}

function extractTempoFromNode(node: XmlNode): number | null {
	if (node.tag === "sound") return parseSoundTempo(node);
	if (node.tag !== "direction") return null;
	const soundNode = findChild(node, "sound");
	const soundTempo = soundNode ? parseSoundTempo(soundNode) : null;
	if (soundTempo !== null) return soundTempo;
	for (const dt of findChildren(node, "direction-type")) {
		const metro = findChild(dt, "metronome");
		const qBpm = metro ? parseMetronomeQuarterBpm(metro) : null;
		if (qBpm !== null) return qBpm;
	}
	return null;
}

function applyPianoPedalIntervals(
	bars: readonly ScoreBarIR[],
	pedalIntervals: readonly { start: number; end: number }[],
	maxExtendTicks: number,
): void {
	if (pedalIntervals.length === 0) return;
	let barAbsTick = 0;
	for (const bar of bars) {
		for (const note of bar.notes) {
			const absStart = barAbsTick + note.offsetTicks;
			const absEnd = absStart + note.durationTicks;
			for (const iv of pedalIntervals) {
				if (absStart < iv.end && absEnd >= iv.start && absEnd < iv.end) {
					const extendedEnd = Math.min(iv.end, absStart + maxExtendTicks);
					if (extendedEnd > absEnd) {
						note.durationTicks = extendedEnd - absStart;
					}
					break;
				}
			}
		}
		barAbsTick += bar.durationTicks ?? TARGET_TPQ * 4;
	}
}

function lookupLatestAtOrBefore<T>(
	events: ReadonlyArray<{ absTick: number; value: T }> | undefined,
	absTick: number,
): T | undefined {
	if (!events || events.length === 0) return undefined;
	let bestTick = -1;
	let bestVal: T | undefined;
	for (const ev of events) {
		if (ev.absTick <= absTick && ev.absTick >= bestTick) {
			bestTick = ev.absTick;
			bestVal = ev.value;
		}
	}
	return bestVal;
}

function appendTimelineEvent<T>(
	map: Map<number, Array<{ absTick: number; value: T }>>,
	staffNum: number,
	absTick: number,
	value: T,
): void {
	let list = map.get(staffNum);
	if (!list) {
		list = [];
		map.set(staffNum, list);
	}
	list.push({ absTick, value });
}

interface BuiltTrackResult {
	trackIr: ScoreTrackIR;
	hasExplicitKeyMode: boolean;
	keyFifths?: number;
}

function findBracedPianoCompanion(
	score: NormalizedScore,
	analyzedParts: readonly AnalyzedPart[],
	selectedAnalyzed: AnalyzedPart,
	options: MusicXmlImportOptions,
): { rh: AnalyzedPart; lh: AnalyzedPart } | null {
	// Respect explicit part selection so callers can still isolate one hand.
	if (options.partId !== undefined || options.partIndex !== undefined) {
		return null;
	}
	const instrument =
		options.instrument ??
		selectedAnalyzed.summary.suggestedInstrument ??
		options.preferredInstrument ??
		"piano";
	if (instrument !== "piano" || selectedAnalyzed.summary.staffCount !== 1) {
		return null;
	}

	const group = score.bracedPartGroups.find(
		(ids) => ids.length === 2 && ids.includes(selectedAnalyzed.summary.partId),
	);
	if (!group) return null;

	const rh = analyzedParts.find((ap) => ap.summary.partId === group[0]);
	const lh = analyzedParts.find((ap) => ap.summary.partId === group[1]);
	if (
		!rh ||
		!lh ||
		rh.summary.partId === lh.summary.partId ||
		rh.summary.suggestedInstrument !== "piano" ||
		lh.summary.suggestedInstrument !== "piano" ||
		rh.summary.staffCount !== 1 ||
		lh.summary.staffCount !== 1 ||
		rh.summary.noteCount === 0 ||
		lh.summary.noteCount === 0
	) {
		return null;
	}

	const rhMeasures = findChildren(score.parts[rh.summary.index], "measure");
	const lhMeasures = findChildren(score.parts[lh.summary.index], "measure");
	if (rhMeasures.length === 0 || rhMeasures.length !== lhMeasures.length) {
		return null;
	}
	return { rh, lh };
}

function mergeBracedPianoTracks(
	rhBuilt: BuiltTrackResult,
	lhBuilt: BuiltTrackResult,
): ScoreTrackIR {
	const rh = rhBuilt.trackIr;
	const lh = lhBuilt.trackIr;
	const bars: ScoreBarIR[] = rh.bars.map((rhBar, i) => {
		const lhBar = lh.bars[i];
		const notes: ScoreNoteIR[] = [
			...rhBar.notes.map((n) => ({ ...n, hand: "rh" as const })),
			...lhBar.notes.map((n) => ({ ...n, hand: "lh" as const })),
		].sort((a, b) => a.offsetTicks - b.offsetTicks || a.midi - b.midi);

		const timeSignature = rhBar.timeSignature ?? lhBar.timeSignature;
		const durationTicks = rhBar.durationTicks ?? lhBar.durationTicks;
		const repeatStart = rhBar.repeatStart || lhBar.repeatStart;
		const repeatEndCount = rhBar.repeatEndCount ?? lhBar.repeatEndCount;
		const endingNumbers = rhBar.endingNumbers ?? lhBar.endingNumbers;
		const sectionMarker = rhBar.sectionMarker ?? lhBar.sectionMarker;
		const harmonies = rhBar.harmonies ?? lhBar.harmonies;
		const tempoChanges = rhBar.tempoChanges ?? lhBar.tempoChanges;

		return {
			barNumber: rhBar.barNumber,
			...(sectionMarker ? { sectionMarker } : {}),
			...(timeSignature ? { timeSignature } : {}),
			...(durationTicks !== undefined ? { durationTicks } : {}),
			...(repeatStart ? { repeatStart: true } : {}),
			...(repeatEndCount ? { repeatEndCount } : {}),
			...(endingNumbers && endingNumbers.length > 0 ? { endingNumbers } : {}),
			notes,
			...(harmonies && harmonies.length > 0 ? { harmonies } : {}),
			...(tempoChanges && tempoChanges.length > 0 ? { tempoChanges } : {}),
		};
	});

	let keySignature = rh.keySignature ?? lh.keySignature;
	if (!rhBuilt.hasExplicitKeyMode && !lhBuilt.hasExplicitKeyMode) {
		const linearBars = linearizeRepeatedBars(bars);
		const allNotes = linearBars.flatMap((bar) => bar.notes);
		const allHarmonies = linearBars.flatMap((bar) => bar.harmonies ?? []);
		const fifths = rhBuilt.keyFifths ?? lhBuilt.keyFifths;
		if (fifths !== undefined) {
			keySignature = detectKeyFromEvents(allNotes, fifths < 0, {
				harmonies: allHarmonies,
				candidates: [
					{ rootPc: mod12(fifths * 7), mode: "major" as const },
					{ rootPc: mod12(9 + fifths * 7), mode: "minor" as const },
				],
			});
		} else if (allNotes.length > 0 || allHarmonies.length > 0) {
			keySignature = detectKeyFromEvents(allNotes, false, {
				harmonies: allHarmonies,
			});
		}
	}

	const rhHasTempo = rh.bars.some((b) => (b.tempoChanges?.length ?? 0) > 0);
	return {
		...rh,
		tempoEvents: rhHasTempo ? rh.tempoEvents : lh.tempoEvents,
		...(keySignature ? { keySignature } : {}),
		bars,
	};
}

function buildTrackIrFromPart(
	score: NormalizedScore,
	selectedPartInfo: AnalyzedPart,
	options: MusicXmlImportOptions,
): BuiltTrackResult {
	const {
		summary: selectedSummary,
		linkedTabStaffNum,
		fallbackDynamicStaff,
		hasTabClef,
	} = selectedPartInfo;
	const explicitKeyOverride = options.key?.trim()
		? parseExplicitKeyOption(options.key)
		: undefined;
	if (options.key?.trim() && !explicitKeyOverride) {
		throw new Error(
			`Invalid key override "${options.key}". Expected e.g. "C Major" or "A Minor".`,
		);
	}

	const {
		parts,
		title: scoreTitle,
		composerOrSource: scoreComposer,
		subtitle: scoreSubtitle,
	} = score;
	const partNode = parts[selectedSummary.index];
	const instrument: InstrumentTab =
		options.instrument ??
		selectedSummary.suggestedInstrument ??
		options.preferredInstrument ??
		"piano";
	const expectedStringCount =
		instrument === "guitar" ? 6 : instrument === "piano" ? 0 : 4;
	const compatibleWithSuggested =
		selectedSummary.suggestedInstrument === null ||
		selectedSummary.suggestedInstrument === "piano" ||
		selectedSummary.suggestedInstrument === instrument;
	// Drop source tuning, capo, and string/fret hints when retargeted across incompatible instruments
	const sourceStringDataCompatible =
		expectedStringCount > 0 &&
		compatibleWithSuggested &&
		(selectedSummary.stringCount === 0 ||
			selectedSummary.stringCount === expectedStringCount) &&
		!(hasTabClef && instrument !== "guitar");

	const quantizeStepTicks =
		options.quantizeSubdivision && options.quantizeSubdivision > 0
			? Math.max(1, Math.round((4 / options.quantizeSubdivision) * TARGET_TPQ))
			: 0;

	let divisions = 1;
	let activeTs = { numerator: 4, denominator: 4 };
	let staffCount = selectedSummary.staffCount;
	let tuningMidi: number[] | undefined;
	let capo = 0;
	let initialKeyDecl: { fifths: number; mode?: KeyMode } | undefined;
	const transposeByStaff = new Map<number, number>();
	let initialBpm = 120;
	let hasInitialTempo = false;

	const activeVelocityByStaff = new Map<number, number>();
	const velocityHistoryByStaff = new Map<
		number,
		Array<{ absTick: number; value: number }>
	>();
	const activeTies = new Map<string, ScoreNoteIR>();
	const activeSlides = new Map<string, number>();

	const measures = findChildren(partNode, "measure");
	const hasPalmMuteRelease = measures.some((m) =>
		findChildren(m, "direction").some((d) =>
			findChildren(d, "direction-type").some((dt) => {
				const w = getChildText(dt, "words");
				return Boolean(w && /\bopen\b|\bnat\.?\b|\bord\.?\b/i.test(w));
			}),
		),
	);

	let pizzActive = false;
	let palmMuteActive = false;
	const palmMuteTimeline: Array<{ absTick: number; value: boolean }> = [];
	let letRingActive = false;

	let pedalDownTick: number | null = null;
	const pedalIntervals: Array<{ start: number; end: number }> = [];

	const barsIR: ScoreBarIR[] = [];
	let absTickCursor = 0;

	for (let mIdx = 0; mIdx < measures.length; mIdx++) {
		const measure = measures[mIdx];
		const barNotes: ScoreNoteIR[] = [];
		const harmonyMap = new Map<number, ScoreHarmonyMark>();
		const tempoChanges: ScoreBarTempoChange[] = [];
		const palmMuteTicks = new Set<number>();

		let repeatStart = false;
		let repeatEndCount: number | undefined;
		const endingNumbers: number[] = [];
		let sectionMarker: string | undefined;

		const recordTempo = (tick: number, bpm: number | null) => {
			if (bpm === null) return;
			tempoChanges.push({ offsetTicks: tick, bpm });
			if (!hasInitialTempo) {
				initialBpm = bpm;
				hasInitialTempo = true;
			}
		};

		let cursorTicks = 0;
		let lastNonChordOnset = 0;
		let maxCursorTicks = 0;
		let currentBarDurationEstimate = Math.round(
			(TARGET_TPQ * 4 * activeTs.numerator) / activeTs.denominator,
		);

		const scaleDivsToTicks = (rawDivs: number): number =>
			Math.round((rawDivs * TARGET_TPQ) / Math.max(1, divisions));

		const toTicks = (rawDuration: number): number =>
			Math.max(1, scaleDivsToTicks(rawDuration));

		const offsetTicksAtNode = (node: XmlNode): number => {
			const offDivs = Number.parseFloat(getChildText(node, "offset") ?? "0");
			return (
				cursorTicks +
				(Number.isFinite(offDivs) && offDivs !== 0
					? scaleDivsToTicks(offDivs)
					: 0)
			);
		};

		const recordVelocity = (staffNum: number, absTick: number, vel: number) => {
			activeVelocityByStaff.set(staffNum, vel);
			appendTimelineEvent(velocityHistoryByStaff, staffNum, absTick, vel);
		};

		const setPalmMute = (value: boolean, absTick: number) => {
			palmMuteActive = value;
			if (linkedTabStaffNum !== undefined) {
				palmMuteTimeline.push({ absTick, value });
			}
		};

		const snapOffset = (rawOffset: number): number => {
			if (quantizeStepTicks <= 0) return Math.max(0, rawOffset);
			return Math.max(
				0,
				Math.round(rawOffset / quantizeStepTicks) * quantizeStepTicks,
			);
		};

		const snapDuration = (rawDur: number): number => {
			if (quantizeStepTicks <= 0) return Math.max(1, rawDur);
			return Math.max(
				quantizeStepTicks,
				Math.round(rawDur / quantizeStepTicks) * quantizeStepTicks,
			);
		};

		for (const child of measure.children) {
			if (child.tag === "attributes") {
				const divText = getChildText(child, "divisions");
				if (divText) {
					const parsedDiv = Number.parseFloat(divText);
					if (Number.isFinite(parsedDiv) && parsedDiv > 0)
						divisions = parsedDiv;
				}

				const s = parseIntText(getChildText(child, "staves"));
				if (s !== null && s > 0) staffCount = s;

				const keyNode = findChild(child, "key");
				if (keyNode && !initialKeyDecl) {
					const fifths = parseIntText(getChildText(keyNode, "fifths")) ?? 0;
					const modeText = getChildText(keyNode, "mode")?.trim().toLowerCase();
					const mode: KeyMode | undefined =
						modeText === "major" || modeText === "minor" ? modeText : undefined;
					initialKeyDecl = { fifths, mode };
				}

				const timeNode = findChild(child, "time");
				if (timeNode) {
					const beats = parseIntText(getChildText(timeNode, "beats")) ?? 4;
					const beatType =
						parseIntText(getChildText(timeNode, "beat-type")) ?? 4;
					if (beats > 0 && beatType > 0) {
						activeTs = { numerator: beats, denominator: beatType };
						currentBarDurationEstimate = Math.round(
							(TARGET_TPQ * 4 * activeTs.numerator) / activeTs.denominator,
						);
					}
				}

				for (const tr of findChildren(child, "transpose")) {
					const staffNum = parseIntText(tr.attrs.number) ?? 0;
					const chromatic = parseIntText(getChildText(tr, "chromatic")) ?? 0;
					const octChange =
						parseIntText(getChildText(tr, "octave-change")) ?? 0;
					transposeByStaff.set(staffNum, chromatic + octChange * 12);
				}

				for (const sd of findChildren(child, "staff-details")) {
					if (!sourceStringDataCompatible) continue;
					const parsedTuning = parseStaffTuningNode(sd);
					if (parsedTuning.length === expectedStringCount && !tuningMidi) {
						tuningMidi = parsedTuning;
					}
					if (instrument === "guitar") {
						const parsedCapo = parseIntText(getChildText(sd, "capo"));
						if (parsedCapo !== null && parsedCapo > 0) capo = parsedCapo;
					}
				}
				continue;
			}

			if (child.tag === "barline") {
				const repeat = findChild(child, "repeat");
				if (repeat) {
					if (repeat.attrs.direction === "forward") repeatStart = true;
					if (repeat.attrs.direction === "backward") {
						const times = Number.parseInt(repeat.attrs.times ?? "2", 10);
						repeatEndCount = Number.isFinite(times) && times > 1 ? times : 2;
					}
				}
				for (const ending of findChildren(child, "ending")) {
					const nums = (ending.attrs.number ?? "")
						.split(",")
						.map((s) => Number.parseInt(s.trim(), 10))
						.filter((n) => Number.isFinite(n) && n > 0);
					for (const n of nums) {
						if (!endingNumbers.includes(n)) endingNumbers.push(n);
					}
				}
				continue;
			}

			if (child.tag === "sound") {
				recordTempo(cursorTicks, parseSoundTempo(child));
				continue;
			}

			if (child.tag === "direction") {
				const staffNum =
					Number.parseInt(getChildText(child, "staff") ?? "1", 10) || 1;
				const dirTick = Math.max(0, offsetTicksAtNode(child));
				const absDirTick = absTickCursor + dirTick;

				const soundNode = findChild(child, "sound");
				if (soundNode) {
					recordTempo(dirTick, parseSoundTempo(soundNode));
					const dynAttr = Number.parseFloat(soundNode.attrs.dynamics ?? "");
					if (Number.isFinite(dynAttr) && dynAttr > 0) {
						recordVelocity(
							staffNum,
							absDirTick,
							Math.max(0.15, Math.min(1, (dynAttr * 0.9) / 127)),
						);
					}
				}

				for (const dt of findChildren(child, "direction-type")) {
					const metro = findChild(dt, "metronome");
					if (metro) {
						recordTempo(dirTick, parseMetronomeQuarterBpm(metro));
					}

					const dynNode = findChild(dt, "dynamics");
					if (dynNode) {
						for (const dChild of dynNode.children) {
							const dKey = dChild.tag.toLowerCase();
							if (Object.hasOwn(DYNAMIC_VELOCITY_BY_TAG, dKey)) {
								recordVelocity(
									staffNum,
									absDirTick,
									DYNAMIC_VELOCITY_BY_TAG[dKey],
								);
							}
						}
					}

					const reh = getChildText(dt, "rehearsal");
					if (reh && !sectionMarker) {
						sectionMarker = reh;
					}

					const words = getChildText(dt, "words");
					if (words) {
						const lower = words.toLowerCase();
						if (/\bpizz\.?\b/.test(lower)) pizzActive = true;
						else if (/\barco\b/.test(lower)) pizzActive = false;
						if (/palm\s*mute|\bp\.?\s*m\.?\b/.test(lower)) {
							if (hasPalmMuteRelease) setPalmMute(true, absDirTick);
							else palmMuteTicks.add(dirTick);
						} else if (
							hasPalmMuteRelease &&
							/\bopen\b|\bnat\.?\b|\bord\.?\b/.test(lower)
						) {
							setPalmMute(false, absDirTick);
						}
						if (/let\s*ring/.test(lower)) letRingActive = true;
					}

					const pedal = findChild(dt, "pedal");
					if (pedal && instrument === "piano") {
						const pType = (pedal.attrs.type ?? "").toLowerCase();
						const closePedal = () => {
							if (pedalDownTick !== null && absDirTick > pedalDownTick) {
								pedalIntervals.push({ start: pedalDownTick, end: absDirTick });
							}
						};
						if (pType === "start" && pedalDownTick === null) {
							pedalDownTick = absDirTick;
						} else if (pType === "change") {
							closePedal();
							pedalDownTick = absDirTick;
						} else if (pType === "stop") {
							closePedal();
							pedalDownTick = null;
						}
					}
				}
				continue;
			}

			if (child.tag === "harmony") {
				const symbol = parseHarmonyNode(child);
				if (symbol) {
					const snappedOff = snapOffset(offsetTicksAtNode(child));
					harmonyMap.set(snappedOff, {
						offsetTicks: snappedOff,
						chordSymbol: symbol,
					});
				}
				continue;
			}

			if (child.tag === "backup") {
				const durRaw = Number.parseFloat(
					getChildText(child, "duration") ?? "0",
				);
				if (Number.isFinite(durRaw) && durRaw > 0) {
					cursorTicks = Math.max(0, cursorTicks - toTicks(durRaw));
				}
				continue;
			}

			if (child.tag === "forward") {
				const durRaw = Number.parseFloat(
					getChildText(child, "duration") ?? "0",
				);
				if (Number.isFinite(durRaw) && durRaw > 0) {
					cursorTicks += toTicks(durRaw);
					if (cursorTicks > maxCursorTicks) maxCursorTicks = cursorTicks;
				}
				continue;
			}

			if (child.tag === "note") {
				const isGrace = Boolean(findChild(child, "grace"));
				const isChord = Boolean(findChild(child, "chord"));
				const isRest = Boolean(findChild(child, "rest"));
				const durRaw = Number.parseFloat(
					getChildText(child, "duration") ?? "0",
				);
				const rawDurTicks = isGrace
					? Math.round(TARGET_TPQ / 8)
					: Number.isFinite(durRaw) && durRaw > 0
						? toTicks(durRaw)
						: TARGET_TPQ;

				let onsetTicks: number;
				if (isGrace) {
					onsetTicks = Math.max(
						0,
						Math.min(cursorTicks, currentBarDurationEstimate - 60),
					);
				} else if (isChord) {
					onsetTicks = lastNonChordOnset;
				} else {
					onsetTicks = cursorTicks;
					lastNonChordOnset = cursorTicks;
					cursorTicks += rawDurTicks;
					if (cursorTicks > maxCursorTicks) maxCursorTicks = cursorTicks;
				}

				if (isRest) continue;

				const pitchNode = findChild(child, "pitch");
				if (!pitchNode) continue;

				const writtenMidi = parsePitchElement(
					pitchNode,
					"step",
					"alter",
					"octave",
					"C",
				);
				if (writtenMidi === null) continue;

				const staffNum =
					Number.parseInt(getChildText(child, "staff") ?? "1", 10) || 1;
				if (linkedTabStaffNum !== undefined && staffNum !== linkedTabStaffNum) {
					continue;
				}
				const voiceNum =
					Number.parseInt(getChildText(child, "voice") ?? "1", 10) || 1;
				const transposeOffset =
					transposeByStaff.get(staffNum) ?? transposeByStaff.get(0) ?? 0;
				const midi = writtenMidi + transposeOffset;
				if (midi <= 0 || midi > 127) continue;

				const notations = findChild(child, "notations");
				const { hasTieStart, hasTieStop } = getTieFlags(child, notations);

				const technical = notations
					? findChild(notations, "technical")
					: undefined;
				const articulations = notations
					? findChild(notations, "articulations")
					: undefined;

				let stringIndex: number | undefined;
				let fret: number | undefined;
				let finger: number | undefined;
				let technique: SongNoteTechnique | undefined;
				let slideFromMidi: number | undefined;

				if (technical) {
					if (sourceStringDataCompatible) {
						const numStrings = tuningMidi?.length ?? expectedStringCount;
						const strNum = parseIntText(getChildText(technical, "string"));
						if (
							strNum !== null &&
							numStrings > 0 &&
							strNum >= 1 &&
							strNum <= numStrings
						) {
							stringIndex = numStrings - strNum;
						}
						const parsedFret = parseIntText(getChildText(technical, "fret"));
						if (parsedFret !== null && parsedFret >= 0) fret = parsedFret;
						if (findChild(technical, "open-string")) {
							finger = 0;
						} else {
							const parsedFinger = parseIntText(
								getChildText(technical, "fingering"),
							);
							if (
								parsedFinger !== null &&
								parsedFinger >= 0 &&
								parsedFinger <= 4
							) {
								finger = parsedFinger;
							}
						}
					}

					if (findChild(technical, "harmonic")) {
						technique = "harmonic";
					}
					for (const ho of findChildren(technical, "hammer-on")) {
						if (ho.attrs.type === "stop" && !technique) technique = "hammer";
					}
					for (const po of findChildren(technical, "pull-off")) {
						if (po.attrs.type === "stop" && !technique) technique = "pull";
					}
				}

				const durTicks = snapDuration(rawDurTicks);
				const tieStringKey =
					stringIndex !== undefined
						? `${staffNum}:${voiceNum}:${midi}:s${stringIndex}`
						: undefined;
				const tieKey = `${staffNum}:${voiceNum}:${midi}`;
				const tieFallbackKey = `${staffNum}:*:${midi}`;

				if (hasTieStop) {
					const origin =
						(tieStringKey ? activeTies.get(tieStringKey) : undefined) ??
						activeTies.get(tieKey) ??
						activeTies.get(tieFallbackKey);
					if (origin) {
						origin.durationTicks += durTicks;
						if (!hasTieStart) {
							if (tieStringKey) activeTies.delete(tieStringKey);
							activeTies.delete(tieKey);
							activeTies.delete(tieFallbackKey);
						}
						continue;
					}
				}

				const noteHead = findChild(child, "notehead");
				const isGhost = noteHead?.attrs.parentheses === "yes";
				const isDead = noteHead?.text.trim().toLowerCase() === "x";

				const noteAbsTick = absTickCursor + onsetTicks;
				let velocity =
					linkedTabStaffNum !== undefined
						? (lookupLatestAtOrBefore(
								velocityHistoryByStaff.get(staffNum),
								noteAbsTick,
							) ??
							lookupLatestAtOrBefore(
								velocityHistoryByStaff.get(fallbackDynamicStaff),
								noteAbsTick,
							) ??
							0.78)
						: (activeVelocityByStaff.get(staffNum) ?? 0.78);
				if (isGrace) velocity *= 0.88;
				if (isDead) velocity = Math.min(velocity, 0.38);
				else if (isGhost) velocity = Math.max(0.25, velocity * 0.65);

				const isPalmMuted = hasPalmMuteRelease
					? linkedTabStaffNum !== undefined
						? (lookupLatestAtOrBefore(palmMuteTimeline, noteAbsTick) ?? false)
						: palmMuteActive
					: palmMuteTicks.has(onsetTicks);

				let slurs: XmlNode[] = [];
				if (notations) {
					slurs = findChildren(notations, "slur");

					const slides = [
						...findChildren(notations, "slide"),
						...findChildren(notations, "glissando"),
					];
					for (const sd of slides) {
						const key = `${staffNum}:${sd.attrs.number ?? "1"}`;
						if (sd.attrs.type === "start") {
							activeSlides.set(key, midi);
						} else if (sd.attrs.type === "stop") {
							const originMidi = activeSlides.get(key);
							activeSlides.delete(key);
							slideFromMidi = originMidi ?? midi - 2;
							if (!technique) {
								technique = instrument === "guitar" ? "slide" : "portamento";
							}
						}
					}

					if (!technique && articulations) {
						if (
							findChild(articulations, "staccato") ||
							findChild(articulations, "staccatissimo")
						) {
							technique = "staccato";
						}
					}
				}
				if (!technique) {
					if (instrument === "guitar" && (isDead || isPalmMuted)) {
						technique = "palmMute";
					} else if (
						(instrument === "violin" || instrument === "cello") &&
						pizzActive
					) {
						technique = "pizzicato";
					} else if (instrument === "guitar" && letRingActive) {
						technique = "letRing";
					} else if (slurs.some((sl) => sl.attrs.type === "stop")) {
						technique = instrument === "guitar" ? "hammer" : "slur";
					}
				}

				let effectiveDur = durTicks;
				if (technique === "letRing" && effectiveDur < TARGET_TPQ) {
					effectiveDur = TARGET_TPQ;
				}

				const noteIr: ScoreNoteIR = {
					midi,
					offsetTicks: snapOffset(onsetTicks),
					durationTicks: effectiveDur,
					velocity,
					...(instrument === "piano" && staffCount >= 2
						? { hand: staffNum === 1 ? ("rh" as const) : ("lh" as const) }
						: {}),
					...(stringIndex !== undefined ? { stringIndex } : {}),
					...(fret !== undefined ? { fret } : {}),
					...(finger !== undefined && finger >= 0 && finger <= 4
						? { finger: finger as BowedFinger }
						: {}),
					...(technique ? { technique } : {}),
					...(slideFromMidi !== undefined ? { slideFromMidi } : {}),
				};

				barNotes.push(noteIr);

				if (hasTieStart) {
					if (tieStringKey) activeTies.set(tieStringKey, noteIr);
					activeTies.set(tieKey, noteIr);
					activeTies.set(tieFallbackKey, noteIr);
				}
			}
		}

		const isImplicitPickup =
			measure.attrs.implicit === "yes" ||
			(mIdx === 0 &&
				maxCursorTicks > 0 &&
				maxCursorTicks < currentBarDurationEstimate);
		const barDurationTicks = Math.max(
			1,
			isImplicitPickup ? maxCursorTicks : currentBarDurationEstimate,
		);
		absTickCursor += barDurationTicks;

		barsIR.push({
			barNumber: mIdx + 1,
			...(sectionMarker ? { sectionMarker } : {}),
			timeSignature: { ...activeTs },
			durationTicks: barDurationTicks,
			...(repeatStart ? { repeatStart: true } : {}),
			...(repeatEndCount ? { repeatEndCount } : {}),
			...(endingNumbers.length > 0 ? { endingNumbers } : {}),
			notes: barNotes,
			...(harmonyMap.size > 0
				? {
						harmonies: Array.from(harmonyMap.values()).sort(
							(a, b) => a.offsetTicks - b.offsetTicks,
						),
					}
				: {}),
			...(tempoChanges.length > 0 ? { tempoChanges } : {}),
		});
	}

	if (
		instrument === "piano" &&
		pedalDownTick !== null &&
		absTickCursor > pedalDownTick
	) {
		pedalIntervals.push({ start: pedalDownTick, end: absTickCursor });
	}
	if (instrument === "piano" && pedalIntervals.length > 0) {
		applyPianoPedalIntervals(barsIR, pedalIntervals, TARGET_TPQ * 4);
	}

	const isStandardTuning =
		tuningMidi !== undefined &&
		arraysEqual(tuningMidi, defaultTuningForInstrument(instrument));

	let keySignature: ScoreTrackIR["keySignature"] | undefined;
	if (explicitKeyOverride) {
		keySignature = explicitKeyOverride;
	} else if (initialKeyDecl?.mode) {
		const rootPc = mod12(
			(initialKeyDecl.mode === "major" ? 0 : 9) + initialKeyDecl.fifths * 7,
		);
		keySignature = resolveKeySignatureFromRootPc(
			rootPc,
			initialKeyDecl.mode,
			initialKeyDecl.fifths < 0,
		);
	} else {
		const linearBars = linearizeRepeatedBars(barsIR);
		const allNotes = linearBars.flatMap((bar) => bar.notes);
		const allHarmonies = linearBars.flatMap((bar) => bar.harmonies ?? []);
		if (initialKeyDecl && !(initialKeyDecl.fifths === 0 && hasTabClef)) {
			const candidates = [
				{ rootPc: mod12(initialKeyDecl.fifths * 7), mode: "major" as const },
				{
					rootPc: mod12(9 + initialKeyDecl.fifths * 7),
					mode: "minor" as const,
				},
			];
			keySignature = detectKeyFromEvents(allNotes, initialKeyDecl.fifths < 0, {
				harmonies: allHarmonies,
				candidates,
			});
		} else if (allNotes.length > 0 || allHarmonies.length > 0) {
			keySignature = detectKeyFromEvents(allNotes, false, {
				harmonies: allHarmonies,
			});
		}
	}

	const title =
		options.title || scoreTitle || selectedSummary.name || "MusicXML Score";
	const composerOrSource =
		options.composerOrSource || scoreComposer || "MusicXML Score";

	return {
		trackIr: {
			id: slugifyId(options.id || `${title}-${instrument}`, "musicxml-song"),
			title,
			composerOrSource,
			...(options.subtitle || scoreSubtitle
				? { subtitle: options.subtitle || scoreSubtitle }
				: {}),
			instrument,
			...(!isStandardTuning && tuningMidi && tuningMidi.length > 0
				? { tuningMidi }
				: {}),
			...(capo > 0 ? { capo } : {}),
			ticksPerQuarter: TARGET_TPQ,
			tempoEvents: [{ atTick: 0, bpm: initialBpm }],
			...(keySignature ? { keySignature } : {}),
			bars: barsIR,
		},
		hasExplicitKeyMode: Boolean(explicitKeyOverride || initialKeyDecl?.mode),
		keyFifths: initialKeyDecl?.fifths,
	};
}

function inspectParsedMusicXmlInternal(score: NormalizedScore): {
	inspection: MusicXmlInspection;
	analyzedParts: AnalyzedPart[];
} {
	const { partMetaList, parts, title, composerOrSource, subtitle } = score;

	let initialTempo = 120;
	outer: for (const p of parts) {
		for (const m of findChildren(p, "measure")) {
			for (const c of m.children) {
				const tempo = extractTempoFromNode(c);
				if (tempo !== null) {
					initialTempo = tempo;
					break outer;
				}
			}
		}
	}

	const analyzedParts = parts.map((p, idx) =>
		summarizePartWithLayout(p, idx, partMetaList),
	);

	return {
		inspection: {
			title,
			composerOrSource,
			...(subtitle ? { subtitle } : {}),
			tempo: initialTempo,
			parts: analyzedParts.map((ap) => ap.summary),
		},
		analyzedParts,
	};
}

/** Parses a `.musicxml`, `.xml`, or `.mxl` buffer once into a MusicXML AST. */
export async function parseMusicXmlDocument(
	bytes: Uint8Array,
): Promise<XmlNode> {
	const xmlText = await readMusicXmlTextFromBytes(bytes);
	return parseXml(xmlText);
}

async function resolveMusicXmlRoot(
	source: Uint8Array | XmlNode,
): Promise<XmlNode> {
	return source instanceof Uint8Array ? parseMusicXmlDocument(source) : source;
}

export async function inspectMusicXml(
	source: Uint8Array | XmlNode,
): Promise<MusicXmlInspection> {
	const root = await resolveMusicXmlRoot(source);
	return inspectParsedMusicXmlInternal(normalizeScorePartwise(root)).inspection;
}

export async function compileMusicXml(
	source: Uint8Array | XmlNode,
	options: MusicXmlImportOptions = {},
): Promise<ImportedMusicXmlResult> {
	const root = await resolveMusicXmlRoot(source);
	const score = normalizeScorePartwise(root);
	const { inspection, analyzedParts } = inspectParsedMusicXmlInternal(score);
	const selectedPart = selectBestPart(inspection.parts, options);
	const selectedAnalyzed = analyzedParts[selectedPart.index];
	const bracedPair = findBracedPianoCompanion(
		score,
		analyzedParts,
		selectedAnalyzed,
		options,
	);
	const trackIr = bracedPair
		? mergeBracedPianoTracks(
				buildTrackIrFromPart(score, bracedPair.rh, options),
				buildTrackIrFromPart(score, bracedPair.lh, options),
			)
		: buildTrackIrFromPart(score, selectedAnalyzed, options).trackIr;

	const compileOpts: CompileScoreOptions = {
		splitHalfBarHarmony: options.splitHalfBarHarmony,
		...(options.bpm !== undefined ? { bpm: options.bpm } : {}),
		...(options.theorySummary ? { theorySummary: options.theorySummary } : {}),
		...(options.studyGuide ? { studyGuide: options.studyGuide } : {}),
		...(options.barNotes ? { barNotes: options.barNotes } : {}),
		...(options.barHarmonies ? { barHarmonies: options.barHarmonies } : {}),
	};
	const songDoc = compileScoreTrackToSongDocument(trackIr, compileOpts);
	return {
		trackIr,
		songDoc,
		selectedPart,
		availableParts: inspection.parts,
	};
}
