const $ = (id) => document.getElementById(id);
const dates = Array.from({ length: 7 }, (_, i) => new Date(Date.UTC(2026, 11, 7 + i)));
const dateText = (date, options) => new Intl.DateTimeFormat("en-GB", { ...options, timeZone: "UTC" }).format(date);
const number = (time) => {
  const [hour, minute] = time.split(":").map(Number);
  return hour * 60 + minute;
};
const display = (minute) => {
  const hour = Math.floor(minute / 60);
  const suffix = hour < 12 ? "AM" : "PM";
  return `${hour % 12 || 12}${minute % 60 ? `:${String(minute % 60).padStart(2, "0")}` : ""} ${suffix}`;
};
const reduced = matchMedia("(prefers-reduced-motion: reduce)");
function item(tag, className, text) {
  const node = document.createElement(tag);
  if (className) node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function createCalendar() {
  let day = "2026-12-07";
  let diary;
  let preview;
  const calendar = $("calendar");
  for (const date of dates) {
    const value = date.toISOString().slice(0, 10);
    const button = item("button", "", dateText(date, { weekday: "short" }));
    button.dataset.day = value;
    button.setAttribute("aria-label", dateText(date, { weekday: "long", day: "numeric", month: "long" }));
    button.append(item("span", "", dateText(date, { day: "numeric" })));
    button.onclick = () => {
      day = value;
      render();
    };
    $("days").append(button);
  }

  function timeParts(instant) {
    const parts = new Intl.DateTimeFormat("sv-SE", {
      timeZone: diary.tenant.timeZone,
      year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
    }).format(new Date(instant));
    const [localDay, wall] = parts.split(" ");
    return { localDay, minute: number(wall) };
  }

  function block(booking, first, ghost = false) {
    const { minute } = timeParts(booking.startsAt);
    const length = (Date.parse(booking.endsAt) - Date.parse(booking.startsAt)) / 60_000;
    const node = item("article", `booking${ghost ? " ghost" : ""}${length < 40 ? " compact" : ""}`);
    if (ghost) node.dataset.ghost = "";
    else node.dataset.booking = booking.id;
    node.dataset.start = String(minute);
    node.style.setProperty("--slot", (minute - first) / 15);
    node.style.setProperty("--length", length / 15);
    const time = display(minute);
    node.setAttribute("aria-label", `${ghost ? "Preview: " : ""}${booking.client}, ${booking.service} at ${time}`);
    const name = item("strong", "", booking.client);
    node.append(name);
    if (length >= 40) node.append(item("span", "", ghost ? `Preview · ${time}` : `${time} · ${booking.service}`));
    return node;
  }

  function render(animateId) {
    if (!diary) return;
    const old = animateId && calendar.querySelector(`[data-booking="${CSS.escape(animateId)}"]`)?.getBoundingClientRect();
    const date = new Date(`${day}T00:00:00Z`);
    const opening = diary.hours.find(({ weekday }) => weekday === date.getUTCDay());
    const first = Math.min(540, opening ? number(opening.opens) : 540);
    const last = Math.max(1080, opening ? number(opening.closes) : 1080);
    const slots = (last - first) / 15;
    const bookings = diary.bookings.filter((entry) => timeParts(entry.startsAt).localDay === day);
    for (const button of $("days").children)
      button.setAttribute("aria-pressed", String(day === button.dataset.day));
    $("diary-date").textContent = dateText(date, { weekday: "long", day: "numeric", month: "long" });
    $("time-zone").textContent = diary.tenant.timeZone.replaceAll("_", " ");
    $("booking-count").textContent = `${bookings.length} ${bookings.length === 1 ? "booking" : "bookings"}`;
    $("empty-day").hidden = bookings.length > 0;
    $("empty-detail").textContent = opening ? "The diary is clear for this day." : "The salon is closed.";
    calendar.style.setProperty("--slots", slots);
    calendar.style.setProperty("--staff-count", diary.staff.length);
    calendar.replaceChildren(item("div"));
    const timeLabels = item("div", "hours");
    for (let minute = first; minute <= last; minute += 60) {
      const label = item("time", "", display(minute));
      label.style.setProperty("--slot", (minute - first) / 15);
      timeLabels.append(label);
    }
    for (const [index, staff] of diary.staff.entries()) {
      const heading = item("div", `staff-heading staff-${index}`);
      heading.append(item("span", "staff-dot"), item("span", "", staff.name));
      calendar.append(heading);
    }
    calendar.append(timeLabels);
    for (const [index, staff] of diary.staff.entries()) {
      const off = diary.daysOff.some((entry) => entry.staffId === staff.id && entry.day === day);
      const lane = item("div", `lane staff-${index}${off ? " off" : ""}`);
      for (let slot = 4; slot <= slots; slot += 4) {
        const line = item("i", "hour-line");
        line.style.setProperty("--slot", slot);
        lane.append(line);
      }
      if (off) {
        lane.dataset.off = staff.id;
        lane.append(item("span", "off-label", "Day off"));
      }
      for (const entry of bookings.filter(({ staffId }) => staffId === staff.id)) {
        const element = block(entry, first);
        if (preview?.before?.id === entry.id) element.classList.add("pending");
        lane.append(element);
      }
      const after = preview?.after;
      if (after?.staffId === staff.id && after.status !== "cancelled" && timeParts(after.startsAt).localDay === day)
        lane.append(block(after, first, true));
      calendar.append(lane);
    }
    if (day === diary.now.day && diary.now.minutes >= first && diary.now.minutes <= last) {
      const line = item("div", "current-line");
      line.style.setProperty("--now-slot", (diary.now.minutes - first) / 15);
      line.setAttribute("aria-label", `Demo time ${display(diary.now.minutes)}`);
      calendar.append(line);
    }
    const moved = old && calendar.querySelector(`[data-booking="${CSS.escape(animateId)}"]`);
    if (moved && !reduced.matches) {
      const next = moved.getBoundingClientRect();
      const glide = moved.animate([
        { transform: `translate(${old.left - next.left}px, ${old.top - next.top}px)`, zIndex: 4 },
        { transform: "none", zIndex: 4 },
      ], { duration: 290, easing: "cubic-bezier(.2,.8,.3,1)" });
      glide.finished.then(() => {
        if (!reduced.matches)
          moved.animate([{ boxShadow: "0 0 0 1px var(--staff-ink)" }, { boxShadow: "0 0 0 5px transparent" }], 260);
      }).catch(() => {});
    }
  }

  return {
    get day() { return day; },
    setDiary(value, animateId) { diary = value; render(animateId); },
    setPreview(value) { if (preview !== value) { preview = value; render(); } },
    resetDay() { day = dates[0].toISOString().slice(0, 10); render(); },
  };
}
