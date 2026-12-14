import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { inspect } from "node:util";
import { Feed, feedResponse } from "../api/_lib/feeds.ts";
import {
  Account,
  type Calendar,
  type Listening,
  UpstreamError,
  fetchCalendar,
  fetchContributions,
  fetchListenBrainz,
  fetchListening,
  githubAccount,
  lastfmAccount,
  normalizeCalendar,
  normalizeContributions,
  normalizeListening,
  requestJson,
} from "../api/_lib/providers.ts";

function calendarPayload(rows: Record<string, unknown>[]): Record<string, unknown> {
  return {
    data: {
      user: {
        contributionsCollection: {
          contributionCalendar: {
            weeks: [{ contributionDays: rows }],
          },
        },
      },
    },
  };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("ProviderTests", () => {
  it("listenbrainz reads playing_now and falls back to latest listen", async () => {
    const empty = { payload: { playing_now: true, listens: [] } };
    const release = "f1418001-7f1e-46af-bfdb-95faeded8841";
    const track = {
      track_name: "Song",
      artist_name: "Artist",
      mbid_mapping: { caa_release_mbid: release, caa_id: 32916450708 },
    };
    const current = { payload: { listens: [{ track_metadata: track }] } };
    const recent = { payload: { listens: [{ track_metadata: track, listened_at: 1700000000 }] } };

    const calls1: string[] = [];
    const res1 = await fetchListenBrainz("listener", async (input) => {
      calls1.push(String(input));
      return jsonResponse(current);
    });
    assert.deepEqual(res1.track, {
      title: "Song",
      artist: "Artist",
      isPlaying: true,
      listenedAt: null,
      artworkUrl: `https://coverartarchive.org/release/${release}/32916450708-250.jpg`,
    });
    assert.equal(calls1.length, 1);
    assert.ok(calls1[0].endsWith("/listener/playing-now"));

    const calls2: string[] = [];
    const responses2 = [empty, recent];
    const res2 = await fetchListenBrainz("listener", async (input) => {
      calls2.push(String(input));
      return jsonResponse(responses2.shift());
    });
    assert.ok(res2.track !== null);
    assert.equal(res2.track.isPlaying, false);
    assert.equal(res2.track.listenedAt, "2023-11-14T22:13:20Z");
    assert.ok(calls2[1].endsWith("/listener/listens?count=1"));

    const res3 = await fetchListenBrainz("listener", async () => jsonResponse(empty));
    assert.deepEqual(res3, { track: null });
  });

  it("lastfm prefers now playing then retains recent history", () => {
    const playing = {
      name: "  New song  ",
      artist: { "#text": "Artist" },
      "@attr": { nowplaying: "true" },
      image: [
        { size: "small", "#text": "https://lastfm.freetls.fastly.net/i/u/34s/cover.jpg" },
        { size: "large", "#text": "https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.jpg" },
        { size: "extralarge", "#text": "https://bad.invalid/artwork.jpg" },
      ],
    };
    const history = { name: "Old song", artist: "Artist", date: { uts: "1700000000" } };

    const res1 = normalizeListening({
      recenttracks: { track: [{ name: "Incomplete" }, history, playing] },
    });
    assert.deepEqual(res1.track, {
      title: "New song",
      artist: "Artist",
      isPlaying: true,
      listenedAt: null,
      artworkUrl: "https://lastfm-img.freetls.fastly.net/i/u/300x300/cover.jpg",
    });

    const res2 = normalizeListening({ recenttracks: { track: history } });
    assert.deepEqual(res2.track, {
      title: "Old song",
      artist: "Artist",
      isPlaying: false,
      listenedAt: "2023-11-14T22:13:20Z",
      artworkUrl: null,
    });

    assert.deepEqual(normalizeListening({ recenttracks: { track: [] } }), { track: null });
    assert.throws(
      () => normalizeListening({ error: 10, message: "not returned" }),
      (err: unknown) => err instanceof UpstreamError && /Last\.fm error 10/.test(err.message),
    );
  });

  it("lastfm request uses recent tracks and server key without following redirects", async () => {
    let seenUrl = "";
    let seenRedirect: RequestRedirect | undefined;
    await fetchListening(new Account("listener", "fixture-key"), async (input, init) => {
      seenUrl = String(input);
      seenRedirect = init?.redirect;
      return jsonResponse({ recenttracks: { track: [] } });
    });
    const url = new URL(seenUrl);
    assert.equal(url.hostname, "ws.audioscrobbler.com");
    assert.equal(url.searchParams.get("method"), "user.getRecentTracks");
    assert.equal(url.searchParams.get("api_key"), "fixture-key");
    assert.equal(seenRedirect, "manual");
  });

  it("requestJson rejects redirects and oversized payloads", async () => {
    await assert.rejects(
      () =>
        requestJson("https://example.invalid/secret", {
          fetchImpl: async () => new Response(null, { status: 302, headers: { Location: "https://evil.invalid" } }),
        }),
      (err: unknown) => err instanceof UpstreamError && /HTTP 302/.test(err.message),
    );

    const oversized = new Uint8Array(1_048_577).fill(97);
    await assert.rejects(
      () =>
        requestJson("https://example.invalid/big", {
          fetchImpl: async () => new Response(oversized, { status: 200 }),
        }),
      (err: unknown) => err instanceof UpstreamError && /response too large/.test(err.message),
    );
  });

  it("github keeps partial weeks and distinguishes missing from zero", () => {
    const rows = [
      { date: "2024-02-28", contributionCount: 4, contributionLevel: "SECOND_QUARTILE" },
      { date: "2024-02-29", contributionCount: 0, contributionLevel: "NONE" },
      { date: "2024-03-03", contributionCount: 9, contributionLevel: "FOURTH_QUARTILE" },
      { date: "2024-03-06", contributionCount: 99, contributionLevel: "FOURTH_QUARTILE" },
    ];
    const result = normalizeCalendar(calendarPayload(rows), "owner", "2024-02-28", "2024-03-04");
    assert.deepEqual(result.weeks, [
      [
        null,
        null,
        null,
        { date: "2024-02-28", count: 4, level: 2 },
        { date: "2024-02-29", count: 0, level: 0 },
        null,
        null,
      ],
      [{ date: "2024-03-03", count: 9, level: 4 }, null, null, null, null, null, null],
    ]);

    assert.throws(
      () => normalizeCalendar({ errors: [{ message: "upstream only" }] }, "owner", "2024-01-01", "2024-01-02"),
      (err: unknown) => err instanceof UpstreamError && /GraphQL rejected/.test(err.message),
    );
  });

  it("github query uses a 365-day utc window and only calendar fields", async () => {
    let seenUrl = "";
    let seenInit: RequestInit | undefined;
    await fetchCalendar(
      new Account("ryanakml", "fixture-token"),
      async (input, init) => {
        seenUrl = String(input);
        seenInit = init;
        return jsonResponse(calendarPayload([]));
      },
      new Date("2026-12-14T11:50:00Z"),
    );

    assert.equal(seenUrl, "https://api.github.com/graphql");
    const headers = new Headers(seenInit?.headers);
    assert.equal(headers.get("Authorization"), "Bearer fixture-token");
    assert.equal(seenInit?.redirect, "manual");
    const body = JSON.parse(String(seenInit?.body));
    const start = new Date(body.variables.from);
    const end = new Date(body.variables.to);
    const diffDays = Math.floor((end.getTime() - start.getTime()) / 86_400_000);
    assert.equal(diffDays, 364);
    assert.ok(body.variables.from.endsWith("T00:00:00Z"));
    assert.ok(body.query.includes("contributionCalendar"));
    assert.ok(!body.query.includes("repositories"));
  });

  it("credentials are validated without displaying secrets", () => {
    assert.equal(lastfmAccount("listener", ""), null);
    assert.equal(githubAccount("owner", "replace-me"), null);
    assert.equal(githubAccount("owner\n", `github_pat_${"x".repeat(24)}`), null);
    const account = lastfmAccount("listener", "a".repeat(32));
    assert.ok(account !== null);
    assert.ok(!String(account).includes("a".repeat(32)));
    assert.ok(!inspect(account).includes("a".repeat(32)));
  });

  it("contributions keeps at most 4 merged upstream PRs sorted newest first", async () => {
    const nodes = [
      {
        title: "Oldest PR",
        url: "https://github.com/org/repo-5/pull/5",
        mergedAt: "2026-10-01T00:00:00Z",
        repository: { nameWithOwner: "org/repo-5", name: "repo-5", owner: { login: "org" } },
      },
      {
        title: "Own repo PR should be ignored",
        url: "https://github.com/ryanakml/own/pull/99",
        mergedAt: "2026-12-01T00:00:00Z",
        repository: { nameWithOwner: "ryanakml/own", name: "own", owner: { login: "ryanakml" } },
      },
      {
        title: "Second PR",
        url: "https://github.com/org/repo-2/pull/2",
        mergedAt: "2026-10-20T00:00:00Z",
        repository: { nameWithOwner: "org/repo-2", name: "repo-2", owner: { login: "org" } },
      },
      {
        title: "Newest PR",
        url: "https://github.com/org/repo-1/pull/1",
        mergedAt: "2026-10-23T00:00:00Z",
        repository: { nameWithOwner: "org/repo-1", name: "repo-1", owner: { login: "org" } },
      },
      {
        title: "Third PR",
        url: "https://github.com/org/repo-3/pull/3",
        mergedAt: "2026-10-17T00:00:00Z",
        repository: { nameWithOwner: "org/repo-3", name: "repo-3", owner: { login: "org" } },
      },
      {
        title: "Fourth PR",
        url: "https://github.com/org/repo-4/pull/4",
        mergedAt: "2026-10-12T00:00:00Z",
        repository: { nameWithOwner: "org/repo-4", name: "repo-4", owner: { login: "org" } },
      },
    ];

    const result = normalizeContributions({ data: { search: { nodes } } }, "ryanakml", 4);
    assert.equal(result.items.length, 4);
    assert.deepEqual(
      result.items.map((item) => item.name),
      ["org/repo-1", "org/repo-2", "org/repo-3", "org/repo-4"],
    );
    assert.equal(result.items[0].description, "Newest PR");

    let seenQuery = "";
    await fetchContributions(new Account("ryanakml", "fixture-token"), async (_input, init) => {
      const body = JSON.parse(String(init?.body));
      seenQuery = body.variables.q;
      return jsonResponse({ data: { search: { nodes: [] } } });
    });
    assert.equal(seenQuery, "is:pr is:merged author:ryanakml -user:ryanakml");
  });
});

describe("CacheTests", () => {
  it("deduplicates concurrent cold cache requests", async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });

    const feed = new Feed<number>(
      "test",
      async () => {
        await gate;
        return 4;
      },
      { ttlSeconds: 8, retrySeconds: 10 },
    );

    const first = feed.get();
    const second = await feed.get();
    assert.equal(second.status, "loading");
    assert.equal(feedResponse(second).status, 202);
    assert.equal(feedResponse(second).headers.get("Retry-After"), "2");

    release();
    const firstResult = await first;
    assert.equal(firstResult.data, 4);
    assert.equal((await feed.get()).status, "ready");
  });

  it("keeps last good data on transient failure and obeys backoff", async () => {
    let ticks = 1;
    let calls = 0;
    const logs: string[] = [];

    const feed = new Feed<number>(
      "test",
      async () => {
        calls += 1;
        if (calls === 2) {
          throw new UpstreamError("connection failed");
        }
        return calls;
      },
      { ttlSeconds: 8, retrySeconds: 10, clock: () => ticks, logger: (m) => logs.push(m) },
    );

    const first = await feed.get();
    ticks = 10;
    const second = await feed.get();
    assert.deepEqual(second, { ...first, status: "stale" });
    assert.equal(logs.length, 1);

    assert.equal((await feed.get()).data, 1);
    assert.equal(calls, 2);

    ticks = 21;
    assert.equal((await feed.get()).data, 3);
  });

  it("returns 503 unavailable with no-store and nosniff when unconfigured", async () => {
    const feed = new Feed<Listening>("Last.fm", null, { ttlSeconds: 8, retrySeconds: 10 });
    const result = await feed.get();
    const res = feedResponse(result);
    assert.equal(res.status, 503);
    assert.deepEqual(await res.json(), { status: "unavailable", data: null, updatedAt: null });
    assert.equal(res.headers.get("Cache-Control"), "no-store");
    assert.equal(res.headers.get("X-Content-Type-Options"), "nosniff");

    const calFeed = new Feed<Calendar>("GitHub", null, { ttlSeconds: 270, retrySeconds: 60 });
    assert.equal(feedResponse(await calFeed.get()).status, 503);
  });

  it("upstream exceptions do not leak the request URL or secrets", async () => {
    const logs: string[] = [];
    const feed = new Feed<Listening>(
      "Last.fm",
      async () => {
        throw new Error("https://example.invalid/?api_key=sensitive-fixture-token");
      },
      { ttlSeconds: 8, retrySeconds: 10, logger: (m) => logs.push(m) },
    );

    const res = feedResponse(await feed.get());
    assert.equal(res.status, 503);
    const bodyText = await res.text();
    assert.ok(!logs.join("\n").includes("sensitive-fixture-token"));
    assert.ok(!bodyText.includes("sensitive-fixture-token"));
  });
});
