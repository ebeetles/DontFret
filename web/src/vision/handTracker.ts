// MediaPipe HandLandmarker wrapper (SPEC §5): VIDEO mode, up to 2 hands.
import { FilesetResolver, HandLandmarker } from '@mediapipe/tasks-vision';
import type { Pt } from '../core/types';

const WASM_URL = 'https://cdn.jsdelivr.net/npm/@mediapipe/tasks-vision@1.2.3/wasm';
const MODEL_URL =
  'https://storage.googleapis.com/mediapipe-models/hand_landmarker/hand_landmarker/float16/1/hand_landmarker.task';

export class HandTrackerError extends Error {
  constructor(message = "The hand-tracking model failed to load. Check your connection and reload; the note dots still work without it.") {
    super(message);
    this.name = 'HandTrackerError';
  }
}

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new HandTrackerError()), ms);
    p.then(
      (v) => {
        clearTimeout(t);
        resolve(v);
      },
      (e) => {
        clearTimeout(t);
        reject(e);
      },
    );
  });
}

export class HandTracker {
  private lastTs = -1;

  private constructor(private landmarker: HandLandmarker) {}

  static async create(): Promise<HandTracker> {
    try {
      const fileset = await withTimeout(FilesetResolver.forVisionTasks(WASM_URL), 20_000);
      const make = (delegate: 'GPU' | 'CPU') =>
        HandLandmarker.createFromOptions(fileset, {
          baseOptions: { modelAssetPath: MODEL_URL, delegate },
          runningMode: 'VIDEO',
          numHands: 2,
          minHandDetectionConfidence: 0.5,
          minHandPresenceConfidence: 0.5,
          minTrackingConfidence: 0.5,
        });
      let landmarker: HandLandmarker;
      try {
        landmarker = await withTimeout(make('GPU'), 25_000);
      } catch {
        landmarker = await withTimeout(make('CPU'), 25_000);
      }
      return new HandTracker(landmarker);
    } catch (e) {
      console.warn('HandLandmarker failed to load', e);
      throw e instanceof HandTrackerError ? e : new HandTrackerError();
    }
  }

  /** Landmarks (normalized to the video frame, unmirrored) for each detected hand. */
  detect(video: HTMLVideoElement, timestampMs: number): Pt[][] {
    if (video.readyState < 2 || video.videoWidth === 0) return [];
    // MediaPipe requires strictly increasing timestamps.
    const ts = Math.max(timestampMs, this.lastTs + 1);
    this.lastTs = ts;
    const result = this.landmarker.detectForVideo(video, ts);
    return result.landmarks.map((hand) => hand.map((l) => ({ x: l.x, y: l.y })));
  }

  close(): void {
    this.landmarker.close();
  }
}
