import { type ImportResult, importId, parseOwnExport } from "@dimfall/core";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { strToU8, zipSync } from "fflate";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { describe, expect, test } from "vitest";
import { ImportPage } from "../src/features/import/ImportPage.tsx";
import { ReadError, readExport } from "../src/features/import/read.ts";
import { type ImportApi, matchAll, runImport } from "../src/features/import/run.ts";
import { ToastProvider } from "../src/ui/Toast.tsx";

const parsed = (n: number, extra: Partial<ImportResult> = {}): ImportResult => ({
  events: Array.from({ length: n }, (_, i) => ({
    id: importId("trakt", String(i), 1_600_000_000_000 + i),
    titleKey: `movie:${i + 1}`,
    episodeId: null,
    watchedAt: new Date(1_600_000_000_000 + i).toISOString(),
    precision: "exact" as const,
  })),
  ratings: [],
  watchlist: [],
  skipped: { noId: 0, badDate: 0, unknownKind: 0 },
  ...extra,
});

function fakeApi(
  o: Partial<ImportApi> = {},
): ImportApi & { batches: number[]; wants: string[]; resolved: number[] } {
  const seen = new Set<string>();
  const out = {
    batches: [] as number[],
    wants: [] as string[],
    resolved: [] as number[],
    async addEvents(events: { id: string }[]) {
      out.batches.push(events.length);
      const created: string[] = [];
      const existing: string[] = [];
      for (const e of events) (seen.has(e.id) ? existing : created).push(e.id);
      for (const e of events) seen.add(e.id);
      return { created, existing, rejected: [] };
    },
    async setRating() {},
    async tracked() {
      return new Set<string>();
    },
    async setWant(key: string) {
      out.wants.push(key);
    },
    async episodes(_key: string, asks: { season: number; number?: number }[]) {
      return asks.map((a) => (a.number === 99 ? null : 1000 + a.season * 100 + (a.number ?? 0)));
    },
    async resolve(items: { ref: string; title?: string }[]) {
      out.resolved.push(items.length);
      return items.map((i) => ({
        ref: i.ref,
        key: i.title === "Nothing Real" ? null : `movie:${i.ref.length}`,
      }));
    },
    ...o,
  };
  return out as ImportApi & { batches: number[]; wants: string[]; resolved: number[] };
}

const never = new AbortController().signal;

