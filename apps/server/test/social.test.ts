import { uuidv7 } from "@dimfall/core";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot as bootPublic, OPERATOR, SAM } from "./public-instance.ts";
import { boot, E, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

type Api = Awaited<ReturnType<typeof boot>>["me"];
const ids = (r: { body: { friends: { username: string | null }[] } }) =>
  r.body.friends.map((f) => f.username);

async function userId(t: Awaited<ReturnType<typeof boot>>, username: string) {
  return (
    t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as {
      id: string;
    }
  ).id;
}

const together = (api: Api) =>
  api
    .get("/notifications")
    .then((r) =>
      (
        r.body.items as { kind: string; together: { ids: string[]; status: string } | null }[]
      ).filter((n) => n.kind === "together_request"),
    );

describe("friends on a self-hosted instance", () => {
  test("everyone here is connected by default; no requests are needed", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    expect(ids(await t.me.get("/friends"))).toEqual(["sam"]);
    expect(ids(await sam.get("/friends"))).toEqual(["rowan"]);
    expect((await sam.post("/friends/requests", { username: "rowan" })).status).toBe(409);
    expect((await t.me.get("/friends")).body).toMatchObject({
      everyoneConnected: true,
      canAddByEmail: false,
      canInvite: false,
      canSearch: false,
    });
    await t.core.stop();
  });

  test("with it off: search the names here, request, accept, and end it", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    // Only the admin turns it off.
    expect((await sam.patch("/friends/settings", { everyoneConnected: false })).status).toBe(403);
    expect(
      (await t.me.patch("/friends/settings", { everyoneConnected: false })).body.everyoneConnected,
    ).toBe(false);
    expect(ids(await sam.get("/friends"))).toEqual([]);
    expect(
      (await sam.get("/friends/search?q=ro")).body.items.map(
        (p: { username: string }) => p.username,
      ),
    ).toEqual(["rowan"]);
    expect((await sam.get("/friends/search?q=r")).body.items).toEqual([]);

    expect((await sam.post("/friends/requests", { username: "nobody" })).status).toBe(404);
    expect((await sam.post("/friends/requests", { username: "sam" })).status).toBe(422);
    expect((await sam.post("/friends/requests", { username: "ROWAN" })).status).toBe(202);
    // Asking twice changes nothing.
    expect((await sam.post("/friends/requests", { username: "rowan" })).status).toBe(202);
    expect(
      (await sam.get("/friends")).body.outgoing.map((p: { username: string }) => p.username),
    ).toEqual(["rowan"]);
    const mine = await t.me.get("/friends");
    expect(mine.body.incoming.map((p: { username: string }) => p.username)).toEqual(["sam"]);
    const note = (await t.me.get("/notifications")).body.items[0];
    expect(note).toMatchObject({
      kind: "friend_request",
      actor: { username: "sam" },
      titleKey: null,
    });

    const samId = await userId(t, "sam");
    // Sam cannot accept his own request.
    expect((await sam.post(`/friends/${await userId(t, "rowan")}/accept`, {})).status).toBe(404);
    expect(ids(await t.me.post(`/friends/${samId}/accept`, {}))).toEqual(["sam"]);
    expect((await sam.get("/notifications")).body.items[0]).toMatchObject({
      kind: "friend_accepted",
      actor: { username: "rowan" },
    });
    expect(ids(await t.me.del(`/friends/${samId}`, undefined))).toEqual([]);
    expect(ids(await sam.get("/friends"))).toEqual([]);
    await t.core.stop();
  });
});

