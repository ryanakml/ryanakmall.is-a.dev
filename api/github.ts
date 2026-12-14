import { feedResponse, getFeeds } from "./_lib/feeds.ts";

export async function GET(): Promise<Response> {
  const { calendar } = getFeeds();
  return feedResponse(await calendar.get());
}
