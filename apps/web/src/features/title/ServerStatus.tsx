// A title's status on the connected servers, and requesting it.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, Download, Flag, Hourglass, Inbox, Server } from "lucide-react";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { MY_REQUESTS_KEY } from "../requests/queries.ts";
import { ProblemSheet } from "./ProblemSheet.tsx";
import { SeasonSheet } from "./SeasonSheet.tsx";

const serverKey = (key: string) => ["server-status", key] as const;

/**
 * The connected servers on a title page: on the server, downloading, or requested
 * through Seerr, and a Request button while it is none of those. A series asks which seasons
 * (Seerr's seasons that are there or asked for cannot be picked). A title on the server can have a
 * problem reported to Seerr. Nothing shows without them.
 */
export function ServerStatus({ titleKey }: { titleKey: string }) {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [reporting, setReporting] = useState(false);
  const q = useQuery({
    queryKey: serverKey(titleKey),
    queryFn: async () =>
      unwrap(await api.GET("/titles/{key}/server", { params: { path: { key: titleKey } } })),
    staleTime: 60_000,
  });
  const s = q.data;
  if (!s || (!s.canRequest && !s.library)) return null;

  const lib = s.library;
  const seerr = s.seerr?.status ?? null;
  const seasons = s.seerr?.seasons ?? null;
  const onServer = (lib?.inLibrary && lib.complete) || seerr === "available";
  const partly = seerr === "partial" || (lib?.inLibrary && !lib.complete && !lib.downloading);
  const downloading = lib?.downloading || seerr === "processing";
  const requested = s.seerr?.requested || seerr === "pending";
  // A series Seerr knows season by season: whatever season is neither there nor asked for.
  const openSeasons = seasons?.filter((x) => x.state === "none").length ?? 0;
  const canRequest =
    s.canRequest && (seasons?.length ? openSeasons > 0 : !onServer && !requested && !downloading);
  const canReport = s.canRequest && (seerr === "available" || seerr === "partial");

  const chip = onServer
    ? { icon: CheckCircle2, text: m.server_on(), tone: "text-accent bg-accent-soft" }
    : downloading
      ? { icon: Download, text: m.server_downloading(), tone: "text-ink bg-raised" }
      : partly
        ? { icon: Server, text: m.server_partly(), tone: "text-ink bg-raised" }
        : requested
          ? { icon: Hourglass, text: m.server_requested(), tone: "text-ink bg-raised" }
          : null;

  async function request(chosen?: number[]) {
    setBusy(true);
    try {
      const r = unwrap(
        await api.POST("/titles/{key}/request", {
          params: { path: { key: titleKey } },
          ...(chosen ? { body: { seasons: chosen } } : {}),
        }),
      );
      client.setQueryData(serverKey(titleKey), r.status);
      void client.invalidateQueries({ queryKey: MY_REQUESTS_KEY });
      setPicking(false);
      toast.show({
        message: r.asOwnAccount ? m.server_request_sent() : m.server_request_sent_shared(),
      });
    } catch (e) {
      toast.show({
        message:
          problemCode(e) === "no_account"
            ? m.server_request_no_account()
            : m.server_request_failed(),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      {chip && (
        <span
          className={`inline-flex min-h-9 items-center gap-1.5 rounded-full px-3 t-label ${chip.tone}`}
        >
          <chip.icon size={16} aria-hidden="true" />
          {chip.text}
        </span>
      )}
      {canRequest && (
        <Button
          variant="secondary"
          isDisabled={busy}
          onPress={() => (seasons?.length ? setPicking(true) : void request())}
        >
          <Inbox size={18} aria-hidden="true" />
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
