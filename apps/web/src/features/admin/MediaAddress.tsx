// Settings, Media servers: the address people open a server with.
import { cleanOpenUrl } from "@dimfall/core";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { FormActions, FormRow, useFormRow } from "../settings/blocks.tsx";
import { useDirty } from "../settings/unsaved.tsx";

interface Server {
  id: string;
  kind: "jellyfin" | "emby" | "plex";
  url: string;
  openUrl: string | null;
  opens: boolean;
}

const save = async (id: string, url: string | null) =>
  unwrap(
    await api.PUT("/media-servers/{id}/open-url", {
      params: { path: { id } },
      body: { url },
    }),
  );
type Saved = Awaited<ReturnType<typeof save>>;

/** Not for Plex: its links always go through app.plex.tv. */
export function MediaAddress({
  server,
  name,
  onSaved,
}: {
  server: Server;
  /** What kind of server it is, as people know it. */
  name: string;
  onSaved: (saved: Saved) => void;
}) {
  return (
    <div className="px-4">
      <FormRow
        id={`open-url-${server.id}`}
        title={m.media_open_title()}
        hint={
          server.opens
            ? m.media_open_now({ name, url: server.openUrl ?? server.url })
            : m.media_open_none({ name })
        }
        action={m.media_open_change()}
      >
        <AddressForm server={server} name={name} onSaved={onSaved} />
      </FormRow>
    </div>
  );
}

function AddressForm({ server, name, onSaved }: Parameters<typeof MediaAddress>[0]) {
  const toast = useToast();
  const { close } = useFormRow();
  const [url, setUrl] = useState(server.openUrl ?? "");
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  const changed = url.trim() !== (server.openUrl ?? "");
  const usable = cleanOpenUrl(url);
  useDirty(changed);

  async function submit() {
    if (url.trim() && !usable) {
      setProblem(m.media_open_invalid());
      return;
    }
    setBusy(true);
    try {
      onSaved(await save(server.id, usable));
      toast.show({ message: m.media_saved() });
      close();
    } catch {
      setProblem(m.settings_save_failed());
      setBusy(false);
    }
  }

  return (
    <Form
      validationBehavior="aria"
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField
        label={m.media_open_label()}
        hint={m.media_open_hint({ name, url: server.url })}
        value={url}
        onChange={(v) => {
          setUrl(v);
          setProblem(undefined);
        }}
        type="url"
        inputMode="url"
        autoComplete="off"
        error={problem}
      />
      {usable && (
        <a
          href={usable}
          target="_blank"
          rel="noreferrer"
          className="inline-flex min-h-[var(--size-tap)] items-center self-start rounded-md t-label text-accent outline-hidden hover:underline focus-visible:outline-2 focus-visible:outline-accent"
        >
          {m.media_open_try()}
        </a>
      )}
      <FormActions label={m.media_open_save()} isDisabled={!changed} isBusy={busy} />
    </Form>
  );
}
