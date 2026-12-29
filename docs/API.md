# API contract — 0.1.0-alpha.2

The public root ESM entry exports observeBorrowedStream, evaluateProfile, InvalidProfileError, METRIC_NAMES, summarizePixels, summarizeTiming and their TypeScript types. Subpath entries ./browser, ./profile and ./core expose their modules. Importing the package does not access a browser global; calling the browser adapter requires a document.

## observeBorrowedStream(stream, options)

The stream must expose exactly one video track. The caller retains ownership of the stream and all tracks. The adapter borrows it through a separate muted, playsInline video. It neither opens media nor modifies track constraints, enabled, membership or lifecycle.

| Option | Meaning |
|---|---|
| profile | Version-1 JSON-shaped profile, null or omitted |
| durationMs | Default 5000; finite 250–10000 ms; soft deadline including playback startup |
| signal | Optional AbortSignal; already-aborted input resolves without playback |
| document | Optional Document for the browser context; defaults to globalThis.document |

Return value: a handle with result: Promise<ObservationReport> and an idempotent dispose() method.

Invalid duration, stream shape/video-track count, missing document or invalid policy rejects setup synchronously with a fixed error. Operational observation failures resolve a report rather than exposing the underlying exception text. A profile is validated and snapshotted before stream attachment.

### Report

| Property | Meaning |
|---|---|
| schemaVersion | 1 |
| completion | The observation terminal reason |
| readiness | Overall required-rule status |
| profileEvaluated | False only for absent policy |
| evaluation | Per-rule values, units, bounds, status/reason, requiredCount and required_rules_only scope |
| measurements | Supported scalar readings or null |
| timing | rVFC timing method, count, cadence/jitter or unknown reason |
| lastSample | Scalar statistics for the last usable small image, or null |
| sourceDimensions | Stable observed frame-metadata width/height, or null |
| sampleCount | Delivered, accepted samples retained in this observation |
| limitations | Explicit interpretation and alpha support limits |

Completion values: complete, disposed, aborted, track_ended, track_unavailable, source_changed, hidden_page, missing_rvfc, playback_failed, no_pixel_sample, pixel_read_failed, invalid_metadata, dimensions_changed, callback_failed.

Every completion other than complete invalidates all measured profile values. It cannot pass a required rule using earlier good frames. At least six samples over 250 ms are needed before final image/dimension measurements become usable. A complete observation can therefore still be UNKNOWN. Reaching the 120-record cap completes the observation early.

A timing gap may leave a valid final image sample while cadence/jitter remain unknown. A profile that requires timing cannot return OK in that case; a profile requiring only image measurements evaluates only those explicitly chosen rules.

Source identity is rechecked at frame/deadline boundaries. Hidden, disabled, muted or ended input is unavailable, rather than interpreted as a valid black scene. Explicit caller stop is also detected at a deadline even if no ended event is delivered. A frame-dimension change invalidates the observation.

Image sampling preserves source aspect ratio within 64 × 48, with integer dimensions of at least 3 × 3. Very narrow/asymmetric sources that cannot meet both bounds are unknown. Source frame size comes from rVFC metadata; canvas sample size is separate.

## evaluateProfile(measurements, profile?)

Pure synchronous function with no browser dependency.

Measurements is a partial map of supported metric names to numeric values or null. Missing, nonfinite, wrong-type or out-of-domain values are unknown; they are not coerced into measurements. A non-object map is invalid input.

A ReadinessProfile has exactly version: 1 and rules. Rules is a plain object map. Every named rule contains:

~~~ts
{
  required: boolean,
  min?: number,
  max?: number,
  warnMin?: number,
  warnMax?: number
}
~~~

At least min or max is required. Every supplied bound is finite and nonnegative; fraction bounds are at most 1, encoded-luma bounds at most 255, and frame dimensions are integer bounds. min must not exceed max. An omitted side is unbounded; an explicitly supplied Infinity is invalid. Warning bounds must lie inside the corresponding hard range, and the inner range cannot be reversed.

Boundaries are inclusive. Outside a hard bound is FAIL; within hard bounds but outside a supplied warning band is WARN; inside all applicable bounds is OK. Missing/invalid values are UNKNOWN.

InvalidProfileError extends TypeError and exposes code: INVALID_PROFILE. Invalid policy includes unknown top-level/rule fields or metric names, wrong schema version, missing required flag, missing all hard bounds, invalid numeric domains or reversed ranges. These errors never fall back to a default profile.

