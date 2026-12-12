// Settings: push on this device, timing and devices.
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { unsubscribePush } from "../../platform/push.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { keys } from "../tracking/keys.ts";
import { useNotificationRule, usePushDevices, usePushState } from "./queries.ts";
import { turnOnPush } from "./turnOnPush.ts";

type Timing = "instant" | "time_of_day" | "digest" | "off";
const DEFAULT_TIME = "19:00";

const field =
  "min-h-12 field px-4 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Settings → Notifications (ADR 0018): push on this device (the browser asks for
 * permission only here, when the person turns it on), when to get it, and the devices that do.
 */
export function NotificationSettings() {
  const client = useQueryClient();
  const toast = useToast();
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
    mutationFn: async (r: { timing: Timing; localTime: string | null }) =>
      unwrap(await api.PUT("/notifications/rules", { body: r })),
    onSuccess: (r) => client.setQueryData(keys.notificationRules, r),
    onError: () => setProblem("failed"),
  });

  const test = useMutation({
    mutationFn: async () => unwrap(await api.POST("/push/test")),
    onSuccess: (r) => toast.show({ message: r.sent ? m.notif_test_sent() : m.notif_test_none() }),
    onError: () => setProblem("failed"),
  });

  const timing = (rule.data?.timing ?? "instant") as Timing;
  const timed = timing === "time_of_day" || timing === "digest";
  const list = devices.data?.items ?? [];

  return (
    <div className="flex flex-col gap-4">
      <p className="t-secondary text-ink-muted">{m.notif_settings_intro()}</p>

      {state.data === "unsupported" && <p className="t-secondary">{m.notif_unsupported()}</p>}
      {(state.data === "denied" || problem === "denied") && (
        <p role="alert" className="t-secondary">
          {m.notif_denied()}
        </p>
      )}
      {state.data === "off" && (
        <div>
          <Button onPress={() => turnOn.mutate()} isDisabled={turnOn.isPending}>
            {m.notif_push_on()}
          </Button>
        </div>
      )}
      {state.data === "on" && (
        <div className="flex flex-wrap items-center gap-3">
          <span className="t-secondary">{m.notif_push_is_on()}</span>
          <Button variant="quiet" onPress={() => turnOff.mutate()} isDisabled={turnOff.isPending}>
            {m.notif_push_off()}
          </Button>
        </div>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <label className="flex flex-col gap-1 t-label">
          {m.notif_when()}
          <select
            className={field}
            value={timing}
            onChange={(e) => {
              const next = e.target.value as Timing;
              const local = next === "time_of_day" || next === "digest" ? time : null;
              setRule.mutate({ timing: next, localTime: local });
            }}
          >
            <option value="instant">{m.notif_instant()}</option>
            <option value="time_of_day">{m.notif_time_of_day()}</option>
            <option value="digest">{m.notif_digest()}</option>
            <option value="off">{m.notif_off()}</option>
          </select>
        </label>
        {timed && (
          <label className="flex flex-col gap-1 t-label">
            {m.notif_at()}
            <input
              type="time"
              className={field}
              value={time}
              onChange={(e) => setTime(e.target.value)}
              onBlur={() => {
                if (/^\d{2}:\d{2}$/.test(time) && time !== rule.data?.localTime) {
                  setRule.mutate({ timing, localTime: time });
                }
              }}
            />
          </label>
        )}
      </div>

      {list.length > 0 && (
        <div className="flex flex-col gap-2">
          <h3 className="t-label">{m.notif_devices()}</h3>
          <ul className="flex flex-col divide-y divide-hairline">
            {list.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span className="flex flex-col">
                  <span className="t-body">{d.label ?? m.notif_device_unnamed()}</span>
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
          <div>
            <Button variant="secondary" onPress={() => test.mutate()} isDisabled={test.isPending}>
              {m.notif_test()}
            </Button>
          </div>
        </div>
      )}

      {problem === "failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.notif_failed()}
        </p>
      )}
    </div>
  );
}
