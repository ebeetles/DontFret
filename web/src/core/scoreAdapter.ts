// alphaTab Score → TabSong (SPEC §4.4b). alphaTab parses GP / MusicXML; this adapter converts
// its model to ours and keeps a map from alphaTab beat id → TabSong beat index.
//
// String order: alphaTab numbers strings from the LOWEST string (1 = low E), guitarists and
// TabSong from the highest (1 = high E). Staff.tuning is listed high → low. All conversion
// between the two happens here.
import type { Beat, Finger, StringNum, TabNote, TabSong } from './types';

// Structural subset of alphaTab's model, so this module stays pure and easy to test.
export type SNote = {
  string: number;
  fret: number;
  isDead: boolean;
  isTieDestination: boolean;
  isStringed: boolean;
  leftHandFinger: number;
};
export type SBeat = {
  id: number;
  isRest: boolean;
  notes: SNote[];
  playbackDuration: number;
  absolutePlaybackStart: number;
  text: string | null;
};
export type SStaff = { tuning: number[]; isPercussion: boolean; bars: { voices: { beats: SBeat[] }[] }[] };
export type STrack = { name: string; index: number; staves: SStaff[] };
export type SScore = { title: string; artist?: string; tracks: STrack[] };

export class NoTabDataError extends Error {
  constructor(message = "This file has no tab data (string/fret numbers), only pitches. Try a Guitar Pro file or a MusicXML export that includes tablature.") {
    super(message);
    this.name = 'NoTabDataError';
  }
}

export type AdaptedScore = {
  song: TabSong;
  trackIndex: number;
  /** alphaTab beat id → TabSong beat index. Rests and tie continuations map to the
   *  previous note beat (they keep its dots); −1 before the first note beat. */
  beatIdToIndex: Map<number, number>;
  /** TabSong beat index → the alphaTab beat it came from. */
  indexToBeat: SBeat[];
};

const NOTE_NAMES = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];

export function midiToName(midi: number): string {
  return `${NOTE_NAMES[((midi % 12) + 12) % 12]}${Math.floor(midi / 12) - 1}`;
}

function isGuitarStaff(staff: SStaff | undefined): staff is SStaff {
  return !!staff && !staff.isPercussion && staff.tuning.length === 6;
}

/** Tracks that can be shown on the overlay (6-string, non-percussion). */
export function listGuitarTracks(score: SScore): { index: number; name: string }[] {
  return score.tracks
    .filter((t) => isGuitarStaff(t.staves[0]))
    .map((t) => ({ index: t.index, name: t.name || `Track ${t.index + 1}` }));
}

function toFinger(f: number): Finger | undefined {
  return f >= 1 && f <= 4 ? (f as Finger) : undefined;
}

export function convertNote(n: SNote, stringCount = 6): TabNote {
  const note: TabNote = {
    string: (stringCount - n.string + 1) as StringNum,
    fret: n.isDead ? null : n.fret,
  };
  const finger = toFinger(n.leftHandFinger);
  if (finger && note.fret !== null && note.fret > 0) note.finger = finger;
  return note;
}

export function scoreToTabSong(score: SScore, trackIndex?: number): AdaptedScore {
  const guitarTracks = listGuitarTracks(score);
  const track =
    trackIndex !== undefined
      ? score.tracks.find((t) => t.index === trackIndex)
      : score.tracks.find((t) => guitarTracks.some((g) => g.index === t.index));
  if (!track) {
    throw new NoTabDataError(
      score.tracks.length === 0 ? 'This file has no tracks.' : 'No 6-string guitar track found in this file.',
    );
  }
  const staff = track.staves[0];
  if (!isGuitarStaff(staff)) throw new NoTabDataError('That track is not a 6-string guitar track.');

  const beats: Beat[] = [];
  const indexToBeat: SBeat[] = [];
  const beatIdToIndex = new Map<number, number>();
  let sawPitchOnly = false;

  for (const bar of staff.bars) {
    const voice = bar.voices[0]; // voice 0 only for the MVP
    if (!voice) continue;
    for (const b of voice.beats) {
      const last = beats.length - 1;
      if (b.isRest || b.notes.length === 0 || b.notes.every((n) => n.isTieDestination)) {
        beatIdToIndex.set(b.id, last);
        continue;
      }
      if (b.notes.some((n) => !n.isStringed)) {
        sawPitchOnly = true;
        beatIdToIndex.set(b.id, last);
        continue;
      }
      const notes = b.notes.map((n) => convertNote(n)).sort((x, y) => x.string - y.string);
      beatIdToIndex.set(b.id, beats.length);
      indexToBeat.push(b);
      beats.push({ notes, durationTicks: b.playbackDuration });
    }
  }

  if (beats.length === 0) {
    if (sawPitchOnly) throw new NoTabDataError();
    throw new NoTabDataError('This track has no notes.');
  }

  return {
    song: {
      title: score.title?.trim() || 'Untitled',
      tuning: staff.tuning.map(midiToName),
      beats,
    },
    trackIndex: track.index,
    beatIdToIndex,
    indexToBeat,
  };
}

/** Writes chord names onto the alphaTab beats so they render above the tab. */
export function applyChordNames(adapted: AdaptedScore, song: TabSong): void {
  song.beats.forEach((b, i) => {
    const sb = adapted.indexToBeat[i];
    if (sb && b.chordName) sb.text = b.chordName;
  });
}
