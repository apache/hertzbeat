# Browser checks for operational pages

Run from `web-app` with Node 22, pnpm 10.9.0, the locked Playwright browsers and a CJK font such as Noto Sans CJK. Use the same font installation for both builds.

```sh
pnpm install --frozen-lockfile
pnpm exec playwright install --with-deps chromium webkit
pnpm build
pnpm test:browser:ui
pnpm test:browser:visual
```

- **Interaction and rules.** The UI suite exercises keyboard and pointer use, resizing, form errors, regenerated guides, facet toggles and downloads. The `production-visual-*.spec.ts` cases deliberately break and repair layouts to check the detectors. These cases also run in the existing Chromium smoke suite.
- **Route coverage.** [visual-routes.ts](visual-routes.ts) reads registered pages, supplies URL parameters and expands Explore and instrumentation states. The sweep uses Chromium and WebKit at widths of 1331, 900 and 390 CSS pixels in Chinese and English. Each page has a fresh fixture set, a fixed clock and reduced motion. Add a fixture for new parameters, responses and meaningful ready states. Missing fixtures, unexpected routes, page exceptions and measured layout violations fail the sweep.
- **Diagnosis.** Inspect `.tmp/visual-results/**/measurements.json` and failed screenshots. Check the affected parent layout before changing a threshold. [Geometry](visual-geometry.ts), [control consistency](visual-consistency.ts), [glyph bounds](visual-ink.ts), [focus](visual-focus.ts) and [contrast](visual-styles.ts) have different scopes. The route sweep samples visible content. Dedicated flows cover selected interactions and themes.

## Review two builds

Set the base to the full commit ID of the target branch. Run one engine at a time and save its results before switching engines.

```sh
export HERTZBEAT_VISUAL_BASE_REVISION="$(git merge-base HEAD origin/master)"
bash scripts/browser/compare-ui-builds.sh chromium
pnpm exec playwright show-report .tmp/preview-report
```

Repeat with `webkit`. The script archives and builds the base separately, then runs [the same scenarios](visual-preview.ts) against that build and the current `dist`. Only the base run writes reference images. Compare the expected, actual and diff images under `.tmp/preview-results` for changed frames. The interactions, fixture checks and missing references are blocking. Pixel differences are warnings for a reviewer to assess spacing, hierarchy, readability and density. A new page without a base counterpart belongs in the route sweep first.

Use synthetic fixtures only. Keep screenshots, videos and measurements out of git. Exercise the changed paths separately with a live development backend. See the [layout guide](../../DESIGN.md).
