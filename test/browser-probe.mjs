import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import { createRequire } from 'node:module';
import path from 'node:path';

const require = createRequire(import.meta.url);
const modulePath = process.argv[2] ?? path.dirname(require.resolve('playwright/package.json'));
const outputPath = process.argv[3] ?? path.resolve('results/browser.json');
await mkdir(path.dirname(outputPath), { recursive: true });
const { chromium } = require(modulePath);
const started = performance.now();
const result = { schema: 1, kind: 'alpha_synthetic_browser_integration', startedAt: new Date().toISOString(),
  node: process.version, playwright: require(path.join(modulePath, 'package.json')).version,
  physicalCameraTested: false, permissionGrantCalls: 0, signedInContext: false,
  checks: [], externalPageRequests: [], pageErrors: [], cleanup: {} };
function check(name, actual, expected = true) {
  result.checks.push({ name, actual, expected, pass: actual === expected });
}
const files = new Map([
  ['/', ['text/html', Buffer.from('<!doctype html><html><head><title>Synthetic stream feasibility</title></head><body><p>Canvas stream only.</p></body></html>')]],
  ['/browser.js', ['text/javascript', await readFile(new URL('../dist/browser.js', import.meta.url))]],
  ['/index.js', ['text/javascript', await readFile(new URL('../dist/index.js', import.meta.url))]],
  ['/profile.js', ['text/javascript', await readFile(new URL('../dist/profile.js', import.meta.url))]],
  ['/core.js', ['text/javascript', await readFile(new URL('../dist/core.js', import.meta.url))]]
]);
const server = createServer((request, response) => {
  const item = files.get(new URL(request.url, 'http://127.0.0.1').pathname);
  if (!item) { response.writeHead(404); response.end(); return; }
  response.writeHead(200, { 'content-type': item[0], 'cache-control': 'no-store' }); response.end(item[1]);
});
let browser, context, outerDeadline;
try {
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  const origin = 'http://127.0.0.1:' + server.address().port;
  result.origin = origin;
  browser = await chromium.launch({ headless: true });
  result.browserVersion = browser.version();
  context = await browser.newContext();
  const page = await context.newPage();
  page.on('pageerror', error => result.pageErrors.push(error.message));
  await page.route('**/*', route => {
    const url = route.request().url();
    if (new URL(url).origin !== origin) {
      result.externalPageRequests.push(url);
      return route.abort();
    }
    return route.continue();
  });
  await page.addInitScript(() => {
    globalThis.syntheticMediaGuards = { getUserMediaCalls: 0 };
    Object.defineProperty(navigator.mediaDevices, 'getUserMedia', { configurable: true,
      value() { globalThis.syntheticMediaGuards.getUserMediaCalls++; throw new Error('PHYSICAL_CAMERA_FORBIDDEN_IN_SYNTHETIC_PROBE'); }
    });
  });
  await page.goto(origin + '/', { waitUntil: 'load' });
  result.observation = await Promise.race([
    page.evaluate(async () => {
      const { observeBorrowedStream, evaluateProfile } = await import('/index.js');
      const canvas = document.createElement('canvas');
      canvas.width = 160; canvas.height = 120; document.body.append(canvas);
      const painter = canvas.getContext('2d');
      let phase = 0;
      function paint() {
        painter.fillStyle = phase++ % 2 ? '#d0d0d0' : '#606060'; painter.fillRect(0, 0, 160, 120);
        painter.fillStyle = '#202020';
        for (let x = 0; x < 160; x += 20) painter.fillRect(x, (phase % 3) * 15, 10, 80);
      }
      paint();
      const interval = setInterval(paint, 35), stream = canvas.captureStream(20), track = stream.getVideoTracks()[0];
      const callerStop = track.stop.bind(track);
      let adapterStops = 0, constraints = 0, enabledWrites = 0;
      track.stop = () => { adapterStops++; callerStop(); };
      track.applyConstraints = () => { constraints++; return Promise.reject(new Error('BORROWED_CONSTRAINT_MUTATION')); };
      const enabledDescriptor = Object.getOwnPropertyDescriptor(MediaStreamTrack.prototype, 'enabled');
      Object.defineProperty(track, 'enabled', {
        get() { return enabledDescriptor.get.call(track); },
        set(value) { enabledWrites++; enabledDescriptor.set.call(track, value); }
      });
      const createdVideos = [], callbackCosts = [], callbackMetadata = [];
      const originalCreate = document.createElement.bind(document);
      document.createElement = (tag, options) => {
        const element = originalCreate(tag, options);
        if (tag === 'video') {
          createdVideos.push(element);
          if (typeof element.requestVideoFrameCallback === 'function') {
            const originalRequest = element.requestVideoFrameCallback.bind(element);
            element.requestVideoFrameCallback = callback => originalRequest((now, metadata) => {
              const before = performance.now();
              callback(now, metadata);
              callbackCosts.push(performance.now() - before);
              callbackMetadata.push({ presentationTime: metadata.presentationTime, presentedFrames: metadata.presentedFrames, width: metadata.width, height: metadata.height });
            });
          }
        }
        return element;
      };
      const out = { canvasSize: [160, 120], requestedCaptureCadence: 20, reports: [], trackStatesAfterObservations: [] };
      let normal, cancelled, abortTimer;
      try {
        const profile = { version: 1, rules: {
          meanLuma: { required: true, min: 40, max: 220 },
          frameWidth: { required: true, min: 160 },
          frameHeight: { required: true, min: 120 },
          presentationCadenceHz: { required: false, min: 50 }
        } };
        normal = observeBorrowedStream(stream, { durationMs: 5000, profile });
        out.reports.push(await normal.result); out.trackStatesAfterObservations.push(track.readyState);
        const abort = new AbortController();
        cancelled = observeBorrowedStream(stream, { durationMs: 2000, signal: abort.signal, profile });
        abortTimer = setTimeout(() => abort.abort(), 750);
        out.reports.push(await cancelled.result); out.trackStatesAfterObservations.push(track.readyState);
        const delayed = observeBorrowedStream(stream, { durationMs: 2000, profile });
        stream.removeTrack(track);
        stream.addTrack(track);
        stream.dispatchEvent(new MediaStreamTrackEvent('removetrack', { track }));
        out.delayedVideoEvent = await delayed.result;
        out.trackStatesAfterObservations.push(track.readyState);
        out.policyOutcomes = {
          absent: evaluateProfile({ meanLuma: 128 }).status,
          empty: evaluateProfile({ meanLuma: 128 }, { version: 1, rules: {} }).status,
          optional: evaluateProfile({ meanLuma: 128 }, { version: 1, rules: { meanLuma: { required: false, min: 1 } } }).status
        };
        try { evaluateProfile({}, { version: 1, rules: { meanLuma: { required: true, min: NaN } } }); }
        catch (error) { out.policyOutcomes.invalid = error.code; }
        const reportText = JSON.stringify(out.reports);
        out.identifiersAbsent = !reportText.includes(track.id) && !reportText.includes(stream.id);
        function hasRawFields(value) {
          if (!value || typeof value !== 'object') return false;
          return Object.keys(value).some(key => ['data', 'pixels', 'rgba', 'deviceId', 'groupId', 'label'].includes(key) || hasRawFields(value[key]));
        }
        out.rawFieldsAbsent = !hasRawFields(out.reports);
        out.adapterStops = adapterStops; out.applyConstraintsCalls = constraints; out.enabledWrites = enabledWrites;
        out.videoDetached = createdVideos.every(video => video.srcObject === null && video.paused);
        out.getUserMediaCalls = globalThis.syntheticMediaGuards.getUserMediaCalls;
        out.callbackCount = callbackMetadata.length;
        out.callbackMetadata = callbackMetadata;
        const sorted = [...callbackCosts].sort((a, b) => a - b);
        out.callbackCostMs = { count: sorted.length, maximum: sorted.at(-1) ?? null,
          median: sorted.length ? sorted[Math.floor(sorted.length / 2)] : null,
          p95: sorted.length ? sorted[Math.min(sorted.length - 1, Math.ceil(sorted.length * .95) - 1)] : null };
      } finally {
        clearInterval(interval); clearTimeout(abortTimer);
        normal?.dispose(); cancelled?.dispose();
        document.createElement = originalCreate;
        callerStop(); canvas.remove();
        out.callerCleanup = { timerCleared: true, trackState: track.readyState, canvasRemoved: !canvas.isConnected };
      }
      return out;
    }),
    new Promise((_, reject) => { outerDeadline = setTimeout(() => reject(new Error('SYNTHETIC_PROBE_TIMEOUT')), 20000); })
  ]);
  clearTimeout(outerDeadline);
  const o = result.observation, normal = o.reports[0], aborted = o.reports[1];
  check('normal observation completed', normal.completion, 'complete');
  check('normal real callback count at least six', normal.sampleCount >= 6);
  check('normal bounded image statistics present', !!normal.lastSample && normal.lastSample.width <= 64 && normal.lastSample.height <= 48);
  check('actual callback metadata describes synthetic source size', o.callbackMetadata.length > 0 && o.callbackMetadata.every(f => f.width === 160 && f.height === 120));
  check('normal configured required rules pass', normal.readiness === 'OK' && normal.profileEvaluated === true);
  check('abort completion', aborted.completion, 'aborted');
  check('abort stays UNKNOWN', aborted.timing.status, 'UNKNOWN');
  check('synthetic delayed video event invalidates restored source', o.delayedVideoEvent.completion === 'source_changed' && o.delayedVideoEvent.readiness === 'UNKNOWN');
  check('caller track live after both observations', o.trackStatesAfterObservations.every(state => state === 'live'));
  check('adapter stop calls', o.adapterStops, 0);
  check('adapter applyConstraints calls', o.applyConstraintsCalls, 0);
  check('adapter enabled writes', o.enabledWrites, 0);
  check('owned videos detached and paused', o.videoDetached);
  check('getUserMedia calls', o.getUserMediaCalls, 0);
  check('report excludes track/stream identifiers', o.identifiersAbsent);
  check('report excludes raw media and device fields', o.rawFieldsAbsent);
  check('caller synthetic resource cleanup', o.callerCleanup.timerCleared && o.callerCleanup.trackState === 'ended' && o.callerCleanup.canvasRemoved);
  check('external page requests', result.externalPageRequests.length, 0);
  check('page errors', result.pageErrors.length, 0);
  check('abort invalidates profile despite collected samples', aborted.readiness === 'UNKNOWN' && aborted.evaluation.metrics.every(metric => metric.status === 'UNKNOWN'));
  check('absent/empty/optional-only policies remain unknown', o.policyOutcomes.absent === 'UNKNOWN' && o.policyOutcomes.empty === 'UNKNOWN' && o.policyOutcomes.optional === 'UNKNOWN');
  check('invalid policy throws fixed code', o.policyOutcomes.invalid, 'INVALID_PROFILE');
  check('optional cadence result remains visible', normal.evaluation.metrics.some(metric => metric.metric === 'presentationCadenceHz' && metric.required === false));
  check('source and sample dimensions are separate', normal.sourceDimensions.width === 160 && normal.sourceDimensions.height === 120 && normal.lastSample.width === 64 && normal.lastSample.height === 48);
} catch (error) {
  result.unexpectedError = { name: error.name, message: error.message };
} finally {
  clearTimeout(outerDeadline);
  if (context) { await context.close(); result.cleanup.contextClosed = true; }
  if (browser) { await browser.close(); result.cleanup.browserClosed = true; }
  await new Promise(resolve => server.close(resolve)); result.cleanup.serverClosed = true;
  result.elapsedMs = performance.now() - started;
  result.status = !result.unexpectedError && result.checks.length === 24 && result.checks.every(check => check.pass) ? 'PASS' : 'FAIL';
  await writeFile(outputPath, JSON.stringify(result, null, 2) + '\n', { flag: 'wx' });
  console.log(JSON.stringify({ status: result.status, browser: result.browserVersion, checks: result.checks.length,
    passed: result.checks.filter(check => check.pass).length, samples: result.observation?.reports.map(report => report.sampleCount) }));
  if (result.status !== 'PASS') process.exitCode = 1;
}
