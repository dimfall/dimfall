// Settings: push on this device, timing and devices.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, problemStatus, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { unsubscribePush } from "../../platform/push.ts";
import { Button } from "../../ui/Button.tsx";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useMyServerState } from "../myserver/queries.ts";
import { ActionRow, Group, MenuRow, ToggleRow, useInstantSave } from "../settings/blocks.tsx";
import { keys } from "../tracking/keys.ts";
import {
  type ServerNews,
  useNotificationRule,
  usePushDevices,
  usePushState,
  useServerNews,
} from "./queries.ts";
import { turnOnPush } from "./turnOnPush.ts";

type Timing = "instant" | "time_of_day" | "digest" | "off";
type Rule = { timing: Timing; localTime: string | null };
const DEFAULT_TIME = "19:00";

/**
 * Settings → Notifications (ADR 0018): push on this device (the browser asks for
 * permission only here, when the person turns it on), when to get it, and the devices that do.
 */
export function NotificationSettings() {
  const client = useQueryClient();
  const toast = useToast();
  const save = useInstantSave();
  const state = usePushState();
  const rule = useNotificationRule();
  const devices = usePushDevices();
  const [problem, setProblem] = useState<"denied" | "failed" | null>(null);
  const [time, setTime] = useState(DEFAULT_TIME);

  useEffect(() => {
    if (rule.data?.localTime) setTime(rule.data.localTime);
  }, [rule.data?.localTime]);

  const refresh = () => {
    void client.invalidateQueries({ queryKey: keys.pushState });
    void client.invalidateQueries({ queryKey: keys.pushDevices });
  };

  const turnOn = useMutation({
    mutationFn: turnOnPush,
    onSuccess: (r) => {
      setProblem(r === "denied" ? "denied" : null);
      refresh();
    },
    onError: () => setProblem("failed"),
  });

  const turnOff = useMutation({
    mutationFn: async () => {
      const endpoint = await unsubscribePush();
      if (endpoint) await api.DELETE("/push/subscriptions", { body: { endpoint } });
    },
    onSettled: refresh,
  });

  const remove = useMutation({
    mutationFn: async (endpoint: string) =>
      unwrap(await api.DELETE("/push/subscriptions", { body: { endpoint } })),
    onSettled: refresh,
  });

  const setRule = useMutation({
    mutationFn: async (r: Rule) => unwrap(await api.PUT("/notifications/rules", { body: r })),
    // Shown at once; put back if the server says no.
    onMutate: (r) => {
      const before = client.getQueryData(keys.notificationRules);
      client.setQueryData(keys.notificationRules, r);
      return { before };
    },
    onSuccess: (r) => client.setQueryData(keys.notificationRules, r),
    onError: (_e, _r, ctx) => client.setQueryData(keys.notificationRules, ctx?.before),
  });

  const test = useMutation({
    mutationFn: async () => unwrap(await api.POST("/push/test")),
    onMutate: () => setProblem(null),
    onSuccess: (r) => toast.show({ message: r.sent ? m.notif_test_sent() : m.notif_test_none() }),
    onError: (e) => {
      if (problemStatus(e) === 429) toast.show({ message: m.notif_test_wait() });
      else setProblem("failed");
    },
  });

  const timing = (rule.data?.timing ?? "instant") as Timing;
  const timed = timing === "time_of_day" || timing === "digest";
  const list = devices.data?.items ?? [];
  const current: Rule = { timing, localTime: rule.data?.localTime ?? null };
  const change = (next: Rule) => void save(next, current, (r) => setRule.mutateAsync(r));

  return (
    <>
      <Group title={m.notif_when()}>
        <MenuRow
          title={m.settings_send_them()}
          hint={m.notif_settings_intro()}
          value={timing}
          onChange={(v) => {
            const next = v as Timing;
            const local = next === "time_of_day" || next === "digest" ? time : null;
            change({ timing: next, localTime: local });
          }}
        >
          <option value="instant">{m.notif_instant()}</option>
          <option value="time_of_day">{m.notif_time_of_day()}</option>
          <option value="digest">{m.notif_digest()}</option>
          <option value="off">{m.notif_off()}</option>
        </MenuRow>
        {timed && (
          <label className="flex min-h-16 flex-wrap items-center justify-between gap-3 py-3 t-label">
            {m.notif_at()}
            <input
              type="time"
              className="min-h-[var(--size-tap)] field px-4 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
              value={time}
              onChange={(e) => setTime(e.target.value)}
              onBlur={() => {
                if (/^\d{2}:\d{2}$/.test(time) && time !== rule.data?.localTime) {
                  change({ timing, localTime: time });
                }
              }}
            />
          </label>
        )}
      </Group>

      <Group title={m.settings_group_where()}>
        {state.data === "unsupported" ? (
          <p className="py-4 t-secondary">{m.notif_unsupported()}</p>
        ) : (
          <ToggleRow
            title={m.settings_push_device()}
            hint={
              state.data === "denied" || problem === "denied" ? (
                <span role="alert">{m.notif_denied()}</span>
              ) : (
                m.settings_push_hint()
              )
            }
            isSelected={state.data === "on"}
            isDisabled={
              (state.data !== "on" && state.data !== "off") || turnOn.isPending || turnOff.isPending
            }
            onChange={(on) => (on ? turnOn.mutate() : turnOff.mutate())}
          />
        )}
        {list.length > 0 && (
          <div className="flex flex-col gap-2 py-3">
            <h4 className="t-label">{m.notif_devices()}</h4>
            <ul className="flex flex-col divide-y divide-hairline">
              {list.map((d) => (
                <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                  <span className="flex min-w-0 flex-col">
                    <span className="t-body break-words">
                      {d.label ?? m.notif_device_unnamed()}
                    </span>
                    <span className="t-meta text-ink-muted">
                      {d.lastSuccessAt
                        ? m.notif_device_last({ date: formatDate(d.lastSuccessAt) })
                        : m.notif_device_never()}
                    </span>
                  </span>
                  <Button variant="quiet" onPress={() => remove.mutate(d.endpoint)}>
                    {m.notif_remove()}
                  </Button>
                </li>
              ))}
            </ul>
          </div>
        )}
        {list.length > 0 && (
          <ActionRow
            title={m.notif_test()}
            isDisabled={test.isPending}
            onPress={() => test.mutate()}
          />
        )}
      </Group>

      <ServerNewsGroup />

      {problem === "failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.notif_failed()}
        </p>
      )}
    </>
  );
}

