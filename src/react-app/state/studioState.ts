import { type InstrumentTab, isInstrumentTab } from "../songs/songRuntime";
import {
	type AccidentalPreference,
	CIRCLE_SLOTS,
	type EnharmonicSide,
	type KeyMode,
	analyzeKey,
	mod12,
	normalizeAccidentals,
	pcToCircleIndex,
	tryNoteToPitchClass,
} from "../theory/circleOfFifths";

export type SoundMode = "auto" | "pad" | "muted";
export type ChordVoicingMode = "triad" | "seventh";
export type ThemeMode = "dark" | "light";

export interface SavedStudioPreferences {
	theme: ThemeMode;
	instrumentView: InstrumentTab;
	preference: AccidentalPreference;
	soundMode: SoundMode;
	rotateToSelected: boolean;
	voicingMode: ChordVoicingMode;
	arpeggiate: boolean;
}

export interface ShareableStudioState {
	selectedSlot: number;
	mode: KeyMode;
	preference: AccidentalPreference;
	slotOverrides: Partial<Record<number, EnharmonicSide>>;
	instrumentView: InstrumentTab;
	selectedProgressionId: string;
}

export interface InitialStudioState
	extends SavedStudioPreferences, ShareableStudioState {
	lastUnmutedSoundMode: "auto" | "pad";
}

export const STUDIO_PREFS_STORAGE_KEY = "musical-scales:prefs:v1";

export const DEFAULT_STUDIO_PREFERENCES: SavedStudioPreferences = {
	theme: "dark",
	instrumentView: "piano",
	preference: "standard",
	soundMode: "auto",
	rotateToSelected: false,
	voicingMode: "triad",
	arpeggiate: false,
};

function isAccidentalPreference(raw: unknown): raw is AccidentalPreference {
	return raw === "standard" || raw === "sharps" || raw === "flats";
}

function isSoundMode(raw: unknown): raw is SoundMode {
	return raw === "auto" || raw === "pad" || raw === "muted";
}

function isKeyMode(raw: unknown): raw is KeyMode {
	return raw === "major" || raw === "minor";
}

function normalizeUrlKeyToken(rawKey: string): string {
	const trimmed = rawKey.trim();
	if (!trimmed || trimmed.length > 12) return "";
	const capitalized = trimmed[0].toUpperCase() + trimmed.slice(1);
	return normalizeAccidentals(capitalized);
}

function toUrlKeyToken(root: string): string {
	return root.replace(/♯/g, "#").replace(/♭/g, "b");
}

export function parseUrlKeyParam(
	rawKey: string,
	mode: KeyMode,
): { slot: number; enharmonicSide?: EnharmonicSide } | null {
	const normalized = normalizeUrlKeyToken(rawKey);
	if (!normalized) return null;

	for (const slot of CIRCLE_SLOTS) {
		const candidates = slot.enharmonic
			? [slot.primary, slot.enharmonic]
			: [slot.primary];
		for (const variant of candidates) {
			const variantRoot =
				mode === "major" ? variant.majorRoot : variant.minorRoot;
			if (variantRoot === normalized) {
				return {
					slot: slot.index,
					...(slot.enharmonic && variant.side !== "neutral"
						? { enharmonicSide: variant.side }
						: {}),
				};
			}
		}
	}

	const pc = tryNoteToPitchClass(normalized);
	if (pc === null) return null;
	return { slot: pcToCircleIndex(pc, mode) };
}

export function sanitizeSavedPreferences(raw: unknown): SavedStudioPreferences {
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return { ...DEFAULT_STUDIO_PREFERENCES };
	}
	const obj = raw as Record<string, unknown>;
	return {
		theme: obj.theme === "light" ? "light" : "dark",
		instrumentView:
			typeof obj.instrumentView === "string" &&
			isInstrumentTab(obj.instrumentView)
				? obj.instrumentView
				: DEFAULT_STUDIO_PREFERENCES.instrumentView,
		preference: isAccidentalPreference(obj.preference)
			? obj.preference
			: DEFAULT_STUDIO_PREFERENCES.preference,
		soundMode: isSoundMode(obj.soundMode)
			? obj.soundMode
			: DEFAULT_STUDIO_PREFERENCES.soundMode,
		rotateToSelected:
			typeof obj.rotateToSelected === "boolean"
				? obj.rotateToSelected
				: DEFAULT_STUDIO_PREFERENCES.rotateToSelected,
		voicingMode:
			obj.voicingMode === "seventh"
				? "seventh"
				: DEFAULT_STUDIO_PREFERENCES.voicingMode,
		arpeggiate:
			typeof obj.arpeggiate === "boolean"
				? obj.arpeggiate
				: DEFAULT_STUDIO_PREFERENCES.arpeggiate,
	};
}

