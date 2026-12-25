// A title's status on the connected servers, and requesting it.
import { Link } from "@tanstack/react-router";
import { CheckCircle2, ChevronRight, Clock, Download, Flag, Plus, Server } from "lucide-react";
import { useState } from "react";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { requestable, useRequest, useServerStatus } from "../requests/useRequest.ts";
import { OpenOnServer } from "./OpenOnServer.tsx";
import { ProblemSheet } from "./ProblemSheet.tsx";
import { usePlaces } from "./places.ts";
import { SeasonSheet } from "./SeasonSheet.tsx";

/**
 * The connected servers on a title page: on the server, downloading, or requested
 * through Seerr, and a Request button while it is none of those. A series asks which seasons
 * (Seerr's seasons that are there or asked for cannot be picked). A title on the server can have a
 * problem reported to Seerr. Where the title can be opened on my own server, the button that does so
 * stands in for the label. Nothing shows without any of these.
 */
export function ServerStatus({ titleKey }: { titleKey: string }) {
  const { busy, send } = useRequest();
  const places = usePlaces(titleKey);
  const [picking, setPicking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const s = useServerStatus(titleKey).data;
  const connected = s !== undefined && (s.canRequest || s.library !== null);
  // Its row is kept free while the answer is on its way, so nothing below moves down.
  if (places.expected) return <div aria-hidden="true" className="min-h-[var(--size-tap)]" />;
  if (!places.settled || (!connected && !places.there)) return null;

  const lib = s?.library;
  const seerr = s?.seerr?.status ?? null;
  const seasons = s?.seerr?.seasons ?? null;
  const film = titleKey.startsWith("movie:");
  // My own server knows best for a film. Of a series it may have only a part.
  const onServer =
    (lib?.inLibrary && lib.complete) ||
    seerr === "available" ||
    (places.there && (film || !connected));
  const partly = seerr === "partial" || (lib?.inLibrary && !lib.complete && !lib.downloading);
  const downloading = lib?.downloading || seerr === "processing";
  const requested = s?.seerr?.requested || seerr === "pending";
  const canRequest = s ? requestable(s) !== null && !(film && onServer) : false;
  const canReport = s?.canRequest && (seerr === "available" || seerr === "partial");

  const chip = onServer
    ? places.open.length
      ? null
      : { icon: CheckCircle2, text: m.server_on(), tone: "text-accent bg-accent-soft" }
    : downloading
      ? { icon: Download, text: m.server_downloading(), tone: "text-ink bg-raised" }
      : partly && !places.open.length
        ? { icon: Server, text: m.server_partly(), tone: "text-ink bg-raised" }
        : null;
  // Asked for and not further along: the way to where it stands. Also beside "partly", for the rest.
  const asked = requested && !onServer && !downloading;

  const request = async (chosen?: number[]) => {
    if (await send(titleKey, chosen)) setPicking(false);
  };

  return (
    <div className="fade-in flex flex-wrap items-center gap-2">
      <OpenOnServer places={places.open} />
      {chip && (
        <span
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 t-label ${chip.tone}`}
        >
          <chip.icon size={16} aria-hidden="true" />
          {chip.text}
        </span>
      )}
      {asked && (
        <Link
          to="/discover"
          search={{ tab: "requests" }}
          className="inline-flex min-h-[var(--size-tap)] items-center gap-2 rounded-full bg-raised px-5 t-label text-ink outline-hidden transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] hover:bg-hover active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
        >
          <Clock size={18} aria-hidden="true" />
          {seerr === "pending" ? m.server_requested_waiting() : m.server_requested()}
          <ChevronRight size={16} className="text-ink-muted" aria-hidden="true" />
        </Link>
      )}
      {canRequest && (
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => (seasons?.length ? setPicking(true) : void request())}
        >
          <Plus size={18} aria-hidden="true" />
          {seasons?.length ? m.server_request_more() : m.server_request()}
        </Button>
      )}
      {canReport && (
        <Button variant="quiet" onPress={() => setReporting(true)}>
          <Flag size={18} aria-hidden="true" />
          {m.problem_open()}
        </Button>
      )}
      {seasons && seasons.length > 0 && (
        <SeasonSheet
          seasons={seasons}
          isOpen={picking}
          onOpenChange={setPicking}
          busy={busy}
          onSend={(chosen) => void request(chosen)}
        />
      )}
      {canReport && (
        <ProblemSheet
          titleKey={titleKey}
          seasons={seasons}
          isOpen={reporting}
          onOpenChange={setReporting}
        />
      )}
    </div>
  );
}
