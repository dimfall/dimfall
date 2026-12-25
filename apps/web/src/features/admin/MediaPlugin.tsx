// The Jellyfin plugin on the media servers page: pairing with a code and how the plugin is doing (ADR 0024).

import { PAIRING_CODE_MS, PLUGIN_PAGE, PRODUCT_NAME } from "@dimfall/core";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, Copy, Users } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { copyText, origin } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Confirm } from "./Confirm.tsx";

export const PLUGINS = ["media-servers", "jellyfin-plugin"] as const;
/** The code for a server that is not connected yet. */
export const NEW_SERVER = "new";
/** How often to look whether Jellyfin has connected, while a code is open. */
const LOOK_MS = 3000;

const load = async () => unwrap(await api.GET("/media-servers/jellyfin-plugin")).plugins;
type Plugin = Awaited<ReturnType<typeof load>>[number];

/** The open code. Kept in memory only: never stored, logged or put in the address. */
type Code = {
  code: string;
  deadline: number;
  /** A server's ID, or `NEW_SERVER`. */
  target: string;
  /** When each plugin paired, as it was when the code was made. */
  before: Map<string, string>;
};

/**
 * The plugins and the one code that can be open (a new one replaces the old on the server).
 * While a code is open this looks every few seconds; TanStack Query pauses that on a hidden page.
 */