### Overall policy

Only required rules decide the overall status:

1. Any required FAIL gives FAIL.
2. Otherwise, any required UNKNOWN gives UNKNOWN.
3. Otherwise, any required WARN gives WARN.
4. Otherwise, every required rule passed: OK.

No required rules gives UNKNOWN/NO_REQUIRED_RULES. This includes a valid empty rules map and a map containing only optional rules. They are valid evaluated policies, distinct from an absent profile (UNKNOWN/PROFILE_ABSENT, profileEvaluated=false) and invalid profile (throws).

Optional metrics remain in evaluation.metrics with their actual statuses. Thus an overall OK can include an optional FAIL. The output scope is always required_rules_only.

### Metric definitions

| Name | Unit | Valid reading / interpretation |
|---|---|---|
| meanLuma | encoded_luma | Finite 0–255; weighted encoded RGB |
| lumaStdDev | encoded_luma | Finite 0–255; population pixel spread |
| darkFraction | fraction | Finite 0–1; low encoded values |
| clippedFraction | fraction | Finite 0–1; high encoded values |
| relativeDetail | encoded_luma_squared | Finite nonnegative Laplacian variance |
| frameWidth, frameHeight | px | Positive integer frame-metadata dimensions |
| presentationCadenceHz | Hz | Positive finite observed presentation cadence |
| intervalStdDevMs | ms | Finite nonnegative interval variation |

No metric is a physical-light, optical-focus, sensor-FPS, biometric or health measurement. Profiles contain explicit application choices and must not be represented as calibrated presets.

## summarizePixels(data, width, height, thresholds?)

Input is an opaque Uint8ClampedArray from the current JavaScript realm, exactly width × height × 4 values. Width is 3–64 and height is 3–48. Non-opaque alpha, invalid geometry/length, unsupported pixel containers or invalid thresholds throw fixed errors.

Default pixel thresholds: dark=20, clipped=235; both finite within 0–255, dark strictly less than clipped. Returned thresholds are an independent snapshot.

For each pixel, encoded intensity is 0.2126 R + 0.7152 G + 0.0722 B. The returned mean and population standard deviation describe these encoded values; no gamma linearization or illumination calibration is applied. darkFraction counts values ≤ dark, and clippedFraction counts values ≥ clipped.

relativeDetail is the population variance of the four-neighbor discrete Laplacian at interior pixels. It changes with scene, sample scale and content. It is not a blur label. The result contains only scalar statistics, dimensions, thresholds and method, not the input pixels.

## summarizeTiming(frames, options?)

Each numeric record has presentationTime (ms), presentedFrames, width and height. Options may mark the callback unavailable or page invisible. The pure API accepts at most 120 records, matching the adapter cap; larger input yields UNKNOWN/TOO_MANY_SAMPLES. At least six observations and an elapsed interval of 250 ms are required. presentationTime must be finite and in 0..Number.MAX_SAFE_INTEGER milliseconds; frame counts and dimensions must be safe integers. Derived cadence/jitter must remain finite, otherwise the result is UNKNOWN.

For N consecutive valid observations:

- cadence = (N − 1) × 1000 / (last presentationTime − first presentationTime), in Hz.
- Interval variation is population standard deviation of the N − 1 adjacent time intervals, in ms.
- Any presentedFrames increment above one yields UNKNOWN/MISSED_CALLBACKS, with the summed gap count.
- Nonpositive time/count increments, invalid numeric records or dimension changes also yield UNKNOWN.

The count describes missed observations, not diagnosed capture drops. The browser can present at a rate bounded by its display pipeline. No track setting or request cadence is substituted when observed timing is unavailable.

The implementation interprets the [rVFC draft](https://wicg.github.io/video-rvfc/), [vendor guidance](https://web.dev/articles/requestvideoframecallback-rvfc) and [Media Capture lifecycle specification](https://www.w3.org/TR/2026/CRD-mediacapture-streams-20261210/) conservatively. API availability is detected at runtime; this alpha does not promise cross-browser support.

The adapter checks video membership on delivered frames and at the deadline. A delivered `addtrack` or `removetrack` event for any video track ends the observation as source_changed, including when the current video list has already been restored. An audio event leaves an unchanged video source alone. Both listeners are removed on completion. A change that emits no event and disappears between checks may not be detected.
