STATUS: done

The local application and submission materials are complete. Public deployment, the entrant's narrated YouTube upload and the Devpost submission remain with the entrant.

## What works

- Two independently deployable static websites with four agents in total. Both publish their manifest, HOCON source, resolved JSON, link map and browser runtime.
- Kiln can inspect a graph, run a cross-origin handoff, export its structured result and graph fingerprint, and save an inspection after approval. Units Desk runs the actual conversion and exposes a separate standalone UI.
- The default intent model runs locally. No provider account or package download is required for the main workflow.
- Three browser screenshots, footage for the entrant to narrate, paste-ready Devpost copy, hosting commands and a timed shot list are included. The prepared source archive is `release/kiln-source.zip`.

## Verification performed

| Command or exercise | Observed result |
| --- | --- |
| `node scripts/build.mjs --check` | Both distributions built with zero errors and zero warnings. Kiln has two agents and a peer reference. Units Desk has two agents. Both declare five site actions. |
| `node --test --test-concurrency=1 tests/sites.test.mjs tests/hocon-validate.test.mjs tests/public-files.test.mjs` | 21 passed, zero failed. Covers graph parsing and publication, sample requests, report lifecycle, unit definitions, local server handler and the handoff record. Tests use local files and an in-process bridge. |
| `node --test --test-concurrency=1 --test-name-pattern='SSE reader\|^delegation to\|^a declined write\|^action arguments\|^budgets:\|^repeated sequential\|^depth limit\|^a broken manifest' tests/runtime.test.mjs tests/ui.test.mjs` | Eight additional tests passed, zero failed. Includes delegation, action handling, execution limits, response-stream parsing and UI startup failure. |
| `sh scripts/capture-macos.sh` | Five browser scenarios passed. WebKit rendered the actual distributions, fetched the peer graph, opened a real iframe, and completed the two-origin postMessage flow. The desktop and 390-pixel handset-width pages returned 8.04672 km. The inspector exposed the digest, the consent dialog showed the destination, and the companion form returned −40 °C from −40 °F. |
| `KILN_BASE=https://kiln-public.example/workbench/ UNITS_BASE=https://units-public.example/ REPO_URL=https://code.example/kiln node scripts/build.mjs --check --out=.local/production-rehearsal` | A production-shaped subpath build passed. Additional assertions checked the generated peer addresses, source link and CORS header file. These reserved domains are build fixtures. |
| Media inspection | WebKit captures and samples across the video were visually reviewed. ffprobe confirmed one H.264 video stream, 1280 × 840, 68.000 seconds, with no audio track. |

The sandbox denied local TCP listener creation with `EPERM` for both development origins. The WebKit test adapter served only the compiled workspace files at distinct loopback URLs inside its own process. Browser rendering, JavaScript modules, consent dialogs and iframe messaging were exercised. Public DNS, TLS, deployed response headers, external model providers and physical-device operation were outside this local run. The additional fixture suites included in the repository were not all run in this pass.

The source ZIP was integrity-checked, extracted to a clean workspace subfolder, rebuilt and tested using the 21-test functional command above.

## What the entrant needs to do

1. Publish the prepared source and deploy `dist/kiln` and `dist/units` to two public HTTPS origins. Build with their actual addresses and check the handoff from a fresh browser.
2. Record the explanation personally. The supplied 68-second clip and timed script can be used for this. Upload the finished video to YouTube with **Public** visibility.
3. Replace the repository, website, peer and YouTube placeholders, supply the actual entrant details and submit through Devpost. [Exact steps and ready-to-paste materials](SUBMISSION.md)

## Dependencies

No packages had to be installed here. Node.js 22+ is sufficient for the application build, server and 21-test functional suite. A fresh checkout needs `npm ci` only for the full developer test suite, which uses happy-dom. Recreating the screenshots also requires macOS WebKit and Apple Command Line Tools. Wrangler is downloaded on the entrant's networked computer only if they use the documented CLI deployment route.
