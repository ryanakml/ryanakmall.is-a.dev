/** @typedef {'loading' | 'ready' | 'stale' | 'unavailable'} Status */
/** @template T @typedef {{status: Status, data: T | null, updatedAt: string | null}} Feed */
/** @typedef {{title: string, artist: string, artworkUrl: string | null, isPlaying: boolean, listenedAt: string | null}} Track */
/** @typedef {{track: Track | null}} ListeningData */
/** @typedef {{date: string, count: number, level: number}} Day */
/** @typedef {{username: string, start: string, end: string, weeks: (Day | null)[][]}} CalendarData */
/** @typedef {{entranceVariants: object, transformTemplate: (transform: unknown, generated: string) => string}} Entrance */
/** @typedef {{date: string, left: number, top: number}} Tooltip */

const UTC_DAY = 86_400_000;
const shortDate = new Intl.DateTimeFormat("en-US", { month: "short", day: "numeric", year: "numeric", timeZone: "UTC" });
const monthName = new Intl.DateTimeFormat("en-US", { month: "short", timeZone: "UTC" });
const number = new Intl.NumberFormat("en-US");

/** @param {Day} day */
function tooltipLabel(day) {
  return `${shortDate.format(new Date(day.date))} · ${number.format(day.count)} ${day.count === 1 ? "contribution" : "contributions"}`;
}

/** @param {import('react').KeyboardEvent<HTMLElement>} event @param {Day} day */
function navigateDay(event, day) {
  const steps = { ArrowLeft: -7, ArrowRight: 7, ArrowUp: -1, ArrowDown: 1 };
  const step = steps[/** @type {keyof typeof steps} */ (event.key)];
  if (!step) return;
  event.preventDefault();
  const date = new Date(Date.parse(day.date) + step * UTC_DAY).toISOString().slice(0, 10);
  const next = event.currentTarget.closest(".github-calendar")?.querySelector(`[data-day="${date}"]`);
  if (next instanceof HTMLElement) next.focus();
}

