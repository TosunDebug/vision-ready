import test from 'node:test';
import assert from 'node:assert/strict';
import { observeBorrowedStream } from '../dist/browser.js';

class TrackedTarget extends EventTarget {
  listeners = new Map();
  addEventListener(type, fn, options) { super.addEventListener(type, fn, options); if (!this.listeners.has(type)) this.listeners.set(type, new Set()); this.listeners.get(type).add(fn); }
  removeEventListener(type, fn, options) { super.removeEventListener(type, fn, options); this.listeners.get(type)?.delete(fn); }
  count() { return [...this.listeners.values()].reduce((n, set) => n + set.size, 0); }
}
function fixture(options = {}) {
  const track = new TrackedTarget();
  Object.assign(track, { kind: 'video', readyState: 'live', muted: false, enabled: true, stops: 0, constraints: 0,
    stop() { this.stops++; this.readyState = 'ended'; },
    applyConstraints() { this.constraints++; },
    getSettings() { return { deviceId: 'SYNTHETIC_DEVICE_CANARY', groupId: 'SYNTHETIC_GROUP_CANARY', frameRate: 300 }; }
  });
  let enabled = true;
  track.enabledWrites = 0;
  Object.defineProperty(track, 'enabled', { get: () => enabled, set(value) { this.enabledWrites++; enabled = value; } });
  let streamTracks = [track];
  const document = new TrackedTarget();
  document.visibilityState = 'visible';
  const video = { srcObject: null, videoWidth: 160, videoHeight: 120, callbacks: new Map(), next: 0, pauses: 0, plays: 0,
    requestVideoFrameCallback(fn) { const id = ++this.next; this.callbacks.set(id, fn); return id; },
    cancelVideoFrameCallback(id) { this.callbacks.delete(id); },
    play() { this.plays++; return options.play ? options.play() : Promise.resolve(); },
    pause() { this.pauses++; },
    emit(index, overrides = {}) { const [id, fn] = this.callbacks.entries().next().value ?? []; if (!fn) return; this.callbacks.delete(id); fn(index * 50, { presentationTime: index * 50, presentedFrames: index + 1, width: 160, height: 120, ...overrides }); return fn; }
  };
  if (options.missing) video.requestVideoFrameCallback = undefined;
  const canvas = { width: 0, height: 0, getContext() { return {
    drawImage() {},
    getImageData(_x, _y, width, height) { if (options.pixelsFail) throw new Error('SYNTHETIC_PIXEL_ERROR'); const data = new Uint8ClampedArray(width * height * 4); for (let i = 0; i < data.length; i += 4) data.set([128, 128, 128, 255], i); return { data }; }
  }; } };
  document.createElement = tag => tag === 'video' ? video : canvas;
  const stream = new TrackedTarget();
  stream.getVideoTracks = () => [...streamTracks];
  return { track, document, video, stream,
    callerSetEnabled(value) { enabled = value; }, callerSetTracks(value) { streamTracks = value; } };
}
function clean(f, expectedStops = 0) {
  assert.equal(f.track.stops, expectedStops); assert.equal(f.track.constraints, 0); assert.equal(f.track.enabledWrites, 0);
  assert.equal(f.video.srcObject, null); assert.equal(f.video.callbacks.size, 0);
  assert.equal(f.track.count(), 0); assert.equal(f.stream.count(), 0); assert.equal(f.document.count(), 0); assert.equal(f.video.pauses, 1);
}
test('track removal invalidates observation even if restored before the next frame', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 1000 });
  await Promise.resolve(); f.video.emit(0);
  f.callerSetTracks([]); f.stream.dispatchEvent(Object.assign(new Event('removetrack'), { track: f.track }));
  f.callerSetTracks([f.track]); f.stream.dispatchEvent(Object.assign(new Event('addtrack'), { track: f.track }));
  const result = await Promise.race([handle.result, new Promise(resolve => setTimeout(() => resolve(null), 100))]);
  if (!result) handle.dispose();
  assert.equal(result?.completion, 'source_changed'); assert.equal(result.readiness, 'UNKNOWN'); clean(f);
});
test('delayed video track events invalidate even when membership is restored', async () => {
  for (const type of ['removetrack', 'addtrack']) {
    const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 1000 });
    await Promise.resolve(); f.video.emit(0);
    f.callerSetTracks([]);
    f.callerSetTracks([f.track]);
    f.stream.dispatchEvent(Object.assign(new Event(type), { track: f.track }));
    const result = await Promise.race([handle.result, new Promise(resolve => setTimeout(() => resolve(null), 100))]);
    if (!result) handle.dispose();
    assert.equal(result?.completion, 'source_changed', type);
    assert.equal(result.readiness, 'UNKNOWN'); clean(f);
  }
});
test('audio track events preserve observation when video source is unchanged', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
  const audioTrack = { kind: 'audio' };
  f.stream.dispatchEvent(Object.assign(new Event('addtrack'), { track: audioTrack }));
  f.stream.dispatchEvent(Object.assign(new Event('removetrack'), { track: audioTrack }));
  handle.dispose();
  assert.equal((await handle.result).completion, 'disposed'); clean(f);
});
test('completion cleans adapter resources and preserves caller stream', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
  await Promise.resolve();
  for (let i = 0; i < 6; i++) f.video.emit(i);
  const result = await handle.result;
  assert.equal(result.timing.status, 'OK'); assert.equal(result.sampleCount, 6);
  assert.equal(result.readiness, 'UNKNOWN'); assert.equal(result.profileEvaluated, false);
  assert.equal(f.track.readyState, 'live'); assert.ok(!JSON.stringify(result).includes('CANARY'));
  clean(f); handle.dispose(); clean(f);
});
test('a callback registration failure ends observation without leaking resources or error text', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
  await Promise.resolve();
  f.video.requestVideoFrameCallback = () => { throw new Error('SENSITIVE_CALLBACK_ERROR'); };
  try {
    assert.doesNotThrow(() => f.video.emit(0));
    const result = await handle.result;
    assert.equal(result.completion, 'callback_failed');
    assert.equal(result.readiness, 'UNKNOWN');
    assert.ok(!JSON.stringify(result).includes('SENSITIVE_CALLBACK_ERROR'));
    clean(f);
  } finally { handle.dispose(); }
});
test('the initial callback registration failure also resolves without rejection', async () => {
  const f = fixture();
  f.video.requestVideoFrameCallback = () => { throw new Error('SENSITIVE_INITIAL_ERROR'); };
  const result = await observeBorrowedStream(f.stream, { document: f.document }).result;
  assert.equal(result.completion, 'callback_failed');
  assert.equal(result.readiness, 'UNKNOWN');
  assert.ok(!JSON.stringify(result).includes('SENSITIVE_INITIAL_ERROR'));
  clean(f);
});
test('abort cancels callbacks without stopping borrowed tracks', async () => {
  const f = fixture(), abort = new AbortController();
  const handle = observeBorrowedStream(f.stream, { document: f.document, signal: abort.signal });
  await Promise.resolve(); f.video.emit(0); abort.abort();
  assert.equal((await handle.result).completion, 'aborted'); clean(f);
});
test('already-aborted input never starts playback', async () => {
  const f = fixture(), abort = new AbortController(); abort.abort();
  const handle = observeBorrowedStream(f.stream, { document: f.document, signal: abort.signal });
  assert.equal((await handle.result).completion, 'aborted'); assert.equal(f.video.plays, 0); clean(f);
});
test('late playback fulfillment cannot restart a disposed observer', async () => {
  let fulfill; const f = fixture({ play: () => new Promise(resolve => { fulfill = resolve; }) });
  const handle = observeBorrowedStream(f.stream, { document: f.document });
  handle.dispose(); fulfill(); await Promise.resolve(); await Promise.resolve();
  assert.equal((await handle.result).completion, 'disposed'); clean(f);
});
test('playback rejection gives unknown and releases resources', async () => {
  const f = fixture({ play: () => Promise.reject(new Error('synthetic playback denial')) });
  const result = await observeBorrowedStream(f.stream, { document: f.document }).result;
  assert.equal(result.completion, 'playback_failed'); assert.equal(result.timing.status, 'UNKNOWN'); clean(f);
});
test('external ended event finishes without claiming the caller track', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
  f.track.readyState = 'ended'; f.track.dispatchEvent(new Event('ended'));
  assert.equal((await handle.result).completion, 'track_ended'); clean(f);
});
test('caller stop without ended event is detected at the bounded completion boundary', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
  await Promise.resolve(); f.track.stop();
  assert.equal((await handle.result).completion, 'track_ended'); clean(f, 1);
});
test('hidden page aborts the observation without manufacturing timing', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
  f.document.visibilityState = 'hidden'; f.document.dispatchEvent(new Event('visibilitychange'));
  const result = await handle.result;
  assert.equal(result.completion, 'hidden_page'); assert.equal(result.timing.presentationCadenceHz, null); clean(f);
});
test('missing frame callback never falls back to nominal track frameRate', async () => {
  const f = fixture({ missing: true });
  const result = await observeBorrowedStream(f.stream, { document: f.document }).result;
  assert.equal(result.completion, 'missing_rvfc'); assert.equal(result.timing.presentationCadenceHz, null);
  assert.equal(f.video.plays, 0); clean(f);
});
test('muted input cannot be accepted as a black valid scene', async () => {
  const f = fixture(); f.track.muted = true;
  const result = await observeBorrowedStream(f.stream, { document: f.document }).result;
  assert.equal(result.completion, 'track_unavailable'); assert.equal(result.sampleCount, 0); clean(f);
});
test('zero delivered frames remain unknown', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
  const result = await handle.result;
  assert.equal(result.sampleCount, 0); assert.equal(result.timing.status, 'UNKNOWN'); assert.equal(result.readiness, 'UNKNOWN'); clean(f);
});
test('muted or disabled state at deadline stays unknown even with no new frame event', async () => {
  for (const property of ['muted', 'enabled']) {
    const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
    await Promise.resolve();
    for (let i = 0; i < 6; i++) f.video.emit(i);
    if (property === 'muted') f.track.muted = true; else f.callerSetEnabled(false);
    const result = await handle.result;
    assert.equal(result.completion, 'track_unavailable'); assert.equal(result.timing.status, 'UNKNOWN'); clean(f);
  }
});
test('invalid duration and absent video track reject without starting observation', () => {
  const f = fixture();
  assert.throws(() => observeBorrowedStream(f.stream, { document: f.document, durationMs: NaN }), /INVALID_DURATION/);
  assert.throws(() => observeBorrowedStream({ getVideoTracks: () => [] }, { document: f.document }), /EXACTLY_ONE_VIDEO_TRACK/);
  assert.equal(f.video.plays, 0); assert.equal(f.track.stops, 0);
});

