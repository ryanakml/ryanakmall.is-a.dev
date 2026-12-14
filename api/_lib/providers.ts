import { inspect } from "node:util";

export class UpstreamError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "UpstreamError";
  }
}

export class Account {
  readonly username: string;
  readonly credential: string;

  constructor(username: string, credential: string) {
    this.username = username;
    this.credential = credential;
  }

  toString(): string {
    return `Account(username=${JSON.stringify(this.username)})`;
  }

  [inspect.custom](): string {
    return this.toString();
  }
}

export interface Track {
  title: string;
  artist: string;
  artworkUrl: string | null;
  isPlaying: boolean;
  listenedAt: string | null;
}

export interface Listening {
  track: Track | null;
}

export interface Day {
  date: string;
  count: number;
  level: number;
}

export interface Calendar {
  username: string;
  start: string;
  end: string;
  weeks: (Day | null)[][];
}

export interface ContributionItem {
  id: string;
  name: string;
  description: string;
  href: string;
  mergedAt: string;
}

export interface Contributions {
  username: string;
  items: ContributionItem[];
}

export type JsonObject = Record<string, unknown>;

export interface RequestJsonOptions {
  timeoutMs?: number;
  headers?: Record<string, string>;
  method?: "GET" | "POST";
  body?: string;
  fetchImpl?: typeof fetch;
}

const MAX_RESPONSE_BYTES = 1_048_576;
const UTC_DAY_MS = 86_400_000;

export function isoUtc(value: Date): string {
  return value.toISOString().replace(/\.\d{3}Z$/, "Z");
}

export function objectValue(value: unknown): JsonObject {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as JsonObject)
    : {};
}

export async function requestJson(url: string, options: RequestJsonOptions = {}): Promise<JsonObject> {
  const { timeoutMs = 6000, headers = {}, method = "GET", body, fetchImpl = fetch } = options;
  const requestHeaders = new Headers(headers);
  requestHeaders.set("Accept", "application/json");
  if (!requestHeaders.has("User-Agent")) {
    requestHeaders.set("User-Agent", "RyanPortfolio-Activity/1.0");
  }

  let response: Response;
  try {
    response = await fetchImpl(url, {
      method,
      headers: requestHeaders,
      body,
      redirect: "manual",
      signal: AbortSignal.timeout(timeoutMs),
    });
  } catch {
    throw new UpstreamError("connection failed");
  }

  if (response.status >= 300 && response.status < 400) {
    throw new UpstreamError(`HTTP ${response.status}`);
  }
  if (!response.ok) {
    throw new UpstreamError(`HTTP ${response.status}`);
  }

  let bytes: ArrayBuffer;
  try {
    bytes = await response.arrayBuffer();
  } catch {
    throw new UpstreamError("connection failed");
  }

  if (bytes.byteLength > MAX_RESPONSE_BYTES) {
    throw new UpstreamError("response too large");
  }

  let payload: unknown;
  try {
    const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    payload = JSON.parse(text);
  } catch {
    throw new UpstreamError("invalid JSON");
  }

  if (typeof payload !== "object" || payload === null || Array.isArray(payload)) {
    throw new UpstreamError("unexpected response");
  }
  return payload as JsonObject;
}

export function metadata(value: unknown): string {
  let raw = value;
  if (typeof raw === "object" && raw !== null && !Array.isArray(raw)) {
    const obj = raw as JsonObject;
    raw = obj["#text"] ?? obj["name"];
  }
  if (typeof raw !== "string") return "";
  return raw.trim().split(/\s+/).filter(Boolean).join(" ").slice(0, 500);
}

const ARTWORK_HOSTS = new Set([
  "lastfm.freetls.fastly.net",
  "lastfm-img.freetls.fastly.net",
  "lastfm-img2.akamaized.net",
]);

const ARTWORK_SIZES: Record<string, number> = {
  extralarge: 4,
  large: 3,
  medium: 2,
  small: 1,
};

