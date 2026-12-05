# Kiln

Kiln answers a practical question for an agent-network publisher. Can another website load my agents and get an answer from a capability I own? Run a conversion on Kiln and the browser takes you through the handoff to a second site, Units Desk. The result comes with the names of the agents that ran, the action that answered and the fingerprint of the graph they executed.

![Kiln after a five-mile conversion](docs/screenshots/01-handoff.png)

## Run locally

Use Node.js 22 or newer. The two sites, build and server have zero npm runtime dependencies. From this directory run the following.

```sh
node scripts/build.mjs --check
node scripts/serve.mjs
```

Open [Kiln](http://127.0.0.1:8080/) and keep the server running. [Units Desk](http://localhost:8081/) has its own page and origin. The default statistical model runs in the visitor's browser. No account, model download or provider connection is needed.

1. Click **Run handoff**. Read the named destination and select **Allow for this session**. Five miles returns **8.04672 km**. Try 12 miles for **19.312128 km**.
2. Open **View run record**, then **Download run JSON**. Match the graph's SHA-256 to the **Definition SHA-256** shown by **Inspect** below. The record contains the request, numeric result, router, call counts and agent path. It is an unsigned browser observation.
3. Click **Inspect** on the prefilled Units Desk URL. The tool reads the manifest and resolved graph. It lists the front agent, dependencies and capabilities that require the publisher's bridge. You can export this structural inspection independently of running a request.
4. In **Agent console**, ask `Save report "first handoff"`. Review the proposal and approve. The report appears under **Saved inspections**. On Units Desk, the converter and its local agent use the same conversion implementation.

## How it works

| Component | Responsibility |
| --- | --- |
| Kiln Guide | The caller's front agent selects a peer or delegates inspection to its local portability auditor. |
| Units Desk | Publishes a two-agent graph. Three read-only actions are available over its iframe bridge. Pinning and clearing conversions belong to its own page. |
| Browser runtime | Resolves exact manifest entries, validates network data, applies consent and runs the peer in the caller's tab. A bridge call returns the publisher's computed value. |
| Local inference | A multinomial unigram model ranks the available tools from their descriptions and labelled example phrases. A schema-aware parser supplies arguments and a formatter renders tool results. It handles a bounded task vocabulary. A compatible tool-calling chat model can be selected for broader requests. |
| Inspection and execution records | A static report describes what the graph declares. A handoff record is offered after the owning action returns data matching the request. Both identify the resolved graph. |

The runtime, local model, two sites and original canvas section drawing ship as source. The units table encodes measurement definitions and rounds displayed results to browser numeric precision. The example uses no external dataset, customer records or usage statistics.

## Challenge fit

The contest requires a public site, an agent-network JSON file, a browser runtime and an interaction surface. The opening-period profile is dated November 6, 2026 and appears in release 0.1.0. The current profile is 0.3. Kiln targets their shared publication and invocation model. The official judging process first checks conformance, then weighs implementation, design, impact and idea equally. [Opening-period specification](https://github.com/cognizant-ai-labs/agentic-web/blob/0.1.0/docs/worldwide_agentic_web_mvp_spec.md) · [Current specification](https://github.com/cognizant-ai-labs/agentic-web/blob/main/docs/worldwide_agentic_web_mvp_spec.md) · [Official rules](https://cognizant-agenticweb.devpost.com/rules)

| Requirement | Delivered in each static distribution |
| --- | --- |
| Machine-readable network | `agent-manifest.json`, `links.json`, HOCON source and resolved `*.network.json`. The manifest names the front agent, model and capabilities. |
| Browser execution | `kiln/index.js` exposes graph loading, orchestration, the model adapters and UI. Native ES modules run the application. |
| Human and agent interfaces | Interactive forms and console, schemas for agents and site actions, and exact network URLs other runtimes can load. |
| Cross-site composition | Kiln requests Units Desk after approval. Its peer graph runs in the caller's browser. The conversion runs on the publisher origin. |
| Community contribution | Reusable runtime, read bridge, inspector, export format and an interactive interoperability worksheet. [Embedding guide](kiln/README.md) |
| Submission media | Three application screenshots and a silent 68-second browser capture. The entrant supplies the spoken explanation. [Submission packet](SUBMISSION.md) |

The worksheet labels simulated checks and partial coverage. Its fixtures exercise local graph and consent behavior. Optional provider support requires a compatible endpoint with browser CORS. The build supports resolved HOCON/JSON and registered capabilities. Executable third-party tool bundles and authenticated MCP services are outside its implemented scope.

## Verification

```sh
node scripts/build.mjs --check
node --test --test-concurrency=1 tests/sites.test.mjs tests/hocon-validate.test.mjs tests/public-files.test.mjs
```

These commands run offline without package installation. The complete developer suite also uses happy-dom. On a fresh checkout with internet access, run `npm ci` followed by `npm test`. The installed workspace already contains its locked test dependencies. On macOS with Apple Command Line Tools, `sh scripts/capture-macos.sh` builds the sites and exercises their unmodified pages in WebKit at desktop and phone widths. Its two-origin file adapter supports the actual browser fetch and iframe message flow without opening local ports.

See [build evidence](BUILD_STATUS.md) for the commands exercised here, the scope of the browser run and the remaining public checks. [SUBMISSION.md](SUBMISSION.md) includes the production build and deployment commands, screenshot captions and the timed narration. The code and original assets are offered under [Apache-2.0](LICENSE).
