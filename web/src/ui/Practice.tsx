// Play mode (SPEC §6.2): tab strip on top, video + overlay below, step / play-along modes,
// A/B loop, speed, finger lines with arrival detection.
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type * as alphaTab from '@coderline/alphatab';
import type { Finger, Pt } from '../core/types';
import { fretboardLines, fretX, homographyFromTaps, makeGeometry, MAX_FRET, neckQuad, type GuitarPreset } from '../core/fretboard';
import { applyHomography, multiplyMat3, type Mat3 } from '../core/homography';
import { buildOverlay, type OverlayModel } from '../core/overlayModel';
import { hasArrived, newArrivalState, toleranceFromFretWidth, type ArrivalState } from '../core/arrival';
import { selectFrettingHand, fingertips } from '../vision/handSelect';
import { PointFilter } from '../vision/smoothing';
import { HandTracker, HandTrackerError } from '../vision/handTracker';
import { FretboardTracker, grownHull, type TrackStatus } from '../vision/fretboardTracker';
import { grayFromRGBA, type Gray } from '../vision/opticalFlow';
import { SimulatedHand, SyntheticGuitar, syntheticTaps, SYNTHETIC_CALIBRATION, SYNTH_H, SYNTH_W } from '../vision/synthetic';
import { loadCalibration, parseCalibration, parseStrums, saveCalibration, type Calibration as Cal } from '../app/calibrationStore';
import { summaryText, switchTrack, type LoadedSong } from '../app/songLoader';
import type { LoadedShapes } from '../app/chordShapes';
import { logSession } from '../api/client';
import { Calibration, displayMatrix } from './Calibration';
import { TabStrip, type TabStripHandle } from './TabStrip';
import { drawGrid, drawOverlay } from './drawOverlay';
import { ShortcutHelp } from './ShortcutHelp';
import { expectationFor, NoteListener } from '../audio/listener';
import { MicError, MicInput } from '../audio/micInput';
import { SimulatedAudio } from '../audio/pluck';
import { midiToName } from '../core/scoreAdapter';

export type VideoSource = 'webcam' | 'demo';

type Phase = 'camera-gate' | 'camera-error' | 'loading' | 'calibrate' | 'play';
type Mode = 'step' | 'play';
/** What moves step mode to the next beat. */
type Advance = 'manual' | 'fingers' | 'sound';
const ADVANCE_ORDER: Advance[] = ['manual', 'fingers', 'sound'];

const NO_HAND_TIMEOUT_MS = 500;
const DWELL_MS = 250;
const MIN_BEAT_MS = 450;
/** Width of the grayscale frame the fretboard tracker works on. */
const TRACK_W = 640;
const TRACK_INTERVAL_MS = 30;

/** Where the tracker looks for features: the fretboard from just behind the nut to the 14th fret. */
function trackRegion(geometry: ReturnType<typeof makeGeometry>, taps: readonly Pt[]): Pt[] {
  const H = homographyFromTaps(geometry, taps);
  return neckQuad(geometry, -0.06, fretX(14), 0.92).map((p) => applyHomography(H, p));
}

type Props = {
  song: LoadedSong;
  source: VideoSource;
  shapes: LoadedShapes;
  serverOnline: boolean;
  onExit: () => void;
  onSongChange: (s: LoadedSong) => void;
};

