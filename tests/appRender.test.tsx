import { describe, expect, test } from "bun:test";
import type { ComponentProps } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { App } from "../src/react-app/App";
import { BowedFingerboard } from "../src/react-app/components/BowedFingerboard";
import { ChordsPanel } from "../src/react-app/components/ChordsPanel";
import { CircleWheel } from "../src/react-app/components/CircleWheel";
import { ColorHarmonyPanel } from "../src/react-app/components/ColorHarmonyPanel";
import { FifthsFourthsPanel } from "../src/react-app/components/FifthsFourthsPanel";
import { GuitarFretboard } from "../src/react-app/components/GuitarFretboard";
import { handleSvgButtonKeyDown } from "../src/react-app/components/Icons";
import { MusicTeacherSection } from "../src/react-app/components/MusicTeacherSection";
import { getBowedVoicings } from "../src/react-app/theory/celloFingerboard";
import { analyzeColorHarmony } from "../src/react-app/theory/chromaticHarmony";
import { analyzeKey } from "../src/react-app/theory/circleOfFifths";
import { getGuitarVoicings } from "../src/react-app/theory/guitarFretboard";
import workerApp from "../src/worker/index";

const noop = () => {};

function expectTokens(html: string, tokens: readonly string[]) {
	for (const token of tokens) expect(html).toContain(token);
}

function renderBowed(
	overrides: Omit<
		ComponentProps<typeof BowedFingerboard>,
		"preferFlats" | "onSelectVoicing" | "onRollVoicing" | "onPlayNote"
	>,
) {
	return renderToStaticMarkup(
		<BowedFingerboard
			preferFlats={false}
			onSelectVoicing={noop}
			onRollVoicing={noop}
			onPlayNote={noop}
			{...overrides}
		/>,
	);
}

