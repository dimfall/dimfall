import { Link } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { imageUrl } from "../../ui/Poster.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useListMutations, useLists } from "./queries.ts";

/**
 * A list's cover: four posters side by side; fewer fan out over each other, the first on top
 * (Letterboxd), and open a little further when the cover is pointed at (inside a `group`). A list
 * without posters is a quiet block.
 */
export function Cover({ posters }: { posters: string[] }) {
  if (posters.length >= 4) {
    return (
      <div className="grid aspect-[3/2] grid-cols-4 gap-px overflow-hidden rounded-lg bg-raised-2">
        {posters.slice(0, 4).map((p) => (
          <img
            key={p}
            src={imageUrl(p, "w185") ?? ""}
            alt=""
            className="size-full object-cover"
            loading="lazy"
          />
        ))}
      </div>
    );
  }
  const mid = (posters.length - 1) / 2;
  return (
    <div className="relative isolate aspect-[3/2] overflow-hidden rounded-lg bg-raised [--spread:1] motion-safe:group-hover:[--spread:1.2]">
      {posters.map((p, i) => (
        <img
          key={p}
          src={imageUrl(p, "w185") ?? ""}
          alt=""
          loading="lazy"
          className="absolute top-[12%] left-[31%] aspect-[2/3] w-[38%] rounded-md object-cover shadow-float ring-1 ring-[var(--c-poster-edge)] transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
          style={{
            zIndex: posters.length - i,
            transform: `translateX(calc(${(i - mid) * 52}% * var(--spread))) rotate(calc(${(i - mid) * 5}deg * var(--spread)))`,
          }}
        />
      ))}
    </div>
  );
}

/** Make a list: a name, and it opens. Used here and in the add-to-list sheet. */
export function NewList({ onMade }: { onMade?: (id: string) => void }) {
  const { create } = useListMutations();
  const [name, setName] = useState("");
  const [error, setError] = useState<string>();
  return (
    <Form
      className="flex items-end gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(undefined);
        create.mutate(
          { name },
          {
            onSuccess: (l) => {
              setName("");
              onMade?.(l.id);
            },
            onError: (err) =>
              setError(problemCode(err) === "too_many_lists" ? m.lists_too_many() : m.link_error()),
          },
        );
      }}
    >
      <TextField
        label={m.lists_new_name()}
        value={name}
        onChange={setName}
        className="flex-1"
        error={error}
      />
      <Button type="submit" isDisabled={create.isPending || name.trim() === ""}>
        {m.lists_make()}
      </Button>
    </Form>
  );
}

/** My lists (Trakt's custom lists): a grid of covers, and a way to make a new one. */
export function ListsPage() {
  const q = useLists();
  return (
    <div className="flex flex-col gap-6">
      <h1 className="t-large-title">{m.lists_title()}</h1>
      <NewList />
      {q.isPending && <Skeleton className="h-40 w-full" />}
      {q.isError && <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />}
      {q.data && q.data.length === 0 && (
        <p className="t-body max-w-[52ch] text-ink-muted">{m.lists_empty()}</p>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="grid gap-x-4 gap-y-6 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
          {q.data.map((l) => (
            <li key={l.id}>
              <Link
                to="/lists/$id"
                params={{ id: l.id }}
                className="group card-lift flex flex-col gap-2 rounded-lg outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              >
                <Cover posters={l.posters} />
                <span className="t-row-title line-clamp-2">{l.name}</span>
                <span className="t-meta -mt-1 text-ink-muted">
                  {[
                    m.lists_count({ count: l.count }),
                    l.owner ? m.lists_from({ name: l.owner.name }) : "",
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
