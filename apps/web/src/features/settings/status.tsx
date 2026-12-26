// How each page stands, for the list: a line under the name, a mark for something wrong or new,
// and the rows above the list. Only from questions the app already asks; no line when one fails.
import { type UseQueryResult, useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { ChevronRight, CircleAlert } from "lucide-react";
import type { ReactNode } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { regionName } from "../../platform/index.ts";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useInstanceInfo } from "../about/SupportAndAbout.tsx";
import { backupError } from "../admin/backupError.ts";
import { useOpenReports } from "../admin/openReports.ts";
import { useLegal } from "../legal/LegalPages.tsx";
import { useNotificationRule } from "../notifications/queries.ts";
import { useCalendarFeed, usePreferences } from "../tracking/queries.ts";
import type { EntryId, PageId } from "./pages.ts";

const useMine = () =>
  useQuery({
    queryKey: ["me", "media-servers"],
    queryFn: async () => unwrap(await api.GET("/me/media-servers")),
    retry: false,
  });
const useAccounts = () =>
  useQuery({
    queryKey: ["admin", "users", ""],
    queryFn: async () => unwrap(await api.GET("/admin/users", { params: { query: { q: "" } } })),
  });
const useServers = () =>
  useQuery({
    queryKey: ["media-servers"],
    queryFn: async () => unwrap(await api.GET("/media-servers")),
  });
const useIntegrations = () =>
  useQuery({
    queryKey: ["integrations"],
    queryFn: async () => unwrap(await api.GET("/integrations")),
  });
const useTmdb = () =>
  useQuery({
    queryKey: ["instance", "tmdb"],
    queryFn: async () => unwrap(await api.GET("/instance/tmdb")),
  });
const useAddress = () =>
  useQuery({
    queryKey: ["instance", "settings"],
    queryFn: async () => unwrap(await api.GET("/instance/settings")),
  });
const useUpdates = () =>
  useQuery({
    queryKey: ["instance", "updates"],
    queryFn: async () => unwrap(await api.GET("/instance/updates")),
  });
const useBackups = () =>
  useQuery({
    queryKey: ["instance", "backups"],
    queryFn: async () => unwrap(await api.GET("/instance/backups")),
  });
const useStats = () =>
  useQuery({
    queryKey: ["admin", "stats"],
    queryFn: async () => unwrap(await api.GET("/admin/stats")),
  });
const useSignup = () =>
  useQuery({
    queryKey: ["admin", "signup"],
    queryFn: async () => unwrap(await api.GET("/signup/settings")),
  });
const useCommentSettings = () =>
  useQuery({
    queryKey: ["admin", "comments"],
    queryFn: async () => unwrap(await api.GET("/comments/settings")),
  });

/** The line for one answered query; a placeholder while it loads, nothing when it failed. */
function From<T>({ query, text }: { query: UseQueryResult<T>; text: (data: T) => ReactNode }) {
  if (query.data !== undefined && query.data !== null) return <>{text(query.data)}</>;
  if (query.isLoading) return <Skeleton className="mt-1 block h-3.5 w-32" />;
  return null;
}

function Viewing() {
  return (
    <From
      query={usePreferences()}
      text={(p) =>
        [
          p.country ? regionName(p.country) : null,
          p.spoilerShield ? m.settings_state_spoiler_on() : m.settings_state_spoiler_off(),
        ]
          .filter(Boolean)
          .join(" · ")
      }
    />
  );
}

const TIMING = {
  instant: m.notif_instant,
  time_of_day: m.notif_time_of_day,
  digest: m.notif_digest,
  off: m.notif_off,
};

function Notifications() {
  return (
    <From query={useNotificationRule()} text={(r) => TIMING[r.timing as keyof typeof TIMING]?.()} />
  );
}

function Friends() {
  return (
    <From
      query={usePreferences()}
      text={(p) => (p.shareActivity ? m.settings_state_share_on() : m.settings_state_share_off())}
    />
  );
}

