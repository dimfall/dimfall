// Manage: the update check and how to update (ADR 0011).
import { REPOSITORY, repositoryKnown } from "@dimfall/core";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useId, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { agoLabel, formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { linkClass } from "../setup/AuthPage.tsx";

type Status = Awaited<ReturnType<typeof load>>;
type Release = NonNullable<Status["latest"]>;

const KEY = ["instance", "updates"];
const load = async () => unwrap(await api.GET("/instance/updates"));
/**
 * Where updating is explained: the docs site's Updating page, on GitHub Pages under the repository
 * (engineering §12); only once the build knows its public repository.
 */
const [owner, repo] = REPOSITORY.toLowerCase().split("/");
const DOCS = `https://${owner}.github.io/${repo}/install/updating/`;

const ago = (ms: number) => agoLabel(new Date(ms).toISOString());
const clock = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" }).format(ms);

function Command({ label, command }: { label: string; command: string }) {
  return (
    <div className="flex flex-col gap-1">
      <span className="t-meta text-ink-muted">{label}</span>
      <code className="t-meta block select-all break-all rounded-md bg-ground px-3 py-2">
        {command}
      </code>
    </div>
  );
}

/** The release that is newer than this server: version, warning, notes and how to update. */
function Available({ release }: { release: Release }) {
  const [open, setOpen] = useState(false);
  const notesId = useId();
  return (
    <div className="flex flex-col gap-3 rounded-lg bg-raised p-4">
      <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
        <h3 className="t-label">{m.updates_available({ version: release.version })}</h3>
        {release.prerelease && (
          <span className="t-meta rounded-full border border-hairline px-2 text-ink-muted">
            {m.updates_beta_tag()}
          </span>
        )}
        {release.publishedAt && (
          <span className="t-meta text-ink-muted">
            {m.updates_published({ date: formatDate(release.publishedAt) })}
          </span>
        )}
      </div>
      {release.migrations && (
        <p role="note" className="t-secondary rounded-md border border-danger px-3 py-2 text-ink">
          {m.updates_migrations()}
        </p>
      )}
      <div className="flex flex-col gap-2">
        <Button
          variant="quiet"
          className="-ml-6 self-start"
          aria-expanded={open}
          aria-controls={notesId}
          onPress={() => setOpen((o) => !o)}
        >
          {open ? m.updates_notes_hide() : m.updates_notes_show()}
        </Button>
        {open && (
          // Plain text from the server: GitHub's Markdown is never rendered as HTML.
          <div
            id={notesId}
            className="open-in t-secondary max-h-[50dvh] overflow-y-auto whitespace-pre-wrap break-words text-ink-muted"
          >
            {release.notes || m.updates_notes_empty()}
          </div>
        )}
      </div>
      <h3 className="t-label">{m.updates_how()}</h3>
      <Command
        label={m.updates_how_docker()}
        command="docker compose pull && docker compose up -d"
      />
      <Command label={m.updates_how_proxmox()} command="bash /root/proxmox.sh update" />
      <p className="t-secondary flex flex-wrap gap-x-4 gap-y-1">
        <a href={release.url} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {m.updates_open_release()}
        </a>
        {repositoryKnown() && (
          <a href={DOCS} target="_blank" rel="noopener noreferrer" className={linkClass}>
            {m.updates_docs()}
          </a>
        )}
      </p>
    </div>
  );
}

/** What the last check found, in one or two lines (every state has words). */
function Result({ s, checking, online }: { s: Status; checking: boolean; online: boolean }) {
  if (s.state === "dev") return <p className="t-secondary text-ink-muted">{m.updates_dev()}</p>;
  if (s.state === "unconfigured") {
    return <p className="t-secondary text-ink-muted">{m.updates_unconfigured()}</p>;
  }
  if (checking || s.state === "pending") {
    return (
      <p role="status" className="t-secondary text-ink-muted">
        {m.updates_checking()}
      </p>
    );
  }
  const problem =
    s.error === "rate_limited" && s.retryAt
      ? m.updates_rate_limited({ time: clock(s.retryAt) })
      : s.error === "failed"
        ? m.updates_failed()
        : null;
  return (
    <div className="flex flex-col gap-3">
      <div role="status" className="flex flex-col gap-1">
        {s.state === "current" && <p className="t-secondary">{m.updates_current()}</p>}
        {problem && <p className="t-secondary text-danger">{problem}</p>}
        {!online && <p className="t-secondary text-ink-muted">{m.updates_offline()}</p>}
        {s.checkedAt !== null && (
          <p className="t-meta text-ink-muted">{m.updates_checked({ when: ago(s.checkedAt) })}</p>
        )}
      </div>
      {s.state === "available" && s.latest && <Available release={s.latest} />}
    </div>
  );
}

/**
 * The update check (ADR 0011): self-hosted only, off until the admin switches it on. Shows
 * the version this server runs, and what GitHub's latest release on the chosen channel is.
 */
export function Updates() {
  const client = useQueryClient();
  const online = useOnline();
  const q = useQuery({
    queryKey: KEY,
    queryFn: load,
    // Switching on asks GitHub in the background: look again until its answer is in.
    refetchInterval: (query) => (query.state.data?.state === "pending" ? 2000 : false),
  });
  const set = useMutation({
    mutationFn: async (body: { enabled?: boolean; channel?: "stable" | "beta" }) =>
      unwrap(await api.PATCH("/instance/updates", { body })),
    onSuccess: (data) => client.setQueryData(KEY, data),
  });
  const check = useMutation({
    mutationFn: async () => unwrap(await api.POST("/instance/updates/check")),
    onSuccess: (data) => client.setQueryData(KEY, data),
  });

  if (q.isPending) return <Skeleton className="h-24 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  const s = q.data;
  const canCheck = s.enabled && s.state !== "dev" && s.state !== "unconfigured";
  return (
    <div className="flex flex-col gap-4">
      <p className="t-secondary">{m.updates_running({ version: s.current })}</p>
      <div className="flex items-center gap-4">
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="t-label">{m.updates_toggle()}</span>
          <span className="t-meta text-ink-muted">{m.updates_toggle_hint()}</span>
        </div>
        <Toggle
          label={m.updates_toggle()}
          isSelected={s.enabled}
          isDisabled={set.isPending}
          onChange={(enabled) => set.mutate({ enabled })}
        />
      </div>
      {s.enabled && (
        <div className="flex flex-col gap-2">
          <span className="t-label">{m.updates_channel()}</span>
          <Segmented
            label={m.updates_channel()}
            value={s.channel}
            onChange={(channel) => set.mutate({ channel })}
            options={[
              { value: "stable", label: m.updates_stable() },
              { value: "beta", label: m.updates_beta() },
            ]}
          />
          {s.channel === "beta" && (
            <span className="t-meta text-ink-muted">{m.updates_beta_hint()}</span>
          )}
        </div>
      )}
      {set.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      {s.enabled ? (
        <Result s={s} checking={check.isPending} online={online} />
      ) : (
        <p className="t-secondary text-ink-muted">{m.updates_off()}</p>
      )}
      {canCheck && (
        <Button
          variant="secondary"
          className="self-start"
          isDisabled={check.isPending || !online}
          onPress={() => check.mutate()}
        >
          {m.updates_check_now()}
        </Button>
      )}
      {check.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}