/** What I hear about my own media server; not there without a linked one. */
function ServerNewsGroup() {
  const client = useQueryClient();
  const save = useInstantSave();
  const state = useMyServerState().data;
  const linked = state !== undefined && state !== "none";
  const q = useServerNews(linked);
  const news = q.data;
  if (!linked) return null;
  if (!news) {
    return (
      <Group title={m.notif_server_group()}>
        {q.isError ? (
          <div className="py-4">
            <ErrorState body={m.link_error()} onRetry={() => void q.refetch()} />
          </div>
        ) : (
          <Skeleton className="my-4 h-24 w-full" />
        )}
      </Group>
    );
  }
  const change = (next: ServerNews) =>
    void save(next, news, async (v) => {
      const before = client.getQueryData(keys.serverNews);
      client.setQueryData(keys.serverNews, v);
      try {
        client.setQueryData(
          keys.serverNews,
          unwrap(await api.PUT("/notifications/server", { body: v })),
        );
      } catch (e) {
        client.setQueryData(keys.serverNews, before);
        throw e;
      }
    });
  return (
    <Group title={m.notif_server_group()}>
      <ToggleRow
        title={m.notif_server_watchlist()}
        hint={m.notif_server_watchlist_hint()}
        isSelected={news.watchlist}
        onChange={(watchlist) => change({ ...news, watchlist })}
      />
      <ToggleRow
        title={m.notif_server_weekly()}
        hint={m.notif_server_weekly_hint()}
        isSelected={news.weekly}
        onChange={(weekly) => change({ ...news, weekly })}
      />
    </Group>
  );
}
