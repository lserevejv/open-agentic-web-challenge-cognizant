# Kiln browser runtime

Kiln runs data-only agent graphs inside a web page. The public entry point is `./index.js`. The runtime uses ES modules and browser APIs without a package install. Its source is licensed under Apache-2.0.

## Embed the assistant

Serve the `kiln/` directory beside your page and publish `agent-manifest.json`, a resolved network definition and `links.json` at your site base. Declare a front agent and give each callable agent an input schema. A minimal host can mount the console like this.

```js
import { mountAssistant } from './kiln/index.js';
import { createUnitsActions } from './site-actions.js';

await mountAssistant(document.querySelector('#assistant'), {
  manifestUrl: './agent-manifest.json',
  actions: createUnitsActions()
});
```

The companion Units Desk source is a complete example. Replace its action definitions with your site's own operations. Each definition names its input schema, handler and effect. Read actions may return data. Writes proposed by the agent require a review in the browser. A standalone runtime can use KilnRuntime and supply its own router, approval UI and site-action registry.

## Inspect another site

Supply the site's base URL followed by its exact public network name. The loader reads its manifest and resolved graph. Approved peer graphs execute in the caller's browser on the caller's active router. Ordinary site actions stay at their owning origin. Units Desk optionally shares three reads through a small iframe bridge.

The page can export an inspection of the graph or an execution record for a particular handoff. The SHA-256 field identifies the retrieved graph text so two publishers can compare runs. A record is an unsigned observation by the browser.

## Model support

The default model is a small multinomial text classifier over the tools offered to each agent. It combines their descriptions with original labelled phrases for the two example sites. Its structured argument parser and result formatter support the published examples. Free-form reasoning for other graphs requires a compatible tool-calling model. Remote providers must support browser CORS. The settings panel also accepts compatible local endpoints.

## Runtime entry points

- `engine.js` loads the root site, delegates to local and remote agents and enforces execution limits.
- `peers.js` resolves an exact network name, reads public artifacts after approval and fingerprints the definition.
- `validate.js` and `hocon.js` implement the supported declarative profile. Local includes, environmental substitutions and executable bundles are outside its supported subset.
- `actions.js`, `bridge.js` and `mcp.js` dispatch grounded capabilities. Only allowlisted read actions cross the optional bridge.
- `local-router.js` and `llm.js` implement local classification and compatible chat-completions inference respectively.

Full examples and build instructions are in the project README. The distribution includes a copy of LICENSE.txt in this directory.
