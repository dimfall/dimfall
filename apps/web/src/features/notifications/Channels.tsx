// Settings: notification channels (ntfy, e-mail, webhook).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import {
  FormActions,
  FormRow,
  Group,
  ToggleRow,
  useFormRow,
  useInstantSave,
} from "../settings/blocks.tsx";
import { useDirty } from "../settings/unsaved.tsx";

type Kind = "ntfy" | "email" | "webhook";
const KEY = ["notification-channels"] as const;

const useChannels = () =>
  useQuery({
    queryKey: KEY,
    queryFn: async () => unwrap(await api.GET("/notifications/channels")),
  });
type Channels = NonNullable<ReturnType<typeof useChannels>["data"]>;

function useChannelActions() {
  const client = useQueryClient();
  const toast = useToast();
  const done = (data: Channels) => client.setQueryData(KEY, data);
  return {
    /** Returns the problem's words, or null when it was saved. */
    set: async (kind: Kind, body: Record<string, string>): Promise<string | null> => {
      try {
        done(
          unwrap(
            await api.PUT("/notifications/channels/{kind}", { params: { path: { kind } }, body }),
          ),
        );
        return null;
      } catch (e) {
        return problemCode(e) === "invalid_channel" ? m.channel_invalid() : m.link_error();
      }
    },
    remove: async (kind: Kind) => {
      try {
        done(
          unwrap(
            await api.DELETE("/notifications/channels/{kind}", { params: { path: { kind } } }),
          ),
        );
        return null;
      } catch {
        return m.settings_save_failed();
      }
    },
    test: async (kind: Kind) => {
      try {
        const r = unwrap(
          await api.POST("/notifications/channels/{kind}/test", { params: { path: { kind } } }),
        );
        toast.show({ message: r.sent ? m.channel_test_sent() : m.channel_test_failed() });
      } catch (e) {
        toast.show({
          message: problemCode(e) === "too_many_tests" ? m.notif_test_wait() : m.link_error(),
        });
      }
      void client.invalidateQueries({ queryKey: KEY });
    },
  };
}

type Sent = { lastSentAt: string | null; lastError: string | null };

/** The last error stays with its channel; otherwise when it last sent. */
function status(c: Sent, fallback: string) {
  if (c.lastError) {
    return (
      <span role="alert" className="text-danger">
        {m.channel_error({ error: c.lastError })}
      </span>
    );
  }
  return c.lastSentAt ? m.channel_last({ date: formatDate(c.lastSentAt) }) : fallback;
}

/** Saving a channel's form, and the quiet actions of one that is on. */
function useChannelForm(kind: Kind) {
  const actions = useChannelActions();
  const toast = useToast();
  const { close } = useFormRow();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  return {
    busy,
    error,
    clearError: () => setError(undefined),
    async submit(body: Record<string, string>) {
      setBusy(true);
      const problem = await actions.set(kind, body);
      setBusy(false);
      if (problem) return setError(problem);
      toast.show({ message: m.settings_saved() });
      close();
    },
    quiet: (
      <>
        <Button variant="quiet" onPress={() => void actions.test(kind)}>
          {m.channel_test()}
        </Button>
        <Button
          variant="quiet"
          onPress={async () => {
            const problem = await actions.remove(kind);
            if (problem) toast.show({ message: problem });
            else close();
          }}
        >
          {m.channel_turn_off()}
        </Button>
      </>
    ),
  };
}

