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
  onPlayedBeat?: (beatId: number) => void;
  onBeatClick?: (beatId: number) => void;
  onPlayingChange?: (playing: boolean) => void;
  onPlayerReady?: (ready: boolean) => void;
};

export const TabStrip = forwardRef<TabStripHandle, Props>(function TabStrip(
  { score, trackIndex, onPlayedBeat, onBeatClick, onPlayingChange, onPlayerReady },
  ref,
) {
  const hostRef = useRef<HTMLDivElement>(null);
  const scrollRef = useRef<HTMLDivElement>(null);
  const apiRef = useRef<alphaTab.AlphaTabApi | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [rendering, setRendering] = useState(true);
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
    api.renderStarted.on(() => setRendering(true));
    api.renderFinished.on(() => setRendering(false));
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

  useImperativeHandle(ref, () => ({
    seekToTick(tick) {
      const api = apiRef.current;
      if (api) api.tickPosition = tick;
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
    <div className="tabstrip" ref={scrollRef}>
      {rendering && <div className="tabstrip-loading">Rendering tab…</div>}
      {error && <div className="tabstrip-error">{error}</div>}
      <div ref={hostRef} />
    </div>
  );
});