export function artwork(images: unknown): string | null {
  const list =
    typeof images === "object" && images !== null && !Array.isArray(images)
      ? [images]
      : Array.isArray(images)
        ? images
        : null;
  if (!list) return null;

  let bestScore = -1;
  let bestUrl: string | null = null;

  for (const image of list) {
    const entry = objectValue(image);
    const url = metadata(entry["#text"]);
    if (!url || url.includes("2a96cbd8b46e442fc41c2b86b821562f")) {
      continue;
    }

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      continue;
    }

    const host = parsed.hostname;
    const allowedHost =
      ARTWORK_HOSTS.has(host) || host.endsWith(".last.fm") || host.endsWith(".lst.fm");
    if (!allowedHost) continue;

    if (
      parsed.protocol === "https:" &&
      parsed.host === host &&
      parsed.pathname.length > 0 &&
      !parsed.search &&
      !parsed.hash
    ) {
      const score = ARTWORK_SIZES[metadata(entry["size"])] ?? 0;
      if (score > bestScore || (score === bestScore && bestUrl !== null && url > bestUrl)) {
        bestScore = score;
        bestUrl = url;
      }
    }
  }

  return bestUrl;
}

export function normalizeListening(payload: JsonObject): Listening {
  if ("error" in payload) {
    const code = payload["error"];
    if (typeof code === "number" && Number.isInteger(code)) {
      throw new UpstreamError(`Last.fm error ${code}`);
    }
    throw new UpstreamError("Last.fm refused the request");
  }

  const result = objectValue(payload["recenttracks"]);
  let tracks = result["track"];
  if (typeof tracks === "object" && tracks !== null && !Array.isArray(tracks)) {
    tracks = [tracks];
  }
  if (!Array.isArray(tracks)) {
    const total = objectValue(result["@attr"])["total"];
    if (total === "0" || total === 0) {
      return { track: null };
    }
    throw new UpstreamError("invalid listening history");
  }

  const recent: Track[] = [];
  for (const raw of tracks) {
    const track = objectValue(raw);
    const title = metadata(track["name"]);
    const artist = metadata(track["artist"]);
    if (!title || !artist) continue;

    const playing = String(objectValue(track["@attr"])["nowplaying"] ?? "").toLowerCase() === "true";
    const uts = objectValue(track["date"])["uts"];
    let listenedAt: string | null = null;
    if (uts !== undefined && uts !== null && uts !== "") {
      const parsedTs = Number(uts);
      if (Number.isInteger(parsedTs)) {
        const dt = new Date(parsedTs * 1000);
        if (!Number.isNaN(dt.getTime())) {
          listenedAt = isoUtc(dt);
        }
      }
    }

    recent.push({
      title,
      artist,
      artworkUrl: artwork(track["image"]),
      isPlaying: playing,
      listenedAt,
    });
  }

  if (recent.length === 0) {
    if (tracks.length > 0) {
      throw new UpstreamError("tracks were missing title or artist");
    }
    return { track: null };
  }

  let latest = recent[0];
  for (let i = 1; i < recent.length; i++) {
    const candidate = recent[i];
    if (candidate.isPlaying !== latest.isPlaying) {
      if (candidate.isPlaying) latest = candidate;
      continue;
    }
    if ((candidate.listenedAt ?? "") > (latest.listenedAt ?? "")) {
      latest = candidate;
    }
  }
  return { track: latest };
}

export async function fetchListening(
  account: Account,
  fetchImpl: typeof fetch = fetch,
): Promise<Listening> {
  const params = new URLSearchParams({
    method: "user.getRecentTracks",
    user: account.username,
    api_key: account.credential,
    format: "json",
    limit: "5",
  });
  const payload = await requestJson(`https://ws.audioscrobbler.com/2.0/?${params.toString()}`, {
    fetchImpl,
  });
  return normalizeListening(payload);
}

const UUID_RE = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

export function normalizeListenBrainz(response: JsonObject, playing: boolean): Track | null {
  const listens = objectValue(response["payload"])["listens"];
  if (!Array.isArray(listens)) {
    throw new UpstreamError("invalid ListenBrainz response");
  }
  if (listens.length === 0) {
    return null;
  }

  const listen = objectValue(listens[0]);
  const track = objectValue(listen["track_metadata"]);
  const title = metadata(track["track_name"]);
  const artist = metadata(track["artist_name"]);
  if (!title || !artist) {
    throw new UpstreamError("ListenBrainz track is missing metadata");
  }

  let listenedAt: string | null = null;
  const timestamp = listen["listened_at"];
  if (!playing && typeof timestamp === "number" && Number.isInteger(timestamp)) {
    const dt = new Date(timestamp * 1000);
    if (!Number.isNaN(dt.getTime())) {
      listenedAt = isoUtc(dt);
    }
  }

  const mapping = objectValue(track["mbid_mapping"]);
  const release = metadata(mapping["caa_release_mbid"]);
  const image = mapping["caa_id"];
  let art: string | null = null;
  if (UUID_RE.test(release) && typeof image === "number" && Number.isInteger(image) && image > 0) {
    art = `https://coverartarchive.org/release/${release}/${image}-250.jpg`;
  }

  return {
    title,
    artist,
    artworkUrl: art,
    isPlaying: playing,
    listenedAt,
  };
}

