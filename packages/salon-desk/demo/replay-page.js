export function mountReplay(replays, { reset, current, ready, render, failed }) {
  if (!replays) return undefined;
  const select = document.getElementById("replays");
  const play = document.getElementById("play-replay");
  document.getElementById("replay-controls").hidden = false;
  select.replaceChildren(...replays.map(({ title, id }) => new Option(title, id)));
  const selected = () => replays.find(({ id }) => id === select.value);
  select.onchange = () => { play.textContent = "Play replay"; void reset(); };
  play.onclick = async () => {
    select.disabled = play.disabled = true;
    try {
      await ready();
      await reset();
      const { session, client } = current();
      const { recording, timeline, decision } = session.recorded;
      await client.connect();
      for (const [index, { request }] of recording.exchanges.entries()) {
        if (session !== current().session) return;
        await client.submitText(request.text);
        if (session !== current().session) return;
        render(timeline[index]);
        await new Promise((resolve) => setTimeout(resolve, index === 0 && decision ? 1_100 : 1_800));
      }
      if (session !== current().session) return;
      if (decision) {
        await client.decide(client.getSnapshot().confirmation, "yes");
        render(decision.events);
      }
      play.textContent = "Replay again";
    } catch (error) {
      failed(error);
    } finally {
      select.disabled = play.disabled = false;
    }
  };
  return selected;
}