function NtfyForm({ c }: { c: Channels["ntfy"] }) {
  const form = useChannelForm("ntfy");
  const [server, setServer] = useState(c.server ?? "https://ntfy.sh");
  const [topic, setTopic] = useState(c.topic ?? "");
  const [token, setToken] = useState("");
  const changed =
    server !== (c.server ?? "https://ntfy.sh") || topic !== (c.topic ?? "") || token !== "";
  useDirty(changed);
  const edit = (set: (v: string) => void) => (v: string) => {
    form.clearError();
    set(v);
  };
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.submit({ server, topic, ...(token ? { token } : {}) });
      }}
    >
      <TextField
        label={m.channel_ntfy_server()}
        value={server}
        onChange={edit(setServer)}
        error={form.error}
      />
      <TextField
        label={m.channel_ntfy_topic()}
        hint={m.channel_ntfy_topic_hint()}
        value={topic}
        onChange={edit(setTopic)}
        isRequired
      />
      <TextField
        label={m.channel_ntfy_token()}
        hint={c.hasToken ? m.channel_secret_kept() : m.channel_optional()}
        value={token}
        onChange={edit(setToken)}
        type="password"
        autoComplete="off"
      />
      <FormActions
        label={c.enabled ? m.channel_update() : m.channel_turn_on()}
        isBusy={form.busy}
        // A channel that is off can be turned on as filled in.
        isDisabled={!topic.trim() || (c.enabled && !changed)}
      >
        {c.enabled && form.quiet}
      </FormActions>
    </Form>
  );
}

function WebhookForm({ c }: { c: Channels["webhook"] }) {
  const form = useChannelForm("webhook");
  const [url, setUrl] = useState(c.url ?? "");
  const [secret, setSecret] = useState("");
  const changed = url !== (c.url ?? "") || secret !== "";
  useDirty(changed);
  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void form.submit({ url, ...(secret ? { secret } : {}) });
      }}
    >
      <TextField
        label={m.channel_webhook_url()}
        value={url}
        onChange={(v) => {
          form.clearError();
          setUrl(v);
        }}
        type="url"
        isRequired
        error={form.error}
      />
      <TextField
        label={m.channel_webhook_secret()}
        hint={c.hasSecret ? m.channel_secret_kept() : m.channel_webhook_secret_hint()}
        value={secret}
        onChange={setSecret}
        type="password"
        autoComplete="off"
      />
      <FormActions
        label={c.enabled ? m.channel_update() : m.channel_turn_on()}
        isBusy={form.busy}
        isDisabled={!url.trim() || (c.enabled && !changed)}
      >
        {c.enabled && form.quiet}
      </FormActions>
    </Form>
  );
}

/**
 * Other channels: the same notifications as web push, also by ntfy, e-mail or a
 * webhook. Each can be tested; a failure is shown on the channel.
 */
export function NotificationChannels() {
  const q = useChannels();
  const a = useChannelActions();
  const save = useInstantSave();
  if (!q.data) {
    return (
      <Group title={m.channel_title()}>
        <div className="py-4">
          {q.isError ? (
            <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />
          ) : (
            <Skeleton className="h-24 w-full" />
          )}
        </div>
      </Group>
    );
  }
  const c = q.data;
  const email = async (on: boolean) => {
    const problem = on ? await a.set("email", {}) : await a.remove("email");
    if (problem) throw new Error(problem);
  };
  return (
    <Group title={m.channel_title()}>
      {c.email.available && (
        <ToggleRow
          title={m.channel_email_toggle()}
          hint={status(c.email, m.channel_email_hint())}
          isSelected={c.email.enabled}
          onChange={(on) => void save(on, c.email.enabled, email)}
        />
      )}
      {c.email.available && c.email.enabled && (
        <div className="py-2">
          <Button variant="quiet" className="-ml-3 !px-3" onPress={() => void a.test("email")}>
            {m.channel_test()}
          </Button>
        </div>
      )}
      <FormRow
        id="ntfy"
        title="ntfy"
        hint={status(c.ntfy, c.ntfy.enabled ? (c.ntfy.server ?? "") : m.channel_ntfy_hint())}
        action={c.ntfy.enabled ? m.settings_change() : m.settings_set_up()}
      >
        <NtfyForm c={c.ntfy} />
      </FormRow>
      <FormRow
        id="webhook"
        title={m.channel_webhook()}
        hint={status(c.webhook, m.channel_webhook_hint())}
        action={c.webhook.enabled ? m.settings_change() : m.settings_set_up()}
      >
        <WebhookForm c={c.webhook} />
      </FormRow>
    </Group>
  );
}
