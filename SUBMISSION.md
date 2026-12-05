# Kiln submission packet

Submit by **Monday, January 11, 2027, at 8:00 a.m. Pacific / 16:00 UTC**. Use the main Kiln origin as the project URL. The public requirements specify an English description, one or more screenshots and a publicly visible YouTube browser demo under two minutes with the entrant explaining the project. The private entry form is behind registration. The fields below cover the published requirements and Devpost's documented entry flow. The entrant supplies personal details and any additional questions shown after sign-in. [Challenge](https://cognizant-agenticweb.devpost.com/) · [Rules](https://cognizant-agenticweb.devpost.com/rules) · [Devpost form guide](https://help.devpost.com/article/126-know-your-submission-steps)

## Project overview

| Field | Paste or select |
| --- | --- |
| Project name | Kiln |
| Tagline | Run an agent from another website in your browser and take home the record of what it actually did. |
| Short description | Kiln helps agent-network publishers verify a cross-site handoff. Inspect a public graph, run a real conversion on a peer site, and export the result with its origin, agent path and graph fingerprint. |
| Built with | JavaScript, HTML5, CSS, Canvas API, Node.js, HOCON, JSON Schema, Web Crypto API, postMessage, Open Agentic Web |
| Category, if asked | Agentic website. The reusable runtime and inspector are also part of the entry. Select the corresponding website option displayed by the form. |
| Thumbnail | `docs/screenshots/01-handoff.png` (1440 × 960, 3:2) |
| Public website / Try it out | {{LIVE_URL}} |
| Companion website | {{PEER_URL}} |
| Source repository / community tool | https://github.com/lserevejv/open-agentic-web-challenge-cognizant |
| Public YouTube demo | {{YOUTUBE_URL}} |
| Testing access | Open the public website in a current browser. No account or provider setup is needed. |
| Mozilla Otari used? | No. The demonstrated project uses its own browser-local intent model. |
| Otari email and feedback, if shown | Not applicable. |
| License | Apache License 2.0 |
| Entrant, team, country and eligibility | Enter the actual account holder, contributors, residence, submitter type and any required employee affiliation. Teams and organizations designate an authorized representative. |
| Development during the entry period | The December 5 build added the handoff workbench, a browser-local statistical tool router, graph fingerprints, verifiable conversion records and the captured browser walkthrough to the Kiln runtime and Units Desk workspace. |
| Tools / AI assistance, if asked | AI coding assistance was used for implementation, testing and submission preparation. The product's default inference is an original browser-local classifier. The demo explanation is recorded by the entrant. |

## Project story

### Inspiration

An agent publisher can show you a working demo on their own website. As the person integrating it, you still need to know which agent another browser will load, which operations stay on the publisher's site, and whether one of those operations actually returned an answer. Kiln gives both developers a small, repeatable handoff they can inspect together.

### What it does

Enter a value and choose a unit pair. Kiln's front agent asks a separately hosted network, Units Desk, to do the conversion. The browser shows the peer origin and asks for approval before fetching it. Kiln resolves the named network, runs its front agent locally, and invokes a read-only action on the publisher's origin. Change five miles to twelve and the result changes from 8.04672 to 19.312128 kilometers.

Open the run record to see which agents ran and which action supplied the number. Download the JSON to keep the input, output, origins, router and SHA-256 fingerprint of the graph together. A publisher can also paste an exact network URL to inspect its declared graph, export a structural report or ask Kiln to save it.

### How it was built

Two static websites publish their own manifests, HOCON sources, resolved JSON definitions and link maps. A JavaScript runtime loads these artifacts into the browser. A small statistical model selects tools locally, and the conversion itself uses defined unit factors. The optional chat-completions adapter lets a visitor choose another model. A separate-origin iframe exposes Units Desk's three shared lookups.

### Challenges and accomplishments

A successful chat reply is weak evidence for a handoff. Kiln waits for the peer's read action, checks that its returned amount and unit pair match the request, and uses that structured result to create the record. Inspecting the graph separately gives the publisher a way to match the exact definition used during the run. The two-site flow has been exercised in WebKit with the compiled site files and actual iframe messaging.

### What we learned and what's next

Inspecting a graph and running one path answer different questions. A valid graph can still depend on a capability its publisher keeps local. Kiln makes that distinction visible in the report and the execution record. The next interoperability milestone is to replay the same public network with an independently maintained runtime and compare both records.

## Judge testing instructions

1. At {{LIVE_URL}}, leave **5** and **Miles → kilometers** selected. Click **Run handoff** and choose **Allow for this session** when the peer origin appears.
2. Confirm **5 mi = 8.04672 km**. Set the value to **12** and run again. Expect **12 mi = 19.312128 km**. Open **View run record** or **Download run JSON**.
3. Under **Inspect a network**, click **Inspect**. The report names `units_clerk`, lists the site's action dependencies, and has the same definition SHA-256 as the run record.
4. Optional: open **Agent console**, send `Save report "first handoff"` and approve the proposed write. Confirm the item appears under **Saved inspections**. The separate Units Desk site can also perform the same conversion through its own form.

## Gallery

