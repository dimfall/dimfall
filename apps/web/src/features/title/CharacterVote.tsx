// Character of the episode: pick who stood out, see the split.
import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { keys } from "../tracking/keys.ts";

/** A cast member who can be voted for. */
export interface CastMember {
  personId: number;
  name: string;
  character: string;
  profilePath: string | null;
}

/** The first of the cast: the people a series is about, the ones worth a vote. */
const MAX_CHOICES = 8;

/**
 * Character of the episode: after watching, I pick who stood out from the series'
 * cast. Once I voted, everyone's split shows as percentages; before, only how many voted, so the
 * count does not steer my pick. A second tap on my pick takes the vote back.
 */
export function CharacterVote({
  episodeId,
  cast,
  mine,
  onVote,
}: {
  episodeId: number;
  cast: CastMember[];
  /** My pick, from the title state: it changes at once on a tap, the counts follow. */
  mine: number | null;
  onVote: (personId: number | null) => void;
}) {
  const target = `episode:${episodeId}`;
  const q = useQuery({
    queryKey: keys.characterVotes(target),
    queryFn: async () =>
      unwrap(
        await api.GET("/episodes/{id}/character-votes", { params: { path: { id: episodeId } } }),
      ),
    retry: false,
  });
  const choices = cast.filter((c) => c.character).slice(0, MAX_CHOICES);
  if (choices.length < 2) return null;

  const counts = new Map((q.data?.votes ?? []).map((v) => [v.personId, v.votes]));
  // Until the server answers, my tap moves my own vote in the counts I already have.
  const was = q.data?.mine ?? null;
  if (counts.size > 0 && was !== mine) {
    if (was !== null) counts.set(was, Math.max(0, (counts.get(was) ?? 0) - 1));
    if (mine !== null) counts.set(mine, (counts.get(mine) ?? 0) + 1);
  }
  const total = [...counts.values()].reduce((a, b) => a + b, 0);
  const showSplit = mine !== null && total > 0;
  const others = q.data?.total ?? 0;

  return (
    <section aria-labelledby={`character-${episodeId}`} className="flex flex-col gap-2">
      <div className="flex items-baseline justify-between gap-3">
        <h3 id={`character-${episodeId}`} className="t-label text-ink-muted">
          {m.character_vote_title()}
        </h3>
        {!showSplit && others > 0 && (
          <span className="t-meta text-ink-muted">{m.character_vote_count({ count: others })}</span>
        )}
      </div>
      <ul className="flex flex-col gap-1">
        {choices.map((c) => {
          const picked = mine === c.personId;
          const share = showSplit ? (counts.get(c.personId) ?? 0) / total : 0;
          const percent = Math.round(share * 100);
          return (
            <li key={c.personId}>
              <button
                type="button"
                aria-pressed={picked}
                onClick={() => onVote(picked ? null : c.personId)}
                className={`relative flex min-h-[var(--size-tap)] w-full items-center gap-3 overflow-hidden rounded-lg px-2 text-left outline-hidden focus-visible:outline-2 focus-visible:outline-accent ${
                  picked ? "bg-accent-soft" : "bg-raised hover:bg-raised-2"
                }`}
              >
                {showSplit && (
                  <span
                    aria-hidden="true"
                    className={`absolute inset-y-0 left-0 w-full origin-left transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)] ${
                      picked ? "bg-accent/25" : "bg-ink/10"
                    }`}
                    style={{ transform: `scaleX(${share})` }}
                  />
                )}
                {c.profilePath ? (
                  <img
                    src={`/api/images/w185${c.profilePath}`}
                    alt=""
                    className="relative size-8 flex-none rounded-full object-cover"
                    loading="lazy"
                  />
                ) : (
                  <span
                    aria-hidden="true"
                    className="relative flex size-8 flex-none items-center justify-center rounded-full bg-raised-2 t-label"
                  >
                    {c.character.charAt(0)}
                  </span>
                )}
                <span className="relative flex min-w-0 flex-1 flex-col">
                  <span className="t-row-title line-clamp-1">{c.character}</span>
                  <span className="t-meta text-ink-muted line-clamp-1">{c.name}</span>
                </span>
                {showSplit && <span className="relative t-label tabular-nums">{percent}%</span>}
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
