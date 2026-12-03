import type { PianoHandFilter, SongHand } from "../songs/songRuntime";
import {
	ChordQuality,
	READABLE_CHROMATIC,
	mod12,
} from "../theory/circleOfFifths";
import {
	SegmentedControl,
	getQualityClass,
	handleSvgButtonKeyDown,
} from "./Icons";

interface PianoKeyboardProps {
	activeMidiNotes: number[];
	activeSongMidi?: number[] | null;
	activeSongNotes?: ReadonlyArray<{ midi: number; hand?: SongHand }> | null;
	songMidiRange?: { minMidi: number; maxMidi: number } | null;
	hasSongHands?: boolean;
	handFilter?: PianoHandFilter;
	onChangeHandFilter?: (filter: PianoHandFilter) => void;
	activeQuality?: ChordQuality;
	scalePitchClasses: number[];
	activeNoteNamesByMidi?: Record<number, string>;
	onPlayNote: (midi: number) => void;
}

const WHITE_PCS = [0, 2, 4, 5, 7, 9, 11] as const;
const BLACK_KEY_OFFSETS = [
	{ pc: 1, afterWhiteIndex: 0 },
	{ pc: 3, afterWhiteIndex: 1 },
	{ pc: 6, afterWhiteIndex: 3 },
	{ pc: 8, afterWhiteIndex: 4 },
	{ pc: 10, afterWhiteIndex: 5 },
] as const;

function foldMidiIntoRange(
	midi: number,
	minMidi: number,
	maxMidi: number,
): number {
	let folded = midi;
	while (folded < minMidi) folded += 12;
	while (folded > maxMidi) folded -= 12;
	return folded;
}

