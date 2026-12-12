// The import screen: choose a source, read the file in the browser, match and record it.
import {
  applyMatches,
  csvPreview,
  episodeAsks,
  GENERIC_FIELDS,
  type GenericField,
  type GenericMapping,
  guessMapping,
  type ImportResult,
  isOwnExport,
  netflixProfiles,
  type PendingResult,
  PRODUCT_NAME,
  parseGeneric,
  parseImdb,
  parseLetterboxd,
  parseNetflix,
  parseOwnExport,
  parseSimkl,
  parseTrakt,
  parseTvTime,
} from "@dimfall/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { Check } from "lucide-react";
import { useRef, useState } from "react";
import { Checkbox } from "react-aria-components";
import { api as http, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { localDayOrder } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Select } from "../../ui/Select.tsx";
import { keys as queryKeys } from "../tracking/keys.ts";
import { BigNumber, DropZone, PosterMosaic, ReviewLink, SourceTiles } from "./ImportParts.tsx";
import { MediaHint } from "./MediaHint.tsx";
import { type ExportFile, ReadError, readExport } from "./read.ts";
import {
  type ImportApi,
  matchAll,
  matchEpisodesAll,
  type Progress,
  type Report,
  runImport,
} from "./run.ts";
import { removeImported, restoreImported, serverApi } from "./serverApi.ts";

type Source = "trakt" | "tvtime" | "netflix" | "letterboxd" | "imdb" | "simkl" | "own" | "csv";
type TextFile = { name: string; text: string };

type Stage =
  | { name: "choose" }
  | { name: "reading" }
  | { name: "profile"; files: TextFile[]; profiles: string[] }
  | { name: "map"; text: string; mapping: GenericMapping }
  | { name: "matching"; done: number; total: number; episodes?: boolean }
  | { name: "ready"; parsed: ImportResult; unmatched: number; unmatchedEpisodes: number }
  | { name: "running"; progress: Progress }
  | { name: "done"; report: Report; keys: string[]; year: number | null };

const REJECTED: Record<string, () => string> = {
  unknown_title: () => m.import_rej_title(),
  unknown_episode: () => m.import_rej_episode(),
  bad_date: () => m.import_rej_date(),
  deleted: () => m.import_rej_deleted(),
  batch_failed: () => m.import_rej_batch(),
  title_pending: () => m.import_rej_pending(),
};

const PHASE: Record<string, () => string> = {
  viewings: () => m.import_phase_viewings(),
  ratings: () => m.import_phase_ratings(),
  watchlist: () => m.import_phase_watchlist(),
  done: () => m.import_phase_done(),
};

const STEPS: Record<Source, (() => string)[]> = {
  trakt: [() => m.import_trakt_step1(), () => m.import_trakt_step2(), () => m.import_trakt_step3()],
  tvtime: [
    () => m.import_tvtime_step1(),
    () => m.import_tvtime_step2(),
    () => m.import_tvtime_step3(),
  ],
  netflix: [
    () => m.import_netflix_step1(),
    () => m.import_netflix_step2(),
    () => m.import_netflix_step3(),
  ],
  own: [
    () => m.import_own_step1({ name: PRODUCT_NAME }),
    () => m.import_own_step2(),
    () => m.import_own_step3(),
  ],
  csv: [() => m.import_csv_step1(), () => m.import_csv_step2(), () => m.import_csv_step3()],
  letterboxd: [() => m.import_lb_step1(), () => m.import_lb_step2(), () => m.import_lb_step3()],
  imdb: [() => m.import_imdb_step1(), () => m.import_imdb_step2(), () => m.import_imdb_step3()],
  simkl: [() => m.import_simkl_step1(), () => m.import_simkl_step2(), () => m.import_simkl_step3()],
};

const MISSING: Record<Source, () => string> = {
  trakt: () => m.import_trakt_missing(),
  tvtime: () => m.import_tvtime_missing(),
  netflix: () => m.import_netflix_missing(),
  own: () => m.import_own_missing(),
  csv: () => m.import_csv_missing(),
  letterboxd: () => m.import_lb_missing(),
  imdb: () => m.import_imdb_missing(),
  simkl: () => m.import_simkl_missing(),
};