export function usePairing(onConnected: (serverId: string) => void, onOpened: () => void) {
  const client = useQueryClient();
  const toast = useToast();
  const [open, setOpen] = useState<Code | null>(null);
  const [busy, setBusy] = useState(false);
  const [now, setNow] = useState(() => Date.now());
  const expired = open !== null && now >= open.deadline;
  const query = useQuery({
    queryKey: PLUGINS,
    queryFn: load,
    refetchInterval: open && !expired ? LOOK_MS : false,
  });
  const { refetch } = query;

  useEffect(() => {
    if (!open || expired) return;
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, [open, expired]);
  // One last look: Jellyfin may have connected in the final seconds.
  useEffect(() => {
    if (expired) void refetch();
  }, [expired, refetch]);

  const connected = useRef(onConnected);
  connected.current = onConnected;
  useEffect(() => {
    const paired = open && query.data?.find((p) => open.before.get(p.serverId) !== p.pairedAt);
    if (!paired) return;
    setOpen(null);
    connected.current(paired.serverId);
  }, [open, query.data]);

  /** A code for `target`; with `serverId`, that server may also come back at another address. */
  async function start(target: string, serverId?: string) {
    setBusy(true);
    try {
      const before = (await refetch({ throwOnError: true })).data ?? [];
      const made = unwrap(
        await api.POST("/media-servers/jellyfin-plugin/code", {
          body: serverId ? { serverId } : {},
        }),
      );
      const at = Date.now();
      setNow(at);
      setOpen({
        code: made.code,
        // Counted from here, so a clock that is off on this device does not matter.
        deadline: at + PAIRING_CODE_MS,
        target,
        before: new Map(before.map((p) => [p.serverId, p.pairedAt])),
      });
      onOpened();
    } catch {
      toast.show({ message: m.media_link_failed() });
    } finally {
      setBusy(false);
    }
  }

  /**
   * Takes the code back on the server. False when that failed: the code then still works, so it
   * stays in view.
   */
  async function cancel() {
    if (!open) return true;
    if (!expired) {
      setBusy(true);
      try {
        unwrap(await api.DELETE("/media-servers/jellyfin-plugin/code"));
      } catch {
        toast.show({ message: m.plugin_cancel_failed() });
        return false;
      } finally {
        setBusy(false);
      }
    }
    setOpen(null);
    // Jellyfin may have connected just before.
    void client.invalidateQueries({ queryKey: ["media-servers"] });
    return true;
  }

  return {
    query,
    open,
    busy,
    expired,
    minutes: open ? Math.max(1, Math.ceil((open.deadline - now) / 60_000)) : 0,
    start,
    cancel,
  };
}
export type Pairing = ReturnType<typeof usePairing>;

function HowToInstall() {
  return (
    <a
      href={PLUGIN_PAGE}
      target="_blank"
      rel="noopener noreferrer"
      className="-ml-3 inline-flex min-h-[var(--size-tap)] items-center rounded-lg px-3 sm:ml-0 t-label text-ink-muted underline outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
    >
      {m.plugin_install()}
    </a>
  );
}

/** A value to type over in Jellyfin: large, selectable, with its own copy button. */
function Copyable({
  label,
  value,
  spoken,
  copyLabel,
  large,
}: {
  label: string;
  value: string;
  /** How a screen reader should say it, when the value itself would be read as words. */
  spoken?: string;
  copyLabel: string;
  large?: boolean;
}) {
  const toast = useToast();
  return (
    <div className="flex flex-col gap-1">
      <span className="t-meta text-ink-muted">{label}</span>
      <div className="flex items-center gap-2">
        <code
          aria-hidden={spoken ? "true" : undefined}
          className={`min-w-0 flex-1 select-all break-all rounded-md bg-ground px-3 py-2 font-mono ${large ? "t-section-title" : "t-secondary"}`}
        >
          {value}
        </code>
        {/* Outside the box, so copying by hand takes the value once. */}
        {spoken && <span className="sr-only select-none">{spoken}</span>}
        <Button
          variant="quiet"
          className="min-w-[var(--size-tap)] flex-none px-3!"
          aria-label={copyLabel}
          onPress={async () =>
            toast.show({
              message: (await copyText(value)) ? m.plugin_copied() : m.plugin_copy_failed(),
            })
          }
        >
          <Copy size={18} aria-hidden="true" />
        </Button>
      </div>
    </div>
  );
}

/** Whether only this machine itself can reach the address. */
const loopback = (address: string) => {
  try {
    const host = new URL(address).hostname;
    return /^(localhost|127\.[\d.]+|\[::1\]|.*\.localhost)$/.test(host);
  } catch {
    return false;
  }
};

/**
 * The address to type in Jellyfin. Nothing until the settings are in, and not fetched again
 * afterwards: it must not change while someone types it over.
 */
function Address() {
  const settings = useQuery({
    queryKey: ["instance", "settings"],
    queryFn: async () => unwrap(await api.GET("/instance/settings")),
    staleTime: Number.POSITIVE_INFINITY,
  });
  if (settings.isPending) return <Skeleton className="h-16 w-full" />;
  if (!settings.data) {
    return <ErrorState body={m.link_error()} onRetry={() => void settings.refetch()} />;
  }
  const address = settings.data.publicUrl.value || origin();
  return (
    <>
      <Copyable
        label={m.plugin_code_address()}
        value={address}
        copyLabel={m.plugin_copy_address()}
      />
      {loopback(address) && <p className="t-meta">{m.plugin_code_loopback()}</p>}
    </>
  );
}

/** The open code: where to type it, how long it lasts, and what happens next. */
function CodeView({ pairing, onCancel }: { pairing: Pairing; onCancel: () => void }) {
  const online = useOnline();
  const { open, expired, minutes } = pairing;
  // The button that had focus may be gone with the code.
  useEffect(() => {
    if (expired && document.activeElement === document.body) {
      document.getElementById("plugin-new-code")?.focus();
    }
  }, [expired]);
  if (!open) return null;
  return (
    <div className="fade-in flex flex-col gap-3">
      {!expired && (
        <>
          <p
            id="plugin-where"
            tabIndex={-1}
            className="rounded-sm t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
          >
            {m.plugin_code_where({ product: PRODUCT_NAME })}
          </p>
          <Address />
          <Copyable
            label={m.plugin_code()}
            value={open.code}
            spoken={[...open.code].map((c) => (c === "-" ? "," : c)).join(" ")}
            copyLabel={m.plugin_copy_code()}
            large
          />
          <p className="t-meta text-ink-muted">{m.plugin_code_hint({ minutes })}</p>
        </>
      )}
      <p role="status" className={expired ? "t-secondary" : "sr-only"}>
        {expired ? m.plugin_code_expired() : ""}
      </p>
      <p role="status" className={online ? "sr-only" : "t-secondary"}>
        {online ? "" : m.plugin_code_offline()}
      </p>
      <div className={`flex flex-wrap gap-2 ${expired ? "" : "-ml-3"}`}>
        {expired && (
          <Button
            key="new"
            id="plugin-new-code"
            isDisabled={pairing.busy || !online}
            onPress={() =>
              void pairing.start(open.target, open.target === NEW_SERVER ? undefined : open.target)
            }
          >
            {m.plugin_new_code()}
          </Button>
        )}
        <Button
          key="cancel"
          variant="quiet"
          className="!px-3"
          isDisabled={pairing.busy}
          onPress={onCancel}
        >
          {m.media_cancel()}
        </Button>
      </div>
    </div>
  );
}

const problemText = (p: Plugin) => {
  if (p.problem === "outdated") return [m.plugin_outdated(), m.plugin_outdated_hint()];
  if (p.problem === "silent") {
    return [
      m.plugin_silent({ ago: agoLabel(p.statusAt ?? p.pairedAt) }),
      m.plugin_silent_hint({ product: PRODUCT_NAME }),
    ];
  }
  if (p.problem === "clock") {
    const minutes = Math.round(Math.abs(p.clockSkewSeconds ?? 0) / 60);
    return [m.plugin_clock({ minutes }), m.plugin_clock_hint({ product: PRODUCT_NAME })];
  }
  return null;
};

function Status({ plugin, nobody }: { plugin: Plugin; nobody: boolean }) {
  const problem = problemText(plugin);
  // Nothing arrives while nobody is linked, so that is not shown as done.
  const unlinked = !problem && nobody;
  const Icon = problem ? CircleAlert : unlinked ? Users : CheckCircle2;
  return (
    <>
      <p
        id={`plugin-state-${plugin.serverId}`}
        tabIndex={-1}
        className={`fade-in flex items-start gap-2 rounded-sm t-secondary outline-hidden focus-visible:outline-2 focus-visible:outline-accent ${problem || unlinked ? "text-ink" : "text-success"}`}
      >
        <Icon size={16} aria-hidden="true" className="mt-0.5 flex-none" />
        {problem
          ? problem[0]
          : unlinked
            ? m.plugin_connected_nobody()
            : plugin.lastEventAt
              ? m.plugin_connected_last({ ago: agoLabel(plugin.lastEventAt) })
              : m.plugin_connected_none()}
      </p>
      {problem && <p className="t-meta text-ink-muted">{problem[1]}</p>}
      <p className="t-meta text-ink-muted">
        {m.plugin_version({ version: plugin.pluginVersion })} ·{" "}
        {plugin.waiting ? m.plugin_waiting({ count: plugin.waiting }) : m.plugin_nothing_waiting()}
      </p>
      {plugin.unhandled > 0 && (
        <p className="t-meta text-ink-muted">{m.plugin_unhandled({ count: plugin.unhandled })}</p>
      )}
    </>
  );
}

/** The plugin on a connected Jellyfin server. */
export function PluginCard({
  server,
  pairing,
  onFocus,
}: {
  server: { id: string; name: string; lastError: string | null; links: unknown[] };
  pairing: Pairing;
  /** Asks for focus on an element once it is on screen. */
  onFocus: (id: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const [asking, setAsking] = useState(false);
  const { query, open } = pairing;
  const plugin = query.data?.find((p) => p.serverId === server.id);
  const mine = open?.target === server.id;
  // A server that may have moved gets a code that lets it come back at another address.
  const moved = server.lastError !== null;
  const repair = plugin && (moved || plugin.problem === "silent");

  async function disconnect() {
    setAsking(false);
    try {
      client.setQueryData(
        PLUGINS,
        unwrap(
          await api.DELETE("/media-servers/{id}/jellyfin-plugin", {
            params: { path: { id: server.id } },
          }),
        ).plugins,
      );
      toast.show({ message: m.plugin_disconnected() });
      onFocus(`plugin-code-${server.id}`);
    } catch {
      toast.show({ message: m.media_link_failed() });
      onFocus(`plugin-disconnect-${server.id}`);
    }
  }

  return (
    <div className="flex flex-col gap-3 p-4">
      <h4 className="t-label">{m.plugin_title({ product: PRODUCT_NAME })}</h4>
      {mine ? (
        <CodeView
          pairing={pairing}
          onCancel={async () => {
            if (!(await pairing.cancel())) return;
            onFocus(plugin ? `plugin-repair-${server.id}` : `plugin-code-${server.id}`);
          }}
        />
      ) : query.isPending ? (
        <Skeleton className="h-20 w-full" />
      ) : !query.data ? (
        <ErrorState body={m.link_error()} onRetry={() => void query.refetch()} />
      ) : plugin ? (
        <>
          <Status plugin={plugin} nobody={server.links.length === 0} />
          {repair && <p className="t-meta text-ink-muted">{m.plugin_moved()}</p>}
          <div
            className={
              repair ? "flex flex-col items-start gap-2 sm:flex-row sm:items-center" : "-ml-3 flex"
            }
          >
            {repair && (
              <Button
                id={`plugin-repair-${server.id}`}
                isDisabled={pairing.busy || !online}
                onPress={() => void pairing.start(server.id, server.id)}
              >
                {m.plugin_pair_again()}
              </Button>
            )}
            {!asking && (
              <Button
                id={`plugin-disconnect-${server.id}`}
                variant="quiet"
                className={repair ? "-ml-3 !px-3 sm:ml-0" : "!px-3"}
                isDisabled={!online}
                onPress={() => setAsking(true)}
              >
                {m.plugin_disconnect()}
              </Button>
            )}
          </div>
          {asking && (
            <Confirm
              text={m.plugin_disconnect_confirm({ server: server.name, product: PRODUCT_NAME })}
              action={m.integration_disconnect()}
              onConfirm={() => void disconnect()}
              onCancel={() => {
                setAsking(false);
                onFocus(`plugin-disconnect-${server.id}`);
              }}
            />
          )}
        </>
      ) : (
        <>
          <p className="t-secondary text-ink-muted">{m.plugin_intro()}</p>
          {moved && <p className="t-meta text-ink-muted">{m.plugin_moved()}</p>}
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
            <Button
              id={`plugin-code-${server.id}`}
              isDisabled={pairing.busy || !online}
              onPress={() => void pairing.start(server.id, moved ? server.id : undefined)}
            >
              {m.plugin_make_code()}
            </Button>
            <HowToInstall />
          </div>
        </>
      )}
    </div>
  );
}

/** Connecting a Jellyfin server that is not here yet, by a code instead of an API key. */
export function NewServerPlugin({
  pairing,
  onFocus,
}: {
  pairing: Pairing;
  onFocus: (id: string) => void;
}) {
  const online = useOnline();
  return (
    <div className="flex flex-col gap-3 p-4">
      <h4 className="t-label">{m.plugin_new_title({ product: PRODUCT_NAME })}</h4>
      {pairing.open?.target === NEW_SERVER ? (
        <CodeView
          pairing={pairing}
          onCancel={async () => {
            if (await pairing.cancel()) onFocus(`plugin-code-${NEW_SERVER}`);
          }}
        />
      ) : (
        <>
          <p className="t-secondary text-ink-muted">{m.plugin_new_intro()}</p>
          <div className="flex flex-col items-start gap-2 sm:flex-row sm:items-center">
            <Button
              id={`plugin-code-${NEW_SERVER}`}
              isDisabled={pairing.busy || !online}
              onPress={() => void pairing.start(NEW_SERVER)}
            >
              {m.plugin_make_code()}
            </Button>
            <HowToInstall />
          </div>
        </>
      )}
    </div>
  );
}
