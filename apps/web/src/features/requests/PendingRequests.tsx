// The requests waiting for approval, to decide on the spot.
import { useQueryClient } from "@tanstack/react-query";
import { useLayoutEffect, useRef } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { ConfirmButton } from "../../ui/ConfirmButton.tsx";
import { useFlip } from "../../ui/flip.ts";
import { useToast } from "../../ui/Toast.tsx";
import { MY_REQUESTS_ID } from "./MyRequests.tsx";
import { PENDING_REQUESTS_KEY, REQUESTS_KEY } from "./queries.ts";
import { type RequestItem, RequestRow } from "./RequestRow.tsx";

/**
 * Who asked for what, to approve or decline from here. Seerr still decides what happens next
 * (quality, Sonarr/Radarr). Seerr cannot take a decline back, so that asks for a second tap.
 * `locked` while offline or while Seerr does not answer: a decision could only fail.
 */
export function PendingRequests({ items, locked }: { items: RequestItem[]; locked: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const list = useRef<HTMLUListElement>(null);
  // A ref, not a disabled button: a button that turns off drops the keyboard's focus.
  const busy = useRef(false);
  // The decided row takes its focused button with it; this is where the focus goes on.
  const next = useRef<{ gone: number; row: number; button: number } | null>(null);
  useFlip(list);
  useLayoutEffect(() => {
    const to = next.current;
    if (!to || items.some((i) => i.id === to.gone)) return;
    next.current = null;
    list.current?.children[to.row]?.querySelectorAll("button")[to.button]?.focus();
  });

  /** Keeps the focus in the queue when the row that holds it is about to go. */
  function handOver(id: number) {
    const row = items.findIndex((i) => i.id === id);
    const li = list.current?.children[row];
    const button = [...(li?.querySelectorAll("button") ?? [])].indexOf(
      document.activeElement as HTMLButtonElement,
    );
    if (button < 0) return;
    if (items.length > 1) next.current = { gone: id, row: Math.min(row, items.length - 2), button };
    else document.getElementById(MY_REQUESTS_ID)?.focus();
  }

  async function decide(id: number, title: string, action: "approve" | "decline") {
    if (busy.current) return;
    busy.current = true;
    try {
      unwrap(
        await api.POST("/server/requests/{id}/{action}", { params: { path: { id, action } } }),
      );
      handOver(id);
      client.setQueryData<{ items: RequestItem[] }>(
        PENDING_REQUESTS_KEY,
        (old) => old && { items: old.items.filter((i) => i.id !== id) },
      );
      toast.show({
        message:
          action === "approve" ? m.pending_approved({ title }) : m.pending_declined({ title }),
      });
    } catch (e) {
      toast.show({
        message: problemCode(e) === "conflict" ? m.pending_gone() : m.pending_action_failed(),
      });
    } finally {
      busy.current = false;
      void client.invalidateQueries({ queryKey: REQUESTS_KEY });
      void client.invalidateQueries({ queryKey: ["server-status"] });
    }
  }

  return (
    <section data-flip="waiting" className="flex flex-col gap-2">
      <h2 className="t-section-title">{m.pending_title()}</h2>
      <ul
        ref={list}
        aria-label={m.pending_title()}
        className="relative flex flex-col divide-y divide-hairline"
      >
        {items.map((i) => {
          const title = i.title ?? m.requests_unknown_title();
          const { id } = i;
          return (
            <RequestRow
              key={id ?? i.titleKey}
              item={i}
              waiting
              actions={
                id !== null && (
                  <>
                    <ConfirmButton
                      label={m.pending_decline()}
                      ariaLabel={m.pending_decline_label({ title })}
                      armedLabel={m.pending_decline_confirm()}
                      isDisabled={locked}
                      onConfirm={() => void decide(id, title, "decline")}
                    />
                    <Button
                      isDisabled={locked}
                      aria-label={m.pending_approve_label({ title })}
                      onPress={() => void decide(id, title, "approve")}
                    >
                      {m.pending_approve()}
                    </Button>
                  </>
                )
              }
            />
          );
        })}
      </ul>
    </section>
  );
}
