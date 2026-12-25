// Settings: link my Jellyfin or Emby user, and write-back.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { type ReactNode, useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { dropServerLabels } from "../browse/serverLabels.ts";
import { ActionRow } from "./blocks.tsx";
import { useDirty } from "./unsaved.tsx";

const KEY = ["me", "media-servers"] as const;

/** What went wrong, in words; null when it worked. */
function failure(code: string | undefined, name: string) {
  switch (code) {
    case "wrong_credentials":
      return m.media_sign_in_wrong();
    case "too_many_attempts":
      return m.media_sign_in_too_many();
    case "taken":
      return m.media_sign_in_taken();
    case "unreachable":
    case "rejected":
      return m.media_sign_in_unreachable({ name });
    default:
      return m.media_sign_in_failed();
  }
}

/**
 * One Jellyfin or Emby server (ADR 0007): link my own user there by signing in once with its
 * username and password, or unlink it. The password goes to that server through ours and is not
 * kept; the browser is told not to fill in this app's own password here.
 */
export function SignInServer({
  s,
  children,
}: {
  /** Shown once linked, above Unlink (write back, Import again). */
  children?: ReactNode;
  s: {
    id: string;
    name: string;
    link: { remoteName: string; importedAt: string | null; error: string | null } | null;
  };
}) {
  const client = useQueryClient();
  const toast = useToast();
  const online = useOnline();
  const [open, setOpen] = useState(false);
  const [sure, setSure] = useState(false);
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  /** After Cancel, the focus goes back to the button that opened the form. */
  const [back, setBack] = useState(false);

  const close = () => {
    setBack(true);
    setOpen(false);
    setError(null);
    setUsername("");
    setPassword("");
  };

  useDirty(open && (username !== "" || password !== ""), {
    reset: () => {
      setOpen(false);
      setError(null);
      setUsername("");
      setPassword("");
    },
  });
  const signIn = useMutation({
    mutationFn: async (v: { username: string; password: string }) =>
      unwrap(
        await api.POST("/me/media-servers/{id}/sign-in", {
          params: { path: { id: s.id } },
          body: v,
        }),
      ),
    onSuccess: (data) => {
      client.setQueryData(KEY, data);
      dropServerLabels(client);
      setOpen(false);
      setError(null);
      setUsername("");
      setPassword("");
      toast.show({ message: m.media_sign_in_linked({ name: s.name }) });
    },
    onError: (e) => {
      setError(failure(problemCode(e), s.name));
      setPassword("");
    },
  });

  return (
    <>
      <div className="flex min-h-16 flex-col justify-center gap-1 py-3">
        <span className="t-label">{s.name}</span>
        <span className="t-meta text-ink-muted">
          {s.link
            ? s.link.importedAt
              ? m.media_linked_as({ name: s.link.remoteName })
              : m.media_importing()
            : m.media_not_linked()}
        </span>
      </div>
      {s.link && children}
      {s.link ? (
        sure ? (
          <div role="alert" className="my-3 flex flex-col gap-2 rounded-lg bg-raised p-3">
            <p className="t-secondary">{m.media_sign_in_unlink_confirm({ name: s.name })}</p>
            <div className="flex flex-wrap gap-2">
              <Button
                variant="danger"
                onPress={async () => {
                  setSure(false);
                  const r = await api
                    .DELETE("/me/media-servers/{id}/link", { params: { path: { id: s.id } } })
                    .catch(() => null);
                  if (r?.data) {
                    client.setQueryData(KEY, r.data);
                    dropServerLabels(client);
                  } else toast.show({ message: m.media_sign_in_failed() });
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
      ) : open ? (
        <Form
          className="flex flex-col gap-3 py-4"
          onSubmit={(e) => {
            e.preventDefault();
            if (signIn.isPending || !username.trim()) return;
            signIn.mutate({ username: username.trim(), password });
          }}
        >
          <TextField
            label={m.media_sign_in_user({ name: s.name })}
            value={username}
            onChange={setUsername}
            // Someone else's service: nothing of this app's own sign-in belongs here.
            autoComplete="off"
            maxLength={200}
            isRequired
            autoFocus
          />
          <TextField
            label={m.media_sign_in_password()}
            hint={m.media_sign_in_hint({ name: s.name })}
            type="password"
            // Keeps the browser from filling in this app's own password, which would then go to
            // the media server.
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            maxLength={256}
          />
          {error && (
            <p role="alert" className="t-secondary text-danger">
              {error}
            </p>
          )}
          {!online && (
            <p role="status" className="t-meta text-ink-muted">
              {m.settings_offline()}
            </p>
          )}
          <div className="flex flex-wrap gap-2">
            <Button type="submit" isDisabled={signIn.isPending || !username.trim() || !online}>
              {signIn.isPending ? m.media_sign_in_busy() : m.media_sign_in_submit()}
            </Button>
            <Button variant="quiet" onPress={close}>
              {m.media_cancel()}
            </Button>
          </div>
        </Form>
      ) : (
        <div className="py-3">
          <Button variant="secondary" autoFocus={back} onPress={() => setOpen(true)}>
            {m.media_sign_in_link()}
          </Button>
        </div>
      )}
    </>
  );
}