export function Practice({ song, source, shapes, serverOnline, onExit, onSongChange }: Props) {
  const { id: songId, kind: songKind } = song;
  const videoRef = useRef<HTMLVideoElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const [calHost, setCalHost] = useState<HTMLDivElement | null>(null);
  const tabRef = useRef<TabStripHandle>(null);

  const [phase, setPhase] = useState<Phase>(source === 'webcam' ? 'camera-gate' : 'loading');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [synthetic, setSynthetic] = useState(false); // simulated guitar instead of video
  const synthRef = useRef<HTMLCanvasElement>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [videoSize, setVideoSize] = useState({ w: 16, h: 9 });
  const [stageSize, setStageSize] = useState({ w: 0, h: 0 });
  const [cal, setCal] = useState<Cal | null>(() => (source === 'webcam' ? loadCalibration() : null));
  const [preset, setPreset] = useState<GuitarPreset>(cal?.preset ?? 'electric');
  const [mirror, setMirror] = useState(source === 'webcam' ? (cal?.mirror ?? true) : false);
  const [mode, setMode] = useState<Mode>('step');
  const [index, setIndex] = useState(0);
  const [advance, setAdvance] = useState<Advance>('fingers');
  // Listening (advance = 'sound'): the mic on a webcam session, the simulated hand's plucks in demo.
  // The recorded demo clip follows its own strums instead (see clipStrums).
  const [mic, setMic] = useState<{ status: 'off' | 'starting' | 'on' | 'error'; message?: string }>({ status: 'off' });
  const listenerRef = useRef<NoteListener | null>(null);
  const simAudioRef = useRef<SimulatedAudio | null>(null);
  const meterRef = useRef<HTMLSpanElement>(null);
  const [speed, setSpeed] = useState(100);
  /** Recorded demo: when each beat is strummed in the clip (s). */
  const [clipStrums, setClipStrums] = useState<number[] | null>(null);
  const [loop, setLoop] = useState<{ a: number; b: number | null } | null>(null);
  const [showGrid, setShowGrid] = useState(false);
  const [helpOpen, setHelpOpen] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [tracker, setTracker] = useState<{ status: 'off' | 'loading' | 'ready' | 'error'; message?: string }>({ status: 'off' });
  const [handVisible, setHandVisible] = useState(false);
  const [summaryShown, setSummaryShown] = useState(true);
  // Live fretboard tracking: the overlay follows the guitar instead of staying where it was calibrated.
  const [follow, setFollow] = useState(true);
  const [sway, setSway] = useState(true); // simulated guitar only
  const [trackState, setTrackState] = useState<'off' | TrackStatus>('off');
  const [recalTaps, setRecalTaps] = useState<Pt[] | null>(null);
  const liveTapsRef = useRef<Pt[] | null>(null);
  /** Bumped whenever tracking must restart from the current frame with the calibration taps. */
  const keyframeReq = useRef(0);

  const beats = song.song.beats;
  const total = beats.length;

  // ---------- video source ----------
  const streamRef = useRef<MediaStream | null>(null);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    if (!window.isSecureContext) {
      setCameraError('The camera only works on a secure page (https:// or localhost).');
      setPhase('camera-error');
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setCameraError("This browser can't access a camera.");
      setPhase('camera-error');
      return;
    }
    setPhase('loading');
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: { width: { ideal: 1280 }, height: { ideal: 720 }, facingMode: 'user' },
        audio: false,
      });
      streamRef.current = stream;
      const v = videoRef.current!;
      v.srcObject = stream;
      await v.play().catch(() => undefined);
      setPhase(loadCalibration() ? 'play' : 'calibrate');
    } catch (e) {
      const name = (e as DOMException).name;
      setCameraError(
        name === 'NotAllowedError' || name === 'SecurityError'
          ? 'Camera access was blocked. Allow it from the camera icon in the address bar, then try again. Or watch the demo instead.'
          : name === 'NotFoundError' || name === 'OverconstrainedError'
            ? 'No camera was found. Plug one in and try again, or watch the demo instead.'
            : name === 'NotReadableError'
              ? 'The camera is busy in another app. Close it there and try again.'
              : "Couldn't start the camera.",
      );
      setPhase('camera-error');
    }
  }, []);

  useEffect(() => {
    return () => streamRef.current?.getTracks().forEach((t) => t.stop());
  }, []);

  // Demo: recorded clip + saved calibration if present, otherwise a simulated fretboard.
  useEffect(() => {
    if (source !== 'demo') return;
    let cancelled = false;
    (async () => {
      let clipCal: Cal | null = null;
      let strums: number[] | null = null;
      let otherSong = false; // there is a clip, but of a different song
      try {
        const [calRes, clipRes] = await Promise.all([fetch('/demo/calibration.json'), fetch('/demo/demo.mp4', { method: 'HEAD' })]);
        const isVideo = clipRes.ok && (clipRes.headers.get('content-type') ?? '').startsWith('video/');
        if (calRes.ok && isVideo) {
          const raw: unknown = await calRes.json().catch(() => null);
          // The clip shows one song being played; every other song gets the simulated hand.
          const clipSong = (raw as { song?: unknown } | null)?.song;
          if (clipSong === undefined || (songKind === 'bundled' && clipSong === songId)) {
            clipCal = parseCalibration(raw);
            strums = parseStrums(raw);
          } else otherSong = true;
        }
      } catch {
        clipCal = null;
      }
      if (cancelled) return;
      if (clipCal) {
        setCal(clipCal);
        setPreset(clipCal.preset);
        setMirror(!!clipCal.mirror);
        const v = videoRef.current!;
        v.src = '/demo/demo.mp4';
        v.loop = true;
        if (strums) {
          // Follow the recording's strums by default, with its sound on (muted if the browser
          // won't autoplay sound).
          setClipStrums(strums);
          setAdvance('sound');
          v.muted = false;
          await v.play().catch(() => {
            v.muted = true;
            return v.play().catch(() => undefined);
          });
        } else {
          v.muted = true;
          await v.play().catch(() => undefined);
        }
      } else {
        setSynthetic(true);
        setVideoSize({ w: SYNTH_W, h: SYNTH_H });
        setCal(SYNTHETIC_CALIBRATION);
        setPreset(SYNTHETIC_CALIBRATION.preset);
        setNotice(
          otherSong
            ? 'Simulated guitar and hand: the recorded demo clip is of a different song.'
            : 'Simulated guitar and hand: the recorded demo clip has not been added yet.',
        );
      }
      setPhase('play');
    })();
    return () => {
      cancelled = true;
    };
  }, [source, songId, songKind]);

  // Hand tracking for real video (webcam or demo clip).
  const trackerRef = useRef<HandTracker | null>(null);
  const usesRealVideo = !synthetic;
  useEffect(() => {
    if (!usesRealVideo || phase !== 'play' || trackerRef.current || tracker.status !== 'off') return;
    setTracker({ status: 'loading' });
    HandTracker.create().then(
      (t) => {
        trackerRef.current = t;
        setTracker({ status: 'ready' });
      },
      (e) => setTracker({ status: 'error', message: e instanceof HandTrackerError ? e.message : String(e) }),
    );
  }, [usesRealVideo, phase, tracker.status]);
  useEffect(() => () => trackerRef.current?.close(), []);

  // Listening for the notes (advance = 'sound').
  useEffect(() => {
    if (advance !== 'sound') return;
    let cancelled = false;
    let input: MicInput | null = null;
    if (clipStrums) {
      // The recorded demo follows the clip's own strums; nothing to listen to.
      setMic({ status: 'on' });
    } else if (source === 'demo') {
      // No mic in the demo: the simulated hand strums what it frets, audibly, into the listener.
      const sim = new SimulatedAudio(true);
      simAudioRef.current = sim;
      listenerRef.current = new NoteListener(sim.sampleRate);
      setMic({ status: 'on' });
    } else {
      setMic({ status: 'starting' });
      let listener: NoteListener | null = null;
      MicInput.start((samples, t) => listener?.push(samples, t)).then(
        (m) => {
          if (cancelled) return m.stop();
          input = m;
          listener = new NoteListener(m.sampleRate);
          listenerRef.current = listener;
          setMic({ status: 'on' });
        },
        (e) => {
          if (cancelled) return;
          setMic({ status: 'error', message: e instanceof MicError ? e.message : String(e) });
          setAdvance('fingers');
        },
      );
    }
    return () => {
      cancelled = true;
      input?.stop();
      simAudioRef.current?.close();
      simAudioRef.current = null;
      listenerRef.current = null;
      setMic((m) => (m.status === 'error' ? m : { status: 'off' }));
    };
  }, [advance, source, clipStrums]);

  // ---------- layout ----------
  // The stage keeps the video's aspect ratio and fits inside the available area.
  const aspect = videoSize.w / videoSize.h;
  useEffect(() => {
    const el = wrapRef.current;
    if (!el) return;
    const fit = () => {
      const cs = getComputedStyle(el);
      const aw = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
      const ah = el.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
      const w = Math.max(0, Math.min(aw, ah * aspect));
      setStageSize({ w: Math.floor(w), h: Math.floor(w / aspect) });
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, [aspect]);

  const onLoadedMetadata = () => {
    const v = videoRef.current!;
    if (v.videoWidth) setVideoSize({ w: v.videoWidth, h: v.videoHeight });
  };

  // ---------- geometry ----------
  const geometry = useMemo(() => makeGeometry(preset), [preset]);

  // A new calibration (or turning tracking back on) restarts tracking from the next frame.
  useEffect(() => {
    keyframeReq.current++;
  }, [cal, follow, geometry]);

  // ---------- beat navigation ----------
  const go = useCallback(
    (i: number) => {
      const clamped = Math.max(0, Math.min(total - 1, i));
      setIndex(clamped);
      const sb = song.adapted.indexToBeat[clamped];
      if (sb) tabRef.current?.seekToTick(sb.absolutePlaybackStart);
    },
    [song, total],
  );

  const next = useCallback(() => {
    setIndex((cur) => {
      let n = cur + 1;
      if (loop && loop.b !== null && cur >= loop.b) n = loop.a;
      if (n >= total) n = loop ? loop.a : total - 1;
      const sb = song.adapted.indexToBeat[n];
      if (sb) tabRef.current?.seekToTick(sb.absolutePlaybackStart);
      return n;
    });
  }, [loop, total, song]);

  const prev = useCallback(() => go(index - 1), [go, index]);

  useEffect(() => {
    setIndex(0);
    setLoop(null);
    setSummaryShown(true);
    const t = setTimeout(() => setSummaryShown(false), 6000);
    return () => clearTimeout(t);
  }, [song]);

  const beatStartedAt = useRef(performance.now());
  useEffect(() => {
    beatStartedAt.current = performance.now();
  }, [index]);

  const reached = useRef(0);
  useEffect(() => {
    reached.current = Math.max(reached.current, index + 1);
  }, [index]);

  const onPlayedBeat = useCallback(
    (beatId: number) => {
      const i = song.adapted.beatIdToIndex.get(beatId);
      if (i !== undefined && i >= 0) setIndex(i);
    },
    [song],
  );

  // Loop range → alphaTab playback range.
  useEffect(() => {
    if (!loop || loop.b === null) {
      tabRef.current?.setLoop(null);
      return;
    }
    const a = song.adapted.indexToBeat[loop.a];
    const b = song.adapted.indexToBeat[loop.b];
    if (a && b) tabRef.current?.setLoop({ startTick: a.absolutePlaybackStart, endTick: b.absolutePlaybackStart + b.playbackDuration });
  }, [loop, song]);

  useEffect(() => tabRef.current?.setSpeed(speed), [speed]);

  const toggleMode = useCallback(() => {
    setMode((m) => {
      if (m === 'play' && tabRef.current?.isPlaying()) tabRef.current.playPause();
      return m === 'step' ? 'play' : 'step';
    });
  }, []);

  const setLoopPoint = useCallback(
    (which: 'a' | 'b') => {
      setLoop((l) => {
        if (which === 'a') return { a: index, b: l?.b !== null && l?.b !== undefined && l.b >= index ? l.b : null };
        if (!l) return { a: 0, b: index };
        return index >= l.a ? { a: l.a, b: index } : { a: index, b: l.a };
      });
    },
    [index],
  );

  const recalibrate = useCallback(() => {
    // Works on the demo guitar too (not persisted there), so calibration can be tried without a webcam.
    if (phase !== 'play') return;
    // Start the handles where the tracker last saw the fretboard, not where it was first calibrated.
    setRecalTaps(liveTapsRef.current);
    setPhase('calibrate');
  }, [phase]);

  // ---------- keyboard ----------
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === '?') return setHelpOpen((h) => !h);
      if (e.key === 'Escape') return setHelpOpen(false);
      if (phase === 'calibrate') return;
      switch (e.key) {
        case ' ':
          e.preventDefault();
          if (mode === 'step') next();
          else tabRef.current?.playPause();
          break;
        case 'ArrowRight':
          e.preventDefault();
          next();
          break;
        case 'ArrowLeft':
        case 'Backspace':
          e.preventDefault();
          prev();
          break;
        case 'c':
        case 'C':
          recalibrate();
          break;
        case 'm':
        case 'M':
          setMirror((m) => !m);
          break;
        case 'g':
        case 'G':
          setShowGrid((g) => !g);
          break;
        case 'f':
        case 'F':
          setFollow((v) => !v);
          break;
        case 'p':
        case 'P':
          toggleMode();
          break;
        case 'a':
        case 'A':
          setAdvance((a) => ADVANCE_ORDER[(ADVANCE_ORDER.indexOf(a) + 1) % ADVANCE_ORDER.length]);
          break;
        case '[':
          setLoopPoint('a');
          break;
        case ']':
          setLoopPoint('b');
          break;
        case '\\':
          setLoop(null);
          break;
        case 'Home':
          go(0);
          break;
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [mode, next, prev, recalibrate, toggleMode, setLoopPoint, go, phase]);

  // ---------- practice session logging ----------
  const sessionStart = useRef(new Date());
  const live = useRef({ speed, total, serverOnline });
  live.current = { speed, total, serverOnline };
  useEffect(() => {
    sessionStart.current = new Date();
    reached.current = 0;
    let sent = false;
    const send = () => {
      const durationS = Math.round((Date.now() - sessionStart.current.getTime()) / 1000);
      const l = live.current;
      if (sent || durationS < 15 || !l.serverOnline) return;
      sent = true;
      logSession({
        songId: song.id,
        startedAt: sessionStart.current.toISOString(),
        durationS,
        beatsCompleted: Math.min(reached.current, l.total),
        beatsTotal: l.total,
        tempoPct: l.speed,
      }).catch(() => undefined);
    };
    // Closing the tab skips React cleanup, so also send on pagehide.
    window.addEventListener('pagehide', send);
    return () => {
      window.removeEventListener('pagehide', send);
      send();
    };
  }, [song.id]);

  // ---------- render loop ----------
  const frame = useRef({
    phase,
    cal,
    geometry,
    index,
    mode,
    advance,
    showGrid,
    stageSize,
    mirror,
    synthetic,
    follow,
    sway,
    source,
    playing,
    speed,
    next,
    go,
    clipStrums,
  });
  frame.current = { phase, cal, geometry, index, mode, advance, showGrid, stageSize, mirror, synthetic, follow, sway, source, playing, speed, next, go, clipStrums };

  useEffect(() => {
    const canvas = canvasRef.current!;
    const ctx = canvas.getContext('2d')!;
    const filters = new Map<Finger, PointFilter>([1, 2, 3, 4].map((f) => [f as Finger, new PointFilter()]));
    const sim = new SimulatedHand();
    let arrival = new Map<Finger, ArrivalState>();
    let arrivalBeat = -1;
    let lastHandAt = -Infinity;
    let tips = new Map<Finger, Pt>();
    let lastVideoTime = -1;
    let lastFrameAt = performance.now();
    let handShown = false;
    let raf = 0;

    // Fretboard tracking state.
    let guitar: SyntheticGuitar | null = null;
    let swayT = 0; // the simulated guitar's own clock; it holds still while you calibrate
    // Listening state.
    let pluckedBeat = -1; // demo: the beat the simulated hand last strummed
    let strumBeat = 0; // recorded demo: the beat its strums have reached
    let heardAt = -Infinity;
    const board = new FretboardTracker();
    let keyframeSeen = -1;
    let liveTaps: Pt[] | null = null;
    let status: 'off' | TrackStatus = 'off';
    let lastTrackAt = -Infinity;
    let handHulls: Pt[][] = []; // normalized, unmirrored video coords
    const tapFilters = [0, 1, 2, 3].map(() => new PointFilter(4, 0.1));
    const grabCanvas = document.createElement('canvas');
    const grabCtx = grabCanvas.getContext('2d', { willReadFrequently: true })!;
    const grab = (src: CanvasImageSource, sw: number, sh: number): Gray => {
      const tw = TRACK_W;
      const th = Math.round((TRACK_W * sh) / sw);
      if (grabCanvas.width !== tw || grabCanvas.height !== th) {
        grabCanvas.width = tw;
        grabCanvas.height = th;
      }
      grabCtx.drawImage(src, 0, 0, tw, th);
      return grayFromRGBA(grabCtx.getImageData(0, 0, tw, th).data, tw, th);
    };
    const setStatus = (s: 'off' | TrackStatus) => {
      if (s !== status) {
        status = s;
        setTrackState(s);
      }
    };

    const loopFn = () => {
      raf = requestAnimationFrame(loopFn);
      const f = frame.current;
      const now = performance.now();
      const dt = now - lastFrameAt;
      lastFrameAt = now;
      const dpr = window.devicePixelRatio || 1;
      const { w, h } = f.stageSize;
      if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
        canvas.width = Math.round(w * dpr);
        canvas.height = Math.round(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);

      if (f.synthetic && !guitar && synthRef.current) guitar = new SyntheticGuitar(synthRef.current);
      if (guitar) {
        if (f.phase !== 'calibrate') swayT += dt;
        guitar.draw(swayT, f.sway);
      }
      // Tracking keeps running during recalibration so cancelling picks up where it was.
      if ((f.phase !== 'play' && f.phase !== 'calibrate') || !f.cal) return;

      // ---- new frame? ----
      const video = videoRef.current;
      let fresh = false;
      if (guitar) {
        fresh = now - lastTrackAt >= TRACK_INTERVAL_MS;
      } else if (video && video.readyState >= 2 && video.videoWidth && video.currentTime !== lastVideoTime) {
        // A looping demo clip jumps back to its first frame, which is what its calibration describes.
        if (f.source === 'demo' && video.currentTime < lastVideoTime - 0.5) keyframeReq.current++;
        lastVideoTime = video.currentTime;
        fresh = true;
      }

      // ---- hands (real video) ----
      let hands: Pt[][] = [];
      const t = trackerRef.current;
      if (fresh && !guitar && t && video) {
        hands = t.detect(video, now);
        handHulls = hands.map((hand) => grownHull(hand, 1.25)).filter((hl) => hl.length >= 3);
      }

      // ---- fretboard ----
      if (!f.follow) {
        liveTaps = null;
        setStatus('off');
      } else if (fresh) {
        lastTrackAt = now;
        const src: CanvasImageSource | null = guitar ? guitar.canvas : video;
        const sw = guitar ? SYNTH_W : (video?.videoWidth ?? 0);
        const sh = guitar ? SYNTH_H : (video?.videoHeight ?? 0);
        if (src && sw && sh) {
          const gray = grab(src, sw, sh);
          try {
            if (keyframeReq.current !== keyframeSeen || !board.ready) {
              keyframeSeen = keyframeReq.current;
              // The built-in calibration describes the simulated guitar at rest; it may be mid-sway now.
              const keyTaps = guitar && f.cal === SYNTHETIC_CALIBRATION ? syntheticTaps(swayT, f.sway) : f.cal.taps;
              board.reset(gray, keyTaps, trackRegion(f.geometry, keyTaps), handHulls);
              tapFilters.forEach((fl) => fl.reset());
              liveTaps = keyTaps.map((p) => ({ ...p }));              setStatus('tracking');
            } else {
              const r = board.update(gray, handHulls);
              // Smooth the corners in tracking pixels: steady when still, quick when the guitar moves.
              liveTaps = r.taps.map((p, i) => {
                const q = tapFilters[i].filter({ x: p.x * TRACK_W, y: p.y * TRACK_W }, now);
                return { x: q.x / TRACK_W, y: q.y / TRACK_W };
              });
              setStatus(r.status);
              if (import.meta.env.DEV) {
                (window as unknown as { __dfTrack?: unknown }).__dfTrack = {
                  taps: liveTaps,
                  raw: r.taps,
                  status: r.status,
                  inliers: r.inliers,
                  truth: guitar ? syntheticTaps(swayT, f.sway) : null,
                };
              }
            }
          } catch {
            liveTaps = null;
            setStatus('lost');
          }
        }
      }
      liveTapsRef.current = f.follow ? liveTaps : null;
      if (f.phase !== 'play') return;

      let Hd: Mat3;
      try {
        Hd = multiplyMat3(displayMatrix(w, h, f.mirror), homographyFromTaps(f.geometry, (f.follow && liveTaps) || f.cal.taps));
      } catch {
        return;
      }
      const lost = f.follow && status === 'lost';

      const songBeats = song.song.beats;
      // How long beat i lasts at the song's tempo and the current speed.
      const beatMs = (i: number) =>
        (((songBeats[i]?.durationTicks ?? 960) / 960) * (60_000 / (song.score.tempo || 120))) / (f.speed / 100);
      // In play-along the lines lead to the NEXT beat and brighten as it approaches.
      const targetIdx = f.mode === 'play' ? Math.min(f.index + 1, songBeats.length - 1) : f.index;
      const shownIdx = f.index;
      const model: OverlayModel = buildOverlay(songBeats[shownIdx], f.geometry, Hd, {
        nextBeats: songBeats.slice(shownIdx + 1, shownIdx + 3),
        viewport: { width: w, height: h },
      });
      const targetModel = targetIdx === shownIdx ? model : buildOverlay(songBeats[targetIdx], f.geometry, Hd, { viewport: { width: w, height: h } });

      // ---- fingertips ----
      if (f.synthetic) {
        if (targetModel.targets.size) {
          const pts = [...targetModel.targets.values()];
          const c = { x: pts.reduce((a, p) => a + p.x, 0) / pts.length, y: pts.reduce((a, p) => a + p.y, 0) / pts.length };
          sim.setRest(c, targetModel.dotRadius * 2.2);
        } else if (model.dots.length === 0) {
          sim.setRest(applyHomography(Hd, { x: fretX(2), y: 0 }), targetModel.dotRadius * 2.2);
        }
        tips = sim.update(targetModel.targets, now, dt, targetIdx, beatMs(targetIdx));
        lastHandAt = now;
      } else if (hands.length) {
        const screenHands = hands.map((hand) => hand.map((p) => ({ x: (f.mirror ? 1 - p.x : p.x) * w, y: p.y * h })));
        const quad = neckQuad(f.geometry, -0.06, fretX(MAX_FRET), 1.8).map((p) => applyHomography(Hd, p));
        const which = selectFrettingHand(screenHands, quad);
        if (which >= 0) {
          lastHandAt = now;
          const raw = fingertips(screenHands[which]);
          tips = new Map([...raw].map(([finger, p]) => [finger, filters.get(finger)!.filter(p, now)]));
        }
      }
      const handOk = now - lastHandAt <= NO_HAND_TIMEOUT_MS;
      if (!handOk) {
        tips = new Map();
        filters.forEach((fl) => fl.reset());
      }
      if (handOk !== handShown) {
        handShown = handOk;
        setHandVisible(handOk);
      }

      // ---- arrival ----
      if (arrivalBeat !== targetIdx) {
        arrival = new Map();
        arrivalBeat = targetIdx;
      }
      const tol = toleranceFromFretWidth(targetModel.fretWidthPx);
      const arrived = new Set<Finger>();
      for (const [finger, target] of targetModel.targets) {
        let st = arrival.get(finger);
        if (!st) arrival.set(finger, (st = newArrivalState()));
        if (hasArrived(tips.get(finger) ?? null, targetModel.zones.get(finger) ?? target, tol, DWELL_MS, now, st)) arrived.add(finger);
      }

      // While the fretboard is lost the overlay stays at its last pose, dimmed, and nothing auto-advances.
      ctx.globalAlpha = lost ? 0.35 : 1;
      if (f.showGrid) drawGrid(ctx, fretboardLines(f.geometry, Hd, MAX_FRET));

      let intensity = 1;
      if (f.mode === 'play' && f.playing) {
        intensity = Math.min(1, Math.max(0, (now - beatStartedAt.current) / Math.max(120, beatMs(shownIdx))));
      }

      if (targetIdx === shownIdx) {
        drawOverlay(ctx, model, handOk ? { tips, arrived, intensity } : null);
      } else {
        drawOverlay(ctx, model, null);
        if (handOk) drawOverlay(ctx, { ...targetModel, dots: [], opens: [], mutes: [], barre: undefined, chordLabel: undefined, edges: [], ghosts: [] }, { tips, arrived, intensity });
      }
      ctx.globalAlpha = 1;

      // ---- listening ----
      const listener = listenerRef.current;
      const simAudio = simAudioRef.current;
      if (listener && simAudio) {
        // Demo: the room "sounds" in real time; the simulated hand strums each beat in rhythm,
        // a little early so the listener hears it about when the beat ends.
        const shownFor = now - beatStartedAt.current;
        if (f.mode === 'step' && pluckedBeat !== targetIdx && shownFor >= 0.85 * beatMs(targetIdx)) {
          const e = expectationFor(songBeats[targetIdx], song.song.tuning);
          if (e) simAudio.play(e.midis);
          pluckedBeat = targetIdx;
        }
        // Feed exactly the elapsed time so the listener's clock stays true even in a slow or
        // background tab (capped so a tab waking from sleep doesn't allocate minutes of audio).
        listener.push(simAudio.read(Math.round((Math.min(dt, 2000) / 1000) * simAudio.sampleRate)), now);
      }
      if (listener && meterRef.current) {
        const pct = Math.max(0, Math.min(100, ((listener.level + 60) / 60) * 100));
        meterRef.current.style.width = `${pct}%`;
      }
      // A green edge flash when the note is heard.
      if (now - heardAt < 350) {
        ctx.strokeStyle = `rgba(74, 222, 128, ${1 - (now - heardAt) / 350})`;
        ctx.lineWidth = 6;
        ctx.strokeRect(3, 3, w - 6, h - 6);
      }

      // ---- auto-advance (step mode) ----
      if (f.mode === 'step' && f.advance === 'fingers' && handOk && !lost) {
        const shownFor = now - beatStartedAt.current;
        const need = targetModel.targets.size;
        // The simulated hand plays in rhythm (each beat lasts its written length); a real hand
        // advances once its fingers are down.
        const done = f.synthetic
          ? shownFor >= beatMs(shownIdx)
          : (need > 0 && arrived.size === need && shownFor > MIN_BEAT_MS) || (need === 0 && shownFor > 1100);
        if (done) {
          beatStartedAt.current = now; // guard against double-advance before React re-renders
          f.next();
        }
      } else if (f.mode === 'step' && f.advance === 'sound' && f.clipStrums && video) {
        // Recorded demo: each strum in the clip plays the current beat. Our listener can't
        // reliably hear a quiet recording (an unplugged electric through a phone mic), so the
        // strum times come with the clip. Starts over when the clip loops.
        const k = Math.min(songBeats.length - 1, f.clipStrums.filter((s) => s <= video.currentTime).length);
        if (k !== strumBeat) {
          if (k > strumBeat) heardAt = now;
          strumBeat = k;
          beatStartedAt.current = now;
          f.go(k);
        }
      } else if (f.mode === 'step' && f.advance === 'sound' && listener) {
        // Only an actual pluck of the right note/chord moves on: fingers hovering in place don't.
        const e = expectationFor(songBeats[f.index], song.song.tuning);
        const ok = e ? listener.take(e, beatStartedAt.current - 250) !== null : now - beatStartedAt.current > 1100;
        if (ok) {
          heardAt = now;
          beatStartedAt.current = now;
          f.next();
        }
      }
    };
    raf = requestAnimationFrame(loopFn);
    return () => cancelAnimationFrame(raf);
  }, [song]);

  // ---------- calibration ----------
  const saveCal = (c: Cal) => {
    setCal(c);
    if (source === 'webcam') saveCalibration(c);
    setPhase('play');
  };

  useEffect(() => {
    if (source === 'webcam' && cal) saveCalibration({ ...cal, preset, mirror });
  }, [preset, mirror, cal, source]);

  const current = beats[index];
  const listenLabel = useMemo(() => {
    const e = expectationFor(current, song.song.tuning);
    if (!e) return null;
    if (e.percussive) return 'the muted strum';
    if (current?.chordName) return current.chordName;
    return e.midis.map((m) => midiToName(m)).join(' ');
  }, [current, song]);
  const trackerMsg =
    phase !== 'play'
      ? null
      : synthetic
        ? null
        : tracker.status === 'loading'
          ? 'Loading hand tracking…'
          : tracker.status === 'error'
            ? tracker.message
            : tracker.status === 'ready' && !handVisible
              ? 'Hand not detected: showing note dots only.'
              : null;

  return (
    <div className="practice">
      <header className="practice-header">
        <button className="btn ghost" onClick={onExit} aria-label="Back to library">
          ← Library
        </button>
        <div className="practice-title">
          <h1>{song.title}</h1>
          <p>
            {source === 'demo' ? 'Demo' : 'Webcam'} ·{' '}
            {shapes.source === 'bundled' ? `built-in set of ${shapes.count} chord shapes` : `${shapes.count.toLocaleString()} chord shapes`}
          </p>
        </div>
        {song.tracks.length > 1 && (
          <label className="field inline">
            Track
            <select
              value={song.adapted.trackIndex}
              onChange={(e) => onSongChange(switchTrack(song, Number(e.target.value), shapes.index))}
            >
              {song.tracks.map((t) => (
                <option key={t.index} value={t.index}>
                  {t.name}
                </option>
              ))}
            </select>
          </label>
        )}
        <button className="btn ghost icon" onClick={() => setHelpOpen(true)} aria-label="Keyboard shortcuts">
          ?
        </button>
      </header>

      <TabStrip
        ref={tabRef}
        score={song.score}
        trackIndex={song.adapted.trackIndex}
        stepBeat={mode === 'step' ? (song.adapted.indexToBeat[index] as unknown as alphaTab.model.Beat) : null}
        onPlayedBeat={onPlayedBeat}
        onBeatClick={(id) => {
          const i = song.adapted.beatIdToIndex.get(id);
          if (i !== undefined && i >= 0) setIndex(i);
        }}
        onPlayingChange={setPlaying}
      />

      <div className="stage-wrap" ref={wrapRef}>
        <div className="stage" ref={stageRef} style={{ width: stageSize.w, height: stageSize.h }}>
          <video
            ref={videoRef}
            className="stage-media"
            style={{ transform: mirror ? 'scaleX(-1)' : undefined, display: synthetic ? 'none' : undefined }}
            playsInline
            muted
            onLoadedMetadata={onLoadedMetadata}
          />
          <canvas
            ref={synthRef}
            className="stage-media"
            hidden={!synthetic}
            role="img"
            aria-label="Simulated guitar neck"
            style={{ transform: mirror ? 'scaleX(-1)' : undefined }}
          />
          <canvas ref={canvasRef} className="stage-canvas" />

          {phase === 'calibrate' && stageSize.w > 0 && (
            <Calibration
              width={stageSize.w}
              height={stageSize.h}
              mirror={mirror}
              preset={preset}
              initialTaps={recalTaps ?? cal?.taps}
              onPresetChange={setPreset}
              onSave={saveCal}
              onCancel={cal ? () => setPhase('play') : undefined}
              panelHost={calHost}
            />
          )}

          {phase === 'camera-gate' && (
            <div className="stage-message">
              <h2>Point your webcam at your guitar neck</h2>
              <p>
                Don't Fret draws the next notes right on the live video of your fretboard. The video stays in your browser;
                nothing is uploaded.
              </p>
              <button className="btn primary" onClick={startCamera}>
                Turn on camera
              </button>
            </div>
          )}
          {phase === 'camera-error' && (
            <div className="stage-message" role="alert">
              <h2>Camera unavailable</h2>
              <p>{cameraError}</p>
              <div className="row center">
                <button className="btn primary" onClick={startCamera}>
                  Try again
                </button>
                <button className="btn ghost" onClick={onExit}>
                  Back
                </button>
              </div>
            </div>
          )}
          {phase === 'loading' && <div className="stage-message subtle">Starting video…</div>}

          {phase === 'play' && (
            <div className="stage-status">
              {current?.chordName && <span className="pill chord">{current.chordName}</span>}
              {current?.position != null && <span className="pill position">Position {current.position}</span>}
              {trackState === 'lost' && (
                <span className="pill warn">Lost the fretboard: bring the guitar back to where it was, or press C to recalibrate.</span>
              )}
              {trackerMsg && <span className="pill warn">{trackerMsg}</span>}
              {advance === 'sound' && mode === 'step' && mic.status === 'on' && listenLabel && (
                <span className="pill listen">
                  {clipStrums ? 'Next strum' : 'Listening for'} {listenLabel}
                </span>
              )}
              {mic.status === 'starting' && <span className="pill info">Starting the microphone…</span>}
              {mic.status === 'error' && <span className="pill warn">{mic.message}</span>}
              {notice && <span className="pill info">{notice}</span>}
            </div>
          )}
          {phase === 'play' && summaryShown && (
            <div className="toast-inline">Fingering ready: {summaryText(song.summary)}.</div>
          )}
        </div>
      </div>

      {phase === 'calibrate' && <div className="cal-host" ref={setCalHost} />}
      <footer className="controls" hidden={phase === 'calibrate'}>
        <div className="seg" role="group" aria-label="Mode">
          <button className={mode === 'step' ? 'on' : ''} onClick={() => mode !== 'step' && toggleMode()}>
            Step
          </button>
          <button className={mode === 'play' ? 'on' : ''} onClick={() => mode !== 'play' && toggleMode()}>
            Play-along
          </button>
        </div>

        {mode === 'step' ? (
          <div className="row">
            <button className="btn" onClick={prev} disabled={index === 0} aria-label="Previous beat">
              ◀
            </button>
            <span className="counter">
              {index + 1} / {total}
            </span>
            <button className="btn" onClick={next} aria-label="Next beat">
              ▶
            </button>
            <label className="field inline" title="What moves to the next beat (A)">
              Advance
              <select value={advance} onChange={(e) => setAdvance(e.target.value as Advance)}>
                <option value="manual">Manually (Space)</option>
                <option value="fingers">When fingers arrive</option>
                <option value="sound">When I play it</option>
              </select>
            </label>
            {advance === 'sound' && mic.status === 'on' && !clipStrums && (
              <span className="meter" title="Input level" aria-hidden>
                <span ref={meterRef} />
              </span>
            )}
          </div>
        ) : (
          <div className="row">
            <button className="btn primary" onClick={() => tabRef.current?.playPause()}>
              {playing ? 'Pause' : 'Play'}
            </button>
            <label className="field inline">
              Speed {speed}%
              <input type="range" min={25} max={100} step={5} value={speed} onChange={(e) => setSpeed(Number(e.target.value))} />
            </label>
          </div>
        )}

        <div className="row" role="group" aria-label="Loop">
          <span className="group-label">Loop</span>
          <button className="btn" onClick={() => setLoopPoint('a')} title="Loop from the current beat ([)">
            Start{loop ? ` ${loop.a + 1}` : ''}
          </button>
          <button className="btn" onClick={() => setLoopPoint('b')} title="Loop up to the current beat (])">
            End{loop?.b !== null && loop?.b !== undefined ? ` ${loop.b + 1}` : ''}
          </button>
          {loop && (
            <button className="btn ghost" onClick={() => setLoop(null)} title="Stop looping (\)">
              Clear
            </button>
          )}
        </div>

        <div className="row">
          <label className="check">
            <input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} />
            Mirror
          </label>
          <label className="check">
            <input type="checkbox" checked={showGrid} onChange={(e) => setShowGrid(e.target.checked)} />
            Grid
          </label>
          <label className="check" title="Keep the overlay on the fretboard as the guitar moves (F)">
            <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} />
            Follow guitar
            {follow && trackState !== 'off' && <span className={`track-dot ${trackState}`} aria-label={trackState === 'lost' ? 'lost' : 'tracking'} />}
          </label>
          {synthetic && (
            <label className="check" title="Sway the simulated guitar to show tracking">
              <input type="checkbox" checked={sway} onChange={(e) => setSway(e.target.checked)} />
              Move guitar
            </label>
          )}
          <button className="btn" onClick={recalibrate} disabled={phase !== 'play'} title="Mark the fretboard corners again (C)">
            Recalibrate
          </button>
        </div>
      </footer>

      {helpOpen && <ShortcutHelp onClose={() => setHelpOpen(false)} />}
    </div>
  );
}