describe("running an import", () => {
  test("viewings go in batches of 500, with the source on every one", async () => {
    const api = fakeApi();
    const sources: string[] = [];
    const wrapped: ImportApi = {
      ...api,
      addEvents: (events) => {
        for (const e of events) sources.push(e.source);
        return api.addEvents(events);
      },
    };
    const report = await runImport(parsed(1_200), "import:trakt", wrapped, never, () => {});
    expect(api.batches).toEqual([500, 500, 200]);
    expect(report.created).toBe(1_200);
    expect(report.createdIds).toHaveLength(1_200);
    expect(new Set(sources)).toEqual(new Set(["import:trakt"]));
  });

  test("viewings the server held back for new titles are sent again, not counted as refused", async () => {
    // The server takes 300 of a batch at a time and answers title_pending for the rest.
    const api = fakeApi({
      async addEvents(events: { id: string }[]) {
        api.batches.push(events.length);
        const now = events.slice(0, 300);
        return {
          created: now.map((e) => e.id),
          existing: [],
          rejected: events.slice(300).map((e) => ({ id: e.id, code: "title_pending" })),
        };
      },
    });
    const report = await runImport(parsed(700), "import:trakt", api, never, () => {});
    expect(api.batches).toEqual([500, 200, 200]);
    expect(report.created).toBe(700);
    expect(report.rejected).toEqual({});
  });

  test("our own export brings reactions, reviews, statuses and lists; a list is made once", async () => {
    const calls: string[] = [];
    const lists = new Set<string>(["Already here"]);
    const api = fakeApi({
      setOpinion: async (o) => {
        calls.push(`opinion ${o.target} ${o.reaction?.value ?? ""} ${o.review?.visibility ?? ""}`);
      },
      setStatus: async (key, status) => {
        calls.push(`status ${key} ${status}`);
      },
      listNames: async () => new Set(lists),
      createList: async (l) => {
        lists.add(l.name);
        calls.push(`list ${l.name} ${l.items.join(",")}`);
      },
    });
    const data = parseOwnExport({
      format: "dimfall-export",
      watchEvents: [],
      opinions: [
        { target: "movie:201", titleKey: "movie:201", reaction: "loved", reactionAt: 1000 },
        {
          target: "movie:202",
          titleKey: "movie:202",
          reviewText: "Great one",
          reviewSpoilers: false,
          reviewVisibility: "link",
          reviewAt: 1000,
        },
      ],
      titles: [{ titleKey: "tv:105", manualStatus: "paused" }],
      lists: [
        { name: "Movie night", description: "", items: [{ titleKey: "movie:201" }] },
        { name: "Already here", description: "", items: [] },
      ],
    });
    const report = await runImport(data, "import:own", api, never, () => {});
    expect(calls.sort()).toEqual([
      "list Movie night movie:201",
      "opinion movie:201 loved ",
      "opinion movie:202  friends",
      "status tv:105 paused",
    ]);
    expect(report.extras).toEqual({ done: 4, failed: 0 });
    // A second run makes no second list.
    calls.length = 0;
    await runImport(data, "import:own", api, never, () => {});
    expect(calls.filter((c) => c.startsWith("list"))).toEqual([]);
  });

  test("running it again adds nothing twice", async () => {
    const api = fakeApi();
    const data = parsed(30);
    await runImport(data, "import:trakt", api, never, () => {});
    const again = await runImport(data, "import:trakt", api, never, () => {});
    expect(again.created).toBe(0);
    expect(again.existing).toBe(30);
  });

  test("what the server refuses is counted by reason; a failed batch is counted and the rest goes on", async () => {
    let call = 0;
    const api = fakeApi({
      async addEvents(events) {
        call++;
        if (call === 1) throw new Error("TMDB down");
        return {
          created: events.slice(2).map((e) => e.id),
          existing: [],
          rejected: events.slice(0, 2).map((e) => ({ id: e.id, code: "unknown_title" })),
        };
      },
    });
    const report = await runImport(parsed(600), "import:trakt", api, never, () => {});
    expect(report.rejected.batch_failed).toBe(500);
    expect(report.rejected.unknown_title).toBe(2);
    expect(report.created).toBe(98);
  });

  test("ratings use their time; one that fails is counted, not fatal", async () => {
    const given: string[] = [];
    const api = fakeApi({
      async setRating(r) {
        if (r.target === "movie:2") throw new Error("nope");
        given.push(`${r.target}@${r.at}`);
      },
    });
    const report = await runImport(
      parsed(0, {
        ratings: [
          { target: "movie:1", titleKey: "movie:1", rating: 4, at: "2021-01-01T00:00:00.000Z" },
          { target: "movie:2", titleKey: "movie:2", rating: 3, at: "2021-01-02T00:00:00.000Z" },
          { target: "tv:3", titleKey: "tv:3", rating: 5, at: "2021-01-03T00:00:00.000Z" },
        ],
      }),
      "import:trakt",
      api,
      never,
      () => {},
    );
    expect(report.ratings).toEqual({ done: 2, failed: 1 });
    expect(given.sort()).toEqual([
      "movie:1@2021-01-01T00:00:00.000Z",
      "tv:3@2021-01-03T00:00:00.000Z",
    ]);
  });

  test("the watchlist only adds titles I do not have yet", async () => {
    const api = fakeApi({
      async tracked() {
        return new Set(["movie:2"]);
      },
    });
    const report = await runImport(
      parsed(0, {
        watchlist: [
          { titleKey: "movie:1", at: "2021-01-01T00:00:00.000Z" },
          { titleKey: "movie:2", at: "2021-01-01T00:00:00.000Z" },
          { titleKey: "movie:1", at: "2021-02-01T00:00:00.000Z" },
        ],
      }),
      "import:trakt",
      api,
      never,
      () => {},
    );
    expect(api.wants).toEqual(["movie:1"]);
    expect(report.watchlist).toEqual({ done: 1, failed: 0, alreadyThere: 2 });
  });

  test("stopping keeps what was recorded and skips the rest", async () => {
    const controller = new AbortController();
    const api = fakeApi({
      async addEvents(events) {
        controller.abort();
        return { created: events.map((e) => e.id), existing: [], rejected: [] };
      },
    });
    const report = await runImport(parsed(1_200), "import:trakt", api, controller.signal, () => {});
    expect(report.cancelled).toBe(true);
    expect(report.created).toBe(500);
  });
});

