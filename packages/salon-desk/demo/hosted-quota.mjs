const units = { h: 3_600, m: 60, s: 1, ms: 0.001 };

function resetMs(header, fallback) {
  if (!header) return fallback;
  const parts = [...header.matchAll(/(\d+(?:\.\d+)?)(ms|h|m|s)/g)];
  if (parts.map(([part]) => part).join("") !== header) return fallback;
  return Math.ceil(parts.reduce((seconds, [, count, unit]) => seconds + Number(count) * units[unit], 0) * 1_000);
}

export function createHostedQuota(now = Date.now) {
  const limits = new Map();
  function update(bucket, remaining, minimum, reset) {
    if (remaining === null || !/^\d+$/.test(remaining)) return;
    const count = Number(remaining);
    if (count < minimum) limits.set(bucket, { until: now() + reset, state: count ? "low" : "exhausted" });
    else limits.delete(bucket);
  }
  function status() {
    let state;
    for (const [bucket, limit] of limits) {
      if (limit.until <= now()) limits.delete(bucket);
      else if (limit.state === "exhausted") return "exhausted";
      else state = "low";
    }
    return state;
  }
  return {
    status,
    groq(send = fetch) {
      return async (request) => {
        if (status()) throw new Error("Free voice quota is limited");
        const response = await send(request);
        const { headers } = response;
        update("requests", headers.get("x-ratelimit-remaining-requests"), 4,
          resetMs(headers.get("x-ratelimit-reset-requests"), 60_000));
        update("tokens", headers.get("x-ratelimit-remaining-tokens"), 1_500,
          resetMs(headers.get("x-ratelimit-reset-tokens"), 60_000));
        if (response.status === 429) {
          const retry = Number(headers.get("retry-after"));
          update("retry", "0", 1, retry > 0 ? retry * 1_000 : 60_000);
        }
        return response;
      };
    },
  };
}