const textFiles = (files: ExportFile[]) =>
  files.filter((f) => f.text !== undefined).map((f) => ({ name: f.name, text: f.text as string }));

const FIELD: Record<GenericField, () => string> = {
  title: () => m.import_field_title(),
  year: () => m.import_field_year(),
  kind: () => m.import_field_kind(),
  imdb: () => m.import_field_imdb(),
  tmdb: () => m.import_field_tmdb(),
  season: () => m.import_field_season(),
  episode: () => m.import_field_episode(),
  date: () => m.import_field_date(),
  rating: () => m.import_field_rating(),
};

/**
 * Bring your history: pick an export from Trakt, TV Time, Netflix, Letterboxd, IMDb,
 * another instance or any CSV, see what is in it, and record it. It is read in your browser.
 * Exports that name their titles are matched to TMDB first, then the episodes of each series.
 * Viewings go in batches and carry stable IDs, so running it again adds nothing twice.
 */
export function ImportPage({ api = serverApi }: { api?: ImportApi }) {
  const client = useQueryClient();
  const [source, setSource] = useState<Source>("trakt");
  const [stage, setStage] = useState<Stage>({ name: "choose" });
  const [error, setError] = useState<string>();
  const abort = useRef<AbortController | null>(null);

  const failed = (e: unknown) => {
    setError(
      e instanceof ReadError && e.code === "too_big"
        ? m.import_too_big()
        : e instanceof Error && e.name === "AbortError"
          ? undefined
          : m.import_unreadable(),
    );
    setStage({ name: "choose" });
  };

  /** What was read is shown, or "nothing usable" when it is empty. */
  function show(parsed: ImportResult, unmatched = 0, unmatchedEpisodes = 0) {
    const n = parsed.events.length + parsed.ratings.length + parsed.watchlist.length;
    if (n === 0) {
      setError(m.import_nothing());
      setStage({ name: "choose" });
      return;
    }
    setStage({ name: "ready", parsed, unmatched, unmatchedEpisodes });
  }

  /** Titles first, then the episodes of the series found, then the result. */
  async function match(pending: PendingResult) {
    try {
      const controller = new AbortController();
      abort.current = controller;
      setStage({ name: "matching", done: 0, total: pending.lookups.length });
      const matches = await matchAll(pending.lookups, api, controller.signal, (done, total) =>
        setStage({ name: "matching", done, total }),
      );
      const asks = episodeAsks(pending, matches);
      const episodes = asks.size
        ? await matchEpisodesAll(asks, api, controller.signal, (done, total) =>
            setStage({ name: "matching", done, total, episodes: true }),
          )
        : new Map<string, number | null>();
      const applied = applyMatches(pending, matches, episodes);
      show(applied, applied.unmatched, applied.unmatchedEpisodes);
    } catch (e) {
      failed(e);
    }
  }

  async function pick(files: FileList | null) {
    if (!files || files.length === 0) return;
    setError(undefined);
    setStage({ name: "reading" });
    try {
      const read = await readExport([...files]);
      const json = read.filter((f) => f.json !== undefined);
      if (source === "trakt") {
        show(parseTrakt(json.map((f) => ({ name: f.name, json: f.json }))));
      } else if (source === "simkl") {
        await match(parseSimkl(json.map((f) => ({ name: f.name, json: f.json }))));
      } else if (source === "own") {
        const own = json.find((f) => isOwnExport(f.json));
        show(parseOwnExport(own?.json));
      } else if (source === "netflix") {
        const profiles = netflixProfiles(textFiles(read));
        if (profiles.length > 1) {
          setStage({ name: "profile", files: textFiles(read), profiles });
          return;
        }
        await match(parseNetflix(textFiles(read), { undecided: localDayOrder() }));
      } else if (source === "csv") {
        const text = textFiles(read)[0]?.text;
        if (!text) throw new ReadError("no_files");
        setStage({ name: "map", text, mapping: guessMapping(csvPreview(text).columns, text) });
      } else {
        const parse =
          source === "letterboxd" ? parseLetterboxd : source === "imdb" ? parseImdb : parseTvTime;
        await match(parse(textFiles(read)));
      }
    } catch (e) {
      failed(e);
    }
  }

  // The media servers I am linked to: an import can also be marked as played there (ADR 0007).
  const myServers = useQuery({
    queryKey: ["me", "media-servers"],
    queryFn: async () => unwrap(await http.GET("/me/media-servers")),
    retry: false,
  });
  const linked = (myServers.data?.servers ?? [])
    .filter((s) => s.link?.importedAt)
    .map((s) => s.name);
  const [markOnServers, setMarkOnServers] = useState(false);
  const [sentToServers, setSentToServers] = useState(false);

  async function start(parsed: ImportResult) {
    const controller = new AbortController();
    abort.current = controller;
    setStage({
      name: "running",
      progress: { phase: "viewings", done: 0, total: parsed.events.length },
    });
    const send = markOnServers && linked.length > 0;
    setSentToServers(send);
    const report = await runImport(
      parsed,
      `import:${source}`,
      api,
      controller.signal,
      (progress) => setStage({ name: "running", progress }),
      // Every viewing gets an ID of its own per account, so a second run adds nothing, and our own
      // export also goes into another account on the same server. Its original ID goes along, so
      // bringing it back into the account it came from adds nothing either.
      // The session is loaded with the app shell; it is not asked for again here.
      {
        markOnServers: send,
        owner: client.getQueryData<{ user: { id: string } } | null>(queryKeys.session)?.user.id,
      },
    );
    // Everything that lists titles or numbers is out of date now.
    await client.invalidateQueries();
    // For the end screen: the titles that came in, and the newest year with a dated viewing.
    const keys = [...new Set([...parsed.events, ...parsed.watchlist].map((x) => x.titleKey))];
    const years = parsed.events.flatMap((e) =>
      e.watchedAt ? [Number(e.watchedAt.slice(0, 4))] : [],
    );
    setStage({
      name: "done",
      report,
      keys,
      year: years.length ? Math.max(...years) : null,
    });
  }

  const busy = stage.name === "reading" || stage.name === "matching";

  return (
    <div className="flex max-w-[640px] flex-col gap-6">
      <h1 className="t-large-title">{m.import_title()}</h1>

      {stage.name === "profile" && (
        <ProfileChoice
          profiles={stage.profiles}
          onPick={(profile) =>
            void match(parseNetflix(stage.files, { profile, undecided: localDayOrder() }))
          }
          onBack={() => setStage({ name: "choose" })}
        />
      )}

      {stage.name === "map" && (
        <ColumnMap
          text={stage.text}
          mapping={stage.mapping}
          onChange={(mapping) => setStage({ ...stage, mapping })}
          onDone={() =>
            void match(parseGeneric(stage.text, stage.mapping, { undecided: localDayOrder() }))
          }
          onBack={() => setStage({ name: "choose" })}
        />
      )}

      {(stage.name === "choose" || busy) && (
        <section aria-label={m.import_from()} className="flex flex-col gap-4">
          <SourceTiles
            label={m.import_from()}
            value={source}
            onChange={setSource}
            options={(Object.keys(SOURCE_NAME) as Source[]).map((s) => ({
              value: s,
              label: s === "csv" ? m.import_source_csv() : SOURCE_NAME[s],
              brings: BRINGS[s](),
              ...(BETA.has(s) ? { badge: m.import_beta() } : {}),
            }))}
          />
          <ol className="flex list-decimal flex-col gap-1 pl-5 t-body text-ink-muted">
            {STEPS[source].map((s) => (
              <li key={s()}>{s()}</li>
            ))}
          </ol>
          <p className="t-meta text-ink-muted">{MISSING[source]()}</p>
          {BETA.has(source) && <p className="t-meta text-ink-muted">{m.import_beta_hint()}</p>}
          <DropZone
            label={m.import_pick({ source: SOURCE_NAME[source] })}
            hint={m.import_drop_hint()}
            disabled={busy}
            onFiles={(files) => void pick(files)}
          />
          {stage.name === "reading" && (
            <p role="status" className="t-secondary text-ink-muted">
              {m.import_reading()}
            </p>
          )}
          {stage.name === "matching" && (
            <div className="flex flex-col gap-2">
              <p role="status" className="t-secondary text-ink-muted">
                {stage.episodes
                  ? m.import_matching_episodes({ done: stage.done, total: stage.total })
                  : m.import_matching({ done: stage.done, total: stage.total })}
              </p>
              <Button variant="quiet" onPress={() => abort.current?.abort()} className="self-start">
                {m.import_cancel()}
              </Button>
            </div>
          )}
          {error && (
            <p role="alert" className="t-secondary text-danger">
              {error}
            </p>
          )}
          <p className="t-meta text-ink-muted">{m.import_private()}</p>
          {/* No file at all: a Jellyfin, Emby or Plex account brings its history by itself. */}
          <MediaHint />
        </section>
      )}

      {stage.name === "ready" && (
        <section aria-label={m.import_found()} className="flex flex-col gap-4">
          <h2 className="t-section-title">{m.import_found()}</h2>
          <ul className="flex flex-col gap-1 t-body">
            <li>{m.import_found_viewings({ count: stage.parsed.events.length })}</li>
            <li>{m.import_found_ratings({ count: stage.parsed.ratings.length })}</li>
            <li>{m.import_found_watchlist({ count: stage.parsed.watchlist.length })}</li>
          </ul>
          {stage.unmatched > 0 && (
            <p className="t-secondary text-ink-muted">
              {m.import_unmatched({ count: stage.unmatched })}
            </p>
          )}
          {stage.unmatchedEpisodes > 0 && (
            <p className="t-secondary text-ink-muted">
              {m.import_unmatched_episodes({ count: stage.unmatchedEpisodes })}
            </p>
          )}
          {stage.parsed.skipped.noId + stage.parsed.skipped.unknownKind > 0 && (
            <p className="t-secondary text-ink-muted">
              {m.import_skipped({
                count: stage.parsed.skipped.noId + stage.parsed.skipped.unknownKind,
              })}
            </p>
          )}
          {stage.parsed.skipped.badDate > 0 && (
            <p className="t-secondary text-ink-muted">
              {m.import_skipped_date({ count: stage.parsed.skipped.badDate })}
            </p>
          )}
          <p className="t-meta text-ink-muted">{m.import_again_note()}</p>
          {linked.length > 0 && (
            <div className="flex flex-col gap-1">
              <Checkbox
                isSelected={markOnServers}
                onChange={setMarkOnServers}
                className="flex min-h-[var(--size-tap)] items-center gap-3 t-body"
              >
                <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-raised-2 [[data-selected]_&]:bg-accent [[data-selected]_&]:text-on-accent [[data-focus-visible]_&]:outline-2 [[data-focus-visible]_&]:outline-accent">
                  {markOnServers ? "✓" : ""}
                </span>
                {m.import_mark_on_servers({ names: linked.join(", ") })}
              </Checkbox>
              <p className="t-meta text-ink-muted">{m.import_mark_on_servers_hint()}</p>
            </div>
          )}
          <div className="flex flex-wrap gap-3">
            <Button onPress={() => void start(stage.parsed)}>{m.import_start()}</Button>
            <Button variant="quiet" onPress={() => setStage({ name: "choose" })}>
              {m.import_other_file()}
            </Button>
          </div>
        </section>
      )}

      {stage.name === "running" && (
        <section aria-label={m.import_running()} className="flex flex-col gap-4">
          <h2 className="t-section-title">{m.import_running()}</h2>
          <p role="status" className="t-body">
            {(PHASE[stage.progress.phase] ?? PHASE.done)?.()}
            {stage.progress.total > 0 &&
              ` ${m.import_of({ done: stage.progress.done, total: stage.progress.total })}`}
          </p>
          <div
            className="h-1 overflow-hidden rounded-full bg-track"
            role="progressbar"
            aria-label={m.import_running()}
            aria-valuemin={0}
            aria-valuemax={stage.progress.total}
            aria-valuenow={stage.progress.done}
          >
            <div
              className="h-full origin-left bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
              style={{
                width: "100%",
                transform: `scaleX(${stage.progress.total ? stage.progress.done / stage.progress.total : 0})`,
              }}
            />
          </div>
          <div>
            <Button variant="secondary" onPress={() => abort.current?.abort()}>
              {m.import_cancel()}
            </Button>
          </div>
        </section>
      )}

      {stage.name === "done" && (
        <Done
          report={stage.report}
          keys={stage.keys}
          year={stage.year}
          onAgain={() => setStage({ name: "choose" })}
        />
      )}
      {stage.name === "done" && sentToServers && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.import_sent_to_servers()}
        </p>
      )}
    </div>
  );
}