describe("reading what was picked", () => {
  const file = (name: string, content: string | Uint8Array) =>
    new File([content as BlobPart], name);

  test("a ZIP gives its JSON files; other entries and folders of macOS are ignored", async () => {
    const zip = zipSync({
      "history-movies.json": strToU8('[{"id":1}]'),
      "ratings-movies.json": strToU8("[]"),
      "readme.txt": strToU8("hello"),
      "__MACOSX/._history-movies.json": strToU8("junk"),
    });
    const files = await readExport([file("trakt-export.zip", zip)]);
    expect(files.map((f) => f.name).sort()).toEqual(["history-movies.json", "ratings-movies.json"]);
    expect(files.find((f) => f.name === "history-movies.json")?.json).toEqual([{ id: 1 }]);
  });

  test("plain JSON files work, and a JSON file that is not JSON is refused", async () => {
    expect((await readExport([file("a.json", "[1,2]")]))[0]?.json).toEqual([1, 2]);
    await expect(readExport([file("b.json", "not json")])).rejects.toMatchObject({
      code: "not_json",
    });
  });

  test("something that is no export at all", async () => {
    await expect(readExport([file("photo.png", "x")])).rejects.toBeInstanceOf(ReadError);
  });

  test("a ZIP with too many entries is refused", async () => {
    const entries: Record<string, Uint8Array> = {};
    for (let i = 0; i < 600; i++) entries[`f${i}.json`] = strToU8("[]");
    await expect(readExport([file("big.zip", zipSync(entries))])).rejects.toMatchObject({
      code: "too_big",
    });
  });
});

function renderPage(api: ImportApi) {
  const client = new QueryClient();
  const root = createRootRoute({
    component: () => (
      <QueryClientProvider client={client}>
        <ToastProvider>
          <ImportPage api={api} />
        </ToastProvider>
      </QueryClientProvider>
    ),
  });
  const any = createRoute({ getParentRoute: () => root, path: "/$", component: () => null });
  const home = createRoute({ getParentRoute: () => root, path: "/", component: () => null });
  const router = createRouter({
    routeTree: root.addChildren([home, any]),
    history: createMemoryHistory({ initialEntries: ["/"] }),
  });
  return render(<RouterProvider router={router} />);
}

const history = JSON.stringify([
  {
    id: 1,
    watched_at: "2021-03-22T06:33:24.000Z",
    type: "movie",
    movie: { ids: { tmdb: 603 } },
  },
  { id: 2, watched_at: "2021-03-23T06:33:24.000Z", type: "movie", movie: { ids: {} } },
]);

