# Voice Toolkit

## What is our goal?

We want a signed-in staff member to be able to do their work by speaking to a web app. A developer will add a microphone button and tell the toolkit which tasks their app supports. Pepper is the first intended host. A separate sample app will let anyone try the experience.

Imagine a receptionist saying, **“Move Priya’s 3 PM appointment to 4.”** The app should find the appointment in that receptionist’s workplace. If two people match, it should ask which Priya they mean. Once the appointment is clear, it should show and read back the exact change. A spoken “yes” or a tap should move it once, even if the connection drops and retries. The receptionist should see the updated calendar and have a short window to undo the move.

```mermaid
flowchart TD
    A["Staff member speaks in the app"] --> B["Browser sends audio and what is on screen"]
    B --> C["Voice worker turns speech into text and proposes a task"]
    C --> D["Action server checks the user's permissions and finds the record"]
    D --> E["Staff member sees and hears the proposed change"]
    E -->|Confirms these details| F["Action server updates the host app once"]
    E -->|Corrects the details| C
    F --> G["Calendar updates and the user hears the result"]
```

**What makes this safe?** The host app supplies the staff member’s identity, workplace and permissions. Each workplace’s data stays separate. Changing the proposed time or person requires fresh confirmation. Audio storage is off by default, transcripts require the host’s opt-in, and the default provider policy requires a promise against training on app data.

**Planned technology** | **What it will do**
--- | ---
JavaScript browser SDK and React hooks | Give developers ready-made controls for the microphone, live captions and confirmation card. The page can tell the assistant what is selected and report back when a screen action finishes.
WebRTC and LiveKit Agents for Node | Carry live audio between the browser and the voice worker. Silero voice activity detection and a turn model help the worker tell when someone speaks, pauses or interrupts.
Whisper via whisper.cpp | Turn speech into written words. The local benchmark compares this GPU recognizer with Nemotron running on the CPU.
Qwen served by llama.cpp | Read the words and propose an action with details such as the appointment and new time. Vulkan lets the local software use the AMD RX 9070 XT graphics card.
Action server | Run inside the host app’s backend. The developer supplies actions such as looking up an opening, booking it or cancelling it. The server controls access, confirmation, retries, status and undo.
Kokoro | Turn the reply text into speech so the staff member can hear the result.
Cloudflare Pages, LiveKit Cloud, Deepgram and Groq | Planned demo setup. Pages serves the website, LiveKit connects the audio, Deepgram can transcribe speech, and Groq can run the language model. The budget goal is $0.

**What counts as a finished first release?** A developer can launch the sample app with one command and follow a roughly ten-minute integration guide. A visitor can try the hosted demo or watch a short video. Anyone can rerun the public benchmark to see how often the toolkit chooses the correct action and how long each stage takes. Replayed requests should check the actual app records and screen changes. The response target is first audio within 0.8 seconds on a typical turn and within 1.5 seconds on 95% of turns.

## What have we built so far?

**A host app can now carry out a confirmed change in text.** An inventory app can show the proposed item and new name, record the user's yes and rename the item once. If the user edits the name, the earlier yes no longer works. After a reconnect, the host can look up what happened and offer undo when the action supports it. [Host integration example](packages/action-server/README.md)

**Package** | **What works today**
--- | ---
`action-server` | Publishes action descriptions, checks inputs, ties confirmation to the displayed proposal, runs host handlers, and tracks execution and undo.
`agent-core` | Package skeleton. The separate local benchmark can already recognize a synthetic staff request, generate a reply and speak it.
`browser-sdk` | Package skeleton. The staff microphone and confirmation card are planned.

**Technology in use today** | **What it already does for us**
--- | ---
pnpm 11.25 and its lockfile | Manage all three packages in one repository and install the same dependency versions locally and in CI.
TypeScript and `@types/node` | Check the types used in the code before it runs. TypeScript compiles the packages to JavaScript. The Node definitions also catch mistakes when our check scripts use Node’s APIs.
Node.js 24 and its test runner | Run the scripts and check the documentation rules, dependency licenses and published benchmark calculations.
JSON Schema and Ajv | The app describes the fields an action accepts. Ajv reads those rules and checks proposed values against them.
SQLite in Node.js | Keeps a local record of each proposal, its current status and its audit history. A worker reopening the same file can see whether execution already started.
Model Context Protocol (MCP) | Gives clients a standard way to discover an action’s name, description and accepted fields.
Biome | Checks the code for lint problems, such as suspicious or error-prone patterns.
Git, GitHub and GitHub Actions | Git records changes, GitHub hosts the repository, and Actions runs the same checks on fresh Windows and Linux machines.
whisper.cpp and Nemotron | Recognize the same four synthetic appointment requests. Whisper uses the Radeon GPU through Vulkan. Nemotron listens in small chunks on the Ryzen CPU through sherpa-onnx, a local speech runtime.
llama.cpp and Qwen3.5-9B | Run the language model on the Radeon GPU. For this test it asks a short clarifying question about the recognized request.
Kokoro and ONNX Runtime | Generate the test voices and speak the model’s reply on the CPU. The script records when the first audio becomes available and discards the audio after the run.

```mermaid
flowchart LR
    A["Validate and save the proposed change"] --> B["Show the exact inputs"]
    B -->|Correction| A
    B -->|No| C["Cancel"]
    B -->|Yes to this proposal| D["Record that execution started"]
    D --> E["Run the host action once"]
    E --> F["Save the result and undo deadline if available"]
    F -->|User confirms undo in time| G["Run the host reversal once"]
```

**What the safety tests checked.** Two connections retried the same confirmed rename and undo. The handler changed the item once and restored its original name once. A correction invalidated the previous confirmation. Tests also checked decline, sensitive reads, undo expiry and the order of audit events. In a separate test a worker exited after changing a file. The surviving host could report the uncertain outcome and a retry left the file untouched. [Safety tests](packages/action-server/test/execution.test.mjs)

**How we measured a turn on this PC**

```mermaid
flowchart LR
    A["Known end of a synthetic request"] --> B["Finish recognizing the words"]
    B --> C["Qwen generates a short reply"]
    C --> D["Kokoro returns the first audio"]
```

**What the stopwatch showed.** We replayed four English requests five times per recognizer. Whisper on the Radeon matched the reference words on all 20 trials. Nemotron on the CPU matched 15, missing the same request on each repeat. Whisper is our starting choice for short staff commands. Longer requests and real staff voices still need testing.

| Stage with Whisper, Qwen and Kokoro | Typical turn (median) | 95th percentile |
| --- | ---: | ---: |
| Finish recognizing speech after the clip ends | 25 ms | 30 ms |
| Wait for Qwen’s first reply text | 81 ms | 87 ms |
| Generate the entire text reply, including that first text | 186 ms | 192 ms |
| Turn the reply into its first audio chunk | 2.32 s | 3.06 s |
| **From the end of the clip to the first audio chunk** | **2.54 s** | **3.28 s** |

Voice generation accounts for most of the wait. The local run already exceeds our 0.8 s median and 1.5 s p95 goals, before browser audio, turn detection or app actions enter the picture. [Measured trials](bench/results/rx-9070-xt.json) · [Run it again](README.md#reproduce-the-local-benchmark)

**Next milestone.** Session 4 will mount the executor in a host backend and bind every request to the signed-in user's permissions and workplace. Its tests must show that a request for another tenant's data is denied. The synthesis delay remains open for voice integration.
