import { useEffect, useId, useMemo, useRef, useState } from "react";
import {
	type InstrumentTab,
	type SongExample,
	type SongLoopRange,
	type SongSectionGuide,
	clampSongLoopRange,
	findPlaybackEventAtTime,
	findSongSectionForBar,
	flattenSongPlaybackSteps,
	formatSongTime,
	getSongBarStartTimes,
	getSongLoopBoundsMs,
	resolveSubBarChordIndex,
} from "../songs/songRuntime";
import { IconChevronDown, IconRepeat, IconX, getQualityClass } from "./Icons";

const PRACTICE_SPEED_OPTIONS = [
	{ value: 0.5, label: "0.5x", title: "Practice speed 0.5x" },
	{ value: 0.75, label: "0.75x", title: "Practice speed 0.75x" },
	{ value: 1, label: "1x", title: "Practice speed 1x" },
	{ value: 1.25, label: "1.25x", title: "Practice speed 1.25x" },
	{ value: 1.5, label: "1.5x", title: "Practice speed 1.5x" },
	{ value: 1.75, label: "1.75x", title: "Practice speed 1.75x" },
	{ value: 2, label: "2x", title: "Practice speed 2x" },
] as const;

interface OtherInstrumentSongCount {
	instrument: InstrumentTab;
	label: string;
	count: number;
}

export interface SongExamplesPanelProps {
	songs: SongExample[];
	activeInstrumentLabel?: string;
	otherInstrumentsWithSongs?: OtherInstrumentSongCount[];
	selectedSongId?: string | null;
	playingSongId: string | null;
	cuedSongId?: string | null;
	songPositionMs?: number;
	playbackSpeed?: number;
	activeChordStepIndex: number | null;
	activeNoteLabel: string | null;
	selectedPreviewStepId: string | null;
	loopRange?: SongLoopRange | null;
	initialCoachCollapsed?: boolean;
	onSelectSong?: (songId: string) => void;
	onSelectInstrument?: (
		instrument: InstrumentTab,
		anchorEl?: HTMLElement | null,
	) => void;
	onRemoveLocalPreview?: (songId: string) => void;
	onChangePlaybackSpeed?: (speed: number) => void;
	onTogglePlaySong: (song: SongExample) => void;
	onStopSong?: () => void;
	onSeekSong?: (
		song: SongExample,
		timeMs: number,
		resumePlayback?: boolean,
	) => void;
	onBeginScrubSong?: (song: SongExample) => void;
	onSkipSongBar?: (song: SongExample, deltaBars: number) => void;
	onPlayFromSongBar?: (song: SongExample, stepIndex: number) => void;
	onToggleLoop?: (song: SongExample, defaultRange: SongLoopRange) => void;
	onSetLoopRange?: (song: SongExample, range: SongLoopRange | null) => void;
	onLoopSection?: (song: SongExample, section: SongSectionGuide) => void;
	onSelectSongChordStep: (song: SongExample, stepIndex: number) => void;
}

type SongCardProps = Omit<
	SongExamplesPanelProps,
	| "songs"
	| "selectedSongId"
	| "onSelectSong"
	| "activeInstrumentLabel"
	| "otherInstrumentsWithSongs"
	| "onSelectInstrument"
> & {
	song: SongExample;
	cuedSongId: string | null;
	songPositionMs: number;
	playbackSpeed: number;
};

