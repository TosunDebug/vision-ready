import test from 'node:test';
import assert from 'node:assert/strict';
import { summarizePixels, summarizeTiming, rangeStatus, aggregateRequired } from '../dist/core.js';

function rgba(width, height, pixel) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const value = pixel(x, y), i = (y * width + x) * 4;
    data.set([value, value, value, 255], i);
  }
  return data;
}
const stats = pixel => summarizePixels(rgba(16, 12, pixel), 16, 12);
const frames = (count = 21) => Array.from({ length: count }, (_, i) => ({
  presentationTime: i * 50, presentedFrames: i + 1, width: 160, height: 120
}));
test('SSR imports need no browser globals', async () => {
  assert.equal(typeof globalThis.document, 'undefined');
  assert.equal(typeof (await import('../dist/browser.js')).observeBorrowedStream, 'function');
});
test('black and white extrema have independently known ratios', () => {
  const black = stats(() => 0), white = stats(() => 255);
  assert.equal(black.meanLuma, 0); assert.equal(black.darkFraction, 1); assert.equal(black.clippedFraction, 0);
  assert.ok(Math.abs(white.meanLuma - 255) < 1e-9); assert.equal(white.clippedFraction, 1);
  assert.equal(black.relativeDetail, 0); assert.equal(white.relativeDetail, 0);
});
test('flat midgray is not labeled optically blurry', () => {
  const flat = stats(() => 128);
  assert.ok(Math.abs(flat.meanLuma - 128) < 1e-9);
  assert.equal(flat.relativeDetail, 0); assert.equal(flat.darkFraction, 0);
  assert.equal(Object.hasOwn(flat, 'blurry'), false);
});
test('same-scale softened pattern has lower relative detail', () => {
  const pattern = (x, y) => ((Math.floor(x / 2) + Math.floor(y / 2)) % 2) * 255;
  const original = stats(pattern);
  const softened = stats((x, y) => {
    let total = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) total += pattern(Math.max(0, Math.min(15, x + dx)), Math.max(0, Math.min(11, y + dy)));
    return total / 9;
  });
  assert.ok(original.relativeDetail > softened.relativeDetail);
  assert.ok(original.lumaStdDev > softened.lumaStdDev);
});
test('transparent, invalid size and reversed thresholds are rejected', () => {
  assert.throws(() => summarizePixels(new Uint8ClampedArray(16), 2, 2), /INVALID_PIXEL/);
  const data = rgba(16, 12, () => 20); data[3] = 0;
  assert.throws(() => summarizePixels(data, 16, 12), /TRANSPARENT/);
  assert.throws(() => summarizePixels(rgba(16, 12, () => 20), 16, 12, { dark: 240, clipped: 20 }), /INVALID_PIXEL/);
});
test('stable presentation timeline gives exactly20 observations per second', () => {
  const result = summarizeTiming(frames());
  assert.equal(result.status, 'OK'); assert.equal(result.presentationCadenceHz, 20); assert.equal(result.intervalStdDevMs, 0);
  assert.equal(Object.hasOwn(result, 'sensorFps'), false);
});
test('unequal intervals expose nonzero timing variation', () => {
  const timeline = frames();
  timeline[8].presentationTime += 15;
  const result = summarizeTiming(timeline);
  assert.equal(result.status, 'OK'); assert.ok(result.intervalStdDevMs > 0);
});
test('missing API and hidden page cannot produce observed FPS', () => {
  for (const options of [{ available: false }, { visible: false }]) {
    const result = summarizeTiming(frames(), options);
    assert.equal(result.status, 'UNKNOWN'); assert.equal(result.presentationCadenceHz, null);
  }
});
test('insufficient, regressed, gapped and changed-size observations stay unknown', () => {
  const short = frames(3), brief = frames(6).map(f => ({ ...f, presentationTime: f.presentationTime / 10 }));
  const backwards = frames(); backwards[6].presentationTime = 0;
  const repeated = frames(); repeated[6].presentedFrames = repeated[5].presentedFrames;
  const gaps = frames().map((f, i) => ({ ...f, presentedFrames: i * 2 + 1 }));
  const changed = frames(); changed[6].width = 320;
  for (const timeline of [[], short, brief, backwards, repeated, gaps, changed]) {
    const result = summarizeTiming(timeline);
    assert.equal(result.status, 'UNKNOWN'); assert.equal(result.presentationCadenceHz, null);
  }
  assert.equal(summarizeTiming(gaps).missedCallbackCount, 20);
});
test('unknown mandatory measurements and absent profiles never aggregate to OK', () => {
  assert.equal(rangeStatus(null, 0, 1), 'UNKNOWN');
  assert.equal(rangeStatus(2, 0, 1), 'FAIL');
  assert.equal(rangeStatus(0.5, 0, 1), 'OK');
  assert.throws(() => rangeStatus(1, NaN, 2), /INVALID_BOUNDS/);
  assert.throws(() => rangeStatus(1, 0, Infinity), /INVALID_BOUNDS/);
  assert.throws(() => aggregateRequired([{ required: true, status: 'invented' }]), /INVALID_METRIC_POLICY/);
  assert.equal(aggregateRequired([]), 'UNKNOWN');
  assert.equal(aggregateRequired([{ required: true, status: 'OK' }, { required: true, status: 'UNKNOWN' }]), 'UNKNOWN');
  assert.equal(aggregateRequired([{ required: true, status: 'FAIL' }, { required: true, status: 'UNKNOWN' }]), 'FAIL');
  assert.equal(aggregateRequired([{ required: true, status: 'WARN' }]), 'WARN');
});

test('image thresholds remain explicit snapshots and unsupported pixel containers reject', () => {
  const thresholds = { dark: 50, clipped: 200 };
  const sample = summarizePixels(rgba(16, 12, () => 40), 16, 12, thresholds);
  thresholds.dark = 1;
  assert.deepEqual(sample.thresholds, { dark: 50, clipped: 200 }); assert.equal(sample.darkFraction, 1);
  assert.throws(() => summarizePixels(new Float64Array(16 * 12 * 4), 16, 12), /INVALID_PIXEL_SAMPLE/);
});

const timingFixture = times => times.map((presentationTime, i) => ({
  presentationTime, presentedFrames: i + 1, width: 640, height: 480
}));
test('timing arithmetic: extreme finite timestamps cannot emit Infinity as OK', () => {
  const result = summarizeTiming(timingFixture([0, 60, 120, 180, 240, 1e157]));
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.presentationCadenceHz, null); assert.equal(result.intervalStdDevMs, null);
});
test('timing arithmetic: overflowing span is unknown and healthy 10Hz remains exact', () => {
  const control = summarizeTiming(timingFixture([0, 100, 200, 300, 400, 500]));
  assert.equal(control.status, 'OK'); assert.equal(control.presentationCadenceHz, 10); assert.equal(control.intervalStdDevMs, 0);
  const result = summarizeTiming(timingFixture([-1e308, -6e307, -2e307, 2e307, 6e307, 1e308]));
  assert.equal(result.status, 'UNKNOWN');
  assert.equal(result.presentationCadenceHz, null); assert.equal(result.intervalStdDevMs, null);
});
test('timing arithmetic: pure input limit accepts120 and rejects121 observations', () => {
  assert.equal(summarizeTiming(frames(120)).status, 'OK');
  const result = summarizeTiming(frames(121));
  assert.equal(result.status, 'UNKNOWN'); assert.equal(result.reason, 'TOO_MANY_SAMPLES');
});