export async function fetchListenBrainz(
  username: string,
  fetchImpl: typeof fetch = fetch,
): Promise<Listening> {
  const base = `https://api.listenbrainz.org/1/user/${encodeURIComponent(username)}`;
  const headers = { "User-Agent": "RyanPortfolio/1.0 (https://github.com/ryanakml)" };
  const current = await requestJson(`${base}/playing-now`, {
    timeoutMs: 5000,
    headers,
    fetchImpl,
  });
  const playingTrack = normalizeListenBrainz(current, true);
  if (playingTrack) {
    return { track: playingTrack };
  }
  const latest = await requestJson(`${base}/listens?count=1`, {
    timeoutMs: 5000,
    headers,
    fetchImpl,
  });
  return { track: normalizeListenBrainz(latest, false) };
}

export const CONTRIBUTIONS_QUERY = `
query Calendar($login: String!, $from: DateTime!, $to: DateTime!) {
  user(login: $login) {
    contributionsCollection(from: $from, to: $to) {
      contributionCalendar {
        weeks { contributionDays { date contributionCount contributionLevel } }
      }
    }
  }
}
`;

const LEVELS: Record<string, number> = {
  NONE: 0,
  FIRST_QUARTILE: 1,
  SECOND_QUARTILE: 2,
  THIRD_QUARTILE: 3,
  FOURTH_QUARTILE: 4,
};

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function parseIsoDateUtc(raw: string): number | null {
  if (!ISO_DATE_RE.test(raw)) return null;
  const [y, m, d] = raw.split("-").map(Number);
  const ms = Date.UTC(y, m - 1, d);
  const check = new Date(ms);
  if (
    check.getUTCFullYear() !== y ||
    check.getUTCMonth() !== m - 1 ||
    check.getUTCDate() !== d
  ) {
    return null;
  }
  return ms;
}

function formatIsoDateUtc(ms: number): string {
  return new Date(ms).toISOString().slice(0, 10);
}

export function normalizeCalendar(
  payload: JsonObject,
  username: string,
  startIso: string,
  endIso: string,
): Calendar {
  if (payload["errors"]) {
    throw new UpstreamError("GitHub GraphQL rejected the query");
  }

  const startMs = parseIsoDateUtc(startIso);
  const endMs = parseIsoDateUtc(endIso);
  if (startMs === null || endMs === null) {
    throw new UpstreamError("invalid calendar range");
  }

  const user = objectValue(objectValue(payload["data"])["user"]);
  const collection = objectValue(user["contributionsCollection"]);
  const upstreamWeeks = objectValue(collection["contributionCalendar"])["weeks"];
  if (!Array.isArray(upstreamWeeks)) {
    throw new UpstreamError("missing contribution calendar");
  }

  const days = new Map<string, Day>();
  for (const week of upstreamWeeks) {
    const entries = objectValue(week)["contributionDays"];
    if (!Array.isArray(entries)) {
      throw new UpstreamError("invalid contribution week");
    }
    for (const entry of entries) {
      const item = objectValue(entry);
      const rawDate = item["date"];
      if (typeof rawDate !== "string") {
        throw new UpstreamError("invalid contribution date");
      }
      const dayMs = parseIsoDateUtc(rawDate);
      if (dayMs === null) {
        throw new UpstreamError("invalid contribution date");
      }
      if (dayMs < startMs || dayMs > endMs) {
        continue;
      }
      const count = item["contributionCount"];
      const level = LEVELS[metadata(item["contributionLevel"])];
      if (typeof count !== "number" || !Number.isInteger(count) || count < 0 || level === undefined) {
        throw new UpstreamError("invalid contribution count or level");
      }
      days.set(rawDate, { date: rawDate, count, level });
    }
  }

  const weeks: (Day | null)[][] = [];
  if (days.size > 0) {
    const startDow = new Date(startMs).getUTCDay(); // 0 = Sunday
    let sundayMs = startMs - startDow * UTC_DAY_MS;
    while (sundayMs <= endMs) {
      const weekRow: (Day | null)[] = [];
      for (let offset = 0; offset < 7; offset++) {
        const key = formatIsoDateUtc(sundayMs + offset * UTC_DAY_MS);
        weekRow.push(days.get(key) ?? null);
      }
      weeks.push(weekRow);
      sundayMs += 7 * UTC_DAY_MS;
    }
  }

  return {
    username,
    start: startIso,
    end: endIso,
    weeks,
  };
}