function SongCard({
	song,
	playingSongId,
	cuedSongId,
	songPositionMs,
	playbackSpeed,
	activeChordStepIndex,
	activeNoteLabel,
	selectedPreviewStepId,
	loopRange = null,
	initialCoachCollapsed = true,
	onRemoveLocalPreview,
	onChangePlaybackSpeed,
	onTogglePlaySong,
	onStopSong,
	onSeekSong,
	onBeginScrubSong,
	onSkipSongBar,
	onPlayFromSongBar,
	onToggleLoop,
	onSetLoopRange,
	onLoopSection,
	onSelectSongChordStep,
}: SongCardProps) {
	const timelineRef = useRef<HTMLDivElement | null>(null);
	const stepButtonRefs = useRef<Array<HTMLButtonElement | null>>([]);
	const isScrubbingRef = useRef(false);
	const wasPlayingOnScrubRef = useRef(false);
	const latestScrubMsRef = useRef(0);
	const scrubCleanupRef = useRef<(() => void) | null>(null);
	const [studyGuideOpen, setStudyGuideOpen] = useState(false);
	const [tipsOpen, setTipsOpen] = useState(false);
	const [coachCollapsed, setCoachCollapsed] = useState(initialCoachCollapsed);
	const [loopAnchorIdx, setLoopAnchorIdx] = useState<number | null>(null);

	const playbackPlan = useMemo(() => flattenSongPlaybackSteps(song), [song]);
	const barStartTimes = useMemo(() => getSongBarStartTimes(song), [song]);
	const totalDurationMs = playbackPlan.totalDurationMs;

	const isPlayingThis = playingSongId === song.id;
	const isCuedThis = cuedSongId === song.id || isPlayingThis;
	const isPausedThis = isCuedThis && !isPlayingThis;

	const previewIndex = useMemo(() => {
		if (!selectedPreviewStepId) return -1;
		return song.steps.findIndex((s) => s.id === selectedPreviewStepId);
	}, [song.steps, selectedPreviewStepId]);

	const selectedSpeedOption =
		PRACTICE_SPEED_OPTIONS.find(
			(o) => Math.abs(o.value - playbackSpeed) < 0.01,
		) ??
		PRACTICE_SPEED_OPTIONS.find((o) => o.value === 1) ??
		PRACTICE_SPEED_OPTIONS[0];

	const displayMs = useMemo(() => {
		if (isCuedThis) {
			return Math.max(0, Math.min(songPositionMs, totalDurationMs));
		}
		if (previewIndex >= 0) {
			return barStartTimes[previewIndex] ?? 0;
		}
		return 0;
	}, [
		isCuedThis,
		songPositionMs,
		totalDurationMs,
		previewIndex,
		barStartTimes,
	]);

	const activeBarIndex = useMemo(() => {
		if (isCuedThis && activeChordStepIndex !== null) {
			return activeChordStepIndex;
		}
		if (isCuedThis) {
			const match = findPlaybackEventAtTime(playbackPlan.events, displayMs);
			return match.event ? match.event.chordStepIndex : 0;
		}
		if (previewIndex >= 0) return previewIndex;
		return 0;
	}, [
		isCuedThis,
		activeChordStepIndex,
		playbackPlan.events,
		displayMs,
		previewIndex,
	]);

	const liveStep =
		isCuedThis && activeBarIndex >= 0
			? (song.steps[activeBarIndex] ?? null)
			: null;
	const previewStep =
		!isCuedThis && previewIndex >= 0
			? (song.steps[previewIndex] ?? null)
			: null;

	useEffect(() => {
		return () => {
			scrubCleanupRef.current?.();
			scrubCleanupRef.current = null;
		};
	}, []);

	useEffect(() => {
		if (!isCuedThis && previewIndex < 0) return;
		const container = timelineRef.current;
		const targetIdx = isCuedThis ? activeBarIndex : previewIndex;
		const activeBtn = stepButtonRefs.current[targetIdx];
		if (!container || !activeBtn) return;
		if (container.scrollHeight <= container.clientHeight + 2) return;

		const btnTop = activeBtn.offsetTop;
		const btnBottom = btnTop + activeBtn.offsetHeight;
		const viewTop = container.scrollTop;
		const viewBottom = viewTop + container.clientHeight;
		if (btnTop < viewTop + 6) {
			container.scrollTop = Math.max(0, btnTop - 6);
		} else if (btnBottom > viewBottom - 6) {
			container.scrollTop = btnBottom - container.clientHeight + 6;
		}
	}, [isCuedThis, activeBarIndex, previewIndex]);

	const handleScrubPointerDown = () => {
		scrubCleanupRef.current?.();
		isScrubbingRef.current = true;
		wasPlayingOnScrubRef.current = isPlayingThis;
		latestScrubMsRef.current = displayMs;
		onBeginScrubSong?.(song);

		if (typeof window === "undefined") return;
		const finishScrub = () => {
			if (!isScrubbingRef.current) return;
			isScrubbingRef.current = false;
			const shouldResume = wasPlayingOnScrubRef.current;
			wasPlayingOnScrubRef.current = false;
			scrubCleanupRef.current?.();
			scrubCleanupRef.current = null;
			onSeekSong?.(song, latestScrubMsRef.current, shouldResume);
		};
		window.addEventListener("pointerup", finishScrub, { once: true });
		window.addEventListener("pointercancel", finishScrub, { once: true });
		scrubCleanupRef.current = () => {
			window.removeEventListener("pointerup", finishScrub);
			window.removeEventListener("pointercancel", finishScrub);
		};
	};

	const progressPct =
		totalDurationMs > 0
			? Math.min(100, Math.max(0, (displayMs / totalDurationMs) * 100))
			: 0;
	const primaryToggleLabel = isPlayingThis
		? "❚❚ Pause"
		: isPausedThis
			? "▶ Resume"
			: "▶ Play Song";
	const canStop = isCuedThis || displayMs > 0;
	const statusStep = liveStep ?? previewStep;
	const activeStatusIndex = liveStep ? activeBarIndex : previewIndex;
	const hasStatusStep = Boolean(statusStep);
	const hasSteps = song.steps.length > 0;
	const totalBars = song.steps.length || song.barCount || 0;
	const isLongTimeline = totalBars > 12;
	const activeSection = findSongSectionForBar(song.studyGuide, activeBarIndex);
	const defaultLoopRange: SongLoopRange = activeSection
		? {
				startStepIndex: activeSection.startStepIndex,
				endStepIndex: activeSection.endStepIndex,
			}
		: {
				startStepIndex: activeBarIndex,
				endStepIndex: Math.min(Math.max(0, totalBars - 1), activeBarIndex + 3),
			};
	const clampedLoop = loopRange ? clampSongLoopRange(song, loopRange) : null;
	const loopBounds = clampedLoop
		? getSongLoopBoundsMs(song, clampedLoop)
		: null;
	const isLoopOn = Boolean(clampedLoop && loopBounds);
	const loopStartPct =
		isLoopOn && loopBounds && totalDurationMs > 0
			? Math.max(0, Math.min(100, (loopBounds.startMs / totalDurationMs) * 100))
			: 0;
	const loopWidthPct =
		isLoopOn && loopBounds && totalDurationMs > 0
			? Math.max(
					0,
					Math.min(
						100 - loopStartPct,
						((loopBounds.endMs - loopBounds.startMs) / totalDurationMs) * 100,
					),
				)
			: 0;

	useEffect(() => {
		if (!isLoopOn) {
			setLoopAnchorIdx(null);
		}
	}, [isLoopOn]);

	useEffect(() => {
		if (!hasStatusStep) {
			setCoachCollapsed(initialCoachCollapsed);
		}
	}, [hasStatusStep, initialCoachCollapsed]);

	const prevStatusStep =
		statusStep && activeStatusIndex > 0
			? (song.steps[activeStatusIndex - 1] ?? null)
			: null;
	const nextStatusStep =
		statusStep &&
		activeStatusIndex >= 0 &&
		activeStatusIndex + 1 < song.steps.length
			? (song.steps[activeStatusIndex + 1] ?? null)
			: null;

	const activeSubChordIdx =
		isCuedThis && statusStep
			? Math.max(
					0,
					resolveSubBarChordIndex(
						statusStep,
						Math.max(0, displayMs - (barStartTimes[activeBarIndex] ?? 0)),
					),
				)
			: 0;

	const renderNeighborStep = (
		step: (typeof song.steps)[number] | null,
		targetIndex: number,
		edgeLabel: string,
	) =>
		step ? (
			<button
				type="button"
				className="coach-neighbor-btn"
				onClick={() => onSelectSongChordStep(song, targetIndex)}
				title={`Jump to ${step.barLabel}: ${step.chordSymbol}`}
			>
				<span className="coach-neighbor-bar">{step.barLabel}</span>
				<span>
					{step.chordSymbol} ({step.roman})
				</span>
			</button>
		) : (
			<span className="coach-context-edge">{edgeLabel}</span>
		);

	return (
		<article
			className={`song-card${isPlayingThis ? " is-playing" : ""}${
				isPausedThis ? " is-paused" : ""
			}`}
		>
			<div className="song-card-top">
				<div className="song-heading">
					<div className="song-title-row">
						<h3 className="song-name">{song.title}</h3>
						<span className="song-composer">{song.composerOrSource}</span>
						{song.isLocalPreview && (
							<span className="song-local-badge">Local Preview</span>
						)}
					</div>
					<div className="song-meta-row">
						<span className="song-meta-chip">{song.keyLabel}</span>
						<span className="song-meta-chip">{song.timeSignature}</span>
						<span className="song-meta-chip">{song.bpm} BPM</span>
						<span className="song-meta-chip">{totalBars} Bars</span>
						<span className="song-subtitle">{song.subtitle}</span>
					</div>
				</div>

				<div className="song-card-actions">
					{song.isLocalPreview && onRemoveLocalPreview && (
						<button
							type="button"
							className="chip-btn chip-btn-compact"
							onClick={() => onRemoveLocalPreview(song.id)}
							title="Remove local MusicXML preview"
							aria-label={`Remove ${song.title} local preview`}
						>
							<IconX size={11} />
							<span>Remove</span>
						</button>
					)}
					<button
						type="button"
						className={`song-play-btn${isPlayingThis ? " is-playing" : ""}${
							isPausedThis ? " is-paused" : ""
						}`}
						aria-pressed={isPlayingThis}
						onClick={() => onTogglePlaySong(song)}
					>
						{primaryToggleLabel}
					</button>
				</div>
			</div>

			{song.studyGuide ? (
				<div className="song-study-guide">
					<div className="song-sections-wrap">
						<div className="song-sections-header">
							<div
								className="song-sections-pills"
								role="group"
								aria-label={`${song.title} song sections`}
							>
								{song.studyGuide.sections.map((section) => {
									const isCurrent = activeSection?.id === section.id;
									return (
										<button
											key={section.id}
											type="button"
											className={`song-section-pill${isCurrent ? " is-current-section" : ""}`}
											onClick={() => {
												if (isLoopOn && onLoopSection) {
													setLoopAnchorIdx(null);
													onLoopSection(song, section);
												} else {
													onSelectSongChordStep(song, section.startStepIndex);
												}
											}}
											title={`${section.barRange} · ${section.progressionTag}${
												isLoopOn ? " (moves active loop)" : ""
											}`}
										>
											<span>{section.title}</span>
											<span className="section-pill-bars">
												{section.barRange
													.replace("Bars ", "")
													.replace("Bar ", "B")}
											</span>
										</button>
									);
								})}
							</div>

							<div className="song-guide-toggles">
								<button
									type="button"
									className={`drawer-toggle-btn${studyGuideOpen ? " is-open" : ""}`}
									aria-expanded={studyGuideOpen}
									aria-controls={`song-guide-drawer-${song.id}`}
									onClick={() => setStudyGuideOpen((o) => !o)}
								>
									<span>Study Guide</span>
									<IconChevronDown size={12} />
								</button>
								<button
									type="button"
									className={`chip-btn chip-btn-compact${tipsOpen ? " is-on" : ""}`}
									aria-expanded={tipsOpen}
									onClick={() => setTipsOpen((o) => !o)}
								>
									Practice Tips
								</button>
							</div>
						</div>

						<div
							id={`song-guide-drawer-${song.id}`}
							className="song-guide-drawer"
							hidden={!studyGuideOpen}
						>
							<div className="song-guide-brief">
								<div className="guide-brief-item">
									<span className="guide-brief-label">Sound &amp; Feel</span>
									<p className="guide-brief-text">
										{song.studyGuide.vibeAndSound}
									</p>
								</div>
								<div className="guide-brief-item">
									<span className="guide-brief-label">Harmony Hook</span>
									<p className="guide-brief-text">
										{song.studyGuide.harmonyHook}
									</p>
								</div>
							</div>

							{activeSection && (
								<div className="song-section-spotlight">
									<div className="spotlight-top">
										<span className="spotlight-range">
											{activeSection.barRange}
										</span>
										<code className="spotlight-prog">
											{activeSection.progressionTag}
										</code>
										<div className="spotlight-actions">
											{onLoopSection && (
												<button
													type="button"
													className={`spotlight-loop-btn${
														isLoopOn &&
														clampedLoop?.startStepIndex ===
															activeSection.startStepIndex &&
														clampedLoop?.endStepIndex ===
															activeSection.endStepIndex
															? " is-active"
															: ""
													}`}
													onClick={() => {
														setLoopAnchorIdx(null);
														onLoopSection(song, activeSection);
													}}
													title={`Loop ${activeSection.barRange}`}
												>
													<IconRepeat size={11} />
													<span>Loop Section</span>
												</button>
											)}
											{onPlayFromSongBar && (
												<button
													type="button"
													className="spotlight-play-btn"
													onClick={() =>
														onPlayFromSongBar(
															song,
															activeSection.startStepIndex,
														)
													}
												>
													▶ Play Section
												</button>
											)}
										</div>
									</div>
									<p className="spotlight-insight">{activeSection.insight}</p>
								</div>
							)}
						</div>

						{tipsOpen && (
							<ul
								className="song-tips-drawer"
								aria-label={`${song.title} beginner practice tips`}
							>
								{song.studyGuide.practiceTips.map((tip, idx) => (
									<li key={idx}>{tip}</li>
								))}
							</ul>
						)}
					</div>
				</div>
			) : (
				<p className="song-theory-note">{song.theorySummary}</p>
			)}

			<div
				className="song-transport"
				role="region"
				aria-label={`${song.title} playback controls`}
			>
				<div className="song-transport-controls">
					<button
						type="button"
						className="song-ctrl-btn"
						aria-label={`Previous bar in ${song.title}`}
						title="Previous bar"
						disabled={!onSkipSongBar || !hasSteps}
						onClick={() => onSkipSongBar?.(song, -1)}
					>
						⏮
					</button>
					<button
						type="button"
						className={`song-ctrl-btn is-primary${
							isPlayingThis ? " is-playing" : ""
						}`}
						aria-label={
							isPlayingThis
								? `Pause ${song.title}`
								: isPausedThis
									? `Resume ${song.title}`
									: `Play ${song.title}`
						}
						aria-pressed={isPlayingThis}
						title={isPlayingThis ? "Pause" : isPausedThis ? "Resume" : "Play"}
						onClick={() => onTogglePlaySong(song)}
					>
						{isPlayingThis ? "❚❚" : "▶"}
					</button>
					<button
						type="button"
						className="song-ctrl-btn"
						aria-label={`Stop ${song.title}`}
						title="Stop and reset to Bar 1"
						disabled={!onStopSong || !canStop}
						onClick={() => onStopSong?.()}
					>
						■
					</button>
					<button
						type="button"
						className="song-ctrl-btn"
						aria-label={`Next bar in ${song.title}`}
						title="Next bar"
						disabled={!onSkipSongBar || !hasSteps}
						onClick={() => onSkipSongBar?.(song, 1)}
					>
						⏭
					</button>
					{onToggleLoop && (
						<button
							type="button"
							className={`song-ctrl-btn song-loop-btn${
								isLoopOn ? " is-loop-on" : ""
							}`}
							aria-pressed={isLoopOn}
							aria-label={
								isLoopOn
									? `Disable loop in ${song.title}`
									: `Loop section or bars in ${song.title}`
							}
							title={
								isLoopOn && clampedLoop
									? `Looping Bars ${clampedLoop.startStepIndex + 1}–${clampedLoop.endStepIndex + 1} (click to turn off)`
									: "Loop current section (or Shift+Click any two bars)"
							}
							disabled={!hasSteps}
							onClick={() => {
								setLoopAnchorIdx(null);
								onToggleLoop(song, defaultLoopRange);
							}}
						>
							<IconRepeat size={12} />
						</button>
					)}
				</div>

				<div
					className="song-scrubber-wrap"
					style={
						isLoopOn
							? ({
									"--loop-start-pct": `${loopStartPct}%`,
									"--loop-width-pct": `${loopWidthPct}%`,
								} as React.CSSProperties)
							: undefined
					}
				>
					{isLoopOn && (
						<span className="song-scrubber-loop-range" aria-hidden="true" />
					)}
					<input
						type="range"
						className="song-scrubber"
						min={0}
						max={Math.max(1, totalDurationMs)}
						step={10}
						disabled={!hasSteps}
						value={Math.min(Math.round(displayMs), totalDurationMs)}
						aria-label={`${song.title} playback position`}
						aria-valuetext={`${song.steps[activeBarIndex]?.barLabel ?? "Bar 1"}, ${formatSongTime(displayMs)} of ${formatSongTime(totalDurationMs)}`}
						style={
							{
								"--scrub-progress": `${progressPct}%`,
							} as React.CSSProperties
						}
						onPointerDown={handleScrubPointerDown}
						onChange={(e) => {
							const nextMs = Number(e.target.value);
							latestScrubMsRef.current = nextMs;
							onSeekSong?.(
								song,
								nextMs,
								!isScrubbingRef.current && isPlayingThis,
							);
						}}
					/>
				</div>

				<div className="song-time-readout">
					<span className="song-bar-counter">
						Bar {Math.min(activeBarIndex + 1, Math.max(1, totalBars))}/
						{totalBars}
					</span>
					<span className="song-clock">
						{formatSongTime(displayMs)} / {formatSongTime(totalDurationMs)}
					</span>
					{onChangePlaybackSpeed && (
						<select
							className="song-speed-select"
							aria-label={`${song.title} practice speed`}
							title={selectedSpeedOption.title}
							value={String(selectedSpeedOption.value)}
							onChange={(e) => onChangePlaybackSpeed(Number(e.target.value))}
						>
							{PRACTICE_SPEED_OPTIONS.map((opt) => (
								<option key={opt.value} value={String(opt.value)}>
									{opt.label}
								</option>
							))}
						</select>
					)}
				</div>
			</div>

			{isLoopOn && clampedLoop && onSetLoopRange && (
				<div
					className="song-loop-bar"
					role="region"
					aria-label="Practice loop bar range"
				>
					<span className="song-loop-badge">
						<IconRepeat size={11} />
						<span>
							Loop:{" "}
							{clampedLoop.startStepIndex === clampedLoop.endStepIndex
								? `Bar ${clampedLoop.startStepIndex + 1}`
								: `Bars ${clampedLoop.startStepIndex + 1}–${clampedLoop.endStepIndex + 1}`}
						</span>
					</span>

					<div className="song-loop-adjusters">
						<span className="song-loop-bound-group">
							<span className="song-loop-bound-label">A</span>
							<button
								type="button"
								className="song-loop-step-btn"
								aria-label="Move loop start earlier"
								disabled={clampedLoop.startStepIndex <= 0}
								onClick={() => {
									setLoopAnchorIdx(null);
									onSetLoopRange(song, {
										startStepIndex: clampedLoop.startStepIndex - 1,
										endStepIndex: clampedLoop.endStepIndex,
									});
								}}
							>
								−
							</button>
							<span className="song-loop-bound-val">
								B{clampedLoop.startStepIndex + 1}
							</span>
							<button
								type="button"
								className="song-loop-step-btn"
								aria-label="Move loop start later"
								disabled={
									clampedLoop.startStepIndex >= clampedLoop.endStepIndex
								}
								onClick={() => {
									setLoopAnchorIdx(null);
									onSetLoopRange(song, {
										startStepIndex: clampedLoop.startStepIndex + 1,
										endStepIndex: clampedLoop.endStepIndex,
									});
								}}
							>
								+
							</button>
						</span>

						<span className="song-loop-bound-group">
							<span className="song-loop-bound-label">B</span>
							<button
								type="button"
								className="song-loop-step-btn"
								aria-label="Move loop end earlier"
								disabled={
									clampedLoop.endStepIndex <= clampedLoop.startStepIndex
								}
								onClick={() => {
									setLoopAnchorIdx(null);
									onSetLoopRange(song, {
										startStepIndex: clampedLoop.startStepIndex,
										endStepIndex: clampedLoop.endStepIndex - 1,
									});
								}}
							>
								−
							</button>
							<span className="song-loop-bound-val">
								B{clampedLoop.endStepIndex + 1}
							</span>
							<button
								type="button"
								className="song-loop-step-btn"
								aria-label="Move loop end later"
								disabled={clampedLoop.endStepIndex >= totalBars - 1}
								onClick={() => {
									setLoopAnchorIdx(null);
									onSetLoopRange(song, {
										startStepIndex: clampedLoop.startStepIndex,
										endStepIndex: clampedLoop.endStepIndex + 1,
									});
								}}
							>
								+
							</button>
						</span>
					</div>

					<span className="song-loop-hint">Shift+Click bars to set A–B</span>

					<button
						type="button"
						className="chip-btn chip-btn-compact"
						aria-label="Clear song loop"
						onClick={() => {
							setLoopAnchorIdx(null);
							onSetLoopRange(song, null);
						}}
					>
						<IconX size={11} />
						<span>Clear</span>
					</button>
				</div>
			)}

			{statusStep && (
				<section
					className={`song-live-status song-live-coach${
						liveStep ? (isPausedThis ? " is-paused" : "") : " is-preview"
					}${coachCollapsed ? " is-collapsed" : ""}`}
					aria-label={`${statusStep.barLabel} music theory coach`}
				>
					<div className="song-live-status-row">
						<div className="song-live-status-main" aria-live="polite">
							<span className="song-live-dot" aria-hidden="true" />
							<span>
								{liveStep
									? isPlayingThis
										? "Playing"
										: "Paused"
									: "Previewing"}{" "}
								<strong>{statusStep.barLabel}</strong> ·{" "}
								<strong>
									{statusStep.chordSymbol} ({statusStep.roman})
								</strong>{" "}
								·{" "}
								<span className="song-live-fn">
									{statusStep.theory?.roleLabel ?? statusStep.roman}
								</span>
								{liveStep && activeNoteLabel
									? ` · Note: ${activeNoteLabel}`
									: ""}
							</span>
						</div>

						<div className="song-coach-actions">
							{!liveStep && onPlayFromSongBar && (
								<button
									type="button"
									className="song-jump-play-btn"
									onClick={() => onPlayFromSongBar(song, previewIndex)}
								>
									▶ Play from {statusStep.barLabel}
								</button>
							)}
							{statusStep.theory && (
								<button
									type="button"
									className="drawer-toggle-btn"
									aria-expanded={!coachCollapsed}
									aria-controls={`song-coach-body-${song.id}`}
									onClick={() => setCoachCollapsed((c) => !c)}
								>
									<span>{coachCollapsed ? "Show Theory" : "Hide Theory"}</span>
									<IconChevronDown size={12} />
								</button>
							)}
						</div>
					</div>

					{statusStep.theory && !coachCollapsed && (
						<div id={`song-coach-body-${song.id}`} className="song-coach-body">
							<div className="song-coach-context-row">
								<div
									className="song-coach-progression"
									role="group"
									aria-label="Surrounding chord progression"
								>
									{renderNeighborStep(
										prevStatusStep,
										activeStatusIndex - 1,
										"Start",
									)}
									<span className="coach-arrow" aria-hidden="true">
										→
									</span>
									<span className="coach-current-pill">
										<span className="coach-neighbor-bar">
											{statusStep.barLabel}
										</span>
										<strong>
											{statusStep.chordSymbol} ({statusStep.roman})
										</strong>
									</span>
									<span className="coach-arrow" aria-hidden="true">
										→
									</span>
									{renderNeighborStep(
										nextStatusStep,
										activeStatusIndex + 1,
										"End",
									)}
								</div>

								{statusStep.theory.devices.length > 0 && (
									<div className="song-coach-tags">
										{statusStep.theory.devices.map((tag) => (
											<span key={tag} className="coach-device-tag">
												{tag}
											</span>
										))}
									</div>
								)}
							</div>

							{statusStep.subBarChords &&
								statusStep.subBarChords.length > 1 && (
									<div className="song-coach-subbar-strip">
										<span className="coach-subbar-label">Inside this bar:</span>
										<div className="coach-subbar-chips">
											{statusStep.subBarChords.map((sub, subIdx) => (
												<span
													key={`${sub.chordSymbol}-${sub.offsetMs}-${subIdx}`}
													className={`coach-subbar-chip${
														isCuedThis && subIdx === activeSubChordIdx
															? " is-current-sub"
															: ""
													}`}
												>
													{sub.chordSymbol} ({sub.roman})
												</span>
											))}
										</div>
									</div>
								)}

							<div className="song-coach-lenses">
								{[
									["What it's doing", statusStep.theory.whatItDoes],
									["Bigger picture", statusStep.theory.biggerPicture],
									["Why it works", statusStep.theory.whyItWorks],
								].map(([label, text]) => (
									<div key={label} className="coach-lens-card">
										<span className="coach-lens-label">{label}</span>
										<p className="coach-lens-text">{text}</p>
									</div>
								))}
							</div>
						</div>
					)}
				</section>
			)}

			<div
				ref={timelineRef}
				className={`song-timeline${isLongTimeline ? " is-long" : ""}`}
				role="group"
				aria-label={`${song.title} chord progression bars`}
			>
				{song.steps.length === 0 ? (
					<span className="song-subtitle">
						{totalBars} bars · Loading performance bars…
					</span>
				) : (
					song.steps.map((step, idx) => {
						const isLiveActive = isCuedThis && activeBarIndex === idx;
						const isSelectedPreview =
							!isCuedThis && selectedPreviewStepId === step.id;
						const isHighlighted = isLiveActive || isSelectedPreview;
						const isInLoop =
							isLoopOn &&
							clampedLoop !== null &&
							idx >= clampedLoop.startStepIndex &&
							idx <= clampedLoop.endStepIndex;
						const qualityClass = getQualityClass(step.quality);
						const subFlow =
							step.subBarChords && step.subBarChords.length > 1
								? step.subBarChords
										.slice(1)
										.map((sub) => sub.chordSymbol)
										.join(" → ")
								: null;

						return (
							<button
								key={step.id}
								ref={(el) => {
									stepButtonRefs.current[idx] = el;
								}}
								type="button"
								className={`song-step-btn ${qualityClass}${
									isHighlighted ? " is-active" : ""
								}${isInLoop ? " is-in-loop" : ""}`}
								aria-pressed={isHighlighted}
								onClick={(e) => {
									if (e.shiftKey && onSetLoopRange) {
										const anchor =
											loopAnchorIdx ??
											(previewIndex >= 0
												? previewIndex
												: isCuedThis
													? activeBarIndex
													: idx);
										setLoopAnchorIdx(anchor);
										onSetLoopRange(song, {
											startStepIndex: Math.min(anchor, idx),
											endStepIndex: Math.max(anchor, idx),
										});
										return;
									}
									onSelectSongChordStep(song, idx);
								}}
								title={
									onSetLoopRange
										? `${step.barLabel} · ${step.chordSymbol} (Shift+Click to set A–B loop)`
										: undefined
								}
							>
								<span className="song-step-top">
									<span className="song-step-bar">{step.barLabel}</span>
									<span className="song-step-roman">{step.roman}</span>
								</span>
								<span className="song-step-chord-row">
									<span className="song-step-chord">{step.chordSymbol}</span>
									{subFlow && (
										<span className="song-step-subflow">→ {subFlow}</span>
									)}
								</span>
								<span className="song-step-notes">
									{step.chordNotes.join(" · ")}
								</span>
								{step.theory?.roleLabel && (
									<span className="song-step-role">
										{step.theory.roleLabel}
									</span>
								)}
								<span className="song-step-cue">{step.cue}</span>
							</button>
						);
					})
				)}
			</div>
		</article>
	);
}