describe("watched together", () => {
  const markWith = (api: Api, friends: string[], episodeIds: number[], at: number) =>
    api.post("/events", {
      events: episodeIds.map((id, i) => ({
        id: uuidv7(at + i),
        titleKey: "tv:9001",
        episodeId: id,
        watchedAt: new Date(at).toISOString(),
        precision: "exact",
      })),
      with: friends,
    });

  test("the friend approves, and only then the viewings are in their history", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    expect(
      (await markWith(t.me, [samId, "not-a-friend"], [E(1, 1), E(1, 2)], t.now())).status,
    ).toBe(200);

    expect((await sam.get("/library/titles/tv:9001")).body.watchedCount ?? 0).toBe(0);
    const [req] = await together(sam);
    expect(req).toMatchObject({ titleKey: "tv:9001", actor: { username: "rowan" } });
    expect(req?.together).toMatchObject({ count: 2, status: "pending" });

    // Nobody else can answer it.
    expect(
      (await t.me.post("/together/answer", { ids: req?.together?.ids, approve: true })).status,
    ).toBe(404);
    expect(
      (await sam.post("/together/answer", { ids: req?.together?.ids, approve: true })).body,
    ).toEqual({ answered: 2 });
    const state = (await sam.get("/library/titles/tv:9001")).body;
    expect(state.items[`episode:${E(1, 2)}`].count).toBe(1);
    expect((await together(sam))[0]?.together?.status).toBe("approved");
    // Answering again does nothing.
    expect(
      (await sam.post("/together/answer", { ids: req?.together?.ids, approve: true })).status,
    ).toBe(404);
    await t.core.stop();
  });

  test("asking after the mark: the same viewings sent again with a friend ask once", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const events = [
      {
        id: uuidv7(t.now()),
        titleKey: "tv:9001",
        episodeId: E(1, 1),
        watchedAt: new Date(t.now()).toISOString(),
        precision: "exact",
      },
    ];
    await t.me.post("/events", { events });
    expect(await together(sam)).toEqual([]);
    await t.me.post("/events", { events, with: [samId] });
    await t.me.post("/events", { events, with: [samId] });
    expect(await together(sam)).toHaveLength(1);
    expect((await t.me.get("/library/titles/tv:9001")).body.watchedCount).toBe(1);
    await t.core.stop();
  });

  test("undoing the mark takes back the request, unless it was answered", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const viewing = (n: number) => ({
      id: uuidv7(t.now() + n),
      titleKey: "tv:9001",
      episodeId: E(1, n),
      watchedAt: new Date(t.now()).toISOString(),
      precision: "exact",
    });
    const [first, second] = [viewing(1), viewing(2)];
    await t.me.post("/events", { events: [first], with: [samId] });
    const [answered] = await together(sam);
    await sam.post("/together/answer", { ids: answered?.together?.ids, approve: true });
    await t.me.post("/events", { events: [second], with: [samId] });
    const open = (await together(sam)).find((n) => n.together?.status === "pending");
    // Someone else deleting an ID they do not own changes nothing.
    await sam.del("/events", { ids: [second.id] });
    expect((await together(sam)).some((n) => n.together?.status === "pending")).toBe(true);

    await t.me.del("/events", { ids: [first.id, second.id] });
    const left = await together(sam);
    expect(left.map((n) => n.together?.status)).toEqual(["approved"]);
    expect(
      (await sam.post("/together/answer", { ids: open?.together?.ids, approve: true })).status,
    ).toBe(404);
    // What Sam approved is Sam's own history now.
    expect((await sam.get("/library/titles/tv:9001")).body.watchedCount).toBe(1);
    await t.core.stop();
  });

  test("undoing a removal asks the friend again", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const id = uuidv7(t.now());
    const events = [
      {
        id,
        titleKey: "tv:9001",
        episodeId: E(1, 1),
        watchedAt: new Date(t.now()).toISOString(),
        precision: "exact",
      },
    ];
    await t.me.post("/events", { events, with: [samId] });
    await t.me.del("/events", { ids: [id] });
    expect(await together(sam)).toEqual([]);
    await t.me.post("/events/restore", { ids: [id] });
    const [again] = await together(sam);
    expect(again?.together?.status).toBe("pending");
    const r = await sam.post("/together/answer", { ids: again?.together?.ids, approve: true });
    expect(r.status).toBe(200);
    await t.core.stop();
  });

  test("a request from someone who is no longer a friend adds nothing when approved", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    await markWith(t.me, [samId], [E(1, 1)], t.now());
    const [req] = await together(sam);
    await t.me.patch("/friends/settings", { everyoneConnected: false });
    expect(
      (await sam.post("/together/answer", { ids: req?.together?.ids, approve: true })).body,
    ).toEqual({ answered: 1 });
    expect((await sam.get("/library/titles/tv:9001")).body.watchedCount ?? 0).toBe(0);
    const status = t.core.dbs.app.prepare("SELECT status FROM together_requests").get() as {
      status: string;
    };
    expect(status.status).toBe("declined");
    await t.core.stop();
  });

  test("the feed shows only friends who share, with dated viewings, newest first", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const at = t.now();
    await sam.post("/events", {
      events: [E(1, 1), E(1, 2)].map((id, i) => ({
        id: uuidv7(at + i),
        titleKey: "tv:9001",
        episodeId: id,
        watchedAt: new Date(at + i).toISOString(),
        precision: "exact",
      })),
    });
    // Off until Sam chooses: nothing is shown, and Sam's own switch is the only way in.
    expect((await t.me.get("/friends/feed")).body.items).toEqual([]);
    expect((await sam.get("/me/preferences")).body.shareActivity).toBe(false);
    await sam.patch("/me/preferences", { shareActivity: true });
    const items = (await t.me.get("/friends/feed")).body.items;
    expect(items).toEqual([
      expect.objectContaining({
        person: expect.objectContaining({ username: "sam" }),
        titleKey: "tv:9001",
        count: 2,
      }),
    ]);
    // Sharing is one way: Rowan has not turned it on, so Sam sees nothing of Rowan's.
    await t.me.post("/events", {
      events: [
        {
          id: uuidv7(at + 10),
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        },
      ],
    });
    expect((await sam.get("/friends/feed")).body.items).toEqual([]);
    // Switching it off again takes it back at once.
    await sam.patch("/me/preferences", { shareActivity: false });
    expect((await t.me.get("/friends/feed")).body.items).toEqual([]);
    await t.core.stop();
  });

  test("the title page knows who I watched it with, both ways round, once approved", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    await markWith(t.me, [samId], [E(1, 1), E(1, 2)], t.now());
    // Pending is not together yet.
    expect((await t.me.get("/titles/tv:9001/together")).body.items).toEqual([]);
    const [req] = await together(sam);
    await sam.post("/together/answer", { ids: req?.together?.ids, approve: true });
    const mine = (await t.me.get("/titles/tv:9001/together")).body.items;
    expect(mine).toEqual([
      {
        person: expect.objectContaining({ username: "sam" }),
        count: 2,
        lastAt: expect.any(String),
      },
    ]);
    const theirs = (await sam.get("/titles/tv:9001/together")).body.items;
    expect(theirs).toEqual([
      expect.objectContaining({ person: expect.objectContaining({ username: "rowan" }), count: 2 }),
    ]);
    // Another title has nobody.
    expect((await t.me.get("/titles/movie:1/together")).body.items).toEqual([]);
    await t.core.stop();
  });

  test("declining adds nothing; the same viewing is asked about once", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const at = t.now();
    const id = uuidv7(at);
    const body = {
      events: [
        {
          id,
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        },
      ],
      with: [samId],
    };
    await t.me.post("/events", body);
    await t.me.post("/events", body);
    const reqs = await together(sam);
    expect(reqs).toHaveLength(1);
    await sam.post("/together/answer", { ids: reqs[0]?.together?.ids, approve: false });
    expect(
      (await sam.get("/library/titles/tv:9001")).body.items[`episode:${E(1, 1)}`],
    ).toBeUndefined();
    await t.core.stop();
  });
});

