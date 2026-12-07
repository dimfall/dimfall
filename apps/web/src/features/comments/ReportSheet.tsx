import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
import { Label, Radio, RadioGroup } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { REASONS, type Reason, reasonLabel } from "./reasons.ts";

/**
 * Report a public comment (ADR 0022 §4): a reason (none chosen in advance, so nothing is reported
 * as spam by default) and an optional note. After sending it says thanks and nothing more: the
 * person never learns what was decided, so a report cannot be used to pressure anyone. The rules
 * open right here, so a half-written report is never lost on the way.
 */
export function ReportSheet({
  commentId,
  isOpen,
  onOpenChange,
  onReported,
}: {
  commentId: string;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  onReported: () => void;
}) {
  const id = useId();
  const online = useOnline();
  const [reason, setReason] = useState<Reason | null>(null);
  const [note, setNote] = useState("");
  const [error, setError] = useState(false);
  const send = useMutation({
    mutationFn: async () =>
      unwrap(
        await api.POST("/comments/{id}/report", {
          params: { path: { id: commentId } },
          body: { reason: reason ?? "other", ...(note.trim() ? { note: note.trim() } : {}) },
        }),
      ),
    onSuccess: () => {
      setReason(null);
      setNote("");
      setError(false);
      onReported();
    },
    onError: () => setError(true),
  });
  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.report_title()}>
      <p className="t-secondary -mt-2 text-ink-muted">{m.report_intro()}</p>
      <RadioGroup value={reason} onChange={(v) => setReason(v as Reason)} className="flex flex-col">
        <Label className="t-label pb-1">{m.report_reason()}</Label>
        {REASONS.map((r) => (
          <Radio
            key={r}
            value={r}
            className="flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 rounded-lg outline-hidden data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent"
          >
            {({ isSelected }) => (
              <>
                <span
                  aria-hidden="true"
                  className="flex size-5 flex-none items-center justify-center rounded-full border-2 border-ink-muted"
                >
                  <span
                    className={`size-2.5 rounded-full bg-accent ${isSelected ? "opacity-100" : "opacity-0"}`}
                  />
                </span>
                <span className="t-body">{reasonLabel(r)}</span>
              </>
            )}
          </Radio>
        ))}
      </RadioGroup>
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="t-label">
          {m.report_note()}
        </label>
        <textarea
          id={id}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          rows={3}
          maxLength={500}
          className="w-full resize-y field p-3 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
      </div>
      <details className="rounded-lg bg-raised p-3">
        <summary className="flex min-h-[var(--size-tap)] cursor-pointer items-center t-label text-accent">
          {m.comments_rules_link()}
        </summary>
        <ul className="flex flex-col gap-2 pt-2 t-secondary text-ink-muted">
          <li>{m.rules_kind()}</li>
          <li>{m.rules_spoilers()}</li>
          <li>{m.rules_spam()}</li>
          <li>{m.rules_lawful()}</li>
        </ul>
      </details>
      {error && (
        <p role="alert" className="t-secondary text-danger">
          {m.comments_failed()}
        </p>
      )}
      {!online && <p className="t-secondary text-ink-muted">{m.comments_offline()}</p>}
      <div className="flex flex-wrap gap-3">
        <Button
          isDisabled={reason === null || send.isPending || !online}
          onPress={() => send.mutate()}
        >
          {m.report_send()}
        </Button>
        <Button variant="quiet" onPress={() => onOpenChange(false)}>
          {m.report_cancel()}
        </Button>
      </div>
    </Sheet>
  );
}
