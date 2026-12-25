// Manage: connected Jellyfin, Emby and Plex servers, their users and the unmatched queue.

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { useEffect, useState } from "react";
import { Form } from "react-aria-components";
import { ApiProblem, api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { agoLabel } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Select } from "../../ui/Select.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { dropServerLabels } from "../browse/serverLabels.ts";
import { useDirty } from "../settings/unsaved.tsx";
import { Confirm } from "./Confirm.tsx";
import { MediaAddress } from "./MediaAddress.tsx";
import { MediaJellystat } from "./MediaJellystat.tsx";
import {
  NEW_SERVER,
  NewServerPlugin,
  type Pairing,
  PluginCard,
  usePairing,
} from "./MediaPlugin.tsx";
import { MediaTautulli } from "./MediaTautulli.tsx";
import { MediaWebhook } from "./MediaWebhook.tsx";
import { PickMatch, type Queued } from "./PickMatch.tsx";

const KEY = ["media-servers"] as const;
const QUEUE = ["media-servers", "unmatched"] as const;
const NAMES = { jellyfin: "Jellyfin", emby: "Emby", plex: "Plex" } as const;
const NONE = "";

type Servers = NonNullable<ReturnType<typeof useServers>["data"]>;
type Server = Servers["servers"][number];

const useServers = () =>
  useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET("/media-servers")),
    // While a history comes in, look again now and then.
    refetchInterval: (q) =>
      q.state.data?.servers.some((s) => s.links.some((l) => !l.importedAt)) ? 3000 : false,
  });