describe("shared lists", () => {
  test("each person sees their own watched state on a shared list, never the other's", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const list = (await t.me.post("/lists", { name: "Movie night" })).body;
    await t.me.post(`/lists/${list.id}/items`, { titleKey: "movie:7001" });
    await t.me.put(`/lists/${list.id}/members/${samId}`, { role: "view" });
    await mark(t.me, [{ key: "movie:7001", episodeId: null }], t.now());
    expect((await t.me.get(`/lists/${list.id}`)).body.items[0]).toMatchObject({ watched: true });
    expect((await sam.get(`/lists/${list.id}`)).body.items[0]).toMatchObject({
      watched: false,
    });
    await t.core.stop();
  });

  test("a friend sees a shared list, edits it when allowed, and can leave it", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const list = (await t.me.post("/lists", { name: "Movie night" })).body;
    expect((await sam.get(`/lists/${list.id}`)).status).toBe(404);

    const shared = await t.me.put(`/lists/${list.id}/members/${samId}`, { role: "view" });
    expect(shared.body.members).toEqual([
      { id: samId, name: "sam", username: "sam", role: "view" },
    ]);
    const seen = (await sam.get("/lists")).body.items;
    expect(seen).toMatchObject([{ id: list.id, role: "view", owner: { username: "rowan" } }]);
    expect((await sam.get("/notifications")).body.items[0]).toMatchObject({
      kind: "list_shared",
      list: { id: list.id, name: "Movie night" },
    });
    // Viewing only: no changes.
    expect((await sam.post(`/lists/${list.id}/items`, { titleKey: "movie:7001" })).status).toBe(
      403,
    );
    await t.me.put(`/lists/${list.id}/members/${samId}`, { role: "edit" });
    expect((await sam.post(`/lists/${list.id}/items`, { titleKey: "movie:7001" })).status).toBe(
      200,
    );
    // Only the owner renames, deletes and shares.
    expect((await sam.patch(`/lists/${list.id}`, { name: "Mine now" })).status).toBe(403);
    expect((await sam.del(`/lists/${list.id}`, undefined)).status).toBe(403);
    expect((await sam.get(`/lists/${list.id}`)).body.members).toEqual([]);

    // No longer friends (everyone is no longer connected): the list is gone for Sam, until again.
    await t.me.patch("/friends/settings", { everyoneConnected: false });
    expect((await sam.get(`/lists/${list.id}`)).status).toBe(404);
    expect((await sam.post(`/lists/${list.id}/items`, { titleKey: "movie:7002" })).status).toBe(
      404,
    );
    expect((await sam.get("/lists")).body.items).toEqual([]);
    await t.me.patch("/friends/settings", { everyoneConnected: true });

    expect((await sam.del(`/lists/${list.id}/members/${samId}`, undefined)).status).toBe(204);
    expect((await sam.get(`/lists/${list.id}`)).status).toBe(404);
    expect((await sam.get("/lists")).body.items).toEqual([]);
    await t.core.stop();
  });

  test("only friends can be added", async () => {
    const t = await boot();
    await t.addFriend("sam");
    await t.me.patch("/friends/settings", { everyoneConnected: false });
    const list = (await t.me.post("/lists", { name: "Mine" })).body;
    expect(
      (await t.me.put(`/lists/${list.id}/members/${await userId(t, "sam")}`, { role: "edit" }))
        .status,
    ).toBe(422);
    await t.core.stop();
  });
});

