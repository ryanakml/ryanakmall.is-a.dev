import {
  type Calendar,
  type Contributions,
  type Listening,
  UpstreamError,
  fetchCalendar,
  fetchContributions,
  fetchListenBrainz,
  fetchListening,
  githubAccount,
  isoUtc,
  lastfmAccount,
} from "./providers.ts";

export type Status = "ready" | "stale" | "loading" | "unavailable";

export interface FeedResponse<T> {
  status: Status;
  data: T | null;
  updatedAt: string | null;
}

export interface FeedOptions {
  ttlSeconds: number;
  retrySeconds: number;
  clock?: () => number;
  logger?: (message: string) => void;
}

export class Feed<T> {
  readonly name: string;
  private readonly loader: ((previous: T | null) => Promise<T>) | null;
  private readonly ttlSeconds: number;
  private readonly retrySeconds: number;
  private readonly clock: () => number;
  private readonly logger: (message: string) => void;

  private refreshAt = 0;
  private inFlight = false;
  private failures = 0;
  private data: T | null = null;
  private updatedAt: string | null = null;

  constructor(
    name: string,
    loader: ((previous: T | null) => Promise<T>) | null,
    options: FeedOptions,
  ) {
    this.name = name;
    this.loader = loader;
    this.ttlSeconds = options.ttlSeconds;
    this.retrySeconds = options.retrySeconds;
    this.clock = options.clock ?? (() => performance.now() / 1000);
    this.logger = options.logger ?? ((msg) => console.warn(msg));
  }

  private result(status: Status): FeedResponse<T> {
    return {
      status,
      data: this.data,
      updatedAt: this.updatedAt,
    };
  }

  async get(): Promise<FeedResponse<T>> {
    const loader = this.loader;
    if (loader === null) {
      return this.result("unavailable");
    }
    if (this.inFlight) {
      return this.result("loading");
    }
    if (this.clock() < this.refreshAt) {
      if (this.failures === 0) {
        return this.result("ready");
      }
      return this.result(this.data !== null ? "stale" : "unavailable");
    }

    this.inFlight = true;
    const previous = this.data;

    try {
      const data = await loader(previous);
      this.data = data;
      this.updatedAt = isoUtc(new Date());
      this.refreshAt = this.clock() + this.ttlSeconds;
      this.inFlight = false;
      this.failures = 0;
      return this.result("ready");
    } catch (error) {
      const reason = error instanceof UpstreamError ? error.message : "unexpected response";
      return this.failed(reason);
    }
  }

  private failed(reason: string): FeedResponse<T> {
    this.inFlight = false;
    this.failures += 1;
    const wait = Math.min(this.retrySeconds * 2 ** (this.failures - 1), 900);
    this.refreshAt = this.clock() + wait;
    this.logger(`${this.name} refresh failed: ${reason}`);
    return this.result(this.data !== null ? "stale" : "unavailable");
  }
}

export function configuredFeeds(): {
  listening: Feed<Listening>;
  calendar: Feed<Calendar>;
  contributions: Feed<Contributions>;
} {
  const lbUser = (process.env.LISTENBRAINZ_USERNAME ?? "").trim();
  const lfmAccount = lastfmAccount(
    (process.env.LASTFM_USERNAME ?? "").trim(),
    (process.env.LASTFM_API_KEY ?? "").trim(),
  );
  const ghAccount = githubAccount(
    (process.env.GITHUB_USERNAME ?? "").trim(),
    (process.env.GITHUB_TOKEN ?? "").trim(),
  );

  let listeningLoader: (() => Promise<Listening>) | null = null;
  let listeningName = "Listening";
  if (/^[A-Za-z0-9_-]{1,64}$/.test(lbUser)) {
    listeningLoader = () => fetchListenBrainz(lbUser);
    listeningName = "ListenBrainz";
  } else if (lfmAccount) {
    listeningLoader = () => fetchListening(lfmAccount);
    listeningName = "Last.fm";
  }

  return {
    listening: new Feed<Listening>(listeningName, listeningLoader, {
      ttlSeconds: 8,
      retrySeconds: 10,
    }),
    calendar: new Feed<Calendar>("GitHub", ghAccount ? () => fetchCalendar(ghAccount) : null, {
      ttlSeconds: 270,
      retrySeconds: 60,
    }),
    contributions: new Feed<Contributions>(
      "GitHub Contributions",
      ghAccount ? () => fetchContributions(ghAccount) : null,
      {
        ttlSeconds: 270,
        retrySeconds: 60,
      },
    ),
  };
}

let cachedFeeds: {
  listening: Feed<Listening>;
  calendar: Feed<Calendar>;
  contributions: Feed<Contributions>;
} | null = null;

export function getFeeds(): {
  listening: Feed<Listening>;
  calendar: Feed<Calendar>;
  contributions: Feed<Contributions>;
} {
  if (!cachedFeeds) {
    cachedFeeds = configuredFeeds();
  }
  return cachedFeeds;
}

export function feedResponse<T>(feed: FeedResponse<T>): Response {
  const headers = new Headers({
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
    "X-Content-Type-Options": "nosniff",
  });

  let status = 200;
  if (feed.status === "loading") {
    status = 202;
    headers.set("Retry-After", "2");
  } else if (feed.status === "unavailable") {
    status = 503;
  }

  return new Response(JSON.stringify(feed), { status, headers });
}
