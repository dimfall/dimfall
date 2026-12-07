import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { render, screen } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { useState } from "react";
import { afterAll, afterEach, beforeAll, describe, expect, test } from "vitest";
import { CharacterVote } from "../src/features/title/CharacterVote.tsx";

const cast = [
  { personId: 1, name: "Ada Vos", character: "Mira", profilePath: null },
  { personId: 2, name: "Ben Hart", character: "Oren", profilePath: null },
  // No character name: not something to vote for.
  { personId: 3, name: "Cleo Dahl", character: "", profilePath: null },
];

let mineOnServer: number | null = null;
const server = setupServer(
  http.get("*/api/v1/episodes/:id/character-votes", () =>
    HttpResponse.json(
      mineOnServer === null
        ? { mine: null, total: 3, votes: [] }
        : {
            mine: mineOnServer,
            total: 4,
            votes: [
              { personId: 1, votes: 3 },
              { personId: 2, votes: 1 },
            ],
          },
    ),
  ),
);
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => {
  server.resetHandlers();
  mineOnServer = null;
});
afterAll(() => server.close());

function Harness({ client }: { client: QueryClient }) {
  const [mine, setMine] = useState<number | null>(null);
  return (
    <CharacterVote
      episodeId={11}
      cast={cast}
      mine={mine}
      onVote={(p) => {
        setMine(p);
        // What the opinion mutation does once the server has the vote.
        mineOnServer = p;
        void client.invalidateQueries({ queryKey: ["character-votes", "episode:11"] });
      }}
    />
  );
}

function mount() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <Harness client={client} />
    </QueryClientProvider>,
  );
}

describe("character of the episode", () => {
  test("before voting only the number of votes shows; after it, everyone's split", async () => {
    const user = userEvent.setup();
    mount();
    expect(await screen.findByText("3 votes so far")).toBeInTheDocument();
    expect(screen.queryByText(/%$/)).not.toBeInTheDocument();
    // Only the cast with a character name can be picked.
    expect(screen.getAllByRole("button")).toHaveLength(2);

    await user.click(screen.getByRole("button", { name: /Mira/ }));
    expect(screen.getByRole("button", { name: /Mira/ })).toHaveAttribute("aria-pressed", "true");
    expect(await screen.findByText("75%")).toBeInTheDocument();
    expect(screen.getByText("25%")).toBeInTheDocument();

    // A second tap takes the vote back, and the split hides again.
    await user.click(screen.getByRole("button", { name: /Mira/ }));
    expect(screen.getByRole("button", { name: /Mira/ })).toHaveAttribute("aria-pressed", "false");
    expect(await screen.findByText("3 votes so far")).toBeInTheDocument();
    expect(screen.queryByText("75%")).not.toBeInTheDocument();
  });

  test("a series with fewer than two characters has no vote", () => {
    const client = new QueryClient();
    const { container } = render(
      <QueryClientProvider client={client}>
        <CharacterVote episodeId={11} cast={cast.slice(0, 1)} mine={null} onVote={() => {}} />
      </QueryClientProvider>,
    );
    expect(container).toBeEmptyDOMElement();
  });
});
