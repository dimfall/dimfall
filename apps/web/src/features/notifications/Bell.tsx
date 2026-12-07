import { Bell as BellIcon } from "lucide-react";
import { lazy, Suspense, useState } from "react";
import { m } from "../../i18n.ts";
import { Drawer } from "../../ui/Drawer.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { useMarkAllRead, useNotifications } from "./queries.ts";

// The list loads when the panel first opens, not with the first screen.
const NotificationList = lazy(() =>
  import("./NotificationsPage.tsx").then((m) => ({ default: m.NotificationList })),
);

/**
 * The bell: an icon in the top bar with the unread count. It opens the list as a
 * panel over the page, so reading a notification never loses your place.
 */
export function Bell() {
  const { data } = useNotifications();
  const { markAll } = useMarkAllRead();
  const [open, setOpen] = useState(false);
  const unread = data?.pages[0]?.unread ?? 0;
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        aria-label={unread ? m.notif_bell_unread({ count: unread }) : m.notif_bell()}
        aria-haspopup="dialog"
        className="relative flex size-[var(--size-tap)] items-center justify-center rounded-full text-ink-muted outline-hidden transition-colors duration-[var(--duration-fast)] hover:bg-hover hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <BellIcon size={22} aria-hidden="true" />
        {unread > 0 && (
          <span
            aria-hidden="true"
            className="absolute right-1 top-1 flex min-w-[18px] items-center justify-center rounded-full bg-accent px-1 t-micro text-on-accent ring-2 ring-ground"
          >
            {unread > 99 ? "99+" : unread}
          </span>
        )}
      </button>
      <Drawer
        isOpen={open}
        onOpenChange={setOpen}
        title={m.notif_title()}
        action={
          unread > 0 ? (
            <button
              type="button"
              onClick={() => void markAll()}
              className="min-h-[var(--size-tap)] rounded-full px-3 t-label text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
            >
              {m.notif_mark_all()}
            </button>
          ) : null
        }
      >
        <Suspense fallback={<Skeleton className="h-40 w-full" />}>
          <NotificationList onOpen={() => setOpen(false)} />
        </Suspense>
      </Drawer>
    </>
  );
}