const KIM = {
  name: "Kim",
  username: "kim",
  email: "kim@example.test",
  password: "a third long one",
};

describe("friends on a public instance", () => {
  async function withSam() {
    const t = await bootPublic();
    for (const who of [SAM, KIM]) {
      await t.call("POST", "/api/auth/sign-up/email", who);
      const link = new URL(t.linkTo(who.email) as string, "http://localhost");
      await t.call("GET", link.pathname + link.search);
    }
    const bearer = async (id: string, pw: string) => ({
      authorization: `Bearer ${(await t.signIn("username", id, pw)).headers.get("set-auth-token")}`,
    });
    const sam = await bearer(SAM.username, SAM.password);
    const kim = await bearer(KIM.username, KIM.password);
    const operator = await bearer(OPERATOR.username, OPERATOR.password);
    const as = (h: Record<string, string>) => ({
      get: async (p: string) => {
        const r = await t.call("GET", `/api/v1${p}`, undefined, h);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      post: async (p: string, b: unknown) => {
        const r = await t.call("POST", `/api/v1${p}`, b, h);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
      patch: async (p: string, b: unknown) => {
        const r = await t.call("PATCH", `/api/v1${p}`, b, h);
        return { status: r.status, body: await r.json().catch(() => null) };
      },
    });
    // Kim is the one asking in these tests; the operator is not a person here.
    return { t, sam: as(sam), op: as(kim), operator: as(operator) };
  }

  test("an e-mail address finds only someone who allows it, and the answer never tells", async () => {
    const { t, sam, op } = await withSam();
    expect((await op.get("/friends")).body).toMatchObject({
      everyoneConnected: false,
      canAddByEmail: true,
    });
    expect((await op.post("/friends/requests", { email: SAM.email })).status).toBe(202);
    expect((await sam.get("/friends")).body.incoming).toEqual([]);
    expect((await op.post("/friends/requests", { email: "nobody@example.test" })).status).toBe(202);

    await sam.patch("/me/preferences", { findableByEmail: true });
    expect((await op.post("/friends/requests", { email: SAM.email.toUpperCase() })).status).toBe(
      202,
    );
    expect(
      (await sam.get("/friends")).body.incoming.map((p: { username: string }) => p.username),
    ).toEqual(["kim"]);
    await t.core.stop();
  });

  test("an invite link makes friends once, and only with someone else", async () => {
    const { t, sam, op } = await withSam();
    const inv = (await op.post("/friends/invites", {})).body;
    expect(inv.token).toHaveLength(43);
    expect((await sam.get(`/friends/invites/${inv.token}`)).body.from.username).toBe("kim");
    expect((await op.post(`/friends/invites/${inv.token}/accept`, {})).status).toBe(422);
    expect((await sam.post(`/friends/invites/${inv.token}/accept`, {})).body.friend.username).toBe(
      "kim",
    );
    expect(
      (await sam.get("/friends")).body.friends.map((p: { username: string }) => p.username),
    ).toEqual(["kim"]);
    // Used: it works once.
    expect((await sam.post(`/friends/invites/${inv.token}/accept`, {})).status).toBe(404);
    expect((await sam.get("/friends/invites/not-a-real-token-at-all")).status).toBe(404);
    await t.core.stop();
  });

  test("the operator account cannot be found or befriended", async () => {
    const { t, sam, operator } = await withSam();
    expect((await sam.post("/friends/requests", { username: "operator" })).status).toBe(404);
    await operator.patch("/me/preferences", { findableByEmail: true });
    expect((await sam.post("/friends/requests", { email: OPERATOR.email })).status).toBe(202);
    expect((await operator.get("/friends")).body.incoming).toEqual([]);
    await t.core.stop();
  });
});

describe("what friends see of each other", () => {
  const review = (api: Api, text: string, visibility?: "private" | "friends") =>
    api.patch("/opinions/tv:9001", {
      titleKey: "tv:9001",
      at: new Date().toISOString(),
      rating: 4,
      review: { text, containsSpoilers: false, ...(visibility ? { visibility } : {}) },
    });

  test("a review for friends shows on the title for friends; a private one never does", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    await review(sam, "Only for me");
    expect((await t.me.get("/titles/tv:9001/friends")).body.items).toEqual([]);
    await review(sam, "Worth it", "friends");
    const items = (await t.me.get("/titles/tv:9001/friends")).body.items;
    expect(items).toMatchObject([
      { person: { username: "sam" }, target: "tv:9001", rating: 4, review: { text: "Worth it" } },
    ]);
    // Not to people who are not friends.
    await t.me.patch("/friends/settings", { everyoneConnected: false });
    expect((await t.me.get("/titles/tv:9001/friends")).body.items).toEqual([]);
    await t.core.stop();
  });

  test("a friend's page: reviews for friends, lists shared with me, and viewings together", async () => {
    const t = await boot();
    const sam = await t.addFriend("sam");
    const samId = await userId(t, "sam");
    const rowanId = await userId(t, "rowan");
    await review(sam, "Worth it", "friends");
    const list = (await sam.post("/lists", { name: "For Rowan" })).body;
    await sam.put(`/lists/${list.id}/members/${rowanId}`, { role: "view" });
    await sam.post("/lists", { name: "Not shared" });
    const at = t.now();
    await sam.post("/events", {
      events: [
        {
          id: uuidv7(at),
          titleKey: "tv:9001",
          episodeId: E(1, 1),
          watchedAt: new Date(at).toISOString(),
          precision: "exact",
        },
      ],
      with: [rowanId],
    });
    const [req] = await together(t.me);
    await t.me.post("/together/answer", { ids: req?.together?.ids, approve: true });

    const page = (await t.me.get(`/friends/${samId}`)).body;
    expect(page.person.username).toBe("sam");
    expect(page.watchedTogether).toBe(1);
    expect(page.together).toMatchObject([{ titleKey: "tv:9001", title: "The Lantern Keepers" }]);
    expect(page.lists.map((l: { name: string }) => l.name)).toEqual(["For Rowan"]);
    expect(page.reviews).toMatchObject([
      { title: "The Lantern Keepers", review: { text: "Worth it" } },
    ]);

    // Both diaries say who it was watched with.
    const mine = (await t.me.get("/diary?kind=all&source=all")).body.items[0];
    expect(mine.with).toEqual([{ name: "sam", status: "approved" }]);
    const theirs = (await sam.get("/diary?kind=all&source=all")).body.items[0];
    expect(theirs.with).toEqual([{ name: "Rowan", status: "approved" }]);

    await t.me.patch("/friends/settings", { everyoneConnected: false });
    expect((await t.me.get(`/friends/${samId}`)).status).toBe(404);
    await t.core.stop();
  });
});
