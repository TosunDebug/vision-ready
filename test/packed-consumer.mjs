import { writeFile } from 'node:fs/promises';
import { observeBorrowedStream, evaluateProfile, InvalidProfileError, summarizePixels, summarizeTiming, METRIC_NAMES } from '@tosundebug/vision-ready';
const result = { kind: 'clean_offline_packed_public_api', at: new Date().toISOString(), checks: [], lifecycle: [] };
const check = (name, pass) => result.checks.push({ name, pass: !!pass });
class Target extends EventTarget {
  owned = new Map();
  addEventListener(name, fn, options) { super.addEventListener(name, fn, options); if (!this.owned.has(name)) this.owned.set(name, new Set()); this.owned.get(name).add(fn); }
  removeEventListener(name, fn, options) { super.removeEventListener(name, fn, options); this.owned.get(name)?.delete(fn); }
  count() { return [...this.owned.values()].reduce((sum, set) => sum + set.size, 0); }
}
function source() {
  const mutations = { stop: 0, constraints: 0, enabled: 0, settingsReads: 0 };
  let enabled = true;
  const track = new Target();
  Object.assign(track, { id: 'PACKED_CANARY_TRACK', readyState: 'live', muted: false,
    stop() { mutations.stop++; this.readyState = 'ended'; },
    applyConstraints() { mutations.constraints++; },
    getSettings() { mutations.settingsReads++; return { deviceId: 'PACKED_CANARY_DEVICE' }; }
  });
  Object.defineProperty(track, 'enabled', { get: () => enabled, set(value) { mutations.enabled++; enabled = value; } });
  let selected = [track], pending = new Map(), counter = 0;
  const video = { srcObject: null, videoWidth: 320, videoHeight: 240, pauseCalls: 0,
    play() { return Promise.resolve(); }, pause() { this.pauseCalls++; },
    requestVideoFrameCallback(fn) { const id = ++counter; pending.set(id, fn); return id; },
    cancelVideoFrameCallback(id) { pending.delete(id); }
  };
  const document = new Target(); document.visibilityState = 'visible';
  const canvas = { getContext() { return { drawImage() {}, getImageData(_x, _y, width, height) {
    const data = new Uint8ClampedArray(width * height * 4);
    for (let i = 0; i < data.length; i += 4) data.set([128, 128, 128, 255], i);
    return { data };
  } }; } };
  document.createElement = name => name === 'video' ? video : canvas;
  const stream = new Target();
  stream.getVideoTracks = () => [...selected];
  return { track, video, document, mutations, stream,
    removeSource() { selected = []; }, disable() { enabled = false; },
    frame(index) { const entry = pending.entries().next().value; if (!entry) return;
      const [id, fn] = entry; pending.delete(id);
      fn(index * 50, { presentationTime: index * 50, presentedFrames: index + 1, width: 320, height: 240 });
    },
    clean() { return video.srcObject === null && pending.size === 0 && document.count() === 0 && track.count() === 0 && stream.count() === 0 &&
      video.pauseCalls === 1 && Object.values(mutations).every(count => count === 0); }
  };
}
const profile = { version: 1, rules: { meanLuma: { required: true, min: 100, max: 150 },
  presentationCadenceHz: { required: true, min: 19, max: 21 } } };