const SOURCE_NAME: Record<Source, string> = {
  trakt: "Trakt",
  tvtime: "TV Time",
  netflix: "Netflix",
  letterboxd: "Letterboxd",
  imdb: "IMDb",
  simkl: "Simkl",
  own: PRODUCT_NAME,
  csv: "CSV",
};

/**
 * Importers that have only been tried on sample files, not on a real export:
 * they carry a Beta label until one has.
 */
const BETA = new Set<Source>(["tvtime", "simkl"]);

/** What each source brings, under its name on the tile. */
const BRINGS: Record<Source, () => string> = {
  trakt: () => m.import_brings_trakt(),
  tvtime: () => m.import_brings_tvtime(),
  netflix: () => m.import_brings_netflix(),
  letterboxd: () => m.import_brings_letterboxd(),
  imdb: () => m.import_brings_imdb(),
  simkl: () => m.import_brings_simkl(),
  own: () => m.import_brings_own(),
  csv: () => m.import_brings_csv(),
};

/** Netflix's full activity has every profile: the person picks theirs. */
function ProfileChoice({
  profiles,
  onPick,
  onBack,
}: {
  profiles: string[];
  onPick: (profile: string) => void;
  onBack: () => void;
}) {
  const [profile, setProfile] = useState(profiles[0] ?? "");
  return (
    <section aria-label={m.import_profile()} className="flex flex-col gap-4">
      <h2 className="t-section-title">{m.import_profile()}</h2>
      <p className="t-secondary text-ink-muted">{m.import_profile_hint()}</p>
      <Segmented
        label={m.import_profile()}
        value={profile}
        onChange={setProfile}
        options={profiles.map((p) => ({ value: p, label: p }))}
      />
      <div className="flex flex-wrap gap-3">
        <Button onPress={() => onPick(profile)}>{m.import_continue()}</Button>
        <Button variant="quiet" onPress={onBack}>
          {m.import_other_file()}
        </Button>
      </div>
    </section>
  );
}

