import { summarizePixels, summarizeTiming, type FrameObservation, type ImageStats, type TimingStats, type Status } from './core.js';
import { evaluateProfile, normalizeProfile, type Measurements, type ProfileEvaluation, type ReadinessProfile } from './profile.js';

export type Completion = 'complete' | 'disposed' | 'aborted' | 'track_ended' | 'track_unavailable' |
  'source_changed' | 'hidden_page' | 'missing_rvfc' | 'playback_failed' | 'no_pixel_sample' |
  'pixel_read_failed' | 'invalid_metadata' | 'dimensions_changed' | 'callback_failed';
export interface ObservationReport {
  schemaVersion: 1; completion: Completion; readiness: Status; profileEvaluated: boolean;
  evaluation: ProfileEvaluation; measurements: Measurements;
  timing: TimingStats; lastSample: ImageStats | null; sampleCount: number;
  sourceDimensions: { width: number; height: number } | null;
  limitations: readonly string[];
}
export interface ObservationHandle { result: Promise<ObservationReport>; dispose(): void; }
export interface ObservationOptions {
  document?: Document; durationMs?: number; signal?: AbortSignal; profile?: ReadinessProfile | null;
}
export function observeBorrowedStream(stream: MediaStream, options: ObservationOptions = {}): ObservationHandle {
  const duration = options.durationMs ?? 5000;
  if (!Number.isFinite(duration) || duration < 250 || duration > 10000) throw new RangeError('INVALID_DURATION');
  const profile = normalizeProfile(options.profile);
  const document = options.document ?? globalThis.document;
  if (!document) throw new Error('BROWSER_DOCUMENT_REQUIRED');
  if (!stream || typeof stream.getVideoTracks !== 'function') throw new TypeError('INVALID_STREAM');
  const tracks = stream.getVideoTracks();
  if (tracks.length !== 1) throw new Error('EXACTLY_ONE_VIDEO_TRACK_REQUIRED');
  const track = tracks[0], video = document.createElement('video'), canvas = document.createElement('canvas');
  video.muted = true; video.playsInline = true; video.srcObject = stream;
  const frames: FrameObservation[] = [];
  let lastSample: ImageStats | null = null, closed = false, callbackId: number | null = null;
  let context: CanvasRenderingContext2D | null = null;
  let deadline: ReturnType<typeof setTimeout> | undefined, resolveResult!: (report: ObservationReport) => void;
  const result = new Promise<ObservationReport>(resolve => { resolveResult = resolve; });
  const available = typeof video.requestVideoFrameCallback === 'function' && typeof video.cancelVideoFrameCallback === 'function';
  function finish(completion: Completion) {
    if (closed) return;
    closed = true;
    if (callbackId !== null && available) video.cancelVideoFrameCallback(callbackId);
    if (deadline !== undefined) clearTimeout(deadline);
    track.removeEventListener('ended', onEnded);
    stream.removeEventListener('addtrack', onTracksChanged);
    stream.removeEventListener('removetrack', onTracksChanged);
    document.removeEventListener('visibilitychange', onVisibility);
    options.signal?.removeEventListener('abort', onAbort);
    video.pause(); video.srcObject = null;
    const timing = summarizeTiming(frames, { available, visible: document.visibilityState !== 'hidden' });
    const enough = frames.length >= 6 && frames.at(-1)!.presentationTime - frames[0].presentationTime >= 250;
    const usable = completion === 'complete' && enough;
    if (completion !== 'complete') {
      timing.status = 'UNKNOWN'; timing.reason = completion.toUpperCase();
      timing.presentationCadenceHz = null; timing.intervalStdDevMs = null;
    }
    const image = usable ? lastSample : null;
    const sourceDimensions = usable ? { width: frames[0].width, height: frames[0].height } : null;
    const measurements: Measurements = {
      meanLuma: image?.meanLuma ?? null, lumaStdDev: image?.lumaStdDev ?? null,
      darkFraction: image?.darkFraction ?? null, clippedFraction: image?.clippedFraction ?? null,
      relativeDetail: image?.relativeDetail ?? null,
      frameWidth: sourceDimensions?.width ?? null, frameHeight: sourceDimensions?.height ?? null,
      presentationCadenceHz: usable ? timing.presentationCadenceHz : null,
      intervalStdDevMs: usable ? timing.intervalStdDevMs : null
    };
    const evaluation = evaluateProfile(measurements, profile);
    resolveResult({ schemaVersion: 1, completion, readiness: evaluation.status,
      profileEvaluated: evaluation.profileEvaluated, evaluation, measurements,
      timing, lastSample: image, sourceDimensions, sampleCount: frames.length, limitations: [
        'Presentation cadence is not sensor FPS.',
        'Image statistics describe the last bounded sample, not a whole-window average.',
        'Relative detail is scene/scale dependent and is not a calibrated optical blur measure.',
        'OK evaluates configured required rules only; it is not a camera-readiness guarantee.',
        'This alpha has synthetic Chromium evidence only; physical cameras, permissions and mobile devices are untested.'
      ] });
  }
  function sourceUnchanged() {
    const current = stream.getVideoTracks();
    return current.length === 1 && current[0] === track;
  }
  function boundary(): Completion | null {
    if (!sourceUnchanged()) return 'source_changed';
    if (track.readyState !== 'live') return 'track_ended';
    if (track.muted || !track.enabled) return 'track_unavailable';
    if (document.visibilityState === 'hidden') return 'hidden_page';
    return null;
  }
  function onEnded() { finish('track_ended'); }
  function onTracksChanged(event: MediaStreamTrackEvent) {
    if (event.track.kind === 'video' || !sourceUnchanged()) finish('source_changed');
  }
  function onAbort() { finish('aborted'); }
  function onVisibility() { if (document.visibilityState === 'hidden') finish('hidden_page'); }
  function onFrame(_now: number, metadata: VideoFrameCallbackMetadata) {
    if (closed) return;
    callbackId = null;
    const terminal = boundary();
    if (terminal) { finish(terminal); return; }
    if (!Number.isFinite(metadata.presentationTime) || metadata.presentationTime < 0 || metadata.presentationTime > Number.MAX_SAFE_INTEGER || !Number.isSafeInteger(metadata.presentedFrames) ||
        metadata.presentedFrames < 0 || !Number.isSafeInteger(metadata.width) || !Number.isSafeInteger(metadata.height) ||
        metadata.width <= 0 || metadata.height <= 0) { finish('invalid_metadata'); return; }
    if (frames.length && (metadata.width !== frames[0].width || metadata.height !== frames[0].height)) {
      finish('dimensions_changed'); return;
    }
    try {
      if (!context || video.videoWidth < 3 || video.videoHeight < 3) { finish('no_pixel_sample'); return; }
      const scale = Math.min(1, 64 / video.videoWidth, 48 / video.videoHeight);
      const width = Math.floor(video.videoWidth * scale), height = Math.floor(video.videoHeight * scale);
      if (width < 3 || height < 3) { finish('no_pixel_sample'); return; }
      canvas.width = width; canvas.height = height;
      context.drawImage(video, 0, 0, width, height);
      lastSample = summarizePixels(context.getImageData(0, 0, width, height).data, width, height);
      frames.push({ presentationTime: metadata.presentationTime, presentedFrames: metadata.presentedFrames,
        width: metadata.width, height: metadata.height });
    } catch { finish('pixel_read_failed'); return; }
    if (frames.length >= 120) { finish('complete'); return; }
    requestNextFrame();
  }
  function requestNextFrame() {
    try { callbackId = video.requestVideoFrameCallback(onFrame); }
    catch { finish('callback_failed'); }
  }
  track.addEventListener('ended', onEnded);
  stream.addEventListener('addtrack', onTracksChanged);
  stream.addEventListener('removetrack', onTracksChanged);
  document.addEventListener('visibilitychange', onVisibility);
  options.signal?.addEventListener('abort', onAbort);
  const terminal = boundary();
  if (options.signal?.aborted) finish('aborted');
  else if (terminal) finish(terminal);
  else if (!available) finish('missing_rvfc');
  else {
    try { context = canvas.getContext('2d', { willReadFrequently: true }); }
    catch { finish('pixel_read_failed'); }
    if (!closed && !context) finish('no_pixel_sample');
    if (!closed) {
      deadline = setTimeout(() => finish(boundary() ?? 'complete'), duration);
      try {
        Promise.resolve(video.play()).then(() => {
          if (!closed) requestNextFrame();
        }, () => finish('playback_failed'));
      } catch { finish('playback_failed'); }
    }
  }
  return { result, dispose: () => finish('disposed') };
}
