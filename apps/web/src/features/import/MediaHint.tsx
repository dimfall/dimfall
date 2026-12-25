// The hint beside the file imports that points to linking a media server.
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { api, unwrap } from "../../app/api.ts";
import { useInstanceMode } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { useIsAdmin } from "../browse/KeyHint.tsx";

const action =
  "inline-flex min-h-[var(--size-tap)] items-center rounded-md t-label text-accent underline underline-offset-4 outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent";

/**
 * Next to the exports: a Jellyfin, Emby or Plex account brings its history by itself. With a server
 * I have not linked yet, the way to link it; with none, the admin gets the way to connect one.
 * Nothing on a public instance, where there are no media servers, or once everything is linked.
 * The welcome page passes its own handlers, so leaving it also finishes the welcome.
 */
export function MediaHint({
  onLink,
  onConnect,
  disabled,
}: {
  onLink?: () => void;
  onConnect?: () => void;
  disabled?: boolean;
}) {
  const admin = useIsAdmin();
  const mode = useInstanceMode();
  const mine = useQuery({
    queryKey: ["me", "media-servers"],
    queryFn: async () => unwrap(await api.GET("/me/media-servers")),
    retry: false,
  });
  if (mode.data !== "selfhosted" || !mine.data) return null;
  const unlinked = mine.data.servers.filter((s) => !s.link).map((s) => s.name);
  if (mine.data.servers.length > 0 && unlinked.length === 0) return null;
  if (mine.data.servers.length === 0 && !admin) return null;

  const link = unlinked.length > 0;
  const label = link ? m.media_hint_link_go() : m.media_hint_connect_go();
  const handler = link ? onLink : onConnect;
  return (
    <p className="flex flex-wrap items-center gap-x-1 t-secondary text-ink-muted">
      <span>
        {link ? m.media_hint_link({ names: unlinked.join(", ") }) : m.media_hint_connect()}
      </span>
      {handler ? (
        <button type="button" disabled={disabled} onClick={handler} className={action}>
          {label}
        </button>
      ) : (
        <Link
          to="/settings/$page"
          params={{ page: link ? "my-servers" : "media-servers" }}
          className={action}
        >
          {label}
        </Link>
      )}
    </p>
  );
}