const NONE = "";

/** Any CSV: which column is the title, the date, the rating, and what the rows are. */
function ColumnMap({
  text,
  mapping,
  onChange,
  onDone,
  onBack,
}: {
  text: string;
  mapping: GenericMapping;
  onChange: (m: GenericMapping) => void;
  onDone: () => void;
  onBack: () => void;
}) {
  const { columns, sample } = csvPreview(text, 1);
  const first = sample[0] ?? [];
  const example = (col: string | undefined) => {
    const v = col ? first[columns.indexOf(col)]?.trim() : "";
    return v ? m.import_example({ value: v.length > 40 ? `${v.slice(0, 40)}…` : v }) : undefined;
  };
  const set = (f: GenericField, col: string) => {
    const next = { ...mapping.columns };
    if (col === NONE) delete next[f];
    else next[f] = col;
    onChange({ ...mapping, columns: next });
  };
  const c = mapping.columns;
  const ready = Boolean(c.title || c.imdb || c.tmdb);
  const options = [
    { value: NONE, label: m.import_col_none() },
    ...columns.map((col) => ({ value: col, label: col })),
  ];
  return (
    <section aria-label={m.import_map_title()} className="flex flex-col gap-5">
      <div className="flex flex-col gap-1">
        <h2 className="t-section-title">{m.import_map_title()}</h2>
        <p className="t-secondary text-ink-muted">{m.import_map_hint()}</p>
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        {GENERIC_FIELDS.map((f) => (
          <Select
            key={f}
            label={FIELD[f]()}
            hint={example(c[f])}
            value={c[f] ?? NONE}
            onChange={(col) => set(f, col)}
            options={options}
          />
        ))}
      </div>
      <Segmented
        label={m.import_rows()}
        value={mapping.rows}
        onChange={(rows) => onChange({ ...mapping, rows })}
        options={[
          { value: "watched", label: m.import_rows_watched() },
          { value: "watchlist", label: m.import_rows_watchlist() },
        ]}
      />
      {!c.kind && (
        <div className="flex flex-col gap-2">
          <span className="t-label">{m.import_kind()}</span>
          <Segmented
            label={m.import_kind()}
            value={mapping.kind}
            onChange={(kind) => onChange({ ...mapping, kind })}
            options={[
              { value: "auto", label: m.import_kind_auto() },
              { value: "movie", label: m.import_kind_movie() },
              { value: "tv", label: m.import_kind_tv() },
            ]}
          />
        </div>
      )}
      {c.rating && (
        <div className="flex flex-col gap-2">
          <span className="t-label">{m.import_scale()}</span>
          <Segmented
            label={m.import_scale()}
            value={String(mapping.ratingScale) as "5" | "10" | "100"}
            onChange={(s) =>
              onChange({ ...mapping, ratingScale: Number(s) as GenericMapping["ratingScale"] })
            }
            options={[
              { value: "5", label: "5" },
              { value: "10", label: "10" },
              { value: "100", label: "100" },
            ]}
          />
        </div>
      )}
      {!ready && <p className="t-secondary text-ink-muted">{m.import_need_title()}</p>}
      <div className="flex flex-wrap gap-3">
        <Button isDisabled={!ready} onPress={onDone}>
          {m.import_continue()}
        </Button>
        <Button variant="quiet" onPress={onBack}>
          {m.import_other_file()}
        </Button>
      </div>
    </section>
  );
}