function MyServers() {
  return (
    <From
      query={useMine()}
      text={(d) => {
        const linked = d.servers.find((s) => s.link);
        if (linked?.link) {
          return m.settings_state_linked({ server: linked.name, name: linked.link.remoteName });
        }
        return d.servers.length ? m.settings_state_not_linked() : m.settings_state_no_servers();
      }}
    />
  );
}

function Calendar() {
  return (
    <From
      query={useCalendarFeed()}
      text={(f) => (f.enabled ? m.settings_state_on() : m.settings_state_off())}
    />
  );
}

function Accounts() {
  return (
    <From
      query={useAccounts()}
      text={(d) =>
        d.nextOffset != null
          ? m.settings_state_accounts_more({ count: d.users.length })
          : m.settings_state_accounts({ count: d.users.length })
      }
    />
  );
}

function MediaServersLine() {
  return (
    <From
      query={useServers()}
      text={(d) => {
        const failing = d.servers.find((s) => s.lastError);
        if (failing) {
          return (
            <span className="text-danger">
              {m.settings_state_server_failing({ name: failing.name })}
            </span>
          );
        }
        return d.servers.map((s) => s.name).join(", ") || m.settings_state_not_set();
      }}
    />
  );
}

const ARR = { seerr: "Seerr", sonarr: "Sonarr", radarr: "Radarr" } as const;

function Requests() {
  return (
    <From
      query={useIntegrations()}
      text={(d) =>
        (["seerr", "sonarr", "radarr"] as const)
          .filter((k) => d[k]?.connected)
          .map((k) => ARR[k])
          .join(", ") || m.settings_state_not_set()
      }
    />
  );
}

const TMDB = {
  admin: m.settings_state_key_own,
  "admin-unreadable": m.settings_state_key_unreadable,
  environment: m.settings_state_key_server,
  project: m.settings_state_key_builtin,
  none: m.settings_state_key_none,
};

function Titles() {
  return (
    <From
      query={useTmdb()}
      text={(d) => (
        <span
          className={d.source === "none" || d.source === "admin-unreadable" ? "text-danger" : ""}
        >
          {TMDB[d.source]?.()}
        </span>
      )}
    />
  );
}

function Address() {
  return (
    <From query={useAddress()} text={(d) => d.publicUrl.value ?? m.settings_state_not_set()} />
  );
}

function Updates() {
  return (
    <From
      query={useUpdates()}
      text={(u) =>
        u.state === "available" && u.latest
          ? m.settings_state_update({ version: u.latest.version })
          : m.updates_running({ version: u.current })
      }
    />
  );
}

function Backups() {
  return (
    <From
      query={useBackups()}
      text={(b) =>
        !b.last ? (
          m.settings_state_backup_none()
        ) : b.last.ok ? (
          m.settings_state_backup_ok({ when: agoLabel(new Date(b.last.at).toISOString()) })
        ) : (
          <span className="text-danger">{m.settings_state_backup_failed()}</span>
        )
      }
    />
  );
}

function Numbers() {
  return (
    <From
      query={useStats()}
      text={(s) => m.settings_state_numbers({ accounts: s.accounts, active: s.active7 })}
    />
  );
}

function SigningUp() {
  return (
    <From
      query={useSignup()}
      text={(s) =>
        !s.open
          ? m.settings_state_signup_closed()
          : s.maxAccounts === null
            ? m.settings_state_signup_open_nocap({ used: s.accounts })
            : m.settings_state_signup_open({ used: s.accounts, cap: s.maxAccounts })
      }
    />
  );
}

function Legal() {
  return (
    <From
      query={useLegal()}
      text={(d) => (d.complete ? m.settings_state_complete() : m.settings_state_incomplete())}
    />
  );
}

function Comments() {
  return (
    <From
      query={useCommentSettings()}
      text={(c) => (c.enabled ? m.settings_state_on() : m.settings_state_off())}
    />
  );
}

const useReports = () =>
  useQuery({
    queryKey: ["admin", "comment-reports"],
    queryFn: async () => unwrap(await api.GET("/comments/reports")),
    select: (d) => d.open,
  });

