# Contributing to JarvisUI

Thanks for your interest. Bug reports, fixes and small, focused improvements are welcome.

## Before you start

- For anything bigger than a bug fix, open an issue first so the change can be agreed before you
  spend time on it.
- JarvisUI is deliberately small: one ES module, no runtime dependencies, no build step. Changes
  that add a dependency or a build step are unlikely to be accepted.
- Keep the public API backwards compatible. A behaviour change needs a CHANGELOG entry.

## Setup

```sh
npm install
npx playwright install chromium firefox
npm test
```

`npm test` starts `scripts/serve.js` (a zero-dependency static server) and runs the Playwright
specs in `tests/` against `tests/harness.html` in Chromium and Firefox. The harness loads
`src/jarvisui.js` directly as a native module, so there is nothing to build.

To try the examples: `node scripts/serve.js`, then open <http://127.0.0.1:4173/examples/>. To
contribute a component, see [components/README.md](components/README.md).

## Making a change

1. Fork and create a branch from `main`.
2. Change `src/jarvisui.js` and add or update a test in `tests/` that fails without your change.
   Fixture markup goes into `tests/harness.html`; test-only components go into `tests/fixtures/`.
3. Update `docs/api.md` (and `README.md` if the change is visible there) and add a line under
   "Unreleased" in `CHANGELOG.md`.
4. Run `npm test`; both browsers must pass.
5. Open a pull request describing what changed and why.

## Style

Follow the style of the surrounding code: 4-space indentation in `src/`, plain `const`/`let`,
arrow functions, no classes in the library, comments that explain what the code does and why.
See `.editorconfig`.

## Code of conduct

This project follows the [Contributor Covenant](CODE_OF_CONDUCT.md). By taking part you agree to
abide by it.

## Sign-off (Developer Certificate of Origin)

Every commit in a pull request must carry a `Signed-off-by` line, which `git commit -s` adds:

```
Signed-off-by: Your Name <you@example.com>
```

It certifies that you wrote the change or otherwise have the right to submit it under the
project's license, as set out in the [Developer Certificate of Origin](https://developercertificate.org/).
Pull requests with unsigned commits cannot be merged.

## License

JarvisUI is licensed under the [Apache License, Version 2.0](LICENSE). By contributing you agree
that your contributions are licensed under the same license.
