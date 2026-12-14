import { feedResponse, getFeeds } from "./_lib/feeds.ts";

export async function GET(): Promise<Response> {
  const { contributions } = getFeeds();
  return feedResponse(await contributions.get());
}
