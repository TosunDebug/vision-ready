export type Status = 'OK' | 'WARN' | 'FAIL' | 'UNKNOWN';
export interface ImageStats {
  method: 'encoded_rgb_luma_and_laplacian';
  thresholds: { dark: number; clipped: number };
  width: number; height: number; meanLuma: number; lumaStdDev: number;
  darkFraction: number; clippedFraction: number; relativeDetail: number;
}
export function summarizePixels(data: Uint8ClampedArray, width: number, height: number,
  thresholds = { dark: 20, clipped: 235 }): ImageStats {
  if (!(data instanceof Uint8ClampedArray) || !Number.isInteger(width) || !Number.isInteger(height) || width < 3 || height < 3 ||
      width > 64 || height > 48 || data.length !== width * height * 4 ||
      !Number.isFinite(thresholds.dark) || !Number.isFinite(thresholds.clipped) ||
      thresholds.dark < 0 || thresholds.clipped > 255 || thresholds.dark >= thresholds.clipped) {
    throw new RangeError('INVALID_PIXEL_SAMPLE');
  }
  const luma = new Float64Array(width * height);
  let sum = 0, squares = 0, dark = 0, clipped = 0;
  for (let i = 0; i < luma.length; i++) {
    if (data[i * 4 + 3] !== 255) throw new RangeError('TRANSPARENT_PIXEL_SAMPLE');
    const y = 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
    luma[i] = y; sum += y; squares += y * y;
    if (y <= thresholds.dark) dark++;
    if (y >= thresholds.clipped) clipped++;
  }
  let lapSum = 0, lapSquares = 0, count = 0;
  for (let y = 1; y < height - 1; y++) for (let x = 1; x < width - 1; x++) {
    const i = y * width + x;
    const lap = luma[i - 1] + luma[i + 1] + luma[i - width] + luma[i + width] - 4 * luma[i];
    lapSum += lap; lapSquares += lap * lap; count++;
  }
  const mean = sum / luma.length;
  return { method: 'encoded_rgb_luma_and_laplacian', thresholds: { dark: thresholds.dark, clipped: thresholds.clipped }, width, height, meanLuma: mean,
    lumaStdDev: Math.sqrt(Math.max(0, squares / luma.length - mean * mean)),
    darkFraction: dark / luma.length, clippedFraction: clipped / luma.length,
    relativeDetail: Math.max(0, lapSquares / count - (lapSum / count) ** 2) };
}
export interface FrameObservation {
  presentationTime: number; presentedFrames: number; width: number; height: number;
}
export interface TimingStats {
  status: 'OK' | 'UNKNOWN'; reason: string | null; method: 'rvfc_presentation';
  observationCount: number; presentationCadenceHz: number | null;
  intervalStdDevMs: number | null; missedCallbackCount: number;
}
export function summarizeTiming(frames: readonly FrameObservation[], options: { available?: boolean; visible?: boolean } = {}): TimingStats {
  if (!Array.isArray(frames)) throw new TypeError('INVALID_TIMING_INPUT');
  const unknown = (reason: string, missedCallbackCount = 0): TimingStats => ({
    status: 'UNKNOWN', reason, method: 'rvfc_presentation', observationCount: frames.length,
    presentationCadenceHz: null, intervalStdDevMs: null, missedCallbackCount
  });
  if (options.available === false) return unknown('MISSING_RVFC');
  if (options.visible === false) return unknown('HIDDEN_PAGE');
  if (frames.length > 120) return unknown('TOO_MANY_SAMPLES');
  if (frames.length < 6) return unknown('INSUFFICIENT_SAMPLES');
  if (frames.some(f => !Number.isFinite(f.presentationTime) || f.presentationTime < 0 || f.presentationTime > Number.MAX_SAFE_INTEGER || !Number.isSafeInteger(f.presentedFrames) ||
      f.presentedFrames < 0 || !Number.isSafeInteger(f.width) || !Number.isSafeInteger(f.height) || f.width <= 0 || f.height <= 0)) return unknown('INVALID_METADATA');
  if (frames.some(f => f.width !== frames[0].width || f.height !== frames[0].height)) return unknown('DIMENSIONS_CHANGED');
  const intervals: number[] = [];
  let missed = 0;
  for (let i = 1; i < frames.length; i++) {
    const dt = frames[i].presentationTime - frames[i - 1].presentationTime;
    const df = frames[i].presentedFrames - frames[i - 1].presentedFrames;
    if (dt <= 0 || df <= 0) return unknown('NON_MONOTONIC_METADATA');
    intervals.push(dt); missed += df - 1;
  }
  if (missed > 0) return unknown('MISSED_CALLBACKS', missed);
  const elapsed = frames[frames.length - 1].presentationTime - frames[0].presentationTime;
  if (elapsed < 250) return unknown('INSUFFICIENT_DURATION');
  const mean = elapsed / intervals.length;
  const variance = intervals.reduce((total, value) => total + (value - mean) ** 2, 0) / intervals.length;
  const presentationCadenceHz = intervals.length * 1000 / elapsed, intervalStdDevMs = Math.sqrt(variance);
  if (!Number.isFinite(presentationCadenceHz) || presentationCadenceHz <= 0 || !Number.isFinite(intervalStdDevMs)) return unknown('INVALID_ARITHMETIC');
  return { status: 'OK', reason: null, method: 'rvfc_presentation', observationCount: frames.length,
    presentationCadenceHz, intervalStdDevMs, missedCallbackCount: 0 };
}
export function rangeStatus(value: number | null, minimum: number, maximum: number): Status {
  if (!Number.isFinite(minimum) || !Number.isFinite(maximum) || minimum > maximum) throw new RangeError('INVALID_BOUNDS');
  if (value === null || !Number.isFinite(value)) return 'UNKNOWN';
  return value < minimum || value > maximum ? 'FAIL' : 'OK';
}
export function aggregateRequired(metrics: readonly { status: Status; required: boolean }[]): Status {
  if (metrics.some(metric => typeof metric.required !== 'boolean' || !['OK', 'WARN', 'FAIL', 'UNKNOWN'].includes(metric.status))) throw new TypeError('INVALID_METRIC_POLICY');
  const required = metrics.filter(metric => metric.required);
  if (!required.length) return 'UNKNOWN';
  if (required.some(metric => metric.status === 'FAIL')) return 'FAIL';
  if (required.some(metric => metric.status === 'UNKNOWN')) return 'UNKNOWN';
  if (required.some(metric => metric.status === 'WARN')) return 'WARN';
  return 'OK';
}
