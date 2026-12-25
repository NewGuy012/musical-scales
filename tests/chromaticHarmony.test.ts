import { describe, expect, test } from "bun:test";
import { analyzeColorHarmony } from "../src/react-app/theory/chromaticHarmony";
import {
	CIRCLE_SLOTS,
	analyzeKey,
	mod12,
	noteToPitchClass,
} from "../src/react-app/theory/circleOfFifths";
import { getGuitarVoicings } from "../src/react-app/theory/guitarFretboard";

describe("Advanced Harmony engine (7 topics across all 12 Circle slots)", () => {
	test("builds valid playable chords, coherent symbols/notes, and instrument-neutral copy across all 12 slots, modes & preferences", () => {
		for (const slot of CIRCLE_SLOTS) {
			for (const mode of ["major", "minor"] as const) {
				for (const pref of ["standard", "sharps", "flats"] as const) {
					const analysis = analyzeKey(slot.index, mode, pref);
					const color = analyzeColorHarmony(analysis);

					// Instrument-neutral copy (no guitar-only fret/grip wording)
					const allText = JSON.stringify([
						color.chromaticPassing.overview,
						color.diminishedHarmony.overview,
						color.diminishedHarmony.symmetryNote,
						color.secondaryDominants.overview,
						color.tritoneSubstitutions.overview,
						color.modalInterchange.overview,
						color.modes.overview,
						color.chromaticMediants.overview,
					]);
					expect(allText.toLowerCase()).not.toContain("fret");
					expect(allText.toLowerCase()).not.toContain("guitar grip");

					const checkSteps = (
						steps: (typeof color.chromaticPassing.patterns)[number]["steps"],
					) => {
						for (const step of steps) {
							expect(step.notes.length).toBeGreaterThanOrEqual(3);
							expect(step.midi.length).toBe(step.notes.length);
							expect(step.symbol.startsWith(step.notes[0])).toBe(true);
							expect(step.circleIndex).toBeGreaterThanOrEqual(0);
							expect(step.circleIndex).toBeLessThanOrEqual(11);
							expect(
								getGuitarVoicings(
									step.root,
									step.guitarKind,
									step.notes,
									step.root.includes("♭"),
								).length,
							).toBeGreaterThanOrEqual(1);
						}
					};

					// 1. Chromatic passing patterns
					expect(color.chromaticPassing.patterns).toHaveLength(3);
					for (const p of color.chromaticPassing.patterns) {
						expect(p.steps.length).toBeGreaterThanOrEqual(3);
						checkSteps(p.steps);
					}

					// 2. Diminished symmetry family (4 twins share identical pitch-class set)
					const symChords = color.diminishedHarmony.symmetryFamilyChords;
					expect(symChords).toHaveLength(4);
					const baseSet = new Set(symChords[0].notes.map(noteToPitchClass));
					expect(baseSet.size).toBe(4);
					for (let i = 1; i < symChords.length; i++) {
						const nextSet = new Set(symChords[i].notes.map(noteToPitchClass));
						expect(nextSet).toEqual(baseSet);
						expect(
							mod12(
								noteToPitchClass(symChords[i].root) -
									noteToPitchClass(symChords[0].root),
							),
						).toBe(i * 3);
					}
					expect(color.diminishedHarmony.patterns).toHaveLength(3);
					for (const p of color.diminishedHarmony.patterns) checkSteps(p.steps);

					// 3. Secondary dominants sit +7 semitones above target chord root
					expect(color.secondaryDominants.items).toHaveLength(5);
					for (const sec of color.secondaryDominants.items) {
						expect(sec.dominantChord.guitarKind).toBe("7");
						const domPc = noteToPitchClass(sec.dominantChord.root);
						const targetPc = noteToPitchClass(sec.targetChord.root);
						expect(mod12(domPc - targetPc)).toBe(7);
						expect(sec.resolutionSteps.length).toBeGreaterThanOrEqual(2);
						checkSteps(sec.resolutionSteps);
					}

					// 4. Primary Tritone Sub sits 180 degrees (+6 circle slots) opposite V7 and shares guide tones
					const tri = color.tritoneSubstitutions.primary;
					const origPc = noteToPitchClass(tri.originalDominant.root);
					const subPc = noteToPitchClass(tri.tritoneSubChord.root);
					expect(mod12(subPc - origPc)).toBe(6);
					expect(
						mod12(
							tri.tritoneSubChord.circleIndex -
								tri.originalDominant.circleIndex,
						),
					).toBe(6);
					expect(
						tri.originalDominant.symbol.startsWith(
							tri.originalDominant.notes[0],
						),
					).toBe(true);

					const origGuide = new Set([
						noteToPitchClass(tri.originalDominant.notes[1]),
						noteToPitchClass(tri.originalDominant.notes[3]),
					]);
					const subGuide = new Set([
						noteToPitchClass(tri.tritoneSubChord.notes[1]),
						noteToPitchClass(tri.tritoneSubChord.notes[3]),
					]);
					expect(subGuide).toEqual(origGuide);

					// 5. Modal Interchange
					expect(color.modalInterchange.patterns).toHaveLength(4);
					for (const p of color.modalInterchange.patterns) checkSteps(p.steps);

					// 6. Modes & Brightness (7 diatonic + harmonic + melodic minor)
					expect(color.modes.items).toHaveLength(9);
					for (const m of color.modes.items) {
						expect(m.scaleNotes).toHaveLength(7);
						expect(new Set(m.scaleNotes.map((n) => n[0])).size).toBe(7);
						expect(m.scaleMidi).toHaveLength(8);
						checkSteps(m.vampSteps);
					}

					// 7. Chromatic Mediants (each pair shares at least 1 common tone)
					expect(color.chromaticMediants.patterns).toHaveLength(4);
					for (const p of color.chromaticMediants.patterns) {
						checkSteps(p.steps);
						const firstPcs = new Set(p.steps[0].notes.map(noteToPitchClass));
						const sharesTone = p.steps[1].notes.some((n) =>
							firstPcs.has(noteToPitchClass(n)),
						);
						expect(sharesTone).toBe(true);
					}
				}
			}
		}
	});

	test("C Major produces textbook passing slides, V7/IV counter-clockwise motion, chromatic tritone bass, modes & mediants", () => {
		const color = analyzeColorHarmony(analyzeKey(0, "major"));

		expect(
			color.chromaticPassing.patterns[0].steps.map((s) => s.symbol).join(" → "),
		).toBe("Em7 → E♭m7 → Dm7 → Cmaj7");
		expect(
			color.diminishedHarmony.symmetryFamilyChords.map((c) => c.symbol),
		).toEqual(["C♯dim7", "Edim7", "Gdim7", "B♭dim7"]);

		const vOfV = color.secondaryDominants.items[0];
		expect(vOfV.romanLabel).toBe("V7/V");
		expect(vOfV.dominantChord.symbol).toBe("D7");
		expect(vOfV.dominantChord.borrowedNotes).toEqual(["F♯"]);

		const vOfIv = color.secondaryDominants.items.find(
			(s) => s.romanLabel === "V7/IV",
		);
		expect(vOfIv?.circleMotionNote).toContain("counter-clockwise");

		const pri = color.tritoneSubstitutions.primary;
		expect(pri.originalDominant.symbol).toBe("G7");
		expect(pri.tritoneSubChord.symbol).toBe("D♭7");
		expect(pri.sharedTritoneNotes).toEqual(["B/C♭", "F"]);

		// subV7/V uses Am7 -> Ab7 -> G7 (true chromatic bass descent)
		const subOfV = color.tritoneSubstitutions.secondarySubs.find(
			(s) => s.id === "sub-of-v",
		);
		expect(subOfV?.subProgression.map((s) => s.symbol)).toEqual([
			"Am7",
			"A♭7",
			"G7",
		]);
		expect(subOfV?.bassMotionComparison).toContain(
			"continuous chromatic bass descent",
		);

		// subV7/vi (Cmaj7 -> Bb7 -> Am7) must NOT falsely claim continuous chromatic bass descent
		const subOfVi = color.tritoneSubstitutions.secondarySubs.find(
			(s) => s.id === "sub-of-vi",
		);
		expect(subOfVi?.bassMotionComparison).not.toContain(
			"continuous chromatic bass descent",
		);

		// Modes: C Lydian has F♯, C Dorian has E♭ & B♭, C Phrygian has D♭
		expect(
			color.modes.items.find((m) => m.id === "mode-lydian")?.scaleNotes,
		).toEqual(["C", "D", "E", "F♯", "G", "A", "B"]);
		expect(
			color.modes.items.find((m) => m.id === "mode-phrygian")?.scaleNotes,
		).toEqual(["C", "D♭", "E♭", "F", "G", "A♭", "B♭"]);

		// Backdoor cadence & lower flat mediant
		expect(
			color.modalInterchange.patterns[0].steps.map((s) => s.symbol),
		).toEqual(["Fm7", "B♭7", "Cmaj7"]);
		expect(
			color.chromaticMediants.patterns[0].steps.map((s) => s.symbol),
		).toEqual(["C", "A♭", "C"]);
	});

	test("A Minor & A♯ Minor produce authentic line cliché, D♯m7♭5, V7/V→E7, E♯7 alignment, and diatonic V7/♭III copy", () => {
		const color = analyzeColorHarmony(analyzeKey(0, "minor"));

		expect(
			color.chromaticPassing.patterns[0].steps.map((s) => s.symbol).join(" → "),
		).toBe("Am → Am(maj7) → Am7 → Am6");
		expect(color.chromaticPassing.patterns[2].steps[1].symbol).toBe("D♯m7♭5");
		expect(
			color.diminishedHarmony.symmetryFamilyChords.map((c) => c.symbol),
		).toEqual(["G♯dim7", "Bdim7", "Ddim7", "Fdim7"]);

		const vOfV = color.secondaryDominants.items.find(
			(s) => s.romanLabel === "V7/V",
		);
		expect(vOfV?.dominantChord.symbol).toBe("B7");
		expect(vOfV?.targetChord.symbol).toBe("E7");

		const vOfbIII = color.secondaryDominants.items.find(
			(s) => s.romanLabel === "V7/♭III",
		);
		expect(vOfbIII?.leadingToneMove).toContain("Diatonic dominant 7th");

		// A Minor chromatic mediants must match exact common-tone pairs
		expect(
			color.chromaticMediants.patterns.map((p) =>
				p.steps
					.slice(0, 2)
					.map((s) => s.symbol)
					.join(" → "),
			),
		).toEqual(["Am → Fm", "Am → Cm", "Am → C♯m", "Am → F♯m"]);

		// A♯ Minor (7 sharps) must keep V7 symbol & notes aligned as E♯7
		const aSharpColor = analyzeColorHarmony(analyzeKey(7, "minor", "sharps"));
		expect(
			aSharpColor.tritoneSubstitutions.primary.originalDominant.symbol,
		).toBe("E♯7");
		expect(
			aSharpColor.tritoneSubstitutions.primary.originalDominant.notes,
		).toEqual(["E♯", "G𝄪", "B♯", "D♯"]);
	});
});