/**
 * The end of an import: what came in as big numbers counting up, a wall of the posters, and the way
 * on (the library, the year in review). What was left out follows, quieter.
 */
/**
 * Undo a whole import (undo on every action): the viewings it added go again, after a
 * confirmation, and can be brought back from the same place. Ratings and the watchlist stay: they
 * may have been there before.
 */
function UndoImport({ ids }: { ids: string[] }) {
  const client = useQueryClient();
  const [stage, setStage] = useState<"idle" | "confirm" | "busy" | "undone" | "failed">("idle");
  const run = async (send: (ids: string[]) => Promise<void>, after: "idle" | "undone") => {
    setStage("busy");
    try {
      await send(ids);
      setStage(after);
    } catch {
      setStage("failed");
    }
    await client.invalidateQueries();
  };
  if (stage === "undone") {
    return (
      <div role="status" className="flex flex-wrap items-center gap-3 rounded-lg bg-raised p-4">
        <p className="t-secondary flex-1">{m.import_undone({ count: ids.length })}</p>
        <Button variant="secondary" onPress={() => void run(restoreImported, "idle")}>
          {m.import_bring_back()}
        </Button>
      </div>
    );
  }
  if (stage === "confirm" || stage === "busy" || stage === "failed") {
    return (
      <section
        aria-label={m.import_undo()}
        className="flex flex-col gap-3 rounded-lg bg-raised p-4"
      >
        <p className="t-secondary">{m.import_undo_confirm({ count: ids.length })}</p>
        {stage === "failed" && (
          <p role="alert" className="t-secondary text-danger">
            {m.import_undo_failed()}
          </p>
        )}
        <div className="flex flex-wrap gap-3">
          <Button
            variant="danger"
            isDisabled={stage === "busy"}
            onPress={() => void run(removeImported, "undone")}
          >
            {m.import_undo_remove({ count: ids.length })}
          </Button>
          <Button variant="quiet" isDisabled={stage === "busy"} onPress={() => setStage("idle")}>
            {m.import_undo_keep()}
          </Button>
        </div>
      </section>
    );
  }
  return (
    <div>
      <Button variant="quiet" onPress={() => setStage("confirm")}>
        {m.import_undo()}
      </Button>
    </div>
  );
}

