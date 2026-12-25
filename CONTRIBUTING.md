# Contributing

Keep changes focused on measurement correctness, explicit profile results and stated limitations. Include a synthetic reproduction and tests for changed behavior. Missing or unreliable observations must stay UNKNOWN. Do not attach camera recordings, images of people, device identifiers or private application code.

With Node 22 or later run `npm ci --ignore-scripts` and `npm test`. Browser-adapter changes also need `npm run test:browser` and `node test/demo-probe.mjs` with a Playwright Chromium install. Synthetic Chromium results are not evidence for physical cameras or other browsers; see [the validation boundary](docs/VALIDATION.md).

AI assistance is permitted when disclosed. Contributors are responsible for their changes and evidence. Automated review must not be described as human review. State which commands were actually run and which platforms were not tested.
