// Settings: notification channels (ntfy, e-mail, webhook).
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { BellRing, Mail, Webhook } from "lucide-react";
import { useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { Button } from "../../ui/Button.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";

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
    set: async (kind: Kind, body: Record<string, string>) => {
      try {
        done(
          unwrap(
            await api.PUT("/notifications/channels/{kind}", { params: { path: { kind } }, body }),
          ),
        );
        return true;
      } catch (e) {
        toast.show({
          message: problemCode(e) === "invalid_channel" ? m.channel_invalid() : m.link_error(),
        });
        return false;
      }
    },
    remove: async (kind: Kind) =>
      done(
        unwrap(await api.DELETE("/notifications/channels/{kind}", { params: { path: { kind } } })),
      ),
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

function Status({ c }: { c: { lastSentAt: string | null; lastError: string | null } }) {
  if (c.lastError) {
    return (
      <p role="alert" className="t-meta text-danger">
        {m.channel_error({ error: c.lastError })}
      </p>
    );
  }
  if (c.lastSentAt) {
    return (
      <p className="t-meta text-ink-muted">{m.channel_last({ date: formatDate(c.lastSentAt) })}</p>
    );
  }
  return null;
}

function Card({
  icon: Icon,
  title,
  hint,
  children,
}: {
  icon: typeof Mail;
  title: string;
  hint: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-raised p-4">
      <div className="flex items-start gap-3">
        <Icon size={20} aria-hidden="true" className="mt-0.5 flex-none text-accent" />
        <div className="flex min-w-0 flex-1 flex-col gap-1">
          <span className="t-label">{title}</span>
          <span className="t-meta text-ink-muted">{hint}</span>
        </div>
      </div>
      {children}
    </div>
  );
}

function Ntfy({ c }: { c: Channels["ntfy"] }) {
  const a = useChannelActions();
  const [server, setServer] = useState(c.server ?? "https://ntfy.sh");
  const [topic, setTopic] = useState(c.topic ?? "");
  const [token, setToken] = useState("");
  return (
    <Card icon={BellRing} title="ntfy" hint={m.channel_ntfy_hint()}>
      <Form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void a.set("ntfy", { server, topic, ...(token ? { token } : {}) });
          setToken("");
        }}
      >
        <TextField label={m.channel_ntfy_server()} value={server} onChange={setServer} />
        <TextField
          label={m.channel_ntfy_topic()}
          hint={m.channel_ntfy_topic_hint()}
          value={topic}
          onChange={setTopic}
          isRequired
        />
        <TextField
          label={m.channel_ntfy_token()}
          hint={c.hasToken ? m.channel_secret_kept() : m.channel_optional()}
          value={token}
          onChange={setToken}
          type="password"
          autoComplete="off"
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" isDisabled={!topic.trim()}>
            {c.enabled ? m.channel_update() : m.channel_turn_on()}
          </Button>
          {c.enabled && (
            <>
              <Button variant="quiet" onPress={() => void a.test("ntfy")}>
                {m.channel_test()}
              </Button>
              <Button variant="quiet" onPress={() => void a.remove("ntfy")}>
                {m.channel_turn_off()}
              </Button>
            </>
          )}
        </div>
      </Form>
      <Status c={c} />
    </Card>
  );
}

function WebhookCard({ c }: { c: Channels["webhook"] }) {
  const a = useChannelActions();
  const [url, setUrl] = useState(c.url ?? "");
  const [secret, setSecret] = useState("");
  return (
    <Card icon={Webhook} title={m.channel_webhook()} hint={m.channel_webhook_hint()}>
      <Form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          void a.set("webhook", { url, ...(secret ? { secret } : {}) });
          setSecret("");
        }}
      >
        <TextField
          label={m.channel_webhook_url()}
          value={url}
          onChange={setUrl}
          type="url"
          isRequired
        />
        <TextField
          label={m.channel_webhook_secret()}
          hint={c.hasSecret ? m.channel_secret_kept() : m.channel_webhook_secret_hint()}
          value={secret}
          onChange={setSecret}
          type="password"
          autoComplete="off"
        />
        <div className="flex flex-wrap gap-2">
          <Button type="submit" variant="secondary" isDisabled={!url.trim()}>
            {c.enabled ? m.channel_update() : m.channel_turn_on()}
          </Button>
          {c.enabled && (
            <>
              <Button variant="quiet" onPress={() => void a.test("webhook")}>
                {m.channel_test()}
              </Button>
              <Button variant="quiet" onPress={() => void a.remove("webhook")}>
                {m.channel_turn_off()}
              </Button>
            </>
          )}
        </div>
      </Form>
      <Status c={c} />
    </Card>
  );
}

/**
 * Other channels: the same notifications as web push, also by ntfy, e-mail or a
 * webhook. Each can be tested; a failure is shown on the channel.
 */
export function NotificationChannels() {
  const q = useChannels();
  const a = useChannelActions();
  if (!q.data) return null;
  const c = q.data;
  return (
    <section aria-label={m.channel_title()} className="flex flex-col gap-3">
      <h3 className="t-label">{m.channel_title()}</h3>
      {c.email.available && (
        <Card icon={Mail} title={m.channel_email()} hint={m.channel_email_hint()}>
          <div className="flex items-center justify-between gap-3">
            <span className="t-secondary">{m.channel_email_toggle()}</span>
            <Toggle
              label={m.channel_email_toggle()}
              isSelected={c.email.enabled}
              onChange={(on) => void (on ? a.set("email", {}) : a.remove("email"))}
            />
          </div>
          {c.email.enabled && (
            <div>
              <Button variant="quiet" onPress={() => void a.test("email")}>
                {m.channel_test()}
              </Button>
            </div>
          )}
          <Status c={c.email} />
        </Card>
      )}
      <Ntfy c={c.ntfy} />
      <WebhookCard c={c.webhook} />
    </section>
  );
}
