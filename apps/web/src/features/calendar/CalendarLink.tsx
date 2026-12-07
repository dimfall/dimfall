import { useMutation, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { api, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { formatDate } from "../../lib.ts";
import { copyText, origin } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { keys } from "../tracking/keys.ts";
import { useCalendarFeed } from "../tracking/queries.ts";

/**
 * The private calendar link (ADR 0019): turn on, copy, make a new one, turn off. The link is
 * shown once, when it is made; the server only keeps a hash of it.
 */
export function CalendarLink() {
  const feed = useCalendarFeed();
  const client = useQueryClient();
  const toast = useToast();
  const [link, setLink] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  const refresh = () => client.invalidateQueries({ queryKey: keys.calendarFeed });
  const make = useMutation({
    mutationFn: async () => unwrap(await api.POST("/calendar/feed")),
    onSuccess: (r) => {
      setFailed(false);
      setLink(`${origin()}/ical/${r.token}.ics`);
      void refresh();
    },
    onError: () => setFailed(true),
  });
  const off = useMutation({
    mutationFn: async () => unwrap(await api.DELETE("/calendar/feed")),
    onSuccess: () => {
      setFailed(false);
      setLink(null);
      void refresh();
    },
    onError: () => setFailed(true),
  });

  async function copy() {
    if (!link) return;
    toast.show({ message: (await copyText(link)) ? m.link_copied() : m.link_copy_failed() });
  }

  if (feed.isPending) return <Skeleton className="h-24 w-full" />;
  const enabled = feed.data?.enabled ?? false;

  return (
    <div className="flex flex-col gap-4">
      <p className="t-body text-ink-muted">{m.link_intro()}</p>
      <p className="t-meta text-ink-muted">{m.link_shield_note()}</p>

      {!enabled && (
        <div>
          <Button onPress={() => make.mutate()} isDisabled={make.isPending}>
            {m.link_turn_on()}
          </Button>
        </div>
      )}

      {enabled && link && (
        <div className="flex flex-col gap-3">
          <input
            readOnly
            aria-label={m.link_field()}
            value={link}
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-12 w-full field px-4 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
          />
          <div>
            <Button onPress={() => void copy()}>{m.link_copy()}</Button>
          </div>
        </div>
      )}

      {enabled && !link && (
        <p className="t-secondary">{m.link_is_on({ date: formatDate(feed.data?.createdAt) })}</p>
      )}

      {enabled && (
        <div className="flex flex-wrap items-center gap-3">
          <Button variant="secondary" onPress={() => make.mutate()} isDisabled={make.isPending}>
            {m.link_renew()}
          </Button>
          <Button variant="quiet" onPress={() => off.mutate()} isDisabled={off.isPending}>
            {m.link_turn_off()}
          </Button>
          <p className="t-meta w-full text-ink-muted">{m.link_renew_hint()}</p>
        </div>
      )}

      {failed && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}