test('observed source membership change returns unknown before sampling the changed stream', async () => {
  for (const kind of ['removed', 'added', 'replaced']) {
    const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
    await Promise.resolve(); f.video.emit(0);
    f.callerSetTracks(kind === 'removed' ? [] : kind === 'added' ? [f.track, {}] : [{}]);
    f.video.emit(1);
    const result = await handle.result;
    assert.equal(result.completion, 'source_changed'); assert.equal(result.timing.status, 'UNKNOWN');
    assert.equal(result.sampleCount, 1); clean(f);
  }
});
test('source change with no further callback is caught at the soft deadline', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
  await Promise.resolve();
  for (let i = 0; i < 6; i++) f.video.emit(i);
  f.callerSetTracks([]);
  const result = await handle.result;
  assert.equal(result.completion, 'source_changed'); assert.equal(result.timing.presentationCadenceHz, null); clean(f);
});

const passingProfile = () => ({ version: 1, rules: {
  meanLuma: { required: true, min: 100, max: 150, warnMin: 110 },
  frameWidth: { required: true, min: 100 },
  presentationCadenceHz: { required: true, min: 19, max: 21 }
} });
async function sixGoodFrames(f) { await Promise.resolve(); for (let i = 0; i < 6; i++) f.video.emit(i); }
test('public borrowed-stream API evaluates an explicit profile and separates source/sample dimensions', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250, profile: passingProfile() });
  await sixGoodFrames(f); const report = await handle.result;
  assert.equal(report.readiness, 'OK'); assert.equal(report.profileEvaluated, true);
  assert.equal(report.evaluation.scope, 'required_rules_only');
  assert.deepEqual(report.sourceDimensions, { width: 160, height: 120 });
  assert.equal(report.lastSample.width, 64); assert.equal(report.lastSample.height, 48);
  assert.equal(report.measurements.presentationCadenceHz, 20); clean(f);
});
test('profile is snapshotted before caller mutation during observation', async () => {
  const f = fixture(), profile = passingProfile();
  const handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250, profile });
  profile.rules.meanLuma.min = 140;
  await sixGoodFrames(f); assert.equal((await handle.result).readiness, 'OK'); clean(f);
});
test('invalid profile rejects setup before attaching a stream or starting playback', () => {
  const f = fixture();
  assert.throws(() => observeBorrowedStream(f.stream, { document: f.document,
    profile: { version: 1, rules: { meanLuma: { required: true, min: NaN } } } }), /INVALID_PROFILE/);
  assert.equal(f.video.srcObject, null); assert.equal(f.video.plays, 0); assert.equal(f.track.count(), 0);
});
test('short profiled observation cannot use a lone valid pixel sample to say OK', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250, profile: passingProfile() });
  await Promise.resolve(); f.video.emit(0);
  const report = await handle.result;
  assert.equal(report.readiness, 'UNKNOWN'); assert.equal(report.lastSample, null);
  assert.ok(Object.values(report.measurements).every(value => value === null)); clean(f);
});
test('terminal lifecycle states invalidate previous good samples for profile evaluation', async () => {
  for (const state of ['aborted', 'disposed', 'source_changed', 'hidden_page', 'track_ended', 'muted', 'disabled']) {
    const f = fixture(), abort = new AbortController();
    const handle = observeBorrowedStream(f.stream, { document: f.document, signal: abort.signal, profile: passingProfile() });
    await sixGoodFrames(f);
    if (state === 'aborted') abort.abort();
    else if (state === 'disposed') handle.dispose();
    else if (state === 'source_changed') { f.callerSetTracks([]); f.video.emit(6); }
    else if (state === 'hidden_page') { f.document.visibilityState = 'hidden'; f.document.dispatchEvent(new Event('visibilitychange')); }
    else if (state === 'track_ended') { f.track.readyState = 'ended'; f.track.dispatchEvent(new Event('ended')); }
    else { if (state === 'muted') f.track.muted = true; else f.callerSetEnabled(false); f.video.emit(6); }
    const report = await handle.result;
    assert.equal(report.readiness, 'UNKNOWN', state); assert.equal(report.lastSample, null, state);
    assert.ok(report.evaluation.metrics.every(metric => metric.status === 'UNKNOWN'), state);
    assert.ok(Object.values(report.measurements).every(value => value === null), state); clean(f);
  }
});
test('synchronous playback failure also resolves unknown and releases ownership', async () => {
  const f = fixture({ play() { throw new Error('synthetic synchronous play failure'); } });
  const report = await observeBorrowedStream(f.stream, { document: f.document, profile: passingProfile() }).result;
  assert.equal(report.completion, 'playback_failed'); assert.equal(report.readiness, 'UNKNOWN'); clean(f);
});
test('pixel extraction failure produces unknown without raw exception text', async () => {
  const f = fixture({ pixelsFail: true });
  const handle = observeBorrowedStream(f.stream, { document: f.document, profile: passingProfile() });
  await Promise.resolve(); f.video.emit(0); const report = await handle.result;
  assert.equal(report.completion, 'pixel_read_failed'); assert.equal(report.readiness, 'UNKNOWN');
  assert.ok(!JSON.stringify(report).includes('SYNTHETIC_PIXEL_ERROR')); clean(f);
});
test('observed dimension change invalidates all configured metrics', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document, profile: passingProfile() });
  await sixGoodFrames(f); f.video.emit(6, { width: 320 });
  const report = await handle.result;
  assert.equal(report.completion, 'dimensions_changed'); assert.equal(report.readiness, 'UNKNOWN');
  assert.equal(report.sourceDimensions, null); clean(f);
});
test('portrait sampling preserves aspect within the bounded canvas', async () => {
  const f = fixture(); f.video.videoWidth = 120; f.video.videoHeight = 160;
  const handle = observeBorrowedStream(f.stream, { document: f.document, durationMs: 250 });
  await Promise.resolve(); for (let i = 0; i < 6; i++) f.video.emit(i, { width: 120, height: 160 });
  const report = await handle.result;
  assert.equal(report.lastSample.width, 36); assert.equal(report.lastSample.height, 48);
  assert.deepEqual(report.sourceDimensions, { width: 120, height: 160 }); clean(f);
});
test('maximum observation count closes callbacks with no caller mutation', async () => {
  const f = fixture(), handle = observeBorrowedStream(f.stream, { document: f.document });
  await Promise.resolve(); for (let i = 0; i < 120; i++) f.video.emit(i);
  const report = await handle.result;
  assert.equal(report.sampleCount, 120); assert.equal(report.completion, 'complete'); clean(f);
});

test('adapter metadata bounds: invalid numeric ranges cannot pass an image-only profile', async () => {
  const cases = [
    i => i === 5 ? { presentationTime: 1e157 } : {},
    i => i === 0 ? { presentationTime: -1 } : {},
    () => ({ width: Number.MAX_SAFE_INTEGER + 1 }),
    () => ({ height: Number.MAX_SAFE_INTEGER + 1 })
  ];
  for (const override of cases) {
    const f = fixture(), handle = observeBorrowedStream(f.stream, {
      document: f.document, durationMs: 250, profile: { version: 1, rules: { meanLuma: { required: true, min: 100, max: 150 } } }
    });
    await Promise.resolve(); for (let i = 0; i < 6; i++) f.video.emit(i, override(i));
    const report = await handle.result;
    assert.equal(report.completion, 'invalid_metadata'); assert.equal(report.readiness, 'UNKNOWN');
    assert.equal(report.lastSample, null); assert.ok(Object.values(report.measurements).every(value => value === null)); clean(f);
  }
});
