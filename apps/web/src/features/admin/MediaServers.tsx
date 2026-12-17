// Manage: connected Jellyfin, Emby and Plex servers, their users and the unmatched queue.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleAlert, RefreshCw } from "lucide-react";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Segmented } from "../../ui/Segmented.tsx";
import { Select } from "../../ui/Select.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { MediaJellystat } from "./MediaJellystat.tsx";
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

function Connect({ onDone }: { onDone?: () => void }) {
  const client = useQueryClient();
  const toast = useToast();
  const [kind, setKind] = useState<"jellyfin" | "emby" | "plex">("jellyfin");
  const [url, setUrl] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [busy, setBusy] = useState(false);

  async function connect() {
    setBusy(true);
    try {
      client.setQueryData(
        KEY,
        unwrap(await api.POST("/media-servers", { body: { kind, url, apiKey } })),
      );
      setApiKey("");
      toast.show({ message: m.media_connected({ name: NAMES[kind] }) });
      onDone?.();
    } catch (e) {
      toast.show({ message: m.media_failed({ name: NAMES[kind], reason: (e as Error).message }) });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Form
      className="flex flex-col gap-3 rounded-xl bg-raised p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void connect();
      }}
    >
      <Segmented
        label={m.media_kind()}
        value={kind}
        onChange={setKind}
        options={[
          { value: "jellyfin", label: "Jellyfin" },
          { value: "emby", label: "Emby" },
          { value: "plex", label: "Plex" },
        ]}
      />
      <TextField
        label={m.integration_url()}
        hint={m.media_address_example({
          example: kind === "plex" ? "http://192.168.1.10:32400" : "http://192.168.1.10:8096",
        })}
        value={url}
        onChange={setUrl}
        type="url"
        isRequired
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
        <Button type="submit" variant="secondary" isDisabled={busy || !url || apiKey.length < 8}>
          {m.integration_connect()}
        </Button>
      </div>
    </Form>
  );
}

/** A second step for what cannot be undone: the consequence, then the action or cancel. */
function Confirm({
  text,
  action,
  onConfirm,
  onCancel,
}: {
  text: string;
  action: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alert" className="flex flex-col gap-2 rounded-lg bg-raised p-3 sm:col-span-2">
      <p className="t-secondary">{text}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" onPress={onConfirm}>
          {action}
        </Button>
        <Button variant="quiet" onPress={onCancel}>
          {m.media_cancel()}
        </Button>
      </div>
    </div>
  );
}