function Done({
  report,
  keys,
  year,
  onAgain,
}: {
  report: Report;
  keys: string[];
  year: number | null;
  onAgain: () => void;
}) {
  const rejected = Object.entries(report.rejected);
  return (
    <section
      aria-label={report.cancelled ? m.import_stopped() : m.import_done()}
      className="rise flex flex-col gap-6"
    >
      <div className="flex items-center gap-3">
        {!report.cancelled && (
          <span
            aria-hidden="true"
            className="check-in flex size-10 flex-none items-center justify-center rounded-full bg-accent text-on-accent"
          >
            <Check size={22} strokeWidth={2.75} />
          </span>
        )}
        <div className="flex flex-col">
          <h2 className="t-large-title">
            {report.cancelled ? m.import_stopped() : m.import_done()}
          </h2>
          {!report.cancelled && (
            <p className="t-secondary text-ink-muted">{m.import_done_body()}</p>
          )}
        </div>
      </div>
      <div className="grid grid-cols-2 gap-3">
        <BigNumber
          value={report.created}
          label={m.import_big_viewings()}
          sentence={m.import_done_created({ count: report.created })}
        />
        <BigNumber
          value={keys.length}
          label={m.import_big_titles()}
          sentence={m.import_done_titles({ count: keys.length })}
        />
        {report.ratings.done > 0 && (
          <BigNumber
            value={report.ratings.done}
            label={m.import_big_ratings()}
            sentence={m.import_done_ratings({ count: report.ratings.done })}
          />
        )}
        {report.watchlist.done > 0 && (
          <BigNumber
            value={report.watchlist.done}
            label={m.import_big_watchlist()}
            sentence={m.import_done_watchlist({ count: report.watchlist.done })}
          />
        )}
      </div>
      <PosterMosaic keys={keys} />
      {(report.existing > 0 || report.watchlist.alreadyThere > 0 || report.extras.done > 0) && (
        <ul className="flex flex-col gap-1 t-secondary text-ink-muted">
          {report.extras.done > 0 && <li>{m.import_done_extras({ count: report.extras.done })}</li>}
          {report.existing > 0 && <li>{m.import_done_existing({ count: report.existing })}</li>}
          {report.watchlist.alreadyThere > 0 && (
            <li>{m.import_done_watchlist_there({ count: report.watchlist.alreadyThere })}</li>
          )}
        </ul>
      )}
      {(rejected.length > 0 ||
        report.ratings.failed > 0 ||
        report.watchlist.failed > 0 ||
        report.extras.failed > 0) && (
        <div role="status" className="flex flex-col gap-1 rounded-lg bg-raised p-4">
          <p className="t-label">{m.import_not_added()}</p>
          <ul className="flex flex-col gap-1 t-secondary text-ink-muted">
            {rejected.map(([code, n]) => (
              <li key={code}>
                {n} · {(REJECTED[code] ?? (() => code))()}
              </li>
            ))}
            {report.ratings.failed > 0 && (
              <li>{m.import_failed_ratings({ count: report.ratings.failed })}</li>
            )}
            {report.watchlist.failed > 0 && (
              <li>{m.import_failed_watchlist({ count: report.watchlist.failed })}</li>
            )}
            {report.extras.failed > 0 && (
              <li>{m.import_failed_extras({ count: report.extras.failed })}</li>
            )}
          </ul>
          <p className="t-meta text-ink-muted">{m.import_again_note()}</p>
        </div>
      )}
      <Link
        to="/"
        className="flex min-h-[var(--size-tap)] w-full items-center justify-center rounded-full bg-accent px-6 t-label text-on-accent outline-hidden transition-transform duration-[var(--duration-instant)] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
      >
        {m.import_go_up_next()}
      </Link>
      <div className="flex flex-wrap gap-3">
        <Link
          to="/library"
          className="inline-flex min-h-[var(--size-tap)] items-center rounded-full border border-hairline px-6 t-label outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          {m.import_open_library()}
        </Link>
        {year !== null && report.created > 0 && (
          <ReviewLink year={year}>{m.import_open_review({ year })}</ReviewLink>
        )}
        <Button variant="quiet" onPress={onAgain}>
          {m.import_another()}
        </Button>
      </div>
      {report.createdIds.length > 0 && <UndoImport ids={report.createdIds} />}
    </section>
  );
}
