// Settings: system health, failing jobs and backups (engineering §2, §8).
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { Group, MenuRow, useInstantSave } from "../settings/blocks.tsx";
import { backupError } from "./backupError.ts";

type Health = Awaited<ReturnType<typeof loadHealth>>;
type BackupView = Awaited<ReturnType<typeof loadBackups>>;
type Settings = BackupView["settings"];
type Kind = BackupView["backups"][number]["kind"];

const HEALTH = ["instance", "system"];
const BACKUPS = ["instance", "backups"];
const loadHealth = async () => unwrap(await api.GET("/instance/system"));
const loadBackups = async () => unwrap(await api.GET("/instance/backups"));

/** "12.3 MB" in the reader's language, with the unit that fits. */
export function sizeLabel(bytes: number): string {
  const units = [
    ["gigabyte", 1024 ** 3],
    ["megabyte", 1024 ** 2],
    ["kilobyte", 1024],
  ] as const;
  const [unit, size] = units.find(([, s]) => bytes >= s) ?? ["byte", 1];
  return new Intl.NumberFormat(undefined, {
    style: "unit",
    unit,
    maximumFractionDigits: unit === "byte" || unit === "kilobyte" ? 0 : 1,
    ...(unit === "byte" ? { unitDisplay: "long" as const } : {}),
  }).format(bytes / size);
}

/** "3 days", "5 hours", "12 minutes": how long the server has been running. */
export function durationLabel(ms: number): string {
  const minutes = Math.floor(ms / 60_000);
  const [unit, n] =
    minutes >= 2 * 24 * 60
      ? (["day", Math.floor(minutes / (24 * 60))] as const)
      : minutes >= 120
        ? (["hour", Math.floor(minutes / 60)] as const)
        : (["minute", minutes] as const);
  return new Intl.NumberFormat(undefined, { style: "unit", unit, unitDisplay: "long" }).format(n);
}

const dateTime = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { dateStyle: "medium", timeStyle: "short" }).format(ms);
const ago = (ms: number) => agoLabel(new Date(ms).toISOString());

/** Job kinds in words; an unknown kind (a newer server) shows as it is. */
function jobLabel(kind: string): string {
  const labels: Record<string, () => string> = {
    "backup.nightly": m.system_job_backup,
    "catalog.refresh": m.system_job_catalog,
    "catalog.changes": m.system_job_catalog,
    "airtimes.refresh": m.system_job_airtimes,
    "ratings.refresh": m.system_job_ratings,
    "media.poll": m.system_job_media,
    "media.hook": m.system_job_media,
    "media.writeback": m.system_job_writeback,
    "notifications.run": m.system_job_notifications,
    "notifications.year-review": m.system_job_notifications,
    "arr.available": m.system_job_arr,
    "updates.check": m.system_job_updates,
  };
  return labels[kind]?.() ?? kind;
}

/** One fact about the server: what it is on the left, its value on the right. */
function Fact({ label, value }: { label: string; value: React.ReactNode }) {
  return (
    <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 py-3">
      <dt className="t-secondary text-ink-muted">{label}</dt>
      <dd className="min-w-0 text-right t-label break-words">{value}</dd>
    </div>
  );
}

