// alphaTab tab strip with cursor (SPEC §6.2): horizontal layout, tab staff only, auto-scroll.
import { forwardRef, useEffect, useImperativeHandle, useRef, useState } from 'react';
import * as alphaTab from '@coderline/alphatab';

export type TabStripHandle = {
  seekToTick: (tick: number) => void;
  playPause: () => void;
  stop: () => void;
  setSpeed: (pct: number) => void;
  setLoop: (range: { startTick: number; endTick: number } | null) => void;
  isPlaying: () => boolean;
};

type Props = {
  score: alphaTab.model.Score;
  trackIndex: number;
  /** Step mode: the beat to mark with our own cursor (alphaTab's cursor only tracks playback). */
  stepBeat?: alphaTab.model.Beat | null;
  onPlayedBeat?: (beatId: number) => void;
  onBeatClick?: (beatId: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onPlayerReady?: (ready: boolean) => void;
};

export const TabStrip = forwardRef<TabStripHandle, Props>(function TabStrip(
  { score, trackIndex, stepBeat, onPlayedBeat, onBeatClick, onPlayingChange, onPlayerReady },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const seekTimer = useRef<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
  const [renderCount, setRenderCount] = useState(0);
  const [stepCursor, setStepCursor] = useState<{ x: number; y: number; h: number } | null>(null);
  const cb = useRef({ onPlayedBeat, onBeatClick, onPlayingChange, onPlayerReady });
  cb.current = { onPlayedBeat, onBeatClick, onPlayingChange, onPlayerReady };

  useEffect(() => {
    const host = hostRef.current!;
    const api = new alphaTab.AlphaTabApi(host, {
      core: { fontDirectory: '/font/', logLevel: alphaTab.LogLevel.Warning },
      display: {
        layoutMode: alphaTab.LayoutMode.Horizontal,
        staveProfile: alphaTab.StaveProfile.Tab,
        scale: 0.95,
        // [left/right, top/bottom]: the default 35px above and below wastes strip height.
        padding: [35, 8],
      },
      player: {
        playerMode: alphaTab.PlayerMode.EnabledSynthesizer,
        soundFont: '/soundfont/sonivox.sf2',
        scrollElement: scrollRef.current!,
        scrollMode: alphaTab.ScrollMode.Continuous,
        enableCursor: true,
        enableAnimatedBeatCursor: true,
        enableElementHighlighting: true,
        enableUserInteraction: true,
      },
    } as unknown as alphaTab.Settings);
    apiRef.current = api;
    if (import.meta.env.DEV) (window as unknown as { __alphaTab: unknown }).__alphaTab = api;
    api.renderStarted.on(() => setRendering(true));
    api.renderFinished.on(() => {
      setRendering(false);
      setRenderCount((n) => n + 1);
    });
    api.error.on((e) => {
      console.warn('alphaTab error', e);
      setError('The tab view hit an error. The overlay still works; try reloading the song.');
    });
    api.playedBeatChanged.on((beat) => cb.current.onPlayedBeat?.(beat.id));
    api.beatMouseDown.on((beat) => cb.current.onBeatClick?.(beat.id));
    api.playerStateChanged.on((e) => cb.current.onPlayingChange?.(e.state === alphaTab.synth.PlayerState.Playing));
    api.playerReady.on(() => cb.current.onPlayerReady?.(true));
    return () => {
      api.destroy();
      apiRef.current = null;
    };
  }, []);

  useEffect(() => {
    setError(null);
    apiRef.current?.renderScore(score, [trackIndex]);
  }, [score, trackIndex]);

  // Position the step cursor from alphaTab's layout bounds and keep it in view.
  useEffect(() => {
    const api = apiRef.current;
    if (!stepBeat || !api?.boundsLookup) {
      setStepCursor(null);
      return;
    }
    const b = api.boundsLookup.findBeat(stepBeat);
    if (!b) {
      setStepCursor(null);
      return;
    }
    const bar = b.barBounds.masterBarBounds.visualBounds;
    const x = b.onNotesX;
    setStepCursor({ x, y: bar.y, h: bar.h });
    const scroller = scrollRef.current;
    if (scroller && (x < scroller.scrollLeft + 40 || x > scroller.scrollLeft + scroller.clientWidth - 80)) {
      scroller.scrollTo({ left: Math.max(0, x - 120), behavior: 'smooth' });
    }
  }, [stepBeat, renderCount]);

  useImperativeHandle(ref, () => ({
    seekToTick(tick) {
      // Coalesce rapid steps (key repeat) so only the latest seek reaches the player.
      window.clearTimeout(seekTimer.current);
      seekTimer.current = window.setTimeout(() => {
        const api = apiRef.current;
        if (api) api.tickPosition = tick;
      }, 40);
    },
    playPause() {
      apiRef.current?.playPause();
    },
    stop() {
      apiRef.current?.stop();
    },
    setSpeed(pct) {
      if (apiRef.current) apiRef.current.playbackSpeed = pct / 100;
    },
    setLoop(range) {
      const api = apiRef.current;
      if (!api) return;
      api.playbackRange = range;
      api.isLooping = !!range;
    },
    isPlaying() {
      return apiRef.current?.playerState === alphaTab.synth.PlayerState.Playing;
    },
  }));

  return (
    <div className={`tabstrip${stepBeat ? ' step' : ''}`} ref={scrollRef}>
      {rendering && <div className="tabstrip-loading">Rendering tab…</div>}
      {error && <div className="tabstrip-error">{error}</div>}
      <div className="tabstrip-surface">
        <div ref={hostRef} />
        {stepCursor && (
          <div className="step-cursor" style={{ left: stepCursor.x, top: stepCursor.y, height: stepCursor.h }} aria-hidden />
        )}
      </div>
    </div>
  );
});
