import { describe, expect, test } from "bun:test";
import {
	DEFAULT_STUDIO_PREFERENCES,
	STUDIO_PREFS_STORAGE_KEY,
	buildExplicitShareUrl,
	buildStudioUrlSearch,
	loadInitialStudioState,
	loadSavedPreferences,
	parseUrlKeyParam,
	saveStudioPreferences,
} from "../src/react-app/state/studioState";
import {
	CIRCLE_SLOTS,
	analyzeKey,
} from "../src/react-app/theory/circleOfFifths";

function createMemoryStorage(): Storage {
	const map = new Map<string, string>();
	return {
		get length() {
			return map.size;
		},
		clear() {
			map.clear();
		},
		getItem(key: string) {
			return map.get(key) ?? null;
		},
		key(index: number) {
			return [...map.keys()][index] ?? null;
		},
		removeItem(key: string) {
			map.delete(key);
		},
		setItem(key: string, value: string) {
			map.set(key, value);
		},
	};
}

describe("studioState URL & localStorage persistence", () => {
	test("parses all 12 Circle slots in Major and Minor including enharmonic twins and ASCII accidentals", () => {
		for (const slot of CIRCLE_SLOTS) {
			const variants = slot.enharmonic
				? [slot.primary, slot.enharmonic]
				: [slot.primary];
			for (const variant of variants) {
				const majAscii = variant.majorRoot
					.replace(/♯/g, "#")
					.replace(/♭/g, "b");
				const parsedMaj = parseUrlKeyParam(majAscii, "major");
				expect(parsedMaj?.slot).toBe(slot.index);
				if (slot.enharmonic) {
					expect(parsedMaj?.enharmonicSide).toBe(variant.side);
				}

				const minAscii = variant.minorRoot
					.replace(/♯/g, "#")
					.replace(/♭/g, "b");
				const parsedMin = parseUrlKeyParam(minAscii, "minor");
				expect(parsedMin?.slot).toBe(slot.index);
				if (slot.enharmonic) {
					expect(parsedMin?.enharmonicSide).toBe(variant.side);
				}
			}
		}

		expect(parseUrlKeyParam("bb", "minor")).toEqual({
			slot: 7,
			enharmonicSide: "flat",
		});
		expect(parseUrlKeyParam("G#", "major")).toEqual({ slot: 8 });
		expect(parseUrlKeyParam("invalid", "major")).toBeNull();
		expect(parseUrlKeyParam("", "major")).toBeNull();
	});

	test("handles SSR and malformed localStorage safely", () => {
		expect(loadSavedPreferences()).toEqual(DEFAULT_STUDIO_PREFERENCES);
		expect(() =>
			saveStudioPreferences(DEFAULT_STUDIO_PREFERENCES),
		).not.toThrow();

		const storage = createMemoryStorage();
		storage.setItem(STUDIO_PREFS_STORAGE_KEY, "{not-valid-json");
		expect(loadSavedPreferences(storage)).toEqual(DEFAULT_STUDIO_PREFERENCES);

		storage.setItem(
			STUDIO_PREFS_STORAGE_KEY,
			JSON.stringify({
				theme: "light",
				instrumentView: "cello",
				preference: "flats",
				soundMode: "pad",
				rotateToSelected: true,
				voicingMode: "seventh",
				arpeggiate: true,
			}),
		);
		expect(loadSavedPreferences(storage)).toEqual({
			theme: "light",
			instrumentView: "cello",
			preference: "flats",
			soundMode: "pad",
			rotateToSelected: true,
			voicingMode: "seventh",
			arpeggiate: true,
		});

		storage.setItem(
			STUDIO_PREFS_STORAGE_KEY,
			JSON.stringify({
				theme: "neon",
				instrumentView: "kazoo",
				preference: "microtonal",
				soundMode: "loud",
				rotateToSelected: "yes",
				voicingMode: "ninth",
				arpeggiate: 123,
			}),
		);
		expect(loadSavedPreferences(storage)).toEqual(DEFAULT_STUDIO_PREFERENCES);
	});

	test("round-trips shareable URL state and prioritizes URL over saved preferences", () => {
		const storage = createMemoryStorage();
		saveStudioPreferences(
			{
				...DEFAULT_STUDIO_PREFERENCES,
				theme: "light",
				instrumentView: "violin",
				preference: "sharps",
			},
			storage,
		);

		const defaultFromPrefs = loadInitialStudioState("", storage);
		expect(defaultFromPrefs.theme).toBe("light");
		expect(defaultFromPrefs.instrumentView).toBe("violin");
		expect(defaultFromPrefs.selectedSlot).toBe(0);
		expect(defaultFromPrefs.mode).toBe("major");

		const search = buildStudioUrlSearch({
			selectedSlot: 6,
			mode: "major",
			preference: "standard",
			slotOverrides: { 6: "flat" },
			instrumentView: "guitar",
			selectedProgressionId: "maj-1564",
		});
		expect(search).toBe("?key=Gb&mode=major&inst=guitar&prog=maj-1564");

		const hydrated = loadInitialStudioState(search, storage);
		expect(hydrated.selectedSlot).toBe(6);
		expect(hydrated.mode).toBe("major");
		expect(hydrated.slotOverrides).toEqual({ 6: "flat" });
		expect(hydrated.instrumentView).toBe("guitar");
		expect(hydrated.selectedProgressionId).toBe("maj-1564");
		expect(hydrated.theme).toBe("light");
		expect(
			analyzeKey(
				hydrated.selectedSlot,
				hydrated.mode,
				hydrated.preference,
				hydrated.slotOverrides,
			).name,
		).toBe("G♭ Major");

		expect(
			buildStudioUrlSearch({
				selectedSlot: 0,
				mode: "major",
				preference: "standard",
				slotOverrides: {},
				instrumentView: "piano",
				selectedProgressionId: "maj-1451",
			}),
		).toBe("");

		const explicitShare = buildExplicitShareUrl(
			"https://musical-scales.example.com/?foo=bar",
			{
				selectedSlot: 0,
				mode: "major",
				preference: "standard",
				slotOverrides: {},
				instrumentView: "piano",
				selectedProgressionId: "maj-1451",
			},
		);
		expect(explicitShare).toBe(
			"https://musical-scales.example.com/?key=C&mode=major&inst=piano",
		);
	});
});
