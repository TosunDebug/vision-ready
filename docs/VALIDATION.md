# Validation boundary — 0.1.0-alpha.1

This document separates observed runs from support claims. The initial author environment was Windows 11 with Node 24.19.0, TypeScript 6.0.3, Playwright 1.66.1 and its Chromium 161.0.8219.4 headless binary. No production dependency is required.

| Evidence | Actual author result |
|---|---|
| Core, SSR import, pixels, timing, profiles and ownership lifecycle | 52 tests passed; zero skipped |
| Numeric timing regression | Three expected failures before the guard; the same three passed after it |
| Fresh-context profiled canvas-stream integration | 23 conditions passed |
| Synthetic demo, controls, explicit dark-scene failure, absent profile, cancellation and layout | 16 conditions passed at desktop and 390 px viewport widths |
| Physical camera, microphone or permission prompt | NOT_RUN |
| Real mobile hardware / mobile camera performance | NOT_RUN |
| Firefox and WebKit | NOT_RUN; matching binaries were absent from the available test cache |
| Field calibration, optical-focus accuracy or sensor-FPS accuracy | NOT_RUN; not claimed |
| Hosted Windows/Linux Node 22/24 matrix | Configured as a release gate; local results do not imply hosted success |
| Published-registry installation | Separate publication gate; local archive consumption is not registry availability |

The clean archive consumer is supplied as test/packed-consumer.mjs. It is copied into a new independent package directory after installing the generated tarball offline with development dependencies omitted. It imports the installed public entry and checks missing/empty/invalid policies, optional failure with required success, exact and extreme timing, ownership cleanup, and terminal invalidation after earlier good samples. test/consumer-types.ts verifies emitted types from that installed package. Release review binds its actual receipts and the archive inventory to the exact source commit.

## Preserve unsuccessful evidence

The D0 compiler initially required an explicit rootDir. That configuration failure was retained before the successful build.

A D0 cold-start browser observation using a 1200 ms window produced no samples and correctly stayed UNKNOWN. A later five-second window succeeded. This is why a short startup window is not treated as evidence of stream failure or readiness.

A demo harness attempt failed before browser launch because the wrapper did not load the intended test environment. No demo check ran in that attempt. Correcting the wrapper allowed the unchanged demo probe to run. This failure is distinct from a product assertion.

A root review supplied extreme finite timestamp arrays that caused the early pure timing prototype to return nonfinite jitter under an OK timing status. The final code bounds timestamps and input count and checks derived finite output. The actual RED/GREEN fixtures and the healthy 10 Hz control are retained.

## Interpretation

The browser tests use a fresh headless context, a synthetic canvas stream and a loopback server. They grant no media permission. The harness counts getUserMedia calls and blocks external page requests. A passing page-request check describes that test context; it is not a measurement of all operating-system network traffic.

The responsive viewport test is a layout check, not a real mobile-device run. Measured presentation cadence and callback cost on one desktop are observations, not camera or mobile performance guarantees.

An overall OK is restricted to configured required rules. Unknown measurements remain unknown, and abort/dispose/unavailable/source-change/hidden terminals invalidate earlier observations for profile evaluation. There are no scientific default profiles or calibrated presets in this alpha.