/** @param {typeof import('react')} React @param {{section: import('react').ElementType}} motion */
export function createActivitySections(React, motion) {
  const { createElement: h, useEffect, useState } = React;

  /** @template T @param {string} endpoint @param {number} interval @returns {Feed<T>} */
  function useFeed(endpoint, interval) {
    const [feed, setFeed] = useState(/** @type {Feed<T>} */ ({ status: "loading", data: null, updatedAt: null }));

    useEffect(() => {
      const controller = new AbortController();
      let timer = 0;
      let refreshing = false;
      let nextAt = 0;

      function schedule() {
        window.clearTimeout(timer);
        if (!document.hidden && !controller.signal.aborted) {
          timer = window.setTimeout(refresh, Math.max(0, nextAt - Date.now()));
        }
      }

      async function refresh() {
        if (refreshing || document.hidden || controller.signal.aborted) return;
        refreshing = true;
        const request = new AbortController();
        const cancelRequest = () => request.abort();
        controller.signal.addEventListener("abort", cancelRequest, { once: true });
        const deadline = window.setTimeout(cancelRequest, 9000);
        let delay = interval;
        try {
          const response = await fetch(endpoint, { signal: request.signal, cache: "no-store" });
          if (!response.ok) throw new Error("Activity unavailable");
          const next = /** @type {Feed<T>} */ (await response.json());
          if (next.status === "loading") delay = 2000;
          if (!controller.signal.aborted) {
            setFeed((previous) => next.status === "loading" && !next.data && previous.data ? previous : next);
          }
        } catch {
          if (!controller.signal.aborted) {
            setFeed((previous) => ({ ...previous, status: previous.data ? "stale" : "unavailable" }));
          }
        } finally {
          window.clearTimeout(deadline);
          controller.signal.removeEventListener("abort", cancelRequest);
          refreshing = false;
          nextAt = Date.now() + delay;
          schedule();
        }
      }

      document.addEventListener("visibilitychange", schedule);
      schedule();
      return () => {
        controller.abort();
        window.clearTimeout(timer);
        document.removeEventListener("visibilitychange", schedule);
      };
    }, [endpoint, interval]);

    return feed;
  }

  /** @param {{url: string | null, isPlaying: boolean}} props */
  function AlbumArtwork({ url, isPlaying }) {
    const [failed, setFailed] = useState(false);
    return h("div", { className: "activity-artwork", "aria-hidden": true },
      url && !failed
        ? h("img", { src: url, alt: "", width: 48, height: 48, onError: () => setFailed(true) })
        : h("span", { className: "activity-waveform", "data-playing": isPlaying },
          [6, 12, 19, 10, 5].map((height, index) =>
            h("span", { key: height, style: { height, animationDelay: `${index * -150}ms` } }))));
  }

  /** @param {Entrance} props */
  function Listening({ entranceVariants, transformTemplate }) {
    const feed = /** @type {Feed<ListeningData>} */ (useFeed("/api/music", 10_000));
    const track = feed.data?.track;
    const stale = feed.status === "stale";
    const isPlaying = track?.isPlaying === true && !stale;
    const heading = stale ? "last known track" : isPlaying ? "now playing" : "last listened to";
    const message = feed.status === "loading" ? "Checking listening activity…" :
      feed.status === "unavailable" ? "Listening activity unavailable" : "No listening activity yet";

    return h(motion.section, {
      className: "work-section activity-listening",
      "aria-labelledby": "listening-heading",
      variants: entranceVariants,
      transformTemplate,
      initial: "hidden",
      whileInView: "visible",
      viewport: { once: true, amount: "some" },
      custom: 0,
    },
    h("h2", { className: "secondary", id: "listening-heading" }, heading,
      track && stale ? h("span", { className: "activity-note" }, " · update unavailable") : null),
    track ? h("div", { className: "activity-track", "aria-live": "polite" },
      h(AlbumArtwork, { key: track.artworkUrl ?? "missing", url: track.artworkUrl, isPlaying }),
      h("div", { className: "activity-track-copy" },
        h("span", { title: track.title }, track.title),
        h("span", { className: "secondary", title: track.artist }, track.artist))) :
      h("p", { className: "secondary activity-message", role: "status" }, message));
  }

  /** @param {Entrance} props */
  function Contributions({ entranceVariants, transformTemplate }) {
    const feed = /** @type {Feed<CalendarData>} */ (useFeed("/api/github", 300_000));
    const [tooltip, setTooltip] = useState(/** @type {Tooltip | null} */ (null));
    const [focusedDay, setFocusedDay] = useState(/** @type {string | null} */ (null));
    const weeks = feed.data?.weeks ?? [];
    const days = weeks.flat();
    const lastDay = days.findLast((day) => day !== null);
    const tooltipDay = tooltip && days.find((day) => day?.date === tooltip.date);
    const activeDay = focusedDay && days.some((day) => day?.date === focusedDay)
      ? focusedDay : lastDay?.date;
    const message = feed.status === "loading" ? "Checking contributions…" :
      feed.status === "unavailable" ? "Contributions unavailable" : "No contributions in this period";

    /** @param {HTMLElement} button @param {Day} day */
    function showTooltip(button, day) {
      const section = button.closest(".github-section")?.getBoundingClientRect();
      if (!section) return;
      const cell = button.getBoundingClientRect();
      setTooltip({ date: day.date, left: cell.left - section.left + cell.width / 2, top: cell.top - section.top });
    }

    const calendar = weeks.length ? h("div", { className: "github-scroll", onScroll: () => setTooltip(null) },
      h("div", { className: "github-calendar", role: "group", "aria-label": `Contributions by ${feed.data?.username}` },
        weeks.map((week, index) => {
          const firstOfMonth = week.find((day) => day?.date.endsWith("-01"));
          return h("div", { className: "github-week", key: index },
            h("span", { className: "github-month secondary", "aria-hidden": true },
              firstOfMonth && index < weeks.length - 2 ? monthName.format(new Date(firstOfMonth.date)) : ""),
            week.map((day, slot) => day ? h("button", {
              key: slot,
              type: "button",
              className: "github-day",
              "aria-label": tooltipLabel(day),
              "data-day": day.date,
              tabIndex: day.date === activeDay ? 0 : -1,
              onFocus: (event) => { setFocusedDay(day.date); showTooltip(event.currentTarget, day); },
              onBlur: () => setTooltip(null),
              onPointerEnter: (event) => showTooltip(event.currentTarget, day),
              onPointerLeave: (event) => {
                if (document.activeElement !== event.currentTarget) setTooltip(null);
              },
              onClick: (event) => showTooltip(event.currentTarget, day),
              onKeyDown: (event) => {
                if (event.key === "Escape") setTooltip(null);
                else navigateDay(event, day);
              },
            }, h("span", { "aria-hidden": true, className: `github-cell github-level-${day.level}` })) :
              h("span", { key: slot, className: "github-placeholder", "aria-hidden": true })));
        }))) : h("p", { className: "secondary activity-message", role: "status" }, message);

    return h(motion.section, {
      className: "work-section github-section activity-github",
      "aria-labelledby": "github-heading",
      variants: entranceVariants,
      transformTemplate,
      initial: "hidden",
      whileInView: "visible",
      viewport: { once: true, amount: "some" },
      custom: 1,
    }, h("h2", { className: "secondary", id: "github-heading" }, "github contribution",
      feed.data && feed.status === "stale" ? h("span", { className: "activity-note" }, " · updates paused") : null),
    calendar,
    tooltip && tooltipDay ? h("span", {
      className: "github-tooltip",
      "aria-hidden": true,
      style: { "--tooltip-x": `${tooltip.left}px`, top: tooltip.top },
    }, tooltipLabel(tooltipDay)) : null);
  }

  return { Listening, Contributions };
}