/** Failing jobs: what failed, its error, and Retry. */
function FailingJobs({ jobs }: { jobs: Health["jobs"] }) {
  const client = useQueryClient();
  const online = useOnline();
  const retry = useMutation({
    mutationFn: async (id: number) => {
      const r = await api.POST("/instance/jobs/{id}/retry", { params: { path: { id } } });
      if (r.error) throw new Error("retry failed");
    },
    onSettled: () => void client.invalidateQueries({ queryKey: HEALTH }),
  });
  if (jobs.failingCount === 0) {
    return <p className="t-secondary text-ink-muted">{m.system_jobs_none_failing()}</p>;
  }
  return (
    <div className="flex flex-col gap-2">
      <ul className="flex flex-col gap-2">
        {jobs.failing.map((j) => (
          <li key={j.id} className="flex flex-col gap-2 rounded-lg bg-raised p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="t-label">{jobLabel(j.kind)}</span>
              <span className="t-meta text-ink-muted">
                {j.stopped
                  ? m.system_job_stopped()
                  : j.nextAt !== null
                    ? m.system_job_retrying({ when: dateTime(j.nextAt) })
                    : null}
              </span>
            </div>
            <p className="t-secondary break-words text-danger">{j.error || m.link_error()}</p>
            <Button
              variant="secondary"
              className="self-start"
              isDisabled={!online || (retry.isPending && retry.variables === j.id)}
              onPress={() => retry.mutate(j.id)}
            >
              {m.system_job_retry()}
            </Button>
          </li>
        ))}
      </ul>
      {jobs.failingCount > jobs.failing.length && (
        <p className="t-meta text-ink-muted">
          {m.system_jobs_more({ count: jobs.failingCount - jobs.failing.length })}
        </p>
      )}
      {retry.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/**
 * Server health (engineering §8): version, uptime, storage, the job loop and failing jobs. On a
 * self-hosted server part of the System section; on a public instance the operator's service
 * health. The same component, so neither knows the mode.
 */
export function SystemHealth() {
  const q = useQuery({ queryKey: HEALTH, queryFn: loadHealth, refetchInterval: 60_000 });
  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  const s = q.data;
  const st = s.storage;
  return (
    <div className="flex flex-col gap-4">
      {s.proxy.untrustedPeer && (
        <p role="status" className="t-secondary text-ink">
          {m.system_proxy_warning({ peer: s.proxy.untrustedPeer })}
        </p>
      )}
      <dl className="flex flex-col divide-y divide-hairline">
        <Fact label={m.system_version()} value={s.version} />
        <Fact label={m.system_uptime()} value={durationLabel(s.uptimeMs)} />
        <Fact label={m.system_databases()} value={sizeLabel(st.appDb + st.catalogDb)} />
        <Fact label={m.system_images()} value={sizeLabel(st.images)} />
        <Fact label={m.system_avatars()} value={sizeLabel(st.avatars)} />
        <Fact label={m.system_backups_size()} value={sizeLabel(st.backups)} />
        {s.disk && (
          <Fact
            label={m.system_disk()}
            value={m.system_disk_free({
              free: sizeLabel(s.disk.freeBytes),
              total: sizeLabel(s.disk.totalBytes),
            })}
          />
        )}
        <Fact
          label={m.system_data_dir()}
          value={<code className="t-meta select-all break-all">{s.dataDir}</code>}
        />
      </dl>
      <div className="flex flex-col gap-2">
        <h3 className="t-label">{m.system_jobs_title()}</h3>
        <p role="status" className="t-secondary">
          {!s.jobs.loop
            ? m.system_jobs_paused()
            : s.jobs.overdue > 0
              ? m.system_jobs_behind({ count: s.jobs.overdue })
              : m.system_jobs_running({ count: s.jobs.waiting })}
        </p>
        <FailingJobs jobs={s.jobs} />
      </div>
    </div>
  );
}

function kindLabel(kind: Kind): string {
  if (kind === "manual") return m.backups_kind_manual();
  if (kind === "pre-update") return m.backups_kind_update();
  if (kind === "before-restore") return m.backups_kind_restore();
  return m.backups_kind_scheduled();
}

const STEP: Record<NonNullable<BackupView["running"]>["step"], () => string> = {
  app: m.backups_step_app,
  catalog: m.backups_step_catalog,
  files: m.backups_step_files,
};

/** The last backup, or the one running now with its step (every state has words). */
function lastBackup(b: BackupView): string {
  if (b.running) return m.backups_running({ step: STEP[b.running.step]() });
  if (b.last === null) return m.backups_never();
  if (!b.last.ok) return m.backups_last_failed_when({ when: ago(b.last.at) });
  return m.backups_last_ok({ when: ago(b.last.at), kind: kindLabel(b.last.kind) });
}

const range = (from: number, to: number) =>
  Array.from({ length: to - from + 1 }, (_, i) => String(from + i));

/** When the scheduled backup runs and how many of each kind are kept (engineering §2). */
function BackupSettings({ b }: { b: BackupView }) {
  const client = useQueryClient();
  const save = useMutation({
    mutationFn: async (body: Partial<Settings>) =>
      unwrap(await api.PATCH("/instance/backups", { body })),
    onSuccess: (data) => client.setQueryData(BACKUPS, data),
  });
  const instant = useInstantSave();
  const s = b.settings;
  const change = (key: keyof Settings, value: number) =>
    void instant(value, s[key], (v) => save.mutateAsync({ [key]: v }));
  const hour = (h: number) =>
    new Intl.DateTimeFormat(undefined, {
      hour: "2-digit",
      minute: "2-digit",
      timeZone: "UTC",
    }).format(Date.UTC(2000, 0, 1, h));
  const number = (key: keyof Omit<Settings, "hour">, label: string, from: number, to: number) => (
    <MenuRow title={label} value={String(s[key])} onChange={(v) => change(key, Number(v))}>
      {range(from, to).map((n) => (
        <option key={n} value={n}>
          {n}
        </option>
      ))}
    </MenuRow>
  );
  return (
    <div className="flex flex-col gap-2">
      <Group title={m.backups_settings_title()}>
        <MenuRow
          title={m.backups_hour()}
          hint={m.backups_hour_hint({ zone: b.timeZone })}
          value={String(s.hour)}
          onChange={(v) => change("hour", Number(v))}
        >
          {range(0, 23).map((h) => (
            <option key={h} value={h}>
              {hour(Number(h))}
            </option>
          ))}
        </MenuRow>
        {number("nightly", m.backups_keep_nightly(), 1, 30)}
        {number("weekly", m.backups_keep_weekly(), 0, 12)}
        {number("manual", m.backups_keep_manual(), 1, 10)}
      </Group>
      <p className="t-meta text-ink-muted">{m.backups_keep_hint({ count: b.preUpdateKept })}</p>
      {save.isError && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/**
 * Backups on the System page (self-hosted, engineering §2): the warning that a backup holds the
 * key, the last result, Run backup now, the list, the schedule and retention, and how to restore.
 * A backup is never downloaded through the browser: it holds the secret key.
 */
export function Backups() {
  const client = useQueryClient();
  const online = useOnline();
  const q = useQuery({
    queryKey: BACKUPS,
    queryFn: loadBackups,
    // While a backup runs, look again until its result is in.
    refetchInterval: (query) => (query.state.data?.running ? 1000 : false),
  });
  const run = useMutation({
    mutationFn: async () => {
      const r = await api.POST("/instance/backups");
      // Another backup (the scheduled one) is running: show that one.
      if (problemCode(r.error) === "backup_running") return null;
      return unwrap(r);
    },
    onSuccess: (data) => {
      if (data) client.setQueryData(BACKUPS, data);
      void client.invalidateQueries({ queryKey: BACKUPS });
    },
    onSettled: () => void client.invalidateQueries({ queryKey: HEALTH }),
  });

  if (q.isPending) return <Skeleton className="h-48 w-full" />;
  if (q.isError || !q.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  const b = q.data;
  const failed = !b.running && b.last !== null && !b.last.ok ? b.last : null;
  return (
    <div className="flex flex-col gap-5">
      {failed && (
        <div
          role="alert"
          className="flex flex-col gap-1 rounded-2xl bg-surface-card px-4 py-3 ring-1 ring-inset ring-danger"
        >
          <p className="t-label break-words text-danger">
            {m.backups_last_failed({ when: ago(failed.at), error: backupError(failed.error) })}
          </p>
          <p className="t-secondary text-ink-muted">{m.backups_failed_help()}</p>
        </div>
      )}
      <Group>
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-3">
          <div role="status" className="flex min-w-40 flex-1 flex-col gap-1">
            <span className="t-label">{m.backups_last_title()}</span>
            <span className="t-meta text-ink-muted">{lastBackup(b)}</span>
            {b.nextAt !== null && (
              <span className="t-meta text-ink-muted">
                {m.backups_next({ when: dateTime(b.nextAt) })}
              </span>
            )}
          </div>
          <Button
            variant="secondary"
            isDisabled={Boolean(b.running) || run.isPending || !online}
            onPress={() => run.mutate()}
          >
            {m.backups_run_now()}
          </Button>
        </div>
        {run.isError && (
          <p role="alert" className="py-3 t-secondary text-danger">
            {m.link_error()}
          </p>
        )}
      </Group>
      <BackupSettings b={b} />
      <Group title={m.backups_list_title()}>
        {b.backups.length === 0 ? (
          <p className="py-3 t-secondary text-ink-muted">{m.backups_empty()}</p>
        ) : (
          <ul className="flex flex-col divide-y divide-hairline">
            {b.backups.map((x) => (
              <li key={x.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-3">
                <span className="t-label">{dateTime(x.createdAt)}</span>
                <span className="t-meta text-ink-muted">{kindLabel(x.kind)}</span>
                <span className="t-meta ml-auto text-ink-muted">{sizeLabel(x.bytes)}</span>
              </li>
            ))}
          </ul>
        )}
      </Group>
      <Group title={m.backups_restore_title()}>
        <p className="py-3 t-secondary text-ink-muted">{m.backups_restore_body()}</p>
      </Group>
      <p role="note" className="t-secondary text-ink-muted">
        {m.backups_warning()}
      </p>
    </div>
  );
}