describe("the import page", () => {
  test("a media server points the way: link my account, or for the admin, connect one", async () => {
    const servers: { id: string; kind: string; name: string; link: null }[] = [
      { id: "11111111-1111-4111-8111-111111111111", kind: "jellyfin", name: "Home", link: null },
    ];
    const server = setupServer(
      http.get("*/api/v1/instance", () => HttpResponse.json({ mode: "selfhosted" })),
      http.get("*/api/v1/me/media-servers", () => HttpResponse.json({ servers })),
      http.get("*/api/auth/get-session", () =>
        HttpResponse.json({ user: { id: "a", name: "Robin", role: "admin" }, session: {} }),
      ),
    );
    server.listen();
    try {
      const first = renderPage(fakeApi());
      const link = await screen.findByRole("link", { name: "Link your account" });
      expect(link).toHaveAttribute("href", "/settings/my-servers");
      expect(screen.getByText(/Watch on Home\?/)).toBeInTheDocument();
      first.unmount();
      servers.length = 0;
      renderPage(fakeApi());
      const connect = await screen.findByRole("link", { name: "Connect a media server" });
      expect(connect).toHaveAttribute("href", "/settings/media-servers");
    } finally {
      server.close();
    }
  });

  test("pick a file, see what is in it, import, and see what happened", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderPage(api);
    const input = await screen.findByLabelText("Your Trakt export");
    await user.upload(
      input,
      new File([history], "history-movies.json", { type: "application/json" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(screen.getByText(/1 entry cannot be used/)).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByRole("region", { name: "Imported" })).toBeInTheDocument();
    expect(screen.getByText("1 viewing added")).toBeInTheDocument();
    expect(api.batches).toEqual([1]);
    expect(screen.getByRole("link", { name: "Open your library" })).toBeInTheDocument();
    // The end screen: the titles that came in, and the year in review of the newest year.
    expect(screen.getByText("1 title came in")).toBeInTheDocument();
    expect(screen.getByRole("link", { name: "See your 2021 in review" })).toHaveAttribute(
      "href",
      "/review/2021",
    );
  });

  test("with a linked media server, the import can also be marked as played there", async () => {
    const server = setupServer(
      http.get("*/api/v1/me/media-servers", () =>
        HttpResponse.json({
          servers: [
            {
              id: "11111111-1111-4111-8111-111111111111",
              kind: "jellyfin",
              name: "Home",
              link: {
                remoteName: "robin",
                importedAt: "2026-10-25T10:00:00.000Z",
                error: null,
                writeBack: false,
              },
            },
          ],
        }),
      ),
    );
    server.listen();
    try {
      const options: unknown[] = [];
      const base = fakeApi();
      const api: ImportApi = {
        ...base,
        addEvents: (events, o) => {
          options.push(o);
          return base.addEvents(events);
        },
      };
      const user = userEvent.setup();
      renderPage(api);
      await user.upload(
        await screen.findByLabelText("Your Trakt export"),
        new File([history], "history-movies.json", { type: "application/json" }),
      );
      const box = await screen.findByRole("checkbox", { name: "Also mark as played on Home" });
      // Off unless chosen.
      expect(box).not.toBeChecked();
      await user.click(box);
      await user.click(screen.getByRole("button", { name: "Import" }));
      expect(await screen.findByRole("region", { name: "Imported" })).toBeInTheDocument();
      expect(options).toEqual([{ markOnServers: true }]);
      expect(screen.getByRole("status")).toHaveTextContent(/continues in the background/);
    } finally {
      server.close();
    }
  });

  test("a whole import can be undone after a confirmation, and brought back", async () => {
    const calls: { kind: string; ids: string[] }[] = [];
    const server = setupServer(
      http.delete("*/api/v1/events", async ({ request }) => {
        const body = (await request.json()) as { ids: string[] };
        calls.push({ kind: "remove", ids: body.ids });
        return HttpResponse.json({ removed: body.ids.length });
      }),
      http.post("*/api/v1/events/restore", async ({ request }) => {
        const body = (await request.json()) as { ids: string[] };
        calls.push({ kind: "restore", ids: body.ids });
        return HttpResponse.json({ restored: body.ids.length });
      }),
    );
    server.listen();
    try {
      const api = fakeApi();
      const user = userEvent.setup();
      renderPage(api);
      await user.upload(
        await screen.findByLabelText("Your Trakt export"),
        new File([history], "history-movies.json", { type: "application/json" }),
      );
      await user.click(await screen.findByRole("button", { name: "Import" }));
      await screen.findByRole("region", { name: "Imported" });
      await user.click(screen.getByRole("button", { name: "Undo this import" }));
      // Nothing goes before it is confirmed; keeping them closes the question.
      await user.click(screen.getByRole("button", { name: "Keep them" }));
      expect(calls).toEqual([]);
      await user.click(screen.getByRole("button", { name: "Undo this import" }));
      await user.click(screen.getByRole("button", { name: "Remove 1 viewing" }));
      expect(await screen.findByText("The import is undone: its 1 viewing is gone.")).toBeVisible();
      expect(calls).toEqual([{ kind: "remove", ids: [expect.any(String)] }]);
      await user.click(screen.getByRole("button", { name: "Bring them back" }));
      await waitFor(() => expect(calls.at(-1)?.kind).toBe("restore"));
      expect(calls[1]?.ids).toEqual(calls[0]?.ids);
      expect(await screen.findByRole("button", { name: "Undo this import" })).toBeVisible();
    } finally {
      server.close();
    }
  });

  test("an export can be dropped on the zone, and each source says what it brings", async () => {
    const api = fakeApi();
    renderPage(api);
    expect(await screen.findByText("Films, diary, ratings")).toBeInTheDocument();
    const zone = screen.getByText("Drop the file here, or press to choose it.").closest("label");
    fireEvent.drop(zone as HTMLElement, {
      dataTransfer: {
        files: [new File([history], "history-movies.json", { type: "application/json" })],
      },
    });
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
  });

  test("a file with nothing usable says so", async () => {
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.upload(
      await screen.findByLabelText("Your Trakt export"),
      new File(["[]"], "empty.json", { type: "application/json" }),
    );
    expect(await screen.findByRole("alert")).toHaveTextContent(/no viewings, ratings or watchlist/);
  });

  test("a file that is not an export is refused with a hint", async () => {
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.upload(
      await screen.findByLabelText("Your Trakt export"),
      new File(["not json"], "oops.json", { type: "application/json" }),
    );
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/could not be read/));
  });
});

