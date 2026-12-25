import { useState } from "react";
import {
	ColorHarmonyAnalysis,
	ColorHarmonyPattern,
	HarmonyChordSpec,
	TritoneSubPair,
} from "../theory/chromaticHarmony";
import { SequencePlayButton, getQualityClass } from "./Icons";

type ColorHarmonyTopic =
	| "chromatic"
	| "diminished"
	| "secondary"
	| "tritone"
	| "modal"
	| "modes"
	| "mediants";

interface ColorHarmonyPanelProps {
	colorAnalysis: ColorHarmonyAnalysis;
	activeChordId: string | null;
	activeSequenceId: string | null;
	activeSequenceStepIdx: number | null;
	initialTopic?: ColorHarmonyTopic;
	onSelectChord: (chord: HarmonyChordSpec) => void;
	onPlaySequence: (sequenceId: string, steps: HarmonyChordSpec[]) => void;
	onPlayModeScale?: (
		sequenceId: string,
		label: string,
		notes: string[],
		midi: number[],
	) => void;
}

const TOPICS: readonly { id: ColorHarmonyTopic; label: string }[] = [
	{ id: "chromatic", label: "Chromatic Passing" },
	{ id: "diminished", label: "Diminished Chords" },
	{ id: "secondary", label: "Secondary Dominants" },
	{ id: "tritone", label: "Tritone Subs" },
	{ id: "modal", label: "Modal Interchange" },
	{ id: "modes", label: "Modes & Brightness" },
	{ id: "mediants", label: "Chromatic Mediants" },
];