export function PianoKeyboard({
	activeMidiNotes,
	activeSongMidi = null,
	activeSongNotes = null,
	songMidiRange = null,
	hasSongHands = false,
	handFilter = "both",
	onChangeHandFilter,
	activeQuality = "major",
	scalePitchClasses,
	activeNoteNamesByMidi = {},
	onPlayNote,
}: PianoKeyboardProps) {
	const whiteKeyWidth = 30;
	const whiteKeyHeight = 96;
	const blackKeyWidth = 18;
	const blackKeyHeight = 58;

	const startOctave = songMidiRange
		? Math.max(1, Math.min(4, Math.floor(songMidiRange.minMidi / 12) - 1))
		: 4;
	const endOctave = songMidiRange
		? Math.min(6, Math.max(5, Math.floor(songMidiRange.maxMidi / 12) - 1))
		: 5;
	const octaveCount = Math.max(2, endOctave - startOctave + 1);
	const startMidi = (startOctave + 1) * 12;
	const endMidi = (endOctave + 1) * 12 + 11;

	const whiteKeys: { midi: number; x: number; pc: number; octave: number }[] =
		[];
	const blackKeys: { midi: number; x: number; pc: number; octave: number }[] =
		[];

	for (let octaveIdx = 0; octaveIdx < octaveCount; octaveIdx++) {
		const octave = startOctave + octaveIdx;
		const baseMidi = (octave + 1) * 12;
		WHITE_PCS.forEach((pc, wIdx) => {
			whiteKeys.push({
				midi: baseMidi + pc,
				x: (octaveIdx * 7 + wIdx) * whiteKeyWidth,
				pc,
				octave,
			});
		});
		BLACK_KEY_OFFSETS.forEach(({ pc, afterWhiteIndex }) => {
			blackKeys.push({
				midi: baseMidi + pc,
				x:
					(octaveIdx * 7 + afterWhiteIndex + 1) * whiteKeyWidth -
					blackKeyWidth / 2,
				pc,
				octave,
			});
		});
	}

	const totalWidth = whiteKeys.length * whiteKeyWidth;
	const activeSet = new Set(activeMidiNotes);
	const rawSongEntries =
		activeSongNotes && activeSongNotes.length > 0
			? activeSongNotes
			: (activeSongMidi ?? []).map((midi) => ({
					midi,
					hand: undefined as SongHand | undefined,
				}));

	const hasInRangeSongNote = rawSongEntries.some(
		(n) => n.midi >= startMidi && n.midi <= endMidi,
	);
	const songMidiSet = new Set<number>();
	const songHandsByMidi = new Map<number, Set<SongHand>>();

	for (const entry of rawSongEntries) {
		const mappedMidi = songMidiRange
			? foldMidiIntoRange(entry.midi, startMidi, endMidi)
			: hasInRangeSongNote
				? entry.midi
				: (entry.midi >= endMidi + 1 ? endMidi - 11 : startMidi) +
					mod12(entry.midi);
		songMidiSet.add(mappedMidi);
		if (entry.hand) {
			let set = songHandsByMidi.get(mappedMidi);
			if (!set) {
				set = new Set<SongHand>();
				songHandsByMidi.set(mappedMidi, set);
			}
			set.add(entry.hand);
		}
	}

	const scaleSet = new Set(scalePitchClasses);
	const qualityClass = getQualityClass(activeQuality);

	const renderKey = (
		key: { midi: number; x: number; pc: number; octave: number },
		isBlack: boolean,
	) => {
		const isActive = activeSet.has(key.midi);
		const isSongHit = songMidiSet.has(key.midi);
		const hands = isSongHit ? songHandsByMidi.get(key.midi) : undefined;
		const handClass =
			hands && hands.size === 1
				? hands.has("rh")
					? " is-hand-rh"
					: " is-hand-lh"
				: "";
		const inScale = scaleSet.has(key.pc);
		const label =
			activeNoteNamesByMidi[key.midi] ??
			activeNoteNamesByMidi[60 + key.pc] ??
			READABLE_CHROMATIC[mod12(key.pc)];
		const width = isBlack ? blackKeyWidth : whiteKeyWidth;
		const height = isBlack ? blackKeyHeight : whiteKeyHeight;
		const centerX = key.x + width / 2;
		const markerY = height - (isBlack ? 10 : 12);

		return (
			<g
				key={key.midi}
				role="button"
				tabIndex={0}
				aria-label={`Piano key ${label}${key.octave}`}
				className={`piano-key ${isBlack ? "piano-black" : "piano-white"} ${
					isActive ? `is-active ${qualityClass}` : ""
				} ${isSongHit ? `is-song-hit ${qualityClass}${handClass}` : ""}`}
				onClick={() => onPlayNote(key.midi)}
				onKeyDown={(e) => handleSvgButtonKeyDown(e, () => onPlayNote(key.midi))}
			>
				<rect
					x={isBlack ? key.x : key.x + 0.75}
					y={0.75}
					width={isBlack ? width : width - 1.5}
					height={isBlack ? height : height - 1.5}
					rx={isBlack ? 3 : 4}
					className="piano-key-rect"
				/>
				{isActive || isSongHit ? (
					<text
						x={centerX}
						y={markerY}
						textAnchor="middle"
						className={`piano-note-label${isBlack ? " piano-note-label-black" : ""}`}
					>
						{label}
					</text>
				) : inScale ? (
					<circle
						cx={centerX}
						cy={markerY}
						r={isBlack ? 2.5 : 3}
						className={`piano-scale-dot${isBlack ? " piano-scale-dot-black" : ""}`}
					/>
				) : null}
				{!isBlack && key.pc === 0 && !isActive && !isSongHit && (
					<text
						x={centerX}
						y={height - 23}
						textAnchor="middle"
						className="piano-octave-tag"
					>
						C{key.octave}
					</text>
				)}
			</g>
		);
	};

	const rangeLabel = `C${startOctave}–B${endOctave}`;
	const ariaLabel =
		startOctave === 4 && endOctave === 5
			? "Interactive two-octave piano keyboard C4 to B5"
			: `Interactive ${octaveCount}-octave piano keyboard C${startOctave} to B${endOctave}`;

	return (
		<div>
			<div className="piano-scroll">
				<svg
					viewBox={`0 0 ${totalWidth} ${whiteKeyHeight + 2}`}
					className={`piano-svg${octaveCount > 2 ? " is-expanded" : ""}`}
					role="group"
					aria-label={ariaLabel}
				>
					{whiteKeys.map((key) => renderKey(key, false))}
					{blackKeys.map((key) => renderKey(key, true))}
				</svg>
			</div>
			<div className="piano-legend" aria-label="Piano keyboard legend">
				<span className="legend-chip">
					<span className={`legend-dot is-primary ${qualityClass}`} />
					<span>Active chord</span>
				</span>
				<span className="legend-chip">
					<span className="legend-dot is-piano-scale" />
					<span>Key scale note</span>
				</span>
				{hasSongHands && (
					<>
						<span className="legend-chip">
							<span className="legend-dot is-hand-rh" />
							<span>Right hand</span>
						</span>
						<span className="legend-chip">
							<span className="legend-dot is-hand-lh" />
							<span>Left hand</span>
						</span>
					</>
				)}
				{hasSongHands && onChangeHandFilter && (
					<SegmentedControl
						ariaLabel="Piano hand isolation"
						className="segmented-xs"
						value={handFilter}
						onChange={onChangeHandFilter}
						options={[
							{ value: "both", label: "Both" },
							{
								value: "rh",
								label: "RH",
								title: "Solo right hand notes during song playback",
							},
							{
								value: "lh",
								label: "LH",
								title: "Solo left hand notes during song playback",
							},
						]}
					/>
				)}
				<span className="piano-legend-hint">
					Click any key to play ({rangeLabel})
				</span>
			</div>
		</div>
	);
}
