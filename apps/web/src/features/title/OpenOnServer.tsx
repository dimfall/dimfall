// The button that opens a title on the person's own media server.
import { ExternalLink } from "lucide-react";
import { Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import type { OpenPlace } from "./places.ts";

const NAMES = { jellyfin: "Jellyfin", emby: "Emby", plex: "Plex" } as const;

/** The app's button look, for links that stand among buttons. */
export const linkLook =
  "inline-flex min-h-[var(--size-tap)] items-center justify-center gap-2 rounded-full t-label outline-hidden " +
  "transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] active:scale-[0.98] " +
  "focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent";
const tones = {
  primary: "bg-accent text-on-accent",
  secondary: "bg-raised text-ink hover:bg-hover",
} as const;
/** On the narrowest phones the words matter more than the icon. */
const ICON = "flex-none max-[400px]:hidden";

/** One server opens at once; with several the button asks which. */
export function OpenOnServer({
  places,
  variant = "secondary",
  short = false,
}: {
  places: OpenPlace[];
  variant?: keyof typeof tones;
  /** On a phone only the server's name, where the button stands beside a longer one. */
  short?: boolean;
}) {
  const [first, second] = places;
  if (!first) return null;
  if (!second) {
    const name = NAMES[first.kind];
    return (
      <a
        href={first.url}
        target="_blank"
        rel="noreferrer"
        aria-label={m.server_open_in_label({ name })}
        className={`${linkLook} ${short ? "px-4 md:px-6" : "px-6"} ${tones[variant]}`}
      >
        <ExternalLink size={18} aria-hidden="true" className={short ? ICON : "flex-none"} />
        {short ? (
          <>
            <span className="md:hidden">{name}</span>
            <span className="max-md:hidden">{m.server_open_in({ name })}</span>
          </>
        ) : (
          m.server_open_in({ name })
        )}
      </a>
    );
  }
  return (
    <MenuTrigger>
      <Button
        variant={variant}
        className={short ? "max-md:!px-4" : ""}
        aria-label={m.server_open_on()}
      >
        <ExternalLink size={18} aria-hidden="true" className={short ? ICON : "flex-none"} />
        {short ? (
          <>
            <span className="md:hidden">{m.server_open()}</span>
            <span className="max-md:hidden">{m.server_open_on()}</span>
          </>
        ) : (
          m.server_open_on()
        )}
      </Button>
      <Popover
        placement="bottom start"
        className="fade-in z-60 min-w-60 rounded-xl bg-raised-2 p-1 shadow-float outline-hidden"
      >
        <Menu className="flex flex-col outline-hidden">
          {places.map((p) => (
            <MenuItem
              key={p.serverId}
              id={p.serverId}
              href={p.url}
              target="_blank"
              rel="noreferrer"
              textValue={p.name}
              className="flex min-h-[var(--size-tap)] cursor-pointer items-center justify-between gap-6 rounded-lg px-3 t-body text-ink outline-hidden data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent"
            >
              <span className="min-w-0 break-words">{p.name}</span>
              <span className="t-meta flex-none text-ink-muted">
                {NAMES[p.kind]}
                <span className="sr-only"> {m.server_new_tab()}</span>
              </span>
            </MenuItem>
          ))}
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
