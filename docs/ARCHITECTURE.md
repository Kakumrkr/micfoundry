# Architecture

MicFoundry gives signed-in staff voice access to the web app they already use. The first release focuses on English voice and typed interaction in a browser, with memory scoped to the current page session. The sample uses a practice salon. The packages support other host apps through the same interfaces.

## Design brief

- Resolve a spoken request such as “Move Priya’s 3 PM to 4” against the signed-in user's records and workplace time zone. Ask which record when the match is ambiguous and keep enough session context to understand corrections.
- Show and speak the exact change before execution. Let the person confirm with a tap or a spoken yes, then offer undo where the host can safely reverse the change.
- Let developers use their own providers or run local models. Build and test at zero cost to the project owner. The hosted sample uses free plans and the Deepgram signup credit.
- Give adopters a scripted salon, an invite-only live demo, prerecorded public replays, benchmarks, and portable TypeScript packages. Phone calls, mobile apps, multilingual speech, anonymous users, and memory across sessions are future scope.

## Decisions

| Area | Choice | Reason |
| --- | --- | --- |
| Speech pipeline | Stream recognition, model tool calls, and synthesis in separate stages | Each stage has a typed boundary and can be measured or replayed. |
| Speech-to-speech | Leave room for a future adapter | The host confirmation contract needs to work with every speech path. |
| Transport | LiveKit media and data channels behind toolkit interfaces | The browser and worker share a private room for audio and typed messages. |
| Language and tooling | TypeScript and a pnpm workspace | Host, worker, and browser share checked contracts. |
| Browser | JavaScript client with optional React hooks | Host apps can use their existing framework. |
| Identity | Authenticated staff, with permissions and tenant supplied by the host | The same access rules apply to both browser and voice requests. |
| Models | Local defaults with replaceable adapters | The developer can choose a provider that meets their deployment and data policy. |
| Data | Declare training and retention policies on every adapter | Hosts can enforce the policy before sending data. |
| Memory | One page session in worker memory | Follow-up context can be cleared when the session ends. |

See the decision log for changes over time. [Decision log](DECISIONS.md)

## How it fits together

The browser sends audio and screen context to the voice worker. The worker asks the model to propose a tool call from the host's permitted tools. The action server resolves the records, stores an exact proposal, and returns the read-back and preview. The browser forwards the person's decision to the trusted host route. The host applies it once and records the result and any undo window.

Each page session in the sample has a seeded SQLite diary, a private journal, and a fixed practice clock. The fixture covers ambiguous names, overlapping bookings, a staff day off, and a note containing an instruction that the host treats as data. The six salon actions cover reading appointments, openings and clients, and booking, moving and cancelling appointments. [Fixture and host examples](../packages/salon-desk/README.md)

## Rules that must hold

- An explicit yes authorizes a write or destructive action for its exact parameters and proposal revision. A correction needs a fresh yes. Confirm a spoken decision only as the answer to the current read-back, and ask again when the answer is unclear.
- The model and worker can propose actions. The host action server alone executes them. The worker never calls `decide` or `undo`.
- Run actions with the end user's permissions. Derive tenant and user from authentication. Keep memory, caches and embeddings isolated by tenant and keep conversation context in memory for one page session. Clear it on close, reload or session end.
- Generate read-backs, previews, cards and audit entries from the host's resolved records. Treat tool results, notes, names and screen contents as data.
- Use the journal to make retries and reconnects safe. A request can execute at most once, including when the outcome must be reconciled with the host.
- Audio stays in memory by default. Persist transcripts only with host opt-in. Routine traces contain IDs, sizes, token counts and timings. Keep transcripts and record fields out of logs.
- Adapters declare training and retention behavior. The runtime requires a never-train policy, and a retaining adapter additionally requires explicit host opt-in.
- Dependencies use licenses allowed by the workspace license policy. [License check](../scripts/check-licenses.ts)

## Stack and cost

| Stage | Local setup | Hosted sample |
| --- | --- | --- |
| Speech detection | Silero voice activity detection and a short silence threshold on CPU | Same |
| Recognition | whisper.cpp base.en on Vulkan for short English requests | Deepgram streaming Nova-3, after speech detection |
| Model | Qwen3.5-9B served by llama.cpp on Vulkan | GPT-OSS 20B on Groq with Zero Data Retention enabled |
| Speech output | KittenTTS on CPU. Kokoro supplied the original benchmark clips. | Deepgram Aura-2 |
| Media | Local LiveKit Server and Node voice worker | LiveKit Cloud and the worker in the Render service |
| Web and action host | Local Node server | Render Free Docker web service |

Vulkan runs on the owner's RX 9070 XT without ROCm. Local GPU benchmarks, microphone checks, and live Qwen evaluations stay on that PC. GitHub-hosted CI replays recorded model replies instead of using a GPU or provider credits. Adopters provide their own credentials for hosted providers. [Benchmark results](BENCHMARKS.md)

## Run the sample app with a microphone

