// The second button of Up Next's hero: open the episode, ask for its season, or pick a date.
import { Link } from "@tanstack/react-router";
import { Clock, MoreHorizontal, Plus } from "lucide-react";
import { useEffect, useRef } from "react";
import { Button as AriaButton, Menu, MenuItem, MenuTrigger, Popover } from "react-aria-components";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { useRequest, useServerStatus } from "../requests/useRequest.ts";
import { linkLook, OpenOnServer } from "../title/OpenOnServer.tsx";
import { usePlaces } from "../title/places.ts";

interface Next {
  titleKey: string;
  episode: { id: number; season: number };
}

/**
 * What the person's own server means for the next episode. `line` replaces the facts under the
 * title when its season is missing; `date` says where "Pick a date" goes: beside the main button,
 * or behind "more" when something else took that place.
 */
export function useHeroServer(next: Next | null, onPickDate: () => void) {
  const places = usePlaces(next?.titleKey ?? null, next?.episode.id);
  const missing = next !== null && places.linked && !places.there;
  const status = useServerStatus(missing ? next.titleKey : null);
  const { busy, send } = useRequest();
  const season = next?.episode.season ?? 0;
  const state = missing
    ? status.data?.seerr?.seasons?.find((s) => s.number === season)?.state
    : undefined;
  const requested = state === "requested";
  // "Request" turns into "Requested" in the same place; focus goes with it.
  const link = useRef<HTMLAnchorElement>(null);
  const follow = useRef(false);
  useEffect(() => {
    if (!requested || !follow.current) return;
    follow.current = false;
    link.current?.focus({ preventScroll: true });
  }, [requested]);

  if (!next || !places.settled || (missing && status.isLoading)) {
    // The answer is on its way: nothing is there yet that could change under a finger. Someone
    // with a server keeps "more" and the button's place, so marking does not make them blink.
    const known = next !== null && (places.expected || missing);
    return {
      second: known ? <span aria-hidden="true" className="h-[var(--size-tap)] w-24" /> : null,
      line: null,
      date: known ? ("menu" as const) : ("none" as const),
    };
  }
  if (places.open.length) {
    return {
      second: <OpenOnServer places={places.open} short />,
      line: null,
      date: "menu" as const,
    };
  }
  if (requested) {
    return {
      second: (
        <Link
          ref={link}
          to="/discover"
          search={{ tab: "requests" }}
          className={`${linkLook} bg-raised px-4 text-ink hover:bg-hover md:px-6`}
        >
          <Clock size={18} aria-hidden="true" className="max-md:hidden" />
          {m.server_requested()}
        </Link>
      ),
      line: m.upnext_season_requested({ number: season }),
      date: "menu" as const,
    };
  }
  if (state === "none" && status.data?.canRequest) {
    const label = m.upnext_request_season({ number: season });
    return {
      second: (
        <Button
          variant="secondary"
          className="max-md:!px-4"
          aria-label={label}
          // Not disabled while it is sent: that would take the focus away.
          aria-busy={busy}
          onPress={() => {
            const at = document.activeElement;
            void send(next.titleKey, [season]).then((sent) => {
              follow.current = sent && document.activeElement === at;
            });
          }}
        >
          <Plus size={18} aria-hidden="true" className="max-[400px]:hidden" />
          <span className="md:hidden">{m.server_request()}</span>
          <span className="max-md:hidden">{label}</span>
        </Button>
      ),
      line: m.upnext_season_missing({ number: season }),
      date: "menu" as const,
    };
  }
  return {
    second: (
      <Button variant="secondary" className="max-md:!px-4" onPress={onPickDate}>
        {m.upnext_hero_other_day()}
      </Button>
    ),
    line: null,
    date: "button" as const,
  };
}

/** "More" in the hero's corner, for what the second button had to make room for. */
export function HeroMore({ title, onPickDate }: { title: string; onPickDate: () => void }) {
  return (
    <MenuTrigger>
      <AriaButton
        aria-label={m.upnext_hero_more({ title })}
        className="absolute top-3 right-3 flex size-[var(--size-tap)] items-center justify-center rounded-full bg-poster-scrim text-on-toast outline-hidden transition-transform duration-[var(--duration-fast)] pressed:scale-[0.94] focus-visible:outline-2 focus-visible:outline-accent"
      >
        <MoreHorizontal size={20} aria-hidden="true" />
      </AriaButton>
      <Popover
        placement="bottom end"
        className="fade-in z-60 min-w-48 rounded-xl bg-raised-2 p-1 shadow-float outline-hidden"
      >
        <Menu className="flex flex-col outline-hidden" onAction={onPickDate}>
          <MenuItem
            id="date"
            className="flex min-h-[var(--size-tap)] cursor-pointer items-center rounded-lg px-3 t-body outline-hidden data-[focused]:bg-hover data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent"
          >
            {m.upnext_hero_other_day()}
          </MenuItem>
        </Menu>
      </Popover>
    </MenuTrigger>
  );
}
