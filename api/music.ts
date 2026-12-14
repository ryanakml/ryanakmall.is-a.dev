import { feedResponse, getFeeds } from "./_lib/feeds.ts";

export async function GET(): Promise<Response> {
  const { listening } = getFeeds();
  return feedResponse(await listening.get());
}
