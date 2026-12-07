import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from "vitest";
import { resetFakeTmdb, tmdbHandlers } from "./fixtures/tmdb.ts";
import { boot, mark } from "./tracking-app.ts";

const server = setupServer(...tmdbHandlers);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());
beforeEach(() => resetFakeTmdb());

type Body = {
  id: string;
  name: string;
  description: string;
  count: number;
  items: { key: string; title: string }[];
};

describe("lists", () => {
  test("make one, fill it in order, rename it and delete it", async () => {
    const { me, core } = await boot();
    const made = await me.post("/lists", { name: "  Cosy nights ", description: "For rainy days" });
    expect(made.status).toBe(201);
    const list = made.body as Body;
    expect(list).toMatchObject({ name: "Cosy nights", description: "For rainy days", count: 0 });

    await me.post(`/lists/${list.id}/items`, { titleKey: "tv:9001" });
    const two = await me.post(`/lists/${list.id}/items`, { titleKey: "movie:7001" });
    expect((two.body as Body).items.map((i) => [i.key, i.title])).toEqual([
      ["tv:9001", "The Lantern Keepers"],
      ["movie:7001", "Northbound"],
    ]);

    const renamed = await me.patch(`/lists/${list.id}`, { name: "Rainy days" });
    expect((renamed.body as Body).name).toBe("Rainy days");
    expect((renamed.body as Body).description).toBe("For rainy days");

    expect((await me.del(`/lists/${list.id}`, undefined)).status).toBe(204);
    expect((await me.get(`/lists/${list.id}`)).status).toBe(404);
    await core.stop();
  });

  test("each title says whether I watched it, with my progress on a series", async () => {
    const { me, now, core } = await boot();
    const { id } = (await me.post("/lists", { name: "A" })).body as Body;
    await me.post(`/lists/${id}/items`, { titleKey: "tv:9001" });
    await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });
    await mark(me, [{ key: "movie:7001", episodeId: null }], now());
    const items = (await me.get(`/lists/${id}`)).body.items;
    expect(items).toMatchObject([
      { key: "tv:9001", watched: false, progress: 0 },
      { key: "movie:7001", watched: true, progress: null },
    ]);
    expect(items[0]).toHaveProperty("backdropPath");
    await core.stop();
  });

  test("adding a title twice changes nothing; an unknown title is refused", async () => {
    const { me, core } = await boot();
    const { id } = (await me.post("/lists", { name: "A" })).body as Body;
    await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });
    const again = await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });
    expect((again.body as Body).count).toBe(1);
    const unknown = await me.post(`/lists/${id}/items`, { titleKey: "tv:404404" });
    expect(unknown.status).toBe(404);
    expect((await me.post(`/lists/${id}/items`, { titleKey: "nonsense" })).status).toBe(422);
    await core.stop();
  });

  test("take a title off; the order can be changed, but only to the same titles", async () => {
    const { me, core } = await boot();
    const { id } = (await me.post("/lists", { name: "A" })).body as Body;
    await me.post(`/lists/${id}/items`, { titleKey: "tv:9001" });
    await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });

    const swapped = await me.put(`/lists/${id}/order`, { keys: ["movie:7001", "tv:9001"] });
    expect((swapped.body as Body).items.map((i) => i.key)).toEqual(["movie:7001", "tv:9001"]);

    for (const keys of [["movie:7001"], ["movie:7001", "movie:7001"], ["movie:7001", "tv:1"]]) {
      expect((await me.put(`/lists/${id}/order`, { keys })).status).toBe(422);
    }
    const left = await me.del(`/lists/${id}/items/movie:7001`, undefined);
    expect((left.body as Body).items.map((i) => i.key)).toEqual(["tv:9001"]);
    await core.stop();
  });

  test("the lists with a cover and a count, and which of them hold a title", async () => {
    const { me, core } = await boot();
    const a = (await me.post("/lists", { name: "A" })).body as Body;
    const b = (await me.post("/lists", { name: "B" })).body as Body;
    await me.post(`/lists/${a.id}/items`, { titleKey: "movie:7001" });
    await me.post(`/lists/${a.id}/items`, { titleKey: "tv:9001" });

    const all = (await me.get("/lists")).body as {
      items: { id: string; count: number; posters: string[]; contains?: boolean }[];
    };
    const ours = all.items.find((x) => x.id === a.id);
    expect(ours?.count).toBe(2);
    expect(ours?.posters.length).toBe(2);
    expect(ours?.contains).toBeUndefined();

    const asked = (await me.get("/lists?title=tv:9001")).body as typeof all;
    expect(asked.items.find((x) => x.id === a.id)?.contains).toBe(true);
    expect(asked.items.find((x) => x.id === b.id)?.contains).toBe(false);
    await core.stop();
  });

  test("a name is needed, and not too many lists", async () => {
    const { me, core } = await boot();
    expect((await me.post("/lists", { name: "   " })).status).toBe(422);
    for (let i = 0; i < 100; i++) await me.post("/lists", { name: `L${i}` });
    const over = await me.post("/lists", { name: "one too many" });
    expect(over.status).toBe(409);
    await core.stop();
  }, 60_000);

  test("nobody sees or changes another person's list", async () => {
    const { me, core, addFriend } = await boot();
    const { id } = (await me.post("/lists", { name: "Mine" })).body as Body;
    await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });
    const other = await addFriend("sam");
    expect((await other.get(`/lists/${id}`)).status).toBe(404);
    expect((await other.patch(`/lists/${id}`, { name: "Stolen" })).status).toBe(404);
    expect((await other.post(`/lists/${id}/items`, { titleKey: "tv:9001" })).status).toBe(404);
    expect((await other.del(`/lists/${id}`, undefined)).status).toBe(404);
    expect(((await other.get("/lists")).body as { items: unknown[] }).items).toEqual([]);
    expect(((await me.get(`/lists/${id}`)).body as Body).name).toBe("Mine");
    await core.stop();
  });

  test("my export has my lists, in order, and deleting the account removes them", async () => {
    const { me, core } = await boot();
    const { id } = (await me.post("/lists", { name: "Mine" })).body as Body;
    await me.post(`/lists/${id}/items`, { titleKey: "tv:9001" });
    await me.post(`/lists/${id}/items`, { titleKey: "movie:7001" });
    const exported = core.accounts.exportFor(
      (core.dbs.app.prepare("SELECT id FROM user LIMIT 1").get() as { id: string }).id,
    );
    expect(exported?.lists).toMatchObject([
      { name: "Mine", items: [{ titleKey: "tv:9001" }, { titleKey: "movie:7001" }] },
    ]);
    core.dbs.app.exec("DELETE FROM user");
    expect(core.dbs.app.prepare("SELECT count(*) AS n FROM list_items").get()).toEqual({ n: 0 });
    expect(core.dbs.app.prepare("SELECT count(*) AS n FROM lists").get()).toEqual({ n: 0 });
    await core.stop();
  });
});
