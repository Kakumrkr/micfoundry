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

**You can now hold a button in a browser on this PC, ask a question and hear the local model answer.** The demo runs one private room with microphone access and no host actions. [Launch the demo](README.md#run-the-push-to-talk-demo-on-windows)

A signed-in staff member can also carry out a confirmed change in text through their host app. An inventory app can show the proposed item and new name, record the user's yes and rename the item once. If the user edits the name, the earlier yes no longer works. After a reconnect, the host can look up what happened and offer undo when the action supports it. [Host integration example](packages/action-server/README.md)

**Package** | **What works today**
--- | ---
`action-server` | Checks the host session and permissions. Hosts can match a name against visible records, clarify which record was meant and turn workplace dates and times into exact instants. Each user’s proposals, results and audit history stay within their workplace.
`agent-core` | Sends a staff member’s text and available actions to local Qwen. It can look up an item, use the returned ID in a rename proposal and hand the exact change to the host for confirmation. [Run a text turn](packages/agent-core/README.md)
`browser-sdk` | The demo page connects a microphone, sends speech while the button or space bar is held and plays the reply.

**Technology in use today** | **What it already does for us**
--- | ---
Node 24, TypeScript and pnpm | Build the packages and run the same checks locally and in CI.
JSON Schema and Ajv | The app describes the fields an action accepts. Ajv reads those rules and checks proposed values against them.
SQLite in Node.js | Keeps a local record of each proposal, its current status and its audit history. A worker reopening the same file can see whether execution already started.
Model Context Protocol (MCP) | Gives clients a standard way to discover an action’s name, description and accepted fields.
whisper.cpp and Nemotron | Recognize the same four synthetic appointment requests. Whisper uses the Radeon GPU through Vulkan. Nemotron listens in small chunks on the Ryzen CPU through sherpa-onnx, a local speech runtime.
llama.cpp and Qwen3.5-9B | Run the language model on the Radeon GPU. For this test it asks a short clarifying question about the recognized request.
Kokoro and ONNX Runtime | Generate the test voices and speak the model’s reply on the CPU. The script records when the first audio becomes available and discards the audio after the run.

```mermaid
flowchart LR
    V["Hold to talk in browser"] --> L["LiveKit carries microphone audio to worker"]
    L --> W["Whisper recognizes the request"]
    W --> QW["Qwen answers the local demo question"]
    QW --> K["Kokoro speaks through LiveKit to browser"]
    T["Staff member types a host request"] --> M["Local model proposes a lookup"]
    M --> H["Host verifies the session and current permissions"]
    H --> R["Look up visible records and resolve workplace time when needed"]
    R -->|Multiple matches| Q["Ask which record or time the user means"]
    Q --> R
    R -->|Returns matching ID to model| P["Model proposes the change using that ID"]
    P --> A
    A["Save the proposal in this workplace and user’s journal"] --> B["Show the exact inputs"]
    B -->|Correction| A
    B -->|No| C["Cancel"]
    B -->|Yes to this proposal| D["Record that execution started"]
    D --> E["Run once with the signed-in user’s access"]
    E --> F["Save the result and undo deadline if available"]
    F -->|User confirms undo in time| G["Run the host reversal once"]
```

**What the safety tests checked.** Two connections retried the same confirmed rename and undo. The handler changed the item once and restored its original name once. A correction invalidated the previous confirmation. Tests also checked decline, sensitive reads, undo expiry and the order of audit events. In a separate test a worker exited after changing a file. The surviving host could report the uncertain outcome and a retry left the file untouched. [Safety tests](packages/action-server/test/execution.test.mjs)

**What the access tests checked.** A second workplace reused the same user ID and request key. It could start its own proposal, while the first workplace’s status, audit and confirmation stayed private. Another user in the same workplace was also denied. Removing an action permission blocked a pending confirmation. The example host rejected a record ID from the other workplace and left the record untouched. [Mounted server tests](packages/action-server/test/server.test.mjs)

**What the resolver tests checked.** Two people named Priya produce two choices. “The second one” selects the person shown second even if the list has since reordered. A person who disappears from the user’s records cannot be selected. At the same instant, “today” can mean Sunday in Chicago and Monday in Kathmandu. When clocks change, a skipped time needs a correction and a repeated time gives two possible instants. [Resolver tests](packages/action-server/test/resolvers.test.mjs)

**What the stopwatch showed.** We replayed four English requests five times per recognizer. Whisper on the Radeon matched the reference words on all 20 trials. Nemotron on the CPU matched 15, missing the same request on each repeat. Whisper is our starting choice for short staff commands. Longer requests and real staff voices still need testing.

| Stage with Whisper, Qwen and Kokoro | Typical turn (median) | 95th percentile |
| --- | ---: | ---: |
| Finish recognizing speech after the clip ends | 25 ms | 30 ms |
| Wait for Qwen’s first reply text | 81 ms | 87 ms |
| Generate the entire text reply, including that first text | 186 ms | 192 ms |
| Turn the reply into its first audio chunk | 2.32 s | 3.06 s |
| **From the end of the clip to the first audio chunk** | **2.54 s** | **3.28 s** |

Voice generation accounts for most of the wait. The local run already exceeds our 0.8 s median and 1.5 s p95 goals, before browser audio, turn detection or app actions enter the picture. [Measured trials](bench/results/rx-9070-xt.json) · [Run it again](README.md#reproduce-the-local-benchmark)

**What the text scenarios checked.** On this PC, Qwen looked up “Desk lamp” and used the returned item ID to propose “Reading lamp.” The test host checked the exact proposal, confirmed it twice and observed one rename. CI replays scripted model replies through the same worker and host. It also checks that declining leaves the item unchanged and an ordinary lookup returns text. [Text scenarios](packages/agent-core/test/text.test.mjs)

**What the voice demo checked.** Chrome sent a synthetic microphone saying “Say hello.” The browser received “Hello, how can I assist you today?” A second turn worked on the same connection. Release to first decoded reply audio took 3.57 s and 3.52 s. Physical microphone and speaker quality remain untested.

**Next milestone.** Session 8 turns the browser demo into a reusable SDK with captions, a confirmation card, screen context, two-way UI actions and React hooks. Speech synthesis latency remains open.
