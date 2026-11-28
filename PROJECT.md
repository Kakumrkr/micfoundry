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
Nemotron or whisper.cpp | Turn speech into written words. The local benchmark will compare these candidates on the project PC.
Qwen served by llama.cpp | Read the words and propose an action with details such as the appointment and new time. Vulkan lets the local software use the AMD RX 9070 XT graphics card.
Action server | Run inside the host app’s backend. The developer supplies actions such as looking up an opening, booking it or cancelling it. The server controls access, confirmation, retries, status and undo.
Kokoro | Turn the reply text into speech so the staff member can hear the result.
Cloudflare Pages, LiveKit Cloud, Deepgram and Groq | Planned demo setup. Pages serves the website, LiveKit connects the audio, Deepgram can transcribe speech, and Groq can run the language model. The budget goal is $0.

**What counts as a finished first release?** A developer can launch the sample app with one command and follow a roughly ten-minute integration guide. A visitor can try the hosted demo or watch a short video. Anyone can rerun the public benchmark to see how often the toolkit chooses the correct action and how long each stage takes. Replayed requests should check the actual app records and screen changes. The response target is first audio within 0.8 seconds on a typical turn and within 1.5 seconds on 95% of turns.

## What have we built so far?

**The development workspace works. The voice experience is still ahead.** Today a developer can download the project, install its pinned tools, compile all three packages and run the checks. Each package currently has an empty entry point. A staff member will first be able to try a spoken request once the voice worker, action handling and browser controls are implemented.

**Package** | **Where its future work belongs**
--- | ---
`browser-sdk` | In the browser, where the staff member speaks and sees the result.
`agent-core` | In the voice worker, where speech becomes a proposed task and the result becomes a spoken reply.
`action-server` | In the host app’s backend, where a permitted, confirmed change updates real records.

**Technology in use today** | **What it already does for us**
--- | ---
pnpm 11.25 and its lockfile | Manage all three packages in one repository and install the same dependency versions locally and in CI.
TypeScript and `@types/node` | Check the types used in the code before it runs. TypeScript compiles the packages to JavaScript. The Node definitions also catch mistakes when our check scripts use Node’s APIs.
Node.js 24 and its test runner | Run the project scripts and three policy tests. Those tests exercise the documentation limits, decision-entry limit and dependency-license rules.
Biome | Checks the code for lint problems, such as suspicious or error-prone patterns.
Git, GitHub and GitHub Actions | Git records changes, GitHub hosts the repository, and Actions runs the same checks on fresh Windows and Linux machines.

```mermaid
flowchart LR
    A["Push to main or open a pull request"] --> B["Windows and Linux each install the locked tools"]
    B --> C["Check documentation and dependency licenses"]
    C --> D["Lint and compile TypeScript"]
    D --> E["Run policy tests"]
```

**Verified milestone.** Both platforms passed the Session 0 checks. Locally, `pnpm check` runs the same checks after installation. [Session 0 CI results](https://github.com/Kakumrkr/voice-toolkit/actions/runs/46085590732)

**Next milestone.** Measure speech recognition, language-model response and speech generation on the project PC. The result will be a repeatable benchmark and a file of measured timings. That is when we can first compare local performance with the response targets above.