export function loadSavedPreferences(
	storage?: Pick<Storage, "getItem"> | null,
): SavedStudioPreferences {
	try {
		const target =
			storage ?? (typeof window !== "undefined" ? window.localStorage : null);
		if (!target) return { ...DEFAULT_STUDIO_PREFERENCES };
		const raw = target.getItem(STUDIO_PREFS_STORAGE_KEY);
		if (!raw) return { ...DEFAULT_STUDIO_PREFERENCES };
		return sanitizeSavedPreferences(JSON.parse(raw));
	} catch {
		return { ...DEFAULT_STUDIO_PREFERENCES };
	}
}

export function saveStudioPreferences(
	prefs: SavedStudioPreferences,
	storage?: Pick<Storage, "setItem"> | null,
): void {
	try {
		const target =
			storage ?? (typeof window !== "undefined" ? window.localStorage : null);
		if (!target) return;
		target.setItem(STUDIO_PREFS_STORAGE_KEY, JSON.stringify(prefs));
	} catch {
		// Ignore storage quota or privacy-mode errors cleanly.
	}
}

export function loadInitialStudioState(
	search?: string,
	storage?: Pick<Storage, "getItem"> | null,
): InitialStudioState {
	const saved = loadSavedPreferences(storage);
	const rawSearch =
		search !== undefined
			? search
			: typeof window !== "undefined"
				? window.location.search
				: "";
	const params = new URLSearchParams(rawSearch);

	const rawMode = params.get("mode");
	const mode: KeyMode = rawMode && isKeyMode(rawMode) ? rawMode : "major";

	const rawKey = params.get("key");
	const parsedKey = rawKey ? parseUrlKeyParam(rawKey, mode) : null;
	const selectedSlot = parsedKey ? mod12(parsedKey.slot) : 0;
	const slotOverrides: Partial<Record<number, EnharmonicSide>> =
		parsedKey?.enharmonicSide
			? { [selectedSlot]: parsedKey.enharmonicSide }
			: {};

	const rawInst = params.get("inst");
	const instrumentView: InstrumentTab =
		rawInst && isInstrumentTab(rawInst) ? rawInst : saved.instrumentView;

	const keyAnalysis = analyzeKey(
		selectedSlot,
		mode,
		saved.preference,
		slotOverrides,
	);
	const rawProg = params.get("prog");
	const matchedProg = rawProg
		? keyAnalysis.progressions.find((p) => p.id === rawProg)
		: undefined;
	const selectedProgressionId =
		matchedProg?.id ?? keyAnalysis.progressions[0]?.id ?? "maj-1451";

	return {
		...saved,
		lastUnmutedSoundMode: saved.soundMode === "pad" ? "pad" : "auto",
		selectedSlot,
		mode,
		slotOverrides,
		instrumentView,
		selectedProgressionId,
	};
}

export function buildStudioUrlSearch(
	state: ShareableStudioState,
	options: { explicit?: boolean } = {},
): string {
	const { explicit = false } = options;
	const normalizedSlot = mod12(state.selectedSlot);
	const keyAnalysis = analyzeKey(
		normalizedSlot,
		state.mode,
		state.preference,
		state.slotOverrides,
	);
	const defaultProgId = keyAnalysis.progressions[0]?.id ?? "maj-1451";
	const hasValidProg = keyAnalysis.progressions.some(
		(p) => p.id === state.selectedProgressionId,
	);
	const isDefaultKey =
		normalizedSlot === 0 &&
		state.mode === "major" &&
		!state.slotOverrides[normalizedSlot];
	const isDefaultProg =
		!hasValidProg || state.selectedProgressionId === defaultProgId;

	const params = new URLSearchParams();
	if (explicit || !isDefaultKey) {
		params.set("key", toUrlKeyToken(keyAnalysis.root));
		params.set("mode", state.mode);
	}
	if (explicit || state.instrumentView !== "piano") {
		params.set("inst", state.instrumentView);
	}
	if (!isDefaultProg) {
		params.set("prog", state.selectedProgressionId);
	}
	const qs = params.toString();
	return qs ? `?${qs}` : "";
}

export function buildExplicitShareUrl(
	href: string,
	state: ShareableStudioState,
): string {
	const url = new URL(href);
	url.search = buildStudioUrlSearch(state, { explicit: true });
	return url.toString();
}