From the repository root with Node 24, pinned pnpm, `tar`, and a Vulkan-capable GPU on Windows or Linux x64, run `pnpm demo`. The launcher builds the workspace and downloads the pinned local speech, model and media assets on first use. Open the printed link in Chrome or Edge, select **Connect microphone**, and hold **Hold to talk** or Space to speak. To try write approval, request “Move Priya’s 3 PM to 4,” choose Priya Sharma, and check the dashed preview before saying yes or tapping **Confirm**. Undo is available briefly after the change.

Each turn accepts up to 30 seconds of speech. The launcher uses ports 7870 and 7880–7882. Use `pnpm demo --devtools` to inspect practice turns and Ctrl+C to stop the service. [Scripted setup](../README.md#run-the-scripted-salon-desk)

## Deploy the hosted demo

The [public replay](https://kakumrkr.github.io/voice-toolkit/) and [walkthrough](https://github.com/Kakumrkr/voice-toolkit/releases/download/session-20-demo/micfoundry-salon-demo.mp4) cover the sample. The [live salon](https://voice-toolkit-demo.onrender.com/) enables the microphone for invited visitors.

1. Use LiveKit Cloud Build for media, Deepgram signup credit for speech and Groq Free for tool calls. Enable Groq Zero Data Retention before using its key. The demo's Deepgram requests opt out of model improvement and content retention. [LiveKit plans](https://livekit.com/pricing) · [Deepgram setup](https://developers.deepgram.com/guides/fundamentals/make-your-first-api-request) · [Groq data controls](https://console.groq.com/docs/your-data)
2. Create a Render Blueprint on `main` for the Free Docker service. Set the variables in the example file. Choose a random URL-safe `DEMO_INVITE` string of at least 32 characters. Render supplies the public origin. [Blueprint](../render.yaml) · [Environment variables](../.env.example)
3. Check `/health`. Share the service URL with `/#` followed by `DEMO_INVITE` privately. A loopback preview can use an ignored `.env` with `pnpm build` and `pnpm demo:hosted`.

The service gives each live visitor a fresh diary and private room, with one slot, five minutes, and 12 turns. A second visitor sees the queue message. Recognition counts even if interrupted. When the quota runs low, the page offers the replay. The service records recognition and synthesis duration and model tokens. [Hosted verification](../bench/results/salon-render-s20.json)

For a Docker preview, use `docker build -t voice-toolkit-demo .` and `docker run --rm -p 127.0.0.1:7870:7870 --env-file .env -e PORT=7870 -e PUBLIC_ORIGIN=http://127.0.0.1:7870 voice-toolkit-demo`. Open `http://127.0.0.1:7870/#` followed by your invitation. `pnpm demo:replay` serves the static replays locally and `pnpm check:pages` checks all three in Chrome.

## Repo boundaries

- `packages/action-server` owns host action definitions and execution. `packages/agent-core` owns worker orchestration and providers. `packages/browser-sdk` owns the web client. `packages/salon-desk` owns the sample, its fixture, host actions and pages.
- Markdown has a named allowlist and line caps. Keep the landing page within 250 lines, the owner guide within 100, and package READMEs within 60. The roadmap, Architecture, Benchmarks, community policies, PR template and repository skills have caps in the checker. Keep each decision entry to six lines. [Documentation policy](../scripts/check-docs.ts)
- Keep working notes, launch drafts, transcripts, session logs and generated API documentation out of the repository. Put working notes in ignored `.notes/`.
- Keep source files under 400 lines and record every new dependency in the decision log. Close a session with verified checks and evidence for its gate. [Workspace rules](../AGENTS.md) · [Roadmap](ROADMAP.md)

## Risks

- Local model accuracy depends on the names, time expressions and tools in the prompt. Use recorded scenarios to catch behavior changes and validate a model separately on live local runs.
- The salon's first-audio latency is above the target. Recognition, model, tool and synthesis timings are measured separately to show where a turn spends time. [Benchmark method](BENCHMARKS.md#benchmark-the-salon-desk-in-a-browser)
- Media adapter regressions can interrupt playback. Pin dependencies and keep the real browser and synthetic audio checks.
- Provider quotas and free-plan limits can change. The sample caps live usage and points to static replays when capacity is unavailable. [Render free-plan limits](https://render.com/docs/free) · [Groq rate limits](https://console.groq.com/docs/rate-limits)

## Design references

- [LiveKit on cascaded and realtime pipelines](https://livekit.com/blog/realtime-vs-cascade) · [Deepgram on voice architectures](https://deepgram.com/blog/speech-to-speech-vs-cascade-voice-agent-architecture)
- [LiveKit tool design](https://docs.livekit.io/agents/logic/tools/design/) · [Vapi client tools](https://docs.vapi.ai/tools/client-side-websdk) · [ElevenLabs agent testing](https://elevenlabs.io/docs/agents-platform/customization/agent-testing)
- [RDNA4 Vulkan and ROCm comparison](https://runaihome.com/blog/rdna4-vulkan-vs-rocm-local-llm-benchmark-2026/) · [AMD Windows compatibility](https://rocm.docs.amd.com/projects/radeon-ryzen/en/latest/docs/compatibility/compatibilityrad/windows/windows_compatibility.html)