export function ColorHarmonyPanel({
	colorAnalysis,
	activeChordId,
	activeSequenceId,
	activeSequenceStepIdx,
	initialTopic = "chromatic",
	onSelectChord,
	onPlaySequence,
	onPlayModeScale,
}: ColorHarmonyPanelProps) {
	const [topic, setTopic] = useState<ColorHarmonyTopic>(initialTopic);

	const renderStepChip = (
		chord: HarmonyChordSpec,
		seqId: string,
		stepIdx: number,
		isHighlightTarget: boolean,
	) => {
		const isPlayingStep =
			activeSequenceId === seqId && activeSequenceStepIdx === stepIdx;
		const isSelected = activeChordId === chord.id && !activeSequenceId;

		return (
			<button
				key={`${seqId}-step-${stepIdx}-${chord.id}`}
				type="button"
				className={`color-step-chip ${getQualityClass(chord.quality)} ${
					isHighlightTarget ? "is-highlight-target" : ""
				} ${isPlayingStep || isSelected ? "is-active-step" : ""}`}
				onClick={() => onSelectChord(chord)}
				title={`${chord.symbol} (${chord.romanLabel}): ${chord.notes.join(" · ")}${
					chord.borrowedNotes.length > 0
						? ` · Out-of-key: ${chord.borrowedNotes.join(", ")}`
						: ""
				}`}
			>
				<span className="csc-top">
					<span className="csc-roman">{chord.romanLabel}</span>
					{isHighlightTarget && chord.roleTag && (
						<span className="csc-badge">{chord.roleTag}</span>
					)}
				</span>
				<span className="csc-sym">{chord.symbol}</span>
				<span className="csc-notes">{chord.notes.join("·")}</span>
				{chord.borrowedNotes.length > 0 && (
					<span className="csc-borrowed">
						+{chord.borrowedNotes.join(", ")}
					</span>
				)}
			</button>
		);
	};

	const renderPatternCard = (pattern: ColorHarmonyPattern) => {
		const { id, title, kindLabel, explanation, steps, targetStepIndex } =
			pattern;
		const isPlaying = activeSequenceId === id;

		return (
			<article key={id} className="color-pattern-card">
				<div className="color-pattern-head">
					<div className="color-pattern-titles">
						<span className="color-kind-badge">{kindLabel}</span>
						<h3 className="color-pattern-title">{title}</h3>
					</div>
					<SequencePlayButton
						isPlaying={isPlaying}
						idleLabel="Play"
						onClick={() => onPlaySequence(id, steps)}
					/>
				</div>

				<div className="color-pattern-body">
					<div
						className="color-steps-row"
						role="group"
						aria-label={`${title} chords`}
					>
						{steps.map((step, idx) =>
							renderStepChip(step, id, idx, idx === targetStepIndex),
						)}
					</div>

					<p className="color-pattern-desc">{explanation}</p>
				</div>
			</article>
		);
	};

	const renderTritoneComparisonCard = (
		pair: TritoneSubPair,
		compact = false,
	) => {
		const origId = `${pair.id}-orig`;
		const subId = `${pair.id}-sub`;
		const isPlayingOrig = activeSequenceId === origId;
		const isPlayingSub = activeSequenceId === subId;

		return (
			<article
				key={pair.id}
				className={`color-pattern-card ${compact ? "is-compact" : ""}`}
			>
				<div className="color-pattern-head">
					<div className="color-pattern-titles">
						<h3 className="color-pattern-title">{pair.label}</h3>
						<span className="tritone-guide-pill">
							Tritone: {pair.sharedTritoneNotes.join(" & ")}
						</span>
					</div>
				</div>

				<div className={compact ? "tritone-branches" : "tritone-ab-grid"}>
					{[
						{
							id: origId,
							isPlaying: isPlayingOrig,
							className: "tritone-branch",
							label: `Standard V7 (${pair.originalDominant.symbol})`,
							idleLabel: "Hear V7",
							steps: pair.originalProgression,
						},
						{
							id: subId,
							isPlaying: isPlayingSub,
							className: "tritone-branch is-sub",
							label: `Tritone Sub (${pair.tritoneSubChord.symbol})`,
							idleLabel: "Hear ♭II7",
							steps: pair.subProgression,
						},
					].map((b) => (
						<div key={b.id} className={b.className}>
							<div className="tritone-branch-head">
								<span className="tritone-branch-label">{b.label}</span>
								<SequencePlayButton
									isPlaying={b.isPlaying}
									idleLabel={b.idleLabel}
									onClick={() => onPlaySequence(b.id, b.steps)}
								/>
							</div>
							<div className="color-steps-row">
								{b.steps.map((step, idx) =>
									renderStepChip(step, b.id, idx, idx === 1),
								)}
							</div>
						</div>
					))}
				</div>

				<p className="color-pattern-desc">
					{compact
						? pair.bassMotionComparison
						: `${pair.tritoneMathNote} ${pair.bassMotionComparison}`}
				</p>
			</article>
		);
	};

	return (
		<div className="color-harmony-wrap">
			<div
				className="color-topic-pills"
				role="tablist"
				aria-label="Advanced harmony concepts"
			>
				{TOPICS.map((item) => (
					<button
						key={item.id}
						type="button"
						role="tab"
						aria-selected={topic === item.id}
						className={`color-topic-pill ${
							topic === item.id ? "is-active" : ""
						}`}
						onClick={() => setTopic(item.id)}
					>
						{item.label}
					</button>
				))}
			</div>

			{topic === "chromatic" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.chromaticPassing.overview}
					</p>
					<div className="color-cards-grid">
						{colorAnalysis.chromaticPassing.patterns.map(renderPatternCard)}
					</div>
				</div>
			)}

			{topic === "diminished" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.diminishedHarmony.overview}
					</p>

					<section className="dim-symmetry-box">
						<div className="dim-symmetry-split">
							<div className="dim-symmetry-info">
								<div className="color-pattern-head">
									<span className="color-kind-badge">Symmetry Engine</span>
									<SequencePlayButton
										isPlaying={activeSequenceId === "dim-symmetry-walk"}
										idleLabel="Hear 3-Semitone Shift"
										onClick={() =>
											onPlaySequence(
												"dim-symmetry-walk",
												colorAnalysis.diminishedHarmony.symmetryFamilyChords,
											)
										}
									/>
								</div>
								<h3 className="color-pattern-title">
									{colorAnalysis.diminishedHarmony.symmetryFamilyTitle}
								</h3>
								<p className="color-pattern-desc">
									{colorAnalysis.diminishedHarmony.symmetryNote}
								</p>
							</div>
							<div className="dim-symmetry-grid">
								{colorAnalysis.diminishedHarmony.symmetryFamilyChords.map(
									(chord, idx) =>
										renderStepChip(chord, "dim-symmetry-walk", idx, idx === 0),
								)}
							</div>
						</div>
					</section>

					<div className="color-cards-grid">
						{colorAnalysis.diminishedHarmony.patterns.map(renderPatternCard)}
					</div>
				</div>
			)}

			{topic === "secondary" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.secondaryDominants.overview}
					</p>
					<div className="sec-dom-grid">
						{colorAnalysis.secondaryDominants.items.map((item) => {
							const seqId = `secdom-seq-${item.id}`;
							const isPlaying = activeSequenceId === seqId;
							return (
								<article key={item.id} className="sec-dom-card">
									<div className="sec-dom-head">
										<div className="sec-dom-title-group">
											<span className="sec-dom-roman">{item.romanLabel}</span>
											<span className="sec-dom-arrow">
												→ {item.targetChord.symbol} ({item.targetRoman})
											</span>
										</div>
										<SequencePlayButton
											isPlaying={isPlaying}
											idleLabel="Resolve"
											onClick={() =>
												onPlaySequence(seqId, item.resolutionSteps)
											}
										/>
									</div>

									<div className="color-pattern-body">
										<div className="color-steps-row">
											{item.resolutionSteps.map((step, idx) =>
												renderStepChip(step, seqId, idx, idx === 0),
											)}
										</div>

										<p className="color-pattern-desc">
											<strong>Pull:</strong> {item.leadingToneMove}{" "}
											{item.circleMotionNote}
										</p>
									</div>
								</article>
							);
						})}
					</div>
				</div>
			)}

			{topic === "tritone" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.tritoneSubstitutions.overview}
					</p>

					{renderTritoneComparisonCard(
						colorAnalysis.tritoneSubstitutions.primary,
					)}

					{colorAnalysis.tritoneSubstitutions.secondarySubs.length > 0 && (
						<div className="secondary-tritones-wrap">
							<h3 className="secondary-tritones-heading">
								Secondary Tritone Substitutions
							</h3>
							<div className="tritone-secondary-grid">
								{colorAnalysis.tritoneSubstitutions.secondarySubs.map((pair) =>
									renderTritoneComparisonCard(pair, true),
								)}
							</div>
						</div>
					)}
				</div>
			)}

			{topic === "modal" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.modalInterchange.overview}
					</p>
					<div className="color-cards-grid">
						{colorAnalysis.modalInterchange.patterns.map(renderPatternCard)}
					</div>
				</div>
			)}

			{topic === "modes" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">{colorAnalysis.modes.overview}</p>
					<div className="color-cards-grid">
						{colorAnalysis.modes.items.map((item) => {
							const scaleSeqId = `${item.id}-scale`;
							const vampSeqId = `${item.id}-vamp`;
							const isPlayingScale = activeSequenceId === scaleSeqId;
							const isPlayingVamp = activeSequenceId === vampSeqId;
							return (
								<article key={item.id} className="color-pattern-card">
									<div className="color-pattern-head">
										<div className="color-pattern-titles">
											<span className="color-kind-badge">
												{item.brightnessTag}
											</span>
											<h3 className="color-pattern-title">{item.name}</h3>
										</div>
										<div className="mode-card-actions">
											{onPlayModeScale && (
												<SequencePlayButton
													isPlaying={isPlayingScale}
													idleLabel="Scale"
													onClick={() =>
														onPlayModeScale(
															scaleSeqId,
															item.name,
															item.scaleNotes,
															item.scaleMidi,
														)
													}
												/>
											)}
											<SequencePlayButton
												isPlaying={isPlayingVamp}
												idleLabel="Vamp"
												onClick={() =>
													onPlaySequence(vampSeqId, item.vampSteps)
												}
											/>
										</div>
									</div>

									<div className="color-pattern-body">
										<div className="mode-meta-row">
											<span className="mode-formula">{item.formula}</span>
											<span className="mode-char-pill">
												Color tone: {item.characteristicDegree} (
												{item.characteristicNote})
											</span>
										</div>
										<div className="mode-scale-notes">
											{item.scaleNotes.join(" · ")} —{" "}
											<em>{item.parentKeyLabel}</em>
										</div>
										<div className="color-steps-row">
											{item.vampSteps.map((step, idx) =>
												renderStepChip(step, vampSeqId, idx, idx === 1),
											)}
										</div>
										<p className="color-pattern-desc">{item.moodNote}</p>
									</div>
								</article>
							);
						})}
					</div>
				</div>
			)}

			{topic === "mediants" && (
				<div className="color-topic-body">
					<p className="color-topic-overview">
						{colorAnalysis.chromaticMediants.overview}
					</p>
					<div className="color-cards-grid">
						{colorAnalysis.chromaticMediants.patterns.map(renderPatternCard)}
					</div>
				</div>
			)}
		</div>
	);
}
