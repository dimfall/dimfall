// Settings: link my Plex account, and write-back to Plex.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink } from "lucide-react";
import { useEffect, useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { dropServerLabels } from "../browse/serverLabels.ts";
import { ActionRow, Group, ToggleRow, useInstantSave } from "./blocks.tsx";
import { ImportAgain } from "./ImportAgain.tsx";
import { SignInServer } from "./MySignIn.tsx";

const KEY = ["me", "media-servers"] as const;
/** Looking every two seconds is plenty; the server keeps a sign-in for a quarter of an hour. */
const LOOK_MS = 2000;
const GIVE_UP_MS = 14 * 60_000;

type Mine = {
  id: string;
  kind: "jellyfin" | "emby" | "plex";
  name: string;
  link: {
    remoteName: string;
    importedAt: string | null;
    error: string | null;
    writeBack: boolean;
    /** False for a Plex account the admin linked by its ID on the server: no token of my own. */
    canWriteBack: boolean;
    reimport?: {
      added: number;
      removed: number;
      unmatched: number;
      incomplete?: boolean;
    } | null;
  } | null;
};

/**
 * Write back (ADR 0007, ADR 0008): what I mark in the app is marked played on this server too, and
 * an undo marks it unplayed. Off unless I turn it on.
 */
function WriteBack({ s }: { s: Mine }) {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const save = useInstantSave();
  const set = async (on: boolean) => {
    setBusy(true);
    try {
      client.setQueryData(
        KEY,
        unwrap(
          await api.PUT("/me/media-servers/{id}/write-back", {
            params: { path: { id: s.id } },
            body: { on },
          }),
        ),
      );
    } finally {
      setBusy(false);
    }
  };
  if (!s.link) return null;
  // A managed Home user linked by the admin: the server's history is read for them, but nothing
  // can be marked for their account without their own Plex sign-in (ADR 0008).
  if (!s.link.canWriteBack) {
    return (
      <p className="py-3 t-meta text-ink-muted">
        {m.plex_write_back_needs_sign_in({ name: s.name })}
      </p>
    );
  }
  return (
    <ToggleRow
      title={m.media_write_back({ name: s.name })}
      hint={m.media_write_back_hint()}
      isSelected={s.link.writeBack}
      isDisabled={busy}
      onChange={(on) => void save(on, s.link?.writeBack ?? !on, set)}
    />
  );
}

/** One Plex server: link my own account (Plex's sign-in in a new tab), or unlink it. */
function PlexServer({ s }: { s: Mine }) {
  const client = useQueryClient();
  const toast = useToast();
  const [pin, setPin] = useState<{ pinId: number; authUrl: string; since: number } | null>(null);
  const [sure, setSure] = useState(false);

  // While a sign-in is open, ask whether it was approved: one question at a time, nothing after
  // Cancel or leaving the page, and a short outage of plex.tv is just tried again.
  useEffect(() => {
    if (!pin) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout>;
    const look = async () => {
      if (Date.now() - pin.since > GIVE_UP_MS) {
        setPin(null);
        toast.show({ message: m.plex_gave_up() });
        return;
      }
      try {
        const r = unwrap(
          await api.POST("/me/media-servers/{id}/plex-pin/{pinId}", {
            params: { path: { id: s.id, pinId: pin.pinId } },
          }),
        );
        if (cancelled) return;
        if (r.linked) {
          setPin(null);
          toast.show({ message: m.plex_linked({ name: s.name }) });
          void client.invalidateQueries({ queryKey: KEY });
          dropServerLabels(client);
          return;
        }
      } catch (e) {
        if (cancelled) return;
        const code = problemCode(e);
        if (code !== "unreachable") {
          setPin(null);
          toast.show({
            message:
              code === "taken"
                ? m.plex_taken()
                : code === "not_found"
                  ? m.plex_no_access({ name: s.name })
                  : m.plex_failed(),
          });
          return;
        }
      }
      if (!cancelled) timer = setTimeout(() => void look(), LOOK_MS);
    };
    timer = setTimeout(() => void look(), LOOK_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [pin, s.id, s.name, client, toast]);

  async function start() {
    try {
      const r = unwrap(
        await api.POST("/me/media-servers/{id}/plex-pin", { params: { path: { id: s.id } } }),
      );
      setPin({ ...r, since: Date.now() });
    } catch {
      toast.show({ message: m.plex_failed() });
    }
  }

  return (
    <>
      <div className="flex min-h-16 flex-col justify-center gap-1 py-3">
        <span className="t-label">{s.name}</span>
        <span className="t-meta text-ink-muted">
          {s.link
            ? s.link.error
              ? m.plex_link_error({ name: s.link.remoteName })
              : s.link.importedAt
                ? m.plex_linked_as({ name: s.link.remoteName })
                : m.media_importing()
            : m.plex_not_linked()}
        </span>
      </div>
      {s.link && <WriteBack s={s} />}
      {s.link && <ImportAgain s={s} />}
      {s.link ? (
        sure ? (
          <div role="alert" className="my-3 flex flex-col gap-2 rounded-lg bg-raised p-3">
            <p className="t-secondary">{m.plex_unlink_confirm()}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                onPress={async () => {
                  setSure(false);
                  const r = await api.DELETE("/me/media-servers/{id}/link", {
                    params: { path: { id: s.id } },
                  });
                  if (r.data) client.setQueryData(KEY, r.data);
                  dropServerLabels(client);
                }}
              >
                {m.media_unlink()}
              </Button>
              <Button variant="quiet" onPress={() => setSure(false)}>
                {m.media_cancel()}
              </Button>
            </div>
          </div>
        ) : (
          <ActionRow title={m.media_unlink()} action="" onPress={() => setSure(true)} />
        )
      ) : pin ? (
        <div role="status" className="flex flex-col gap-2 py-3">
          <p className="t-secondary text-ink-muted">{m.plex_waiting()}</p>
          <div className="flex flex-wrap gap-2">
            <a
              href={pin.authUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-accent px-5 t-label text-on-accent outline-hidden focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
            >
              {m.plex_open()}
              <ExternalLink size={16} aria-hidden="true" />
            </a>
            <Button variant="quiet" onPress={() => setPin(null)}>
              {m.media_cancel()}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col gap-2 py-3">
          <p className="t-meta text-ink-muted">{m.plex_hint()}</p>
          <div>
            <Button variant="secondary" onPress={() => void start()}>
              {m.plex_link()}
            </Button>
          </div>
        </div>
      )}
    </>
  );
}

/**
 * My own media server accounts (phase 5): each person links their own account to a server the
 * admin connected, so what they watch there is tracked for them. Plex through Plex's own sign-in
 * (ADR 0008); Jellyfin and Emby by signing in there once (ADR 0007). Nothing shows when there is
 * no server (or on a public instance).
 */
export function MyPlex({ empty }: { empty?: string } = {}) {
  const q = useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET("/me/media-servers")),
    retry: false,
    // While a history is read, look again now and then.
    refetchInterval: (query) =>
      query.state.data?.servers.some((x) => x.link && !x.link.importedAt) ? 3000 : false,
  });
  const servers = q.data?.servers ?? [];
  // On its own page an answer is owed; elsewhere (welcome) nothing is shown without a server.
  if (empty && q.isError) {
    return <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />;
  }
  if (servers.length === 0) {
    if (!empty) return null;
    if (q.isPending) return <Skeleton className="h-24 w-full" />;
    return <p className="t-body text-ink-muted">{empty}</p>;
  }
  return (
    <div className="flex flex-col gap-4">
      <p className="t-body text-ink-muted">{m.my_media_body()}</p>
      {servers.map((s) => (
        <Group key={s.id}>
          {s.kind === "plex" ? (
            <PlexServer s={s} />
          ) : (
            // Signing in links me; once linked, write back can be turned on.
            <SignInServer s={s}>
              <WriteBack s={s} />
              <ImportAgain s={s} />
            </SignInServer>
          )}
        </Group>
      ))}
    </div>
  );
}