describe("Musical Scales UI rendering", () => {
	test("renders App with Instruments dock, collapsed Chords workspace, and Music Teacher at bottom", () => {
		const html = renderToStaticMarkup(<App />);
		expectTokens(html, [
			"Musical Scales",
			"Circle of Fifths",
			"Key Signature",
			"C Major",
			"Neighbors",
			"F Major",
			"G Major",
			'id="section-chords-heading" class="section-title">Chords</h2>',
			"Diatonic Chords in C",
			"Chords &amp; Progressions",
			"Advanced Harmony",
			"Music Teacher",
			"Learn with Real Songs",
			"Import MusicXML",
			"diatonic-chords-grid",
			"Major Chords",
			"Minor Chords",
			"Dm",
			"Em",
			"Am",
			"B°",
			"Progressions in C",
			"progression-select",
			"I – IV – V – I",
			"Pachelbel Canon Sequence",
			"Jazz &amp; Circle",
			"prog-step-chip",
			"C Variations:",
			"aug",
			"add9",
			"dim7",
			"sus4",
			"Piano",
			"Guitar",
			"Violin",
			"Cello",
			"is-in-chord",
			"is-chord-root",
			"Keyboard shortcuts",
			'aria-label="Audio and spelling preferences"',
			'aria-label="Copy shareable studio link"',
			"drone-btn",
			'aria-label="Collapse Circle of Fifths"',
			'aria-label="Expand Neighbors"',
			'aria-label="Expand Chords"',
			'id="section-chords-body" class="section-body" hidden=""',
			'aria-label="Expand Music Teacher"',
			'id="section-music-teacher-body" class="section-body" hidden=""',
			"↺ F",
			"G ↻",
			'role="button" tabindex="0" aria-label="Step counter-clockwise to 4th"',
			'role="button" tabindex="0" aria-label="Step clockwise to 5th"',
			'id="settings-popover"',
			'id="chords-extras-drawer"',
			'id="chord-variations-drawer"',
			'id="panel-instrument" class="instrument-panel"',
			"songs-instrument-bar",
			'id="songs-tab-piano"',
			"Synced with Piano above",
		]);
		expect(html).not.toContain(
			"Chords &amp; Progressions · Passing &amp; Substitutions",
		);
		expect(html).not.toContain("Load MusicXML File");
		expect(html).not.toContain("Piano Repertoire");
		expect(html.split('class="section-title-row"><svg').length - 1).toBe(4);

		// Right column order: Instruments -> Neighbors -> Chords -> Music Teacher
		const sectionOrder = [
			'id="section-instruments"',
			'id="section-neighbors"',
			'id="section-chords"',
			'id="section-music-teacher"',
		].map((id) => html.indexOf(id));
		expect(sectionOrder[0]).toBeGreaterThan(-1);
		for (let i = 1; i < sectionOrder.length; i++) {
			expect(sectionOrder[i]).toBeGreaterThan(sectionOrder[i - 1]);
		}

		// Synced piano repertoire ordered ascending by bar count
		const pieceOrder = [
			"Prelude in C Minor, Op. 28 No. 20",
			"Prelude in C Major (BWV 846)",
			"Moment Musicaux No. 3, Op. 94 (D. 780)",
		].map((title) => html.indexOf(title));
		expect(pieceOrder[0]).toBeGreaterThan(-1);
		expect(pieceOrder[1]).toBeGreaterThan(pieceOrder[0]);
		expect(pieceOrder[2]).toBeGreaterThan(pieceOrder[1]);

		// SVG buttons prevent default & stop bubbling so Space doesn't double-fire tonic chord
		let prevented = 0;
		let stopped = 0;
		let acted = 0;
		handleSvgButtonKeyDown(
			{
				key: " ",
				preventDefault: () => {
					prevented++;
				},
				stopPropagation: () => {
					stopped++;
				},
			},
			() => {
				acted++;
			},
		);
		expect({ prevented, stopped, acted }).toEqual({
			prevented: 1,
			stopped: 1,
			acted: 1,
		});
	});

	test("renders MusicTeacherSection collapsed, error alert, and multi-part picker states", () => {
		const html = renderToStaticMarkup(
			<MusicTeacherSection
				instrumentView="guitar"
				instrumentLabel="Guitar"
				instrumentTabList={<div data-tabs="1" />}
				songs={[]}
				otherInstrumentsWithSongs={[]}
				selectedSongId={null}
				playingSongId={null}
				cuedSongId={null}
				songPositionMs={0}
				playbackSpeed={1}
				activeChordStepIndex={null}
				activeNoteLabel={null}
				selectedPreviewStepId={null}
				isCollapsed={true}
				isImporting={false}
				importError="Invalid XML"
				pendingPartChoice={{
					fileName: "duet.mxl",
					title: "Duet",
					parts: [
						{
							index: 0,
							partId: "P1",
							name: "Acoustic Guitar",
							isPercussion: false,
							isStringed: true,
							stringCount: 6,
							staffCount: 1,
							midiProgram: 25,
							noteCount: 42,
							suggestedInstrument: "guitar",
						},
						{
							index: 1,
							partId: "P2",
							name: "Violin",
							isPercussion: false,
							isStringed: false,
							stringCount: 0,
							staffCount: 1,
							midiProgram: 41,
							noteCount: 36,
							suggestedInstrument: "violin",
						},
					],
					selectedPartId: "P1",
					instrument: "guitar",
				}}
				onToggleCollapse={noop}
				onSelectInstrument={noop}
				onSelectSong={noop}
				onImportMusicXmlFile={noop}
				onConfirmPartChoice={noop}
				onCancelPartChoice={noop}
				onDismissImportError={noop}
				onRemoveLocalPreview={noop}
				onChangePlaybackSpeed={noop}
				onTogglePlaySong={noop}
				onStopSong={noop}
				onSeekSong={noop}
				onBeginScrubSong={noop}
				onSkipSongBar={noop}
				onPlayFromSongBar={noop}
				onSelectSongChordStep={noop}
			/>,
		);
		expectTokens(html, [
			'aria-label="Expand Music Teacher"',
			'id="section-music-teacher-body"',
			'hidden=""',
			"Invalid XML",
			"Multiple parts detected",
			"Acoustic Guitar (guitar · 42 notes)",
		]);
	});

	test("renders collapsed and expanded CircleWheel & FifthsFourthsPanel states", () => {
		const cMaj = analyzeKey(0, "major");
		const collapsedHtml = renderToStaticMarkup(
			<>
				<CircleWheel
					analysis={cMaj}
					selectedSlot={0}
					mode="major"
					preference="standard"
					slotOverrides={{}}
					highlightedChord={null}
					rotateToSelected={false}
					isCollapsed={true}
					onSelectKey={noop}
					onPlayTonic={noop}
					onStepFourth={noop}
					onStepFifth={noop}
					onToggleRotate={noop}
					onToggleCollapse={noop}
				/>
				<FifthsFourthsPanel
					analysis={cMaj}
					walkingDirection={null}
					isCollapsed={true}
					onSelectKey={noop}
					onAuditionRelationship={noop}
					onToggleWalk={noop}
					onToggleCollapse={noop}
				/>
			</>,
		);
		expectTokens(collapsedHtml, [
			'aria-label="Expand Circle of Fifths"',
			'aria-label="Expand Neighbors"',
			'aria-expanded="false"',
			'id="section-circle-body"',
			'id="section-neighbors-body"',
			'hidden=""',
		]);
		expect(collapsedHtml).not.toContain("Walk 4ths");

		const expandedHtml = renderToStaticMarkup(
			<FifthsFourthsPanel
				analysis={cMaj}
				walkingDirection="fourth"
				isCollapsed={false}
				onSelectKey={noop}
				onAuditionRelationship={noop}
				onToggleWalk={noop}
				onToggleCollapse={noop}
			/>,
		);
		expectTokens(expandedHtml, [
			"rel-card-fourth",
			"rel-card-fifth",
			"is-walking-fourth",
			"Walk 5ths",
			"I–IV–I",
			"I–V–I",
			"Go to F ↺",
			"Go to G ↻",
			"+1♭",
			"+1♯",
		]);
	});

	test("renders GuitarFretboard with CAGED voicings, pentatonic guide, and scope switcher", () => {
		const cMaj = analyzeKey(0, "major");
		const tonic = cMaj.chords[0];
		const voicings = getGuitarVoicings(
			tonic.root,
			"major",
			tonic.triadNotes,
			false,
		);
		const html = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="major"
				chordNotes={tonic.triadNotes}
				chordKind="major"
				voicings={voicings}
				selectedVoicing={voicings[0]}
				scalePitchClasses={[0, 2, 4, 5, 7, 9, 11]}
				scaleNoteNames={cMaj.scaleNotes}
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expectTokens(html, [
			"Open C",
			"A-Shape Barre",
			"E-Shape Barre",
			"D-Shape Upper",
			"Voicing",
			"All Notes",
			"Pentatonic",
			"+ Chromatic",
			"Strings (6 → 1):",
			"C Major Pentatonic",
			"A Minor Pentatonic",
			"1 · 2 · 3 · 5 · 6",
			"♭3 → 3 Scoop",
		]);

		const dmChord = cMaj.chords[1];
		const dmVoicings = getGuitarVoicings(
			dmChord.root,
			"minor",
			dmChord.triadNotes,
			false,
		);
		const dmHtml = renderToStaticMarkup(
			<GuitarFretboard
				activeQuality="minor"
				chordNotes={dmChord.triadNotes}
				chordKind="minor"
				voicings={dmVoicings}
				selectedVoicing={dmVoicings[0]}
				scalePitchClasses={[0, 2, 4, 5, 7, 9, 11]}
				scaleNoteNames={cMaj.scaleNotes}
				keyRootName="C"
				keyMode="major"
				preferFlats={false}
				onSelectVoicing={noop}
				onStrumVoicing={noop}
				onPlayFretNote={noop}
			/>,
		);
		expectTokens(dmHtml, ["Pentatonic scale basis", "Key", "Chord"]);
	});

	test("renders BowedFingerboard for cello and violin with left-hand frames and tunings", () => {
		const cMaj = analyzeKey(0, "major");
		const tonic = cMaj.chords[0];
		const cVoicings = getBowedVoicings(
			"cello",
			tonic.root,
			"major",
			tonic.triadNotes,
			false,
		);
		expectTokens(
			renderBowed({
				instrument: "cello",
				chordLabel: "C (I)",
				chordQuality: "major",
				chordKind: "major",
				chordNotes: tonic.triadNotes,
				scaleNotes: cMaj.scaleNotes,
				keyRootName: "C",
				voicings: cVoicings,
				activeVoicing: cVoicings[0],
			}),
			[
				"Open 4-Str",
				"1st Inv (3rd Bass)",
				"Fingers",
				"Bow Roll",
				"Strings IV → I",
				"Open · 0",
				"Semi 2 · F1",
				"Semi 3 · F2",
			],
		);

		const aMin = analyzeKey(0, "minor");
		const amTonic = aMin.chords[0];
		const m7Voicings = getBowedVoicings(
			"cello",
			amTonic.root,
			"m7",
			amTonic.seventhNotes,
			false,
		);
		expectTokens(
			renderBowed({
				instrument: "cello",
				chordLabel: "Am7 (i)",
				chordQuality: "minor",
				chordKind: "m7",
				chordNotes: amTonic.seventhNotes,
				scaleNotes: aMin.scaleNotes,
				keyRootName: "A",
				voicings: m7Voicings,
				activeVoicing: m7Voicings[0],
			}),
			["5th-Bass m7", "Upper Shell (R-♭7-♭3)", "LH Frame"],
		);

		const dMaj = analyzeKey(2, "major");
		const dTonic = dMaj.chords[0];
		const dVoicings = getBowedVoicings(
			"violin",
			dTonic.root,
			"major",
			dTonic.triadNotes,
			false,
		);
		expectTokens(
			renderBowed({
				instrument: "violin",
				chordLabel: "D (I)",
				chordQuality: "major",
				chordKind: "major",
				chordNotes: dTonic.triadNotes,
				scaleNotes: dMaj.scaleNotes,
				keyRootName: "D",
				voicings: dVoicings,
				activeVoicing: dVoicings[0] ?? null,
			}),
			["Open D-Str", "G3", "D4", "A4", "E5", "Bow Roll", "Violin 1–4 frame"],
		);
	});

	test("renders F♯ Major and E♭ Minor accidentals, ColorHarmonyPanel topics, and Worker API security headers", async () => {
		const fsMaj = analyzeKey(6, "major", "sharps");
		expectTokens(
			renderToStaticMarkup(
				<ChordsPanel
					analysis={fsMaj}
					voicingMode="triad"
					activeChordId={null}
					onSelectChord={noop}
					onPlayRootPairChord={noop}
				/>,
			),
			["F♯", "C♯", "G♯m", "A♯m", "D♯m", "E♯°"],
		);

		const ebMin = analyzeKey(6, "minor", "flats");
		expectTokens(
			renderToStaticMarkup(
				<ChordsPanel
					analysis={ebMin}
					voicingMode="seventh"
					activeChordId={null}
					onSelectChord={noop}
					onPlayRootPairChord={noop}
				/>,
			),
			["E♭m7", "A♭m7", "B♭m7", "G♭maj7", "C♭maj7", "D♭7", "Harmonic V"],
		);

		const color = analyzeColorHarmony(analyzeKey(0, "major"));
		const topicCases = [
			[
				"chromatic",
				["Chromatic Passing", "Parallel m7 Half-Step Slide", "Em7", "E♭m7"],
			],
			["diminished", ["Diminished Chords", "dim-symmetry-split", "C♯dim7"]],
			["secondary", ["Secondary Dominants", "sec-dom-grid", "V7/V"]],
			["tritone", ["Tritone Subs", "tritone-secondary-grid", "D♭7"]],
			["modal", ["Modal Interchange", "Backdoor Cadence", "Fm7", "B♭7"]],
			[
				"modes",
				["Modes &amp; Brightness", "C Lydian", "C Dorian", "C Phrygian"],
			],
			["mediants", ["Chromatic Mediants", "Lower Flat Mediant", "A♭"]],
		] as const;

		for (const [topic, expected] of topicCases) {
			expectTokens(
				renderToStaticMarkup(
					<ColorHarmonyPanel
						colorAnalysis={color}
						activeChordId={null}
						activeSequenceId={null}
						activeSequenceStepIdx={null}
						initialTopic={topic}
						onSelectChord={noop}
						onPlaySequence={noop}
					/>,
				),
				expected,
			);
		}

		const getRes = workerApp.fetch(new Request("http://localhost/api/unknown"));
		expect(getRes.status).toBe(404);
		expect(getRes.headers.get("Cache-Control")).toBe("no-store");
		expect(getRes.headers.get("X-Frame-Options")).toBe("DENY");
		expect(getRes.headers.get("X-Content-Type-Options")).toBe("nosniff");
		expect(getRes.headers.get("Content-Security-Policy")).toContain(
			"default-src 'none'",
		);
		expect(await getRes.json()).toEqual({ error: "Not found" });

		const headRes = workerApp.fetch(
			new Request("http://localhost/api/unknown", { method: "HEAD" }),
		);
		expect(headRes.status).toBe(404);
		expect(await headRes.text()).toBe("");

		const postRes = workerApp.fetch(
			new Request("http://localhost/api/unknown", { method: "POST" }),
		);
		expect(postRes.status).toBe(405);
		expect(postRes.headers.get("Allow")).toBe("GET, HEAD");
		expect(await postRes.json()).toEqual({ error: "Method not allowed" });
	});
});