export async function fetchCalendar(
  account: Account,
  fetchImpl: typeof fetch = fetch,
  now: Date = new Date(),
): Promise<Calendar> {
  const endMs = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate());
  const startMs = endMs - 364 * UTC_DAY_MS;
  const startIso = formatIsoDateUtc(startMs);
  const endIso = formatIsoDateUtc(endMs);

  const body = JSON.stringify({
    query: CONTRIBUTIONS_QUERY,
    variables: {
      login: account.username,
      from: isoUtc(new Date(startMs)),
      to: isoUtc(now),
    },
  });

  const payload = await requestJson("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.credential}`,
      "Content-Type": "application/json",
    },
    body,
    fetchImpl,
  });

  return normalizeCalendar(payload, account.username, startIso, endIso);
}

export function lastfmAccount(username: string, key: string): Account | null {
  if (/^[A-Za-z0-9_-]{1,64}$/.test(username) && /^[a-fA-F0-9]{32}$/.test(key)) {
    return new Account(username, key);
  }
  return null;
}

export function githubAccount(username: string, token: string): Account | null {
  if (
    /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,37}[A-Za-z0-9])?$/.test(username) &&
    /^(?:github_pat_|gh[pousr]_)[A-Za-z0-9_]{20,255}$/.test(token)
  ) {
    return new Account(username, token);
  }
  return null;
}

export const CONTRIBUTIONS_PRS_QUERY = `
query MergedContributions($q: String!) {
  search(query: $q, type: ISSUE, first: 15) {
    nodes {
      ... on PullRequest {
        title
        url
        mergedAt
        repository {
          nameWithOwner
          name
          owner { login }
        }
      }
    }
  }
}
`;

export function normalizeContributions(
  payload: JsonObject,
  username: string,
  limit = 4,
): Contributions {
  if (payload["errors"]) {
    throw new UpstreamError("GitHub GraphQL rejected the query");
  }

  const nodes = objectValue(objectValue(payload["data"])["search"])["nodes"];
  if (!Array.isArray(nodes)) {
    throw new UpstreamError("missing contribution pull requests");
  }

  const parsed: ContributionItem[] = [];
  const lowerUser = username.toLowerCase();

  for (const raw of nodes) {
    const pr = objectValue(raw);
    const title = metadata(pr["title"]);
    const url = metadata(pr["url"]);
    const mergedAt = metadata(pr["mergedAt"]);
    const repo = objectValue(pr["repository"]);
    const nameWithOwner = metadata(repo["nameWithOwner"]);
    const repoName = metadata(repo["name"]);
    const ownerLogin = metadata(objectValue(repo["owner"])["login"]).toLowerCase();

    if (!title || !url || !mergedAt || (!nameWithOwner && !repoName)) {
      continue;
    }
    if (ownerLogin && ownerLogin === lowerUser) {
      continue;
    }

    let parsedUrl: URL;
    try {
      parsedUrl = new URL(url);
    } catch {
      continue;
    }
    if (parsedUrl.protocol !== "https:" || parsedUrl.hostname !== "github.com") {
      continue;
    }
    if (Number.isNaN(Date.parse(mergedAt))) {
      continue;
    }

    const displayName = nameWithOwner || repoName;
    const slug = displayName.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");
    parsed.push({
      id: `pr-${parsed.length}-${slug || "repo"}`,
      name: displayName,
      description: title,
      href: parsedUrl.toString(),
      mergedAt,
    });
  }

  parsed.sort((a, b) => Date.parse(b.mergedAt) - Date.parse(a.mergedAt));

  return {
    username,
    items: parsed.slice(0, Math.max(0, limit)),
  };
}

export async function fetchContributions(
  account: Account,
  fetchImpl: typeof fetch = fetch,
  limit = 4,
): Promise<Contributions> {
  const q = `is:pr is:merged author:${account.username} -user:${account.username}`;
  const body = JSON.stringify({
    query: CONTRIBUTIONS_PRS_QUERY,
    variables: { q },
  });

  const payload = await requestJson("https://api.github.com/graphql", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${account.credential}`,
      "Content-Type": "application/json",
    },
    body,
    fetchImpl,
  });

  return normalizeContributions(payload, account.username, limit);
}