function Reports() {
  return (
    <From
      query={useReports()}
      text={(n) =>
        n > 0 ? m.settings_state_reports({ count: n }) : m.settings_state_reports_none()
      }
    />
  );
}

function About() {
  return (
    <From
      query={useInstanceInfo()}
      text={(i) => (i ? m.about_version({ version: i.version }) : null)}
    />
  );
}

const LINES: Partial<Record<EntryId, () => ReactNode>> = {
  account: () => m.settings_state_account(),
  viewing: Viewing,
  notifications: Notifications,
  friends: Friends,
  import: () => m.settings_state_import(),
  "my-servers": MyServers,
  calendar: Calendar,
  "my-requests": () => m.settings_state_my_requests(),
  accounts: Accounts,
  "sign-in": () => m.settings_state_sign_in(),
  "media-servers": MediaServersLine,
  requests: Requests,
  titles: Titles,
  address: Address,
  updates: Updates,
  system: () => m.settings_state_system(),
  health: () => m.settings_state_system(),
  backups: Backups,
  numbers: Numbers,
  "signing-up": SigningUp,
  legal: Legal,
  comments: Comments,
  reports: Reports,
  about: About,
};

/** The line under a page's name in the list. */
export function StateLine({ id }: { id: EntryId }) {
  const Line = LINES[id];
  return Line ? <Line /> : null;
}

/** A dot with spoken words, for the list of names only. */
function Dot({ label, tone }: { label: string; tone: "danger" | "accent" }) {
  return (
    <span className="ml-auto flex flex-none items-center">
      <span
        aria-hidden="true"
        className={`size-2 rounded-full ${tone === "danger" ? "bg-danger" : "bg-accent"}`}
      />
      <span className="sr-only">{`, ${label}`}</span>
    </span>
  );
}

function BackupsMark() {
  const last = useBackups().data?.last;
  return last && !last.ok ? <Dot tone="danger" label={m.settings_needs_attention()} /> : null;
}
function ServersMark() {
  return useServers().data?.servers.some((s) => s.lastError) ? (
    <Dot tone="danger" label={m.settings_needs_attention()} />
  ) : null;
}
function ReportsMark() {
  const n = useOpenReports(true).data ?? 0;
  return n > 0 ? <Dot tone="accent" label={m.settings_state_reports({ count: n })} /> : null;
}
function UpdatesMark() {
  return useUpdates().data?.state === "available" ? (
    <Dot tone="accent" label={m.settings_has_news()} />
  ) : null;
}

const MARKS: Partial<Record<EntryId, () => ReactNode>> = {
  backups: BackupsMark,
  "media-servers": ServersMark,
  reports: ReportsMark,
  updates: UpdatesMark,
};

export function Mark({ id }: { id: EntryId }) {
  const Found = MARKS[id];
  return Found ? <Found /> : null;
}

function Alert({ page, title, body }: { page: PageId; title: string; body: string }) {
  return (
    <Link
      to="/settings/$page"
      params={{ page }}
      className="flex min-h-16 items-center gap-3 rounded-2xl bg-surface-card px-4 py-3 outline-hidden ring-1 ring-inset ring-danger hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent"
    >
      <CircleAlert size={22} aria-hidden="true" className="flex-none text-danger" />
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="t-label">{title}</span>
        <span className="t-meta line-clamp-2 break-words text-ink-muted">{body}</span>
      </span>
      <ChevronRight size={20} aria-hidden="true" className="flex-none text-ink-muted" />
    </Link>
  );
}

/** For the admin of a server: what is broken, one row each. Nothing when all is well. */
export function Alerts() {
  const last = useBackups().data?.last;
  const failing = useServers().data?.servers.find((s) => s.lastError);
  if (!(last && !last.ok) && !failing) return null;
  return (
    <div className="flex flex-col gap-2">
      {last && !last.ok && (
        <Alert
          page="backups"
          title={m.settings_state_backup_failed()}
          body={backupError(last.error)}
        />
      )}
      {failing && (
        <Alert
          page="media-servers"
          title={m.settings_state_server_failing({ name: failing.name })}
          body={failing.lastError ?? ""}
        />
      )}
    </div>
  );
}
