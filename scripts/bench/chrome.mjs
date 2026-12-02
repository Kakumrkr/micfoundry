import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { setTimeout as delay } from "node:timers/promises";

export function launch(executable, args, onLine, env = process.env) {
  const child = spawn(executable, args, {
    env,
    stdio: ["ignore", "pipe", "pipe"],
    windowsHide: true,
  });
  const recent = [];
  let error;
  child.on("error", (cause) => {
    error = cause;
  });
  for (const stream of [child.stdout, child.stderr]) {
    createInterface({ input: stream }).on("line", (line) => {
      recent.push(line.replace(/#\S+/g, "#[redacted]"));
      if (recent.length > 10) recent.shift();
      onLine(line);
    });
  }
  return {
    check() {
      if (error) throw error;
      if (child.exitCode !== null)
        throw new Error(
          `${executable} exited (${child.exitCode})\n${recent.join("\n")}`,
        );
    },
    close() {
      if (!child.pid || child.exitCode !== null) return;
      if (process.platform === "win32")
        spawnSync("taskkill.exe", ["/pid", String(child.pid), "/t", "/f"], {
          stdio: "ignore",
          windowsHide: true,
        });
      else child.kill();
    },
  };
}

export async function waitFor(read, description, timeout = 30_000) {
  const deadline = performance.now() + timeout;
  do {
    const value = await read();
    if (value) return value;
    await delay(50);
  } while (performance.now() < deadline);
  throw new Error(`Timed out waiting for ${description}`);
}

function browserPath() {
  if (process.platform !== "win32")
    return [process.env.CHROME_PATH, "/usr/bin/google-chrome", "/usr/bin/chromium", "/opt/google/chrome/chrome"].filter(Boolean).find(existsSync);
  return [
    process.env.ProgramFiles,
    process.env["ProgramFiles(x86)"],
    process.env.LOCALAPPDATA,
  ]
    .filter(Boolean)
    .flatMap((root) => [
      join(root, "Google/Chrome/Application/chrome.exe"),
      join(root, "Microsoft/Edge/Application/msedge.exe"),
    ])
    .find(existsSync);
}

export async function openChrome(url, executable = browserPath(), { prepare, ready } = {}) {
  if (!executable)
    throw new Error(
      "Install Chrome or Edge, or pass --browser with its executable path.",
    );
  const profile = mkdtempSync(resolve(".notes/bench/chrome-"));
  let port;
  const browser = launch(
    executable,
    [
      "--headless",
      "--disable-dev-shm-usage",
      "--disable-extensions",
      "--no-first-run",
      "--disable-background-networking",
      "--disable-background-timer-throttling",
      "--autoplay-policy=no-user-gesture-required",
      "--remote-debugging-port=0",
      `--user-data-dir=${profile}`,
      "about:blank",
    ],
    (line) => {
      port ??= /DevTools listening on ws:\/\/127\.0\.0\.1:(\d+)/.exec(
        line,
      )?.[1];
    },
  );
  let socket;
  const close = () => {
    socket?.close();
    browser.close();
    rmSync(profile, { recursive: true, force: true, maxRetries: 4 });
  };
  try {
    await waitFor(() => {
      browser.check();
      return port;
    }, "Chrome DevTools");
    const base = `http://127.0.0.1:${port}`;
    const [target] = await (
      await fetch(`${base}/json/list`, {
        signal: AbortSignal.timeout(5_000),
      })
    ).json();
    socket = new WebSocket(target.webSocketDebuggerUrl);
    await once(socket, "open", { signal: AbortSignal.timeout(5_000) });
    let id = 0;
    const errors = [];
    const pending = new Map();
    socket.addEventListener("message", ({ data }) => {
      const message = JSON.parse(data);
      pending.get(message.id)?.(message);
      if (message.method === "Runtime.exceptionThrown") errors.push(message.params.exceptionDetails.exception?.description ?? message.params.exceptionDetails.text);
      if (message.method === "Runtime.consoleAPICalled" && message.params.type === "error") errors.push(message.params.args.map(({ value, description }) => value ?? description).join(" "));
      if (message.method === "Log.entryAdded" && message.params.entry.level === "error") errors.push(message.params.entry.text);
    });
    function call(method, params = {}) {
      const request = ++id;
      return new Promise((done, fail) => {
        const timer = setTimeout(() => {
          pending.delete(request);
          fail(new Error(`Chrome did not answer ${method}`));
        }, 10_000);
        pending.set(request, (message) => {
          clearTimeout(timer);
          pending.delete(request);
          if (message.error) fail(new Error(message.error.message));
          else done(message.result);
        });
        try {
          socket.send(JSON.stringify({ id: request, method, params }));
        } catch (cause) {
          clearTimeout(timer);
          pending.delete(request);
          fail(cause);
        }
      });
    }
    async function evaluate(fn, ...args) {
      const { result, exceptionDetails } = await call("Runtime.evaluate", {
        expression: `(${fn})(...${JSON.stringify(args)})`,
        awaitPromise: true,
        returnByValue: true,
        userGesture: true,
      });
      if (exceptionDetails)
        throw new Error(
          exceptionDetails.exception?.description ?? exceptionDetails.text,
        );
      return result.value;
    }
    const version = await call("Browser.getVersion");
    await call("Page.enable");
    await call("Runtime.enable");
    await call("Log.enable");
    await prepare?.({ call, evaluate });
    const navigation = await call("Page.navigate", { url });
    if (navigation.errorText) throw new Error(`Sample navigation failed: ${navigation.errorText}`);
    try {
      await waitFor(
        () => evaluate(ready ?? (() => typeof document.querySelector("#connect")?.onclick === "function")),
        "sample page",
      );
    } catch (cause) {
      throw new Error(`Sample page did not initialize${errors.length ? ` (${errors.join("; ")})` : ""}`, { cause });
    }
    return { call, close, evaluate, errors, version: version.product };
  } catch (cause) {
    close();
    throw cause;
  }
}

export async function connectSample(page, readyText = "Ready") {
  await page.evaluate(() => {
    navigator.mediaDevices.getUserMedia = async () => {
      const context = new AudioContext({ sampleRate: 24_000 });
      await context.resume();
      const mic = context.createMediaStreamDestination();
      window.voiceBench = { context, micInput: mic };
      return mic.stream;
    };
    document.querySelector("#connect").click();
  });
  await waitFor(
    () =>
      page.evaluate(
        (expectedStatus) =>
          document.querySelector("#status").textContent === expectedStatus &&
          !!document.querySelector("#audio audio")?.srcObject,
        readyText,
      ),
    "sample room and audio track",
  );
  await page.evaluate(() => {
    const state = window.voiceBench;
    const { context } = state;
    const meter = context.createAnalyser();
    context
      .createMediaStreamSource(document.querySelector("#audio audio").srcObject)
      .connect(meter);
    const samples = new Float32Array(meter.fftSize);
    setInterval(() => {
      if (state.released == null || state.firstAudio != null) return;
      meter.getFloatTimeDomainData(samples);
      if (samples.some((sample) => Math.abs(sample) > 0.01))
        state.firstAudio = context.currentTime;
    }, 10);
  });
}

export async function startUtterance(page, encoded) {
  await click(page, "#talk");
  await waitFor(
    () =>
      page.evaluate(
        () => document.querySelector("#status").textContent === "Listening…",
      ),
    "microphone enable",
  );
  await page.evaluate((base64) => {
    const state = window.voiceBench;
    const { context } = state;
    state.released = state.firstAudio = null;
    const pcm = new Int16Array(Uint8Array.fromBase64(base64).buffer);
    const clip = context.createBuffer(1, pcm.length, context.sampleRate);
    clip.copyToChannel(
      Float32Array.from(pcm, (sample) => sample / 32768),
      0,
    );
    const source = context.createBufferSource();
    source.buffer = clip;
    // Send the fixture to the exact destination used by the browser SDK's microphone.
    source.connect(state.micInput);
    const start = context.currentTime + 0.1;
    state.clipEnd = start + clip.duration;
    source.start(start);
  }, encoded);
  await waitFor(
    () =>
      page.evaluate(() => {
        const state = window.voiceBench;
        return state.context.currentTime >= state.clipEnd + 0.15;
      }),
    "end of input audio",
  );
  await page.evaluate(() => {
    const state = window.voiceBench;
    state.released = state.context.currentTime;
    document.querySelector("#talk").click();
  });
}

export function click(page, selector) {
  return page.evaluate(
    (target) => document.querySelector(target).click(),
    selector,
  );
}

export function sampleState(page) {
  return page.evaluate(() => {
    const text = (selector) => document.querySelector(selector).textContent;
    const { firstAudio, released, clipEnd } = window.voiceBench;
    return {
      status: text("#status"),
      reply: text("#assistant-caption"),
      view: document.querySelector("[data-view][aria-pressed=true]").dataset
        .view,
      board: text("#board"),
      decision: text("#decision-result"),
      card: document.querySelector("#confirmation").hidden
        ? null
        : {
            name: text("#confirmation p"),
            input: JSON.parse(text("#confirmation pre")),
          },
      clipEndToBrowserAudioMs:
        firstAudio == null ? null : Math.round((firstAudio - clipEnd) * 1000),
      releaseToBrowserAudioMs:
        firstAudio == null ? null : Math.round((firstAudio - released) * 1000),
    };
  });
}