describe("matching names to titles", () => {
  const lookup = (n: number) =>
    Array.from({ length: n }, (_, i) => ({
      ref: `ref-${i}`,
      title: `Film ${i}`,
      year: 2000 + (i % 20),
      kind: "movie" as const,
    }));

  test("forty at a time, every reference answered", async () => {
    const api = fakeApi();
    const progress: number[] = [];
    const found = await matchAll(lookup(95), api, never, (done) => progress.push(done));
    expect(api.resolved).toEqual([40, 40, 15]);
    expect(found.size).toBe(95);
    expect(progress.at(-1)).toBe(95);
  });

  test("a batch the server could not answer is left unmatched; the rest goes on", async () => {
    let call = 0;
    const api = fakeApi({
      async resolve(items) {
        call++;
        if (call === 1) throw new Error("down");
        return items.map((i) => ({ ref: i.ref, key: "movie:1" }));
      },
    });
    const found = await matchAll(lookup(60), api, never, () => {});
    expect([...found.values()].filter((v) => v === null)).toHaveLength(40);
    expect([...found.values()].filter((v) => v === "movie:1")).toHaveLength(20);
  });

  test("stopping while matching stops it", async () => {
    const controller = new AbortController();
    const api = fakeApi({
      async resolve(items) {
        controller.abort();
        return items.map((i) => ({ ref: i.ref, key: "movie:1" }));
      },
    });
    await expect(matchAll(lookup(100), api, controller.signal, () => {})).rejects.toMatchObject({
      name: "AbortError",
    });
  });
});