/** Who is who: each person here next to a user on the server, or nobody. */
function Links({ server }: { server: Server }) {
  const client = useQueryClient();
  const toast = useToast();
  const remote = useQuery({
    queryKey: [...KEY, server.id, "users"],
    queryFn: async () =>
      unwrap(await api.GET("/media-servers/{id}/users", { params: { path: { id: server.id } } }))
        .users,
  });
  const people = useQuery({
    queryKey: ["admin", "users", ""],
    queryFn: async () => unwrap(await api.GET("/admin/users", { params: { query: { q: "" } } })),
  });
  const [unlinking, setUnlinking] = useState<string | null>(null);
  const [rereading, setRereading] = useState<string | null>(null);
  if (!remote.data || !people.data) return <Skeleton className="h-24 w-full" />;

  async function change(userId: string, remoteUserId: string) {
    const path = { id: server.id, userId };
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
    } catch (e) {
      toast.show({
        message: problemCode(e) === "taken" ? m.media_taken() : m.media_link_failed(),
      });
    }
  }

  async function reread(userId: string) {
    try {
      client.setQueryData(
        KEY,
        unwrap(
          await api.POST("/media-servers/{id}/links/{userId}/reimport", {
            params: { path: { id: server.id, userId } },
          }),
        ),
      );
      setRereading(null);
    } catch (e) {
      setRereading(null);
      toast.show({
        message: problemCode(e) === "busy" ? m.media_reimport_busy() : m.media_link_failed(),
      });
    }
  }

  const options = [
    { value: NONE, label: m.media_not_linked() },
    ...remote.data.map((u) => ({ value: u.id, label: u.name })),
  ];
  return (
    <ul className="flex flex-col gap-3">
      {people.data.users.map((p) => {
        const link = server.links.find((l) => l.userId === p.id);
        return (
          <li key={p.id} className="grid items-end gap-2 sm:grid-cols-[1fr_1fr]">
            <Select
              label={p.name}
              hint={
                !link
                  ? undefined
                  : link.importedAt
                    ? m.media_link_ok({
                        date: formatDate(link.polledAt ?? link.importedAt),
                      })
                    : m.media_importing()
              }
              value={link?.remoteUserId ?? NONE}
              onChange={(v) => {
                // Unlinking drops what waits in the queue: ask first.
                if (v === NONE && link) setUnlinking(p.id);
                else void change(p.id, v);
              }}
              options={options}
            />
            {link && !link.canWriteBack && (
              // A Plex account picked by its ID on the server (a managed Home user, say).
              <p className="t-meta text-ink-muted sm:col-span-2">
                {m.plex_account_no_write_back()}
              </p>
            )}
            {link?.importedAt && rereading !== p.id && (
              <div className="sm:col-span-2">
                <Button variant="quiet" onPress={() => setRereading(p.id)}>
                  {m.media_reimport_admin()}
                </Button>
              </div>
            )}
            {rereading === p.id && (
              <Confirm
                text={m.media_reimport_admin_confirm({ server: server.name, name: p.name })}
                action={m.media_reimport_admin()}
                onConfirm={() => void reread(p.id)}
                onCancel={() => setRereading(null)}
              />
            )}
            {unlinking === p.id && (
              <Confirm
                text={m.media_unlink_confirm({ name: p.name })}
                action={m.media_unlink()}
                onConfirm={() => {
                  setUnlinking(null);
                  void change(p.id, NONE);
                }}
                onCancel={() => setUnlinking(null)}
              />
            )}
          </li>
        );
      })}
    </ul>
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
    <div className="flex flex-col gap-3 rounded-xl bg-raised p-4">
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
  const q = useServers();
  const [adding, setAdding] = useState(false);
  const [removing, setRemoving] = useState<string | null>(null);
  if (!q.data) return <Skeleton className="h-40 w-full" />;
  const servers = q.data.servers;

  return (
    <div className="flex flex-col gap-4">
      <p className="t-secondary text-ink-muted">{m.media_body()}</p>
      {/* Adding a second server sits at the top: under a server's links, webhook and Tautulli it
          was easy to miss. */}
      {servers.length === 0 || adding ? (
        <Connect onDone={() => setAdding(false)} />
      ) : (
        <div>
          <Button variant="secondary" onPress={() => setAdding(true)}>
            {m.media_add()}
          </Button>
        </div>
      )}
      {servers.map((s) => (
        <div key={s.id} className="flex flex-col gap-4 rounded-xl bg-raised p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="flex min-w-0 flex-col gap-1">
              <span className="t-label">{s.name}</span>
              <span className="t-meta text-ink-muted">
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
            <Button variant="quiet" className="text-danger!" onPress={() => setRemoving(s.id)}>
              {m.integration_disconnect()}
            </Button>
          </div>
          {removing === s.id && (
            <Confirm
              text={m.media_remove_confirm({ name: s.name })}
              action={m.integration_disconnect()}
              onConfirm={async () => {
                setRemoving(null);
                const r = await api.DELETE("/media-servers/{id}", {
                  params: { path: { id: s.id } },
                });
                if (r.data) client.setQueryData(KEY, r.data);
              }}
              onCancel={() => setRemoving(null)}
            />
          )}
          <Links server={s} />
          <p className="t-meta text-ink-muted">
            {s.kind === "plex" ? m.plex_others() : m.media_others({ name: s.name })}
          </p>
          <MediaWebhook server={s} serversKey={KEY} />
          {s.kind === "plex" && <MediaTautulli server={s} serversKey={KEY} />}
          {s.kind === "jellyfin" && <MediaJellystat server={s} serversKey={KEY} />}
        </div>
      ))}
      <Unmatched />
    </div>
  );
}