| File | Caption |
| --- | --- |
| `docs/screenshots/01-handoff.png` | A completed five-mile handoff with the caller agent, peer agent and source action visible. |
| `docs/screenshots/02-consent.png` | Kiln names the second origin and explains the pending manifest request before proceeding. |
| `docs/screenshots/03-inspection.png` | The peer's front agent, action dependencies and graph fingerprint from the built site. |

These screenshots were captured from the local build in WebKit. The loopback addresses identify that run.

## Video script and shot list

`docs/demo/kiln-browser-footage.mp4` is a silent 68-second recording of the actual working browser page. Add your own spoken explanation in English, or record the same sequence on the deployed site. Use your own voice and wording. The recording needs no music or third-party graphics.

| Time | Browser footage | Suggested entrant narration |
| --- | --- | --- |
| 0–10s | Open Kiln. The browser moves down to the handoff form. | “A publisher can show me an agent on their site. I want to know if my site can run it too. This is Kiln, a browser workbench for that handoff.” |
| 10–19s | Click Run handoff. Show the peer permission dialog. | “Units Desk is a second site. Before Kiln fetches its graph, I can see the destination and approve the request.” |
| 19–33s | Approve, see the result, then change 5 to 12 and run again. | “Kiln runs the peer agent here. The conversion action runs on Units Desk. Five miles gives 8.04672 kilometers. I’ll change the input to twelve and run the same path again.” |
| 33–41s | Open the run record. | “This record comes from the action's response. I can keep the input, result, two origins and fingerprint of the graph that ran.” |
| 41–54s | Inspect the prefilled network; examine its report. | “The inspector reads the published network independently. It shows the front agent, which tools depend on the other site, and the fingerprint I can match to my record.” |
| 54–68s | Open the activity log, then return to the workbench. | “The activity log shows the calls behind the answer. Another publisher can reuse the runtime and inspector. This whole example runs in the browser without a model account.” |

If you record your narration as `narration.m4a`, this optional local command combines it with the footage. Listen to the export and check that the explanation finishes within 68 seconds.

```sh
ffmpeg -i docs/demo/kiln-browser-footage.mp4 -i narration.m4a -map 0:v:0 -map 1:a:0 -c:v copy -c:a aac -b:a 160k -af apad -t 68 -movflags +faststart kiln-demo-narrated.mp4
```

## How to submit

1. Confirm the entrant and all team members meet the age, location, ownership and affiliation requirements. Use a **Devpost** account to open the [challenge](https://cognizant-agenticweb.devpost.com/) and select **Join hackathon**. Keep both sites available for free through the end of judging on January 18, 2027 at 5 p.m. Pacific. [Official rules](https://cognizant-agenticweb.devpost.com/rules)
2. Publish the source using your **GitHub** account. The prepared `release/kiln-source.zip` contains the project files. Extract it into a new folder. In an empty public GitHub repository, select **uploading an existing file** or **Add file → Upload files**, upload the extracted contents at the repository root and commit. Use its public URL for `https://github.com/lserevejv/open-agentic-web-challenge-cognizant`. Retain the license.
3. Create two public HTTPS static sites. One concrete route uses a **Cloudflare** account and its Pages CLI. On your networked computer with Node.js 22+, run the following commands. Pick two available project names and choose `main` for both production branches. The project list gives their actual domains. [Cloudflare Direct Upload](https://developers.cloudflare.com/pages/get-started/direct-upload/)

   ```sh
   npx wrangler login
   npx wrangler pages project create
   npx wrangler pages project create
   npx wrangler pages project list
   ```

4. In the project source directory, replace the five values below with the two project names, their assigned production origins, and the public repository URL. Keep the trailing slash on the site bases. Run the block. The resulting sites have reciprocal links and public artifact CORS headers. The browser app itself requires no hosted SDK or provider account.

   ```sh
   KILN_PROJECT='YOUR-KILN-PROJECT'
   UNITS_PROJECT='YOUR-UNITS-PROJECT'
   export KILN_BASE='https://YOUR-KILN-DOMAIN.pages.dev/'
   export UNITS_BASE='https://YOUR-UNITS-DOMAIN.pages.dev/'
   export REPO_URL='https://github.com/lserevejv/open-agentic-web-challenge-cognizant'
   node scripts/build.mjs --check
   npx wrangler pages deploy dist/units --project-name="$UNITS_PROJECT" --branch=main
   npx wrangler pages deploy dist/kiln --project-name="$KILN_PROJECT" --branch=main
   ```

5. Open the production origins in a fresh browser, complete the judge test above, and open `agent-manifest.json` on each site. Use Kiln's production URL for `{{LIVE_URL}}` and Units Desk's production URL for `{{PEER_URL}}`.
6. Add your own explanation to the supplied footage, or record your own browser demonstration. Play the export once and confirm it contains your audible explanation and runs under two minutes. In your **YouTube** account choose **Create → Upload videos**, set visibility to **Public**, and use its watch link for `{{YOUTUBE_URL}}`.
7. On Devpost click **Start project**, complete **Manage team**, and paste the overview, story, technologies, links and judge instructions from this packet. Upload the thumbnail and gallery screenshots. Paste the video link into the demo field and complete any entrant-specific questions.
8. Preview the entry, check that the public links open while signed out, accept the terms and click **Submit project** before the deadline. Confirm Devpost shows **Submitted**. [Devpost submission guide](https://help.devpost.com/article/122-how-to-enter-a-submission)