describe("CSV files", () => {
  test("plain and zipped CSV files are read as text", async () => {
    const file = (name: string, content: string | Uint8Array) =>
      new File([content as BlobPart], name);
    const plain = await readExport([file("watched.csv", "Name,Year\nAlien,1979")]);
    expect(plain).toEqual([{ name: "watched.csv", text: "Name,Year\nAlien,1979" }]);
    const zip = zipSync({ "letterboxd/diary.csv": strToU8("a,b\n1,2"), "x.txt": strToU8("no") });
    const zipped = await readExport([file("letterboxd.zip", zip)]);
    expect(zipped).toEqual([{ name: "letterboxd/diary.csv", text: "a,b\n1,2" }]);
  });
});

describe("the import page, Letterboxd and IMDb", () => {
  const watched =
    "Date,Name,Year,Letterboxd URI\n2020-01-01,Alien,1979,u1\n2020-01-02,Nothing Real,2001,u2\n";

  test("a Letterboxd file is matched first; what was not found is said, the rest is imported", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderPage(api);
    await user.click(await screen.findByRole("radio", { name: "Letterboxd" }));
    expect(screen.getByText(/Import & Export/)).toBeInTheDocument();
    await user.upload(
      await screen.findByLabelText("Your Letterboxd export"),
      new File([watched], "watched.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(
      screen.getByText("1 title could not be found on TMDB and is left out."),
    ).toBeInTheDocument();
    expect(api.resolved).toEqual([2]);
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("1 viewing added")).toBeInTheDocument();
  });

  test("an IMDb ratings file gives ratings and the films as seen", async () => {
    const ratings =
      "Const,Your Rating,Date Rated,Title,URL,Title Type,Year\ntt0133093,9,2021-03-01,The Matrix,u,Movie,1999\n";
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.click(await screen.findByRole("radio", { name: "IMDb" }));
    await user.upload(
      await screen.findByLabelText("Your IMDb export"),
      new File([ratings], "ratings.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(screen.getByText("1 rating")).toBeInTheDocument();
  });
});

describe("the import page, Simkl", () => {
  // Shaped like Simkl's documented all-items response; Simkl publishes no sample of its backup.
  const backup = JSON.stringify({
    movies: [
      {
        status: "completed",
        last_watched_at: "2020-01-02T21:30:00Z",
        user_rating: 8,
        movie: { title: "Pulp Fiction", year: 1994, ids: { simkl: 54130, tmdb: "680" } },
      },
      {
        status: "plantowatch",
        movie: { title: "Heat", year: 1995, ids: { simkl: 2, tmdb: "949" } },
      },
      { status: "completed", movie: { title: "Nothing Real", year: 2001, ids: { simkl: 3 } } },
    ],
  });

  test("a ZIP with the backup: TMDB IDs need no search, the rest is looked up, and it imports", async () => {
    const api = fakeApi();
    const user = userEvent.setup();
    renderPage(api);
    await user.click(await screen.findByRole("radio", { name: "Simkl Beta" }));
    expect(screen.getByText(/only been tried on sample files/)).toBeInTheDocument();
    expect(screen.getByText(/Download backup/)).toBeInTheDocument();
    const zip = zipSync({ "simkl-backup.json": strToU8(backup), "readme.txt": strToU8("x") });
    await user.upload(
      await screen.findByLabelText("Your Simkl export"),
      new File([zip as BlobPart], "simkl-backup.zip", { type: "application/zip" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(screen.getByText("1 rating")).toBeInTheDocument();
    expect(screen.getByText("1 title on the watchlist")).toBeInTheDocument();
    // Only the title without a TMDB ID was asked for.
    expect(api.resolved).toEqual([1]);
    expect(
      screen.getByText("1 title could not be found on TMDB and is left out."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("1 viewing added")).toBeInTheDocument();
  });

  test("a file that is not a Simkl backup says there is nothing to use", async () => {
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.click(await screen.findByRole("radio", { name: "Simkl Beta" }));
    await user.upload(
      await screen.findByLabelText("Your Simkl export"),
      new File(["[]"], "other.json", { type: "application/json" }),
    );
    await waitFor(() => expect(screen.getByRole("alert")).toHaveTextContent(/no viewings/));
  });
});

describe("the import page, TV Time, Netflix, any CSV and our own export", () => {
  test("TV Time: series found, then their episodes; an episode TMDB lacks is said", async () => {
    const v2 = [
      "key,s_id,series_name,season_number,episode_number,created_at",
      "watch-episode-a,82066,Fringe,1,1,2020-05-23 10:26:29",
      "watch-episode-b,82066,Fringe,1,99,2020-05-24 10:26:29",
    ].join("\n");
    const api = fakeApi({
      async resolve(items) {
        return items.map((i) => ({ ref: i.ref, key: i.tvdb === 82066 ? "tv:1705" : null }));
      },
    });
    const user = userEvent.setup();
    renderPage(api);
    await user.click(await screen.findByRole("radio", { name: "TV Time Beta" }));
    await user.upload(
      await screen.findByLabelText("Your TV Time export"),
      new File([v2], "tracking-prod-records-v2.csv", { type: "text/csv" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(
      screen.getByText("1 episode could not be found on TMDB and is left out."),
    ).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Import" }));
    expect(await screen.findByText("1 viewing added")).toBeInTheDocument();
  });

  test("Netflix's full activity asks which profile", async () => {
    const text = [
      "Profile Name,Start Time,Duration,Title,Supplemental Video Type",
      "Rowan,2024-01-23 20:15:00,00:45:12,Northbound,",
      "Kids,2024-01-23 10:00:00,00:30:00,Other Film,",
      "Kids,2024-01-24 10:00:00,00:30:00,Third Film,",
    ].join("\n");
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.click(await screen.findByRole("radio", { name: "Netflix" }));
    await user.upload(
      await screen.findByLabelText("Your Netflix export"),
      new File([text], "ViewingActivity.csv", { type: "text/csv" }),
    );
    const which = await screen.findByRole("region", { name: "Which profile?" });
    await user.click(within(which).getByRole("radio", { name: "Rowan" }));
    await user.click(within(which).getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
  });

  test("any CSV: the columns are guessed and can be changed before it is read", async () => {
    const text = "Film,When\nNorthbound,2024-03-01\n";
    const user = userEvent.setup();
    renderPage(fakeApi());
    await user.click(await screen.findByRole("radio", { name: "Other (CSV)" }));
    await user.upload(
      await screen.findByLabelText("Your CSV export"),
      new File([text], "list.csv", { type: "text/csv" }),
    );
    const map = await screen.findByRole("region", { name: "Which column holds what?" });
    // "Film" is guessed as the title; "When" is not a known name, so the date is chosen by hand.
    expect(within(map).getByText("First row: Northbound")).toBeInTheDocument();
    await user.click(within(map).getByRole("button", { name: /Date watched/ }));
    await user.click(await screen.findByRole("option", { name: "When" }));
    expect(within(map).getByText("First row: 2024-03-01")).toBeInTheDocument();
    await user.click(within(map).getByRole("button", { name: "Continue" }));
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
  });

  test("our own export needs no matching", async () => {
    const file = JSON.stringify({
      format: "dimfall-export",
      version: 1,
      watchEvents: [
        {
          id: importId("x", "1", 1_600_000_000_000),
          titleKey: "movie:7001",
          episodeId: null,
          watchedAt: 1_600_000_000_000,
          precision: "exact",
          deletedAt: null,
        },
      ],
    });
    const api = fakeApi();
    const user = userEvent.setup();
    renderPage(api);
    await user.click(await screen.findByRole("radio", { name: "Dimfall" }));
    await user.upload(
      await screen.findByLabelText("Your Dimfall export"),
      new File([file], "dimfall-export.json", { type: "application/json" }),
    );
    expect(await screen.findByText("1 viewing (an episode or a film)")).toBeInTheDocument();
    expect(api.resolved).toEqual([]);
  });
});
