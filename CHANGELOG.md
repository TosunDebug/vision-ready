# Changelog

## 0.1.0-alpha.4

### English

- Resolve frame callback registration exceptions as `callback_failed` with UNKNOWN and clean up adapter resources.

### Türkçe

- Kare callback kaydı hatalarında `callback_failed` ve UNKNOWN döndür, adaptör kaynaklarını temizle.

## 0.1.0-alpha.3

- Observe stream track-change events and promptly invalidate a changed video source. Changes that emit no event can still be missed between boundaries.
- Akış track değişikliği olayları dinlenir ve video kaynağı değişirse gözlem hemen geçersiz sayılır. Olay üretmeyen değişiklikler kontroller arasında kaçabilir.

## 0.1.0-alpha.2

- Document npm installation with the `alpha` tag in English and Turkish.
- Keep the source-build alternative and the camera validation limits.
- Runtime behavior is unchanged.

## 0.1.0-alpha.1 — initial alpha

- Pure TypeScript/ESM image and presentation-timing summaries with explicit unknown results.
- Caller-owned stream observation with cancellation, source/state checks and owned-resource cleanup.
- Versioned explicit profile rules, invalid-policy errors, optional-rule detail and required-only aggregation.
- Separate source-frame and sampled-image dimensions; recorded pixel thresholds.
- A synthetic canvas demo, English/Turkish documentation and clean-package tests.
- Synthetic Chromium validation only. Physical-camera, permission, mobile, Firefox/WebKit and field-calibration support is not claimed.

The preceding D0 experiment was not a published product version.
