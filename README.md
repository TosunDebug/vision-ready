# VisionReady

[![CI](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml/badge.svg)](https://github.com/TosunDebug/vision-ready/actions/workflows/ci.yml) [![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE) [![npm alpha](https://img.shields.io/npm/v/%40tosundebug%2Fvision-ready/alpha?label=npm%20alpha)](https://www.npmjs.com/package/@tosundebug/vision-ready)

Know whether a video stream meets your minimum brightness, size and frame cadence before your application relies on it. [Install the package](#install), then save this synthetic example as `dark.mjs`.

```js
// dark.mjs: a nearly black stream at 30 Hz
import { evaluateProfile } from '@tosundebug/vision-ready';

const result = evaluateProfile(
  { meanLuma: 12, presentationCadenceHz: 30 },
  { version: 1, rules: {
    meanLuma: { required: true, min: 50 },
    presentationCadenceHz: { required: true, min: 10 }
  } }
);
console.log('overall', result.status);
for (const m of result.metrics) console.log(m.metric, m.value, m.status, m.reason);
```

```text
$ node dark.mjs
overall FAIL
meanLuma 12 FAIL OUT_OF_RANGE
presentationCadenceHz 30 OK IN_RANGE
```

**0.1.0-alpha.4 — caller-owned stream measurements and explicit profile evaluation.**

VisionReady samples an existing video stream locally, reports what it observed, and evaluates the required rules you supply. It has a pure TypeScript/ESM core, an SSR-safe entry point and no production dependencies.

This alpha's browser evidence is **synthetic Chromium only**. Physical cameras, camera permissions, mobile devices, Firefox and WebKit have not been validated. An OK result means the configured required rules passed; it does not establish camera readiness or calibrated image quality.

[API reference](docs/API.md) · [Validation boundary](docs/VALIDATION.md) · [Contributing](https://github.com/TosunDebug/vision-ready/blob/main/CONTRIBUTING.md) · [Security](https://github.com/TosunDebug/vision-ready/security/policy) · [Türkçe](README.tr.md)

## Install

In your project, run the following with Node.js 22 or later.

```sh
npm install @tosundebug/vision-ready@alpha
```

Alpha releases are published under the [`alpha` tag](https://www.npmjs.com/package/@tosundebug/vision-ready?activeTab=versions). The [GitHub releases page](https://github.com/TosunDebug/vision-ready/releases) also lists release archives.

## Try the synthetic lab

With Node 22 or later and Git:

~~~sh
git clone --depth 1 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm test
npm run demo
~~~

Open the loopback URL printed by the demo server. It defaults to port 4174. The demo generates a canvas stream; it never opens a camera or requests media permission. Choose a synthetic scene, edit visible thresholds, observe the result, or cancel. The demo owns and eventually stops its generated stream. The library only borrows it.

To build a specific release locally, clone its tag and install the archive in a sibling project.

```sh
git clone --depth 1 --branch v0.1.0-alpha.4 https://github.com/TosunDebug/vision-ready.git
cd vision-ready
npm ci --ignore-scripts
npm pack
cd ../your-project
npm install ../vision-ready/tosundebug-vision-ready-0.1.0-alpha.4.tgz
```

Do not use `npm install github:TosunDebug/vision-ready`: it exits successfully but installs no built `dist/`.

## Borrow a stream you already own

The following thresholds are configuration examples, not calibrated presets. Your application is responsible for acquiring and retaining its own stream.

~~~ts
import { observeBorrowedStream, type ReadinessProfile } from '@tosundebug/vision-ready';

const profile: ReadinessProfile = {
  version: 1,
  rules: {
    meanLuma: { required: true, min: 50, max: 220, warnMin: 70, warnMax: 200 },
    darkFraction: { required: true, max: 0.4 },
    presentationCadenceHz: { required: true, min: 10, warnMin: 15 },
    frameWidth: { required: true, min: 640 },
    relativeDetail: { required: false, min: 100 }
  }
};

const controller = new AbortController();
const observation = observeBorrowedStream(existingStream, {
  profile,
  durationMs: 5000,
  signal: controller.signal
});

const report = await observation.result;
// Render report locally. report.evaluation.metrics includes optional-rule results.
observation.dispose(); // Idempotent. Does not stop existingStream's tracks.
~~~

The adapter creates its own muted video and small canvas. It never calls getUserMedia, enumerates devices, reads device IDs, changes track constraints, writes track.enabled, changes stream membership, or stops caller tracks. The application decides when its stream should stop.

Calling dispose or abort resolves a structured UNKNOWN report. A hidden page, changed source, unavailable/ended track, playback failure, invalid frame metadata or pixel-read failure also cannot turn earlier good samples into a passing profile. All evaluated measurement values become unknown on those terminal paths.

## Explicit profiles

A profile is a version-1 object with a rules map. Every rule names a supported metric, includes an explicit boolean required flag, and supplies at least one finite min or max. Optional warnMin/warnMax define an inner preferred band. Hard and warning boundaries are inclusive.

~~~ts
import { evaluateProfile } from '@tosundebug/vision-ready';

const result = evaluateProfile(
  { meanLuma: 120, presentationCadenceHz: null },
  {
    version: 1,
    rules: {
      meanLuma: { required: true, min: 50 },
      presentationCadenceHz: { required: true, min: 10 }
    }
  }
);
// result.status === 'UNKNOWN': a mandatory observation is missing.
~~~

| Situation | Overall result |
|---|---|
| Profile omitted or null | UNKNOWN; profileEvaluated is false |
| Valid empty rules or all rules optional | UNKNOWN; no required rules exist |
| A known required metric fails | FAIL, even if another required metric is unknown |
| No required failure, but a required metric is unknown | UNKNOWN |
| All required metrics known, at least one in a warning band | WARN |
| Every required rule passes | OK |

Optional-rule results remain in the report, including FAIL or UNKNOWN. They do not decide the overall result. The report states scope: required_rules_only.

An empty object is not a valid profile. Unknown fields or metric names, missing bounds/required flags, reversed bounds, out-of-domain thresholds, NaN and Infinity throw InvalidProfileError with code INVALID_PROFILE. Invalid policy is not silently replaced by a permissive default. The browser adapter validates and snapshots its profile before attaching the stream.

## What the numbers mean

| Field | Interpretation |
|---|---|
| meanLuma / lumaStdDev | Encoded-RGB weighted intensity and its pixel spread in the last small image |
| darkFraction / clippedFraction | Fractions at or below 20 / at or above 235 on the encoded 0–255 scale in the adapter |
| relativeDetail | Discrete-Laplacian variance in that sample; scene- and scale-dependent |
| frameWidth / frameHeight | Stable dimensions from delivered frame metadata |
| presentationCadenceHz | Consecutive observed presentation intervals per second |
| intervalStdDevMs | Population standard deviation of those presentation intervals, in milliseconds |

The lastSample field holds scalar image statistics and the pixel thresholds used. Its width/height describe the small sampled canvas, not the source frame. sourceDimensions records the observed source-frame dimensions separately.

Image statistics describe the **last** valid bounded sample, not a window average. Encoded-RGB luma is not a calibrated physical-light measurement. Low relativeDetail can describe a flat scene; it does not prove optical blur.

Timing accepts at most 120 records and requires at least six consecutive observations spanning 250 ms. Out-of-range timestamps or nonfinite derived arithmetic remain UNKNOWN. Missing callbacks, invalid/non-monotonic metadata, a hidden page or insufficient samples yield UNKNOWN timing. Callback-count gaps do not identify sensor frame drops. Browser frame presentation is not a sensor-FPS measurement. See the [rVFC draft](https://wicg.github.io/video-rvfc/) and [browser-vendor explanation](https://web.dev/articles/requestvideoframecallback-rvfc).

## Bounds and lifecycle

The default observation deadline is 5000 ms; accepted durations are 250–10000 ms. It includes playback startup. Completion also occurs at 120 observations. A busy event loop may delay the timer, so this is not a hard real-time bound. A short cold-start window can yield zero samples and UNKNOWN.

Images retain aspect ratio inside a 64 × 48 canvas and must remain at least 3 × 3. Very narrow inputs that cannot meet those bounds remain unknown. The adapter retains at most 120 numeric timing records and one scalar image summary. It returns no raw pixel buffer, audio, frame, stream, device label or identifier.

Source membership is checked at delivered-frame and deadline boundaries. A delivered addtrack or removetrack event for any video track also yields source_changed, even if membership has already been restored. Audio-only events leave an unchanged video source alone. A change that emits no event and disappears between checks may still go undetected.

The [Media Capture specification](https://www.w3.org/TR/2026/CRD-mediacapture-streams-20261210/) distinguishes track state and explicit stop behavior. The adapter checks state at the deadline as well as listening for ended; it does not rely on an ended event after the caller explicitly stops a track.

## Verification and support

The source includes deterministic pixel/timing/profile tests, lifecycle ownership tests, a fresh-context canvas-stream integration probe, a responsive synthetic-demo probe and clean-package consumer checks. [Validation details](docs/VALIDATION.md) separate actual runs from untested environments.

After npm ci, reuse a matching installed Playwright browser cache or install Chromium for development:

~~~sh
npx --no-install playwright install chromium
npm run test:browser
node test/demo-probe.mjs
~~~

These probes use fresh headless contexts and a loopback server. They grant no media permission and block external page requests. No automated probe uses your signed-in browser.

## Paid companion

[Camera Compare](https://tools.webboss.com.tr/tools/camera-compare) is a separate paid product. Measure frame rate, sharpness and QR reading distance on each device in the browser. Sales are not open yet. This repository stays free under the MIT license.

## License and scope

MIT. Original implementation; no private application code or competitor source is included. TypeScript and Playwright are development tools, not production dependencies. Module packaging follows the [Node package documentation](https://nodejs.org/api/packages.html) and [npm package metadata documentation](https://docs.npmjs.com/cli/configuring-npm/package-json/).

This alpha supplies measurements and explicit rule results. It does not provide a camera-opening helper, device selector, identity/health analysis, recording, upload, telemetry or calibrated presets.

If registering a video frame callback throws, the observation resolves as `callback_failed` with UNKNOWN readiness and releases adapter-owned resources. The thrown message is not included in the report.
