import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, beforeAll, expect, test } from "vitest";
import { sendEvents } from "../src/features/tracking/mutations.ts";
import type { AddEventsBody } from "../src/features/tracking/types.ts";

// The server looks up at most a few new titles per request and answers `title_pending` for the rest.
const PER_REQUEST = 2;
const sent: number[] = [];
const server = setupServer(
  http.post("*/api/v1/events", async ({ request }) => {
    const body = (await request.json()) as AddEventsBody;
    sent.push(body.events.length);
    const now = body.events.slice(0, PER_REQUEST).map((e) => e.id);
    return HttpResponse.json({
      created: now,
      existing: [],
      rejected: body.events.slice(PER_REQUEST).map((e) => ({ id: e.id, code: "title_pending" })),
    });
  }),
);
beforeAll(() => server.listen());
afterAll(() => server.close());

test("marks the server could not look up yet are sent again until all are in", async () => {
  const events = ["a", "b", "c", "d", "e"].map((id) => ({
    id,
    titleKey: `movie:${id}`,
    watchedAt: "2026-12-06T10:00:00Z",
  })) as AddEventsBody["events"];
  const r = await sendEvents({ events } as AddEventsBody);
  expect(sent).toEqual([5, 3, 1]);
  expect(r.created).toEqual(["a", "b", "c", "d", "e"]);
  expect(r.rejected).toEqual([]);
});