function Connect({
  pairing,
  onFocus,
  onDone,
  onCancel,
}: {
  pairing: Pairing;
  onFocus: (id: string) => void;
  onDone: () => void;
  /** Set when there are other servers to go back to. */
  onCancel?: (() => void) | undefined;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<"jellyfin" | "emby" | "plex">("jellyfin");
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);
  useDirty(url !== "" || apiKey !== "", {
    reset: () => {
      setUrl("");
      setApiKey("");
    },
  });
  /** Why the server could not be connected, said at its address. */
  const [problem, setProblem] = useState<string>();

  async function connect() {
    setBusy(true);
    setProblem(undefined);
    try {
      client.setQueryData(
        KEY,
        unwrap(await api.POST("/media-servers", { body: { kind, url, apiKey } })),
      );
      setApiKey("");
      toast.show({ message: m.media_connected({ name: NAMES[kind] }) });
      onDone();
    } catch (e) {
      setProblem(
        e instanceof ApiProblem
          ? m.media_failed({ name: NAMES[kind], reason: e.message })
          : m.error_network(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="fade-in flex flex-col gap-3">
      <div className="flex items-center justify-between gap-3">
        <h3
          id="media-connect"
          tabIndex={-1}
          className="rounded-sm t-row-title outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        >
          {m.media_connect_title()}
        </h3>
        {onCancel && (
          <Button variant="quiet" className="-mr-3 !px-3" onPress={onCancel}>
            {m.media_cancel()}
          </Button>
        )}
      </div>
      <Segmented
        label={m.media_kind()}
        value={kind}
        onChange={(v) => {
          setKind(v);
          setProblem(undefined);
        }}
        options={[
          { value: "jellyfin", label: "Jellyfin" },
          { value: "emby", label: "Emby" },
          { value: "plex", label: "Plex" },
        ]}
      />
      <div className="flex flex-col divide-y divide-hairline card-sheen rounded-2xl bg-surface-card">
        {kind === "jellyfin" && <NewServerPlugin pairing={pairing} onFocus={onFocus} />}
        <Form
          className="flex flex-col gap-3 p-4"
          onSubmit={(e) => {
            e.preventDefault();
            void connect();
          }}
        >
          {kind === "jellyfin" && <h4 className="t-label">{m.media_with_key()}</h4>}
          <TextField
            label={m.integration_url()}
            hint={m.media_address_example({
              example: kind === "plex" ? "http://192.168.1.10:32400" : "http://192.168.1.10:8096",
            })}
            value={url}
            onChange={(v) => {
              setUrl(v);
              setProblem(undefined);
            }}
            type="url"
            isRequired
            error={problem}
          />
          <TextField
            label={kind === "plex" ? m.plex_token() : m.integration_key()}
            hint={kind === "plex" ? m.plex_token_hint() : m.media_key_hint({ name: NAMES[kind] })}
            value={apiKey}
            onChange={setApiKey}
            type="password"
            autoComplete="off"
          />
          <div>
            <Button type="submit" isDisabled={busy || !url || apiKey.length < 8}>
              {m.integration_connect()}
            </Button>
          </div>
        </Form>
      </div>
    </div>
  );
}

/** Who is who: each person here next to a user on the server, or nobody. */
function People({ server, onFocus }: { server: Server; onFocus: (id: string) => void }) {
  const people = useQuery({
    queryKey: ["admin", "users", ""],
    queryFn: async () => unwrap(await api.GET("/admin/users", { params: { query: { q: "" } } })),
  });
  return (
    <div className="flex flex-col gap-2 p-4">
      <h4 className="t-label">{m.media_people()}</h4>
      {people.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : !people.data ? (
        <ErrorState body={m.link_error()} onRetry={() => void people.refetch()} />
      ) : (
        <ul className="flex flex-col divide-y divide-hairline">
          {people.data.users.map((p) => (
            <Person key={p.id} server={server} person={p} onFocus={onFocus} />
          ))}
        </ul>
      )}
      <p className="t-meta text-ink-muted">
        {server.kind === "plex" ? m.plex_others() : m.media_others({ name: server.name })}
      </p>
    </div>
  );
}

/** One person: who they are on the server, and behind Change what can be done about it. */
function Person({
  server,
  person: p,
  onFocus,
}: {
  server: Server;
  person: { id: string; name: string };
  onFocus: (id: string) => void;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [unlinking, setUnlinking] = useState(false);
  const [rereading, setRereading] = useState(false);
  const link = server.links.find((l) => l.userId === p.id);
  const remote = useQuery({
    queryKey: [...KEY, server.id, "users"],
    queryFn: async () =>
      unwrap(await api.GET("/media-servers/{id}/users", { params: { path: { id: server.id } } }))
        .users,
    enabled: open,
  });
  const toggle = `person-${server.id}-${p.id}`;

  async function change(remoteUserId: string) {
    const path = { id: server.id, userId: p.id };
    try {
      client.setQueryData(
        KEY,
        unwrap(
          remoteUserId === NONE
            ? await api.DELETE("/media-servers/{id}/links/{userId}", { params: { path } })
            : await api.PUT("/media-servers/{id}/links/{userId}", {
                params: { path },
                body: { remoteUserId },
              }),
        ),
      );
      dropServerLabels(client);
    } catch (e) {
      toast.show({
        message: problemCode(e) === "taken" ? m.media_taken() : m.media_link_failed(),
      });
    }
  }

  async function reread() {
    setRereading(false);
    onFocus(toggle);
    try {
      client.setQueryData(
        KEY,
        unwrap(
          await api.POST("/media-servers/{id}/links/{userId}/reimport", {
            params: { path: { id: server.id, userId: p.id } },
          }),
        ),
      );
    } catch (e) {
      toast.show({
        message: problemCode(e) === "busy" ? m.media_reimport_busy() : m.media_link_failed(),
      });
    }
  }

  const status = !link
    ? m.media_not_linked()
    : !link.importedAt
      ? m.media_importing()
      : m.media_person_status({
          user: link.remoteName,
          server: server.name,
          ago: agoLabel(link.polledAt ?? link.importedAt),
        });

  return (
    <li className="flex flex-col gap-3 py-2">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <span className="t-secondary break-words">{p.name}</span>
          <span className="t-meta text-ink-muted">{status}</span>
        </div>
        <Button
          id={toggle}
          variant="quiet"
          className="-mr-3 !px-3 flex-none"
          aria-expanded={open}
          aria-label={
            open
              ? m.media_person_done({ name: p.name })
              : link
                ? m.media_person_change({ name: p.name })
                : m.media_person_choose({ name: p.name })
          }
          onPress={() => {
            setOpen(!open);
            setUnlinking(false);
            setRereading(false);
          }}
        >
          {open ? m.media_done() : link ? m.media_change() : m.media_choose()}
        </Button>
      </div>
      {link && !link.canWriteBack && (
        // A Plex account picked by its ID on the server (a managed Home user, say).
        <p className="t-meta text-ink-muted">{m.plex_account_no_write_back()}</p>
      )}
      {open &&
        (remote.isError ? (
          <ErrorState body={m.link_error()} onRetry={() => void remote.refetch()} />
        ) : !remote.data ? (
          <Skeleton className="h-12 w-full" />
        ) : (
          <div className="fade-in flex flex-col gap-3">
            <Select
              label={m.media_person_user({ name: p.name, server: server.name })}
              value={link?.remoteUserId ?? NONE}
              isDisabled={!online}
              onChange={(v) => {
                // Unlinking drops what waits in the queue: ask first.
                if (v === NONE && link) setUnlinking(true);
                else void change(v);
              }}
              options={[
                { value: NONE, label: m.media_not_linked() },
                ...remote.data.map((u) => ({ value: u.id, label: u.name })),
              ]}
            />
            {link?.importedAt && !rereading && (
              <div className="-ml-3">
                <Button
                  id={`${toggle}-again`}
                  variant="quiet"
                  className="!px-3"
                  isDisabled={!online}
                  onPress={() => setRereading(true)}
                >
                  {m.media_reimport_admin()}
                </Button>
              </div>
            )}
            {rereading && (
              <Confirm
                text={m.media_reimport_admin_confirm({ server: server.name, name: p.name })}
                action={m.media_reimport_admin()}
                onConfirm={() => void reread()}
                onCancel={() => {
                  setRereading(false);
                  onFocus(`${toggle}-again`);
                }}
              />
            )}
            {unlinking && (
              <Confirm
                text={m.media_unlink_confirm({ name: p.name })}
                action={m.media_unlink()}
                onConfirm={() => {
                  setUnlinking(false);
                  onFocus(toggle);
                  void change(NONE);
                }}
                onCancel={() => {
                  setUnlinking(false);
                  onFocus(toggle);
                }}
              />
            )}
          </div>
        ))}
    </li>
  );
}

/** What a new link starts with. Saves at once, with undo; existing links are left alone. */
function LinkDefaults({ server }: { server: Server }) {
  const client = useQueryClient();
  const toast = useToast();
  const online = useOnline();

  async function set(writeBack: boolean, undoable: boolean) {
    const show = (on: boolean) =>
      client.setQueryData<Servers>(KEY, (d) =>
        d
          ? {
              servers: d.servers.map((s) =>
                s.id === server.id ? { ...s, writeBackDefault: on } : s,
              ),
            }
          : d,
      );
    show(writeBack);
    try {
      client.setQueryData(
        KEY,
        unwrap(
          await api.PUT("/media-servers/{id}/link-defaults", {
            params: { path: { id: server.id } },
            body: { writeBack },
          }),
        ),
      );
      if (undoable) {
        toast.show({
          message: m.media_saved(),
          actionLabel: m.undo(),
          onAction: () => void set(!writeBack, false),
        });
      }
    } catch {
      show(!writeBack);
      toast.show({ message: m.media_link_failed() });
    }
  }

  return (
    <div className="flex flex-col gap-2 p-4">
      <h4 className="t-label">{m.media_defaults_title()}</h4>
      <p className="t-meta text-ink-muted">{m.media_defaults_hint()}</p>
      <div className="flex items-center justify-between gap-4">
        <span className="t-secondary">{m.media_defaults_write_back({ name: server.name })}</span>
        <Toggle
          label={m.media_defaults_write_back({ name: server.name })}
          isSelected={server.writeBackDefault}
          isDisabled={!online}
          onChange={(on) => void set(on, true)}
        />
      </div>
      {server.kind === "plex" && <p className="t-meta text-ink-muted">{m.media_defaults_plex()}</p>}
    </div>
  );
}

/** The webhook and the other places history comes from: one line, the rest behind Show. */
function MoreSources({ server, pluginWorks }: { server: Server; pluginWorks: boolean }) {
  const [open, setOpen] = useState(false);
  const extra =
    server.kind === "jellyfin"
      ? { name: "Jellystat", at: server.jellystat }
      : server.kind === "plex"
        ? { name: "Tautulli", at: server.tautulli }
        : null;
  const summary = [
    server.webhook ? m.media_hook_on() : m.media_hook_off(),
    extra &&
      (!extra.at
        ? m.media_source_off({ name: extra.name })
        : extra.at.error
          ? m.media_source_failing({ name: extra.name })
          : m.media_source_on({ name: extra.name })),
  ]
    .filter(Boolean)
    .join(" · ");
  return (
    <div className="flex flex-col gap-3 p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 flex-col">
          <h4 className="t-label">{m.media_sources()}</h4>
          <span className={`t-meta ${extra?.at?.error ? "text-danger" : "text-ink-muted"}`}>
            {summary}
          </span>
        </div>
        <Button
          variant="quiet"
          className="-mr-3 !px-3 flex-none"
          aria-expanded={open}
          aria-label={open ? m.media_sources_hide() : m.media_sources_show()}
          onPress={() => setOpen(!open)}
        >
          {open ? m.media_hide() : m.media_show()}
        </Button>
      </div>
      {open && (
        <div className="fade-in flex flex-col gap-4">
          {pluginWorks && <p className="t-secondary">{m.media_hook_not_needed()}</p>}
          <MediaWebhook server={server} serversKey={KEY} />
          {server.kind === "plex" && <MediaTautulli server={server} serversKey={KEY} />}
          {server.kind === "jellyfin" && (
            <>
              <MediaJellystat server={server} serversKey={KEY} />
              <div className="flex flex-col gap-1 border-t border-hairline pt-4">
                <span className="t-label">{m.media_reporting()}</span>
                <p className="t-meta text-ink-muted">{m.media_reporting_hint()}</p>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

/** Viewings that found no title or episode: choose it by hand, leave them out, or try again later. */
function Unmatched() {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState<Queued | null>(null);
  const q = useQuery({
    queryKey: QUEUE,
    queryFn: async () => unwrap(await api.GET("/media-servers/unmatched")),
  });
  const items = q.data?.items ?? [];
  // Still loading: nothing yet, so a queue that turns out empty leaves no gap. A failed load says
  // so instead of looking like an empty queue.
  if (q.isError) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-3 card-sheen rounded-2xl bg-surface-card p-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 className="t-label">{m.media_unmatched({ count: items.length })}</h3>
        <Button
          variant="quiet"
          isDisabled={busy}
          onPress={async () => {
            setBusy(true);
            try {
              client.setQueryData(QUEUE, unwrap(await api.POST("/media-servers/unmatched/retry")));
              void client.invalidateQueries({ queryKey: KEY });
            } catch {
              toast.show({ message: m.media_link_failed() });
            } finally {
              setBusy(false);
            }
          }}
        >
          <RefreshCw size={16} aria-hidden="true" />
          {m.media_retry()}
        </Button>
      </div>
      <p className="t-meta text-ink-muted">{m.media_unmatched_hint()}</p>
      <ul className="flex flex-col divide-y divide-hairline">
        {items.map((i) => (
          // On a phone the name gets the whole width and the actions sit under it; side by side
          // from the small breakpoint up.
          <li
            key={`${i.serverId}:${i.userId}:${i.itemId}`}
            className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:gap-3"
          >
            <div className="flex min-w-0 flex-1 flex-col">
              <span className="t-secondary line-clamp-2 break-words">{i.label}</span>
              <span className="t-meta text-ink-muted">
                {i.userName} ·{" "}
                {i.reason === "title" ? m.media_reason_title() : m.media_reason_episode()}
              </span>
            </div>
            <div className="flex flex-wrap items-center sm:flex-none">
              {i.search && (
                <Button
                  variant="quiet"
                  aria-label={m.media_pick_for({ label: i.label })}
                  onPress={() => setPicking(i)}
                >
                  {m.media_pick_open()}
                </Button>
              )}
              <Button
                variant="quiet"
                onPress={async () => {
                  try {
                    client.setQueryData(
                      QUEUE,
                      unwrap(
                        await api.POST("/media-servers/{id}/unmatched/{userId}/{itemId}/ignore", {
                          params: { path: { id: i.serverId, userId: i.userId, itemId: i.itemId } },
                        }),
                      ),
                    );
                    void client.invalidateQueries({ queryKey: KEY });
                  } catch {
                    toast.show({ message: m.media_link_failed() });
                  }
                }}
              >
                {m.media_ignore()}
              </Button>
            </div>
          </li>
        ))}
      </ul>
      {picking && (
        <PickMatch
          item={picking}
          onClose={() => setPicking(null)}
          queueKey={QUEUE}
          serversKey={KEY}
        />
      )}
    </div>
  );
}

/**
 * Jellyfin, Emby and Plex (phase 5): connect a server, link each person to their user
 * there (on Plex the owner, or any account on the server, managed Home users too: ADR 0008);
 * their history then comes in, and new viewings every five minutes. And the unmatched queue.
 */
export function MediaServers() {
  const client = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const q = useServers();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  // What was asked for may only be there after the next load.
  useEffect(() => {
    const el = focus ? document.getElementById(focus) : null;
    if (!el) return;
    el.focus();
    setFocus(null);
  });
  const pairing = usePairing(
    async (serverId) => {
      setAdding(false);
      await client.refetchQueries({ queryKey: KEY, exact: true });
      const name = client.getQueryData<Servers>(KEY)?.servers.find((s) => s.id === serverId)?.name;
      toast.show({ message: m.plugin_now_connected({ name: name ?? "Jellyfin" }) });
      setFocus(`plugin-state-${serverId}`);
    },
    () => setFocus("plugin-where"),
  );

  if (q.isPending) return <Skeleton className="h-40 w-full" />;
  if (!q.data) return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  const servers = q.data.servers;

  /** Closes the form for a new server, taking back a code made in it. */
  async function closeForm() {
    if (pairing.open?.target === NEW_SERVER && !(await pairing.cancel())) {
      setAdding(true);
      return;
    }
    setAdding(false);
    setFocus("media-add");
  }

  async function remove(id: string) {
    setRemoving(null);
    if (pairing.open?.target === id) await pairing.cancel();
    const r = await api.DELETE("/media-servers/{id}", { params: { path: { id } } });
    if (r.data) {
      client.setQueryData(KEY, r.data);
      setFocus(r.data.servers.length ? "media-add" : "media-connect");
    } else {
      toast.show({ message: m.media_link_failed() });
      setFocus(`media-remove-${id}`);
    }
    dropServerLabels(client);
  }

  return (
    <div className="flex flex-col gap-4">
      <p className="t-secondary text-ink-muted">{m.media_body()}</p>
      {servers.length > 0 && (
        // More room between two servers than between the parts of one.
        <div className="flex flex-col gap-8">
          {servers.map((s) => {
            const plugin = pairing.query.data?.find((p) => p.serverId === s.id);
            return (
              <section
                key={s.id}
                aria-label={s.name}
                className="flex flex-col divide-y divide-hairline card-sheen rounded-2xl bg-surface-card"
              >
                <div className="flex flex-col gap-3 p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex min-w-0 flex-col gap-1">
                      <h3 className="t-row-title break-words">{s.name}</h3>
                      <span className="t-meta break-words text-ink-muted">
                        {[NAMES[s.kind], s.version, s.url].filter(Boolean).join(" · ")}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 t-meta ${s.lastError ? "text-danger" : "text-success"}`}
                      >
                        {s.lastError ? (
                          <CircleAlert size={14} aria-hidden="true" />
                        ) : (
                          <CheckCircle2 size={14} aria-hidden="true" />
                        )}
                        {s.lastError ? m.media_error({ reason: s.lastError }) : m.media_ok()}
                      </span>
                    </div>
                    {removing !== s.id && (
                      <Button
                        id={`media-remove-${s.id}`}
                        variant="quiet"
                        className="-mr-3 !px-3 flex-none"
                        isDisabled={!online}
                        onPress={() => setRemoving(s.id)}
                      >
                        {m.integration_disconnect()}
                      </Button>
                    )}
                  </div>
                  {removing === s.id && (
                    <Confirm
                      text={m.media_remove_confirm({ name: s.name })}
                      action={m.integration_disconnect()}
                      onConfirm={() => void remove(s.id)}
                      onCancel={() => {
                        setRemoving(null);
                        setFocus(`media-remove-${s.id}`);
                      }}
                    />
                  )}
                </div>
                {s.kind === "jellyfin" && (
                  <PluginCard server={s} pairing={pairing} onFocus={setFocus} />
                )}
                <People server={s} onFocus={setFocus} />
                {s.kind !== "plex" && (
                  <MediaAddress
                    server={s}
                    name={NAMES[s.kind]}
                    onSaved={(saved) => {
                      client.setQueryData(KEY, saved);
                      dropServerLabels(client);
                    }}
                  />
                )}
                <LinkDefaults server={s} />
                <MoreSources
                  server={s}
                  pluginWorks={plugin !== undefined && plugin.problem === null}
                />
              </section>
            );
          })}
        </div>
      )}
      {servers.length === 0 || adding ? (
        <Connect
          pairing={pairing}
          onFocus={setFocus}
          onDone={() => void closeForm()}
          onCancel={servers.length > 0 ? () => void closeForm() : undefined}
        />
      ) : (
        <div>
          <Button
            id="media-add"
            variant="secondary"
            className="ring-1 ring-inset ring-field-edge"
            onPress={() => {
              setAdding(true);
              setFocus("media-connect");
            }}
          >
            {m.media_add()}
          </Button>
        </div>
      )}
      <Unmatched />
    </div>
  );
}