try {
  check('SSR import has no document dependency', typeof globalThis.document === 'undefined' && typeof observeBorrowedStream === 'function');
  check('public metric catalogue is present', METRIC_NAMES.length === 9);
  const pixels = new Uint8ClampedArray(3 * 3 * 4);
  for (let i = 3; i < pixels.length; i += 4) pixels[i] = 255;
  const image = summarizePixels(pixels, 3, 3);
  check('pure pixel import computes exact black and records thresholds', image.meanLuma === 0 && image.darkFraction === 1 && image.thresholds.dark === 20);
  const frames = times => times.map((presentationTime, i) => ({ presentationTime, presentedFrames: i + 1, width: 640, height: 480 }));
  const stable = summarizeTiming(frames([0, 100, 200, 300, 400, 500]));
  check('healthy timing remains exact', stable.status === 'OK' && stable.presentationCadenceHz === 10 && stable.intervalStdDevMs === 0);
  for (const times of [[0, 60, 120, 180, 240, 1e157], [-1e308, -6e307, -2e307, 2e307, 6e307, 1e308]]) {
    const report = summarizeTiming(frames(times));
    check('extreme timing yields controlled unknown ' + result.checks.length, report.status === 'UNKNOWN' && report.presentationCadenceHz === null && report.intervalStdDevMs === null);
  }
  check('pure timing record bound survives packing', summarizeTiming(frames(Array.from({ length: 121 }, (_, i) => i * 50))).reason === 'TOO_MANY_SAMPLES');
  const absent = evaluateProfile({ meanLuma: 120 });
  const empty = evaluateProfile({ meanLuma: 120 }, { version: 1, rules: {} });
  const optional = evaluateProfile({ meanLuma: 120 }, { version: 1, rules: { meanLuma: { required: false, min: 100 } } });
  result.policyBoundary = { absent, empty, optional };
  check('absent profile differs from evaluated empty policy', absent.status === 'UNKNOWN' && !absent.profileEvaluated &&
    empty.status === 'UNKNOWN' && empty.profileEvaluated && empty.reason === 'NO_REQUIRED_RULES');
  check('only optional profile cannot become overall OK', optional.status === 'UNKNOWN' && optional.requiredCount === 0);
  for (const bad of [{}, { version: 1, rules: { meanLuma: { required: true } } },
    { version: 1, rules: { meanLuma: { required: true, min: NaN } } },
    { version: 1, rules: { meanLuma: { required: true, max: Infinity } } }]) {
    let code; try { evaluateProfile({ meanLuma: 120 }, bad); } catch (error) { if (error instanceof InvalidProfileError) code = error.code; }
    check('invalid profile is a fixed typed error ' + result.checks.length, code === 'INVALID_PROFILE');
  }
  result.optionalFailure = evaluateProfile({ meanLuma: 120, relativeDetail: 0 }, { version: 1, rules: {
    meanLuma: { required: true, min: 100 }, relativeDetail: { required: false, min: 100 }
  } });
  check('optional failure stays visible with required overall OK', result.optionalFailure.status === 'OK' &&
    result.optionalFailure.scope === 'required_rules_only' && result.optionalFailure.metrics.some(metric => metric.status === 'FAIL' && !metric.required));
  check('required unknown cannot pass', evaluateProfile({ meanLuma: 120, presentationCadenceHz: null }, profile).status === 'UNKNOWN');
  check('known required failure takes priority over unknown', evaluateProfile({ meanLuma: 20, presentationCadenceHz: null }, profile).status === 'FAIL');
  check('warning band remains distinct', evaluateProfile({ meanLuma: 120 }, { version: 1, rules: { meanLuma: { required: true, min: 100, warnMin: 130 } } }).status === 'WARN');
  const good = source(), handle = observeBorrowedStream(good.stream, { document: good.document, durationMs: 250, profile });
  await Promise.resolve(); for (let i = 0; i < 6; i++) good.frame(i);
  const goodReport = await handle.result; handle.dispose(); handle.dispose();
  result.completed = goodReport;
  check('packed adapter evaluates real public policy contract', goodReport.readiness === 'OK' && goodReport.profileEvaluated && goodReport.sampleCount === 6);
  check('packed adapter returns source and sample dimensions separately', goodReport.sourceDimensions.width === 320 && goodReport.lastSample.width === 64);
  check('packed completion is idempotent and leaves caller track live', good.clean() && good.track.readyState === 'live');
  check('packed report contains no fixture IDs', !JSON.stringify(goodReport).includes('PACKED_CANARY'));
  for (const terminal of ['aborted', 'disposed', 'source_changed', 'hidden_page', 'track_ended', 'muted', 'disabled']) {
    const f = source(), abort = new AbortController();
    const observer = observeBorrowedStream(f.stream, { document: f.document, profile, signal: abort.signal });
    await Promise.resolve(); for (let i = 0; i < 6; i++) f.frame(i);
    if (terminal === 'aborted') abort.abort();
    else if (terminal === 'disposed') observer.dispose();
    else if (terminal === 'source_changed') { f.removeSource(); f.frame(6); }
    else if (terminal === 'hidden_page') { f.document.visibilityState = 'hidden'; f.document.dispatchEvent(new Event('visibilitychange')); }
    else if (terminal === 'track_ended') { f.track.readyState = 'ended'; f.track.dispatchEvent(new Event('ended')); }
    else { if (terminal === 'muted') f.track.muted = true; else f.disable(); f.frame(6); }
    const report = await observer.result; observer.dispose();
    result.lifecycle.push({ requestedTerminal: terminal, completion: report.completion, readiness: report.readiness,
      samplesBeforeInvalidation: report.sampleCount, evaluation: report.evaluation, mutations: f.mutations });
    check('packed terminal ' + terminal + ' invalidates earlier good samples and cleans owned resources',
      report.readiness === 'UNKNOWN' && Object.values(report.measurements).every(value => value === null) &&
      report.evaluation.metrics.every(metric => metric.status === 'UNKNOWN') && f.clean());
  }
} catch (error) {
  result.unexpectedError = { name: error.name, message: error.message };
}
result.status = !result.unexpectedError && result.checks.length === 28 && result.checks.every(check => check.pass) ? 'PASS' : 'FAIL';
await writeFile(process.argv[2], JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
console.log(JSON.stringify({ status: result.status, checks: result.checks.length, passed: result.checks.filter(check => check.pass).length }));
if (result.status !== 'PASS') process.exitCode = 1;