export function SongExamplesPanel({
	songs,
	activeInstrumentLabel = "Instrument",
	otherInstrumentsWithSongs = [],
	selectedSongId = null,
	playingSongId,
	cuedSongId = null,
	songPositionMs = 0,
	playbackSpeed = 1,
	activeChordStepIndex,
	activeNoteLabel,
	selectedPreviewStepId,
	loopRange = null,
	initialCoachCollapsed = true,
	onSelectSong,
	onSelectInstrument,
	onRemoveLocalPreview,
	onChangePlaybackSpeed,
	onTogglePlaySong,
	onStopSong,
	onSeekSong,
	onBeginScrubSong,
	onSkipSongBar,
	onPlayFromSongBar,
	onToggleLoop,
	onSetLoopRange,
	onLoopSection,
	onSelectSongChordStep,
}: SongExamplesPanelProps) {
	const selectId = useId();
	const [internalSongId, setInternalSongId] = useState<string | null>(
		songs[0]?.id ?? null,
	);

	if (songs.length === 0) {
		return (
			<div className="songs-empty-state" aria-label="No MusicXML songs loaded">
				<p className="songs-empty-title">
					No {activeInstrumentLabel} scores yet
				</p>
				<p className="songs-empty-desc">
					Drop a .musicxml, .xml, or .mxl file here, or use Import MusicXML
					above.
				</p>
				{otherInstrumentsWithSongs.length > 0 && onSelectInstrument && (
					<div className="songs-empty-switch">
						<span className="songs-empty-switch-label">Loaded in:</span>
						{otherInstrumentsWithSongs.map((item) => (
							<button
								key={item.instrument}
								type="button"
								className="chip-btn chip-btn-compact"
								onClick={(e) =>
									onSelectInstrument(item.instrument, e.currentTarget)
								}
							>
								{item.label} ({item.count})
							</button>
						))}
					</div>
				)}
			</div>
		);
	}

	const activeSong =
		[selectedSongId, playingSongId, cuedSongId, internalSongId]
			.map((id) => (id ? songs.find((s) => s.id === id) : undefined))
			.find(Boolean) ?? songs[0];
	const activeSongIndex = songs.findIndex((s) => s.id === activeSong.id);

	return (
		<div className="songs-list" aria-label="Real song chord examples">
			<div className="song-selector-bar">
				<div className="song-select-group">
					<label htmlFor={selectId} className="song-select-label">
						Piece
					</label>
					<select
						id={selectId}
						className="song-select"
						aria-label="Choose real song arrangement"
						value={activeSong.id}
						onChange={(e) => {
							const nextId = e.target.value;
							setInternalSongId(nextId);
							onSelectSong?.(nextId);
						}}
					>
						{songs.map((song, idx) => (
							<option key={song.id} value={song.id}>
								{idx + 1}. {song.title} —{" "}
								{song.composerOrSource.split(" · ")[0]} ({song.keyLabel} ·{" "}
								{song.timeSignature} · {song.steps.length || song.barCount || 0}{" "}
								bars){song.isLocalPreview ? " [Preview]" : ""}
							</option>
						))}
					</select>
				</div>
				<span className="song-selector-count">
					{activeSongIndex + 1} of {songs.length}{" "}
					{songs.length === 1 ? "piece" : "pieces"}
				</span>
			</div>

			<SongCard
				key={activeSong.id}
				song={activeSong}
				playingSongId={playingSongId}
				cuedSongId={cuedSongId}
				songPositionMs={songPositionMs}
				playbackSpeed={playbackSpeed}
				activeChordStepIndex={activeChordStepIndex}
				activeNoteLabel={activeNoteLabel}
				selectedPreviewStepId={selectedPreviewStepId}
				loopRange={loopRange}
				initialCoachCollapsed={initialCoachCollapsed}
				onRemoveLocalPreview={onRemoveLocalPreview}
				onChangePlaybackSpeed={onChangePlaybackSpeed}
				onTogglePlaySong={onTogglePlaySong}
				onStopSong={onStopSong}
				onSeekSong={onSeekSong}
				onBeginScrubSong={onBeginScrubSong}
				onSkipSongBar={onSkipSongBar}
				onPlayFromSongBar={onPlayFromSongBar}
				onToggleLoop={onToggleLoop}
				onSetLoopRange={onSetLoopRange}
				onLoopSection={onLoopSection}
				onSelectSongChordStep={onSelectSongChordStep}
			/>
		</div>
	);
}
