// Settings: read my history again from the linked servers.
import { useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { Checkbox } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";

const KEY = ["me", "media-servers"] as const;

/**
 * Read my history on this server again with the current rules. Asks once, then the card shows the
 * usual importing state (the list is looked at again while it runs); afterwards what it did, once,
 * in a muted line.
 */
export function ImportAgain({
  s,
}: {
  s: {
    id: string;
    name: string;
    link: {
      importedAt: string | null;
      reimport?: {
        added: number;
        removed: number;
        unmatched: number;
        incomplete?: boolean;
      } | null;
    } | null;
  };
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [removeMissing, setRemoveMissing] = useState(false);
  if (!s.link) return null;
  const report = s.link.reimport;
  // Running: the card already says "importing"; nothing to press.
  if (s.link.importedAt === null) return null;

  if (sure) {
    return (
      <div role="alert" className="flex flex-col gap-2 rounded-lg bg-raised p-3">
        <p className="t-secondary">{m.media_reimport_confirm({ name: s.name })}</p>
        <div className="flex flex-col gap-1">
          <Checkbox
            isSelected={removeMissing}
            onChange={setRemoveMissing}
            className="flex min-h-[var(--size-tap)] items-center gap-3 t-body"
          >
            <span className="flex size-6 shrink-0 items-center justify-center rounded-md bg-raised-2 [[data-selected]_&]:bg-accent [[data-selected]_&]:text-on-accent [[data-focus-visible]_&]:outline-2 [[data-focus-visible]_&]:outline-accent">
              {removeMissing ? "✓" : ""}
            </span>
            {m.media_reimport_remove_missing()}
          </Checkbox>
          <p className="t-meta text-ink-muted">{m.media_reimport_remove_missing_hint()}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button
            variant="secondary"
            isDisabled={busy}
            onPress={async () => {
              setBusy(true);
              try {
                client.setQueryData(
                  KEY,
                  unwrap(
                    await api.POST("/me/media-servers/{id}/reimport", {
                      params: { path: { id: s.id } },
                      body: { removeMissing },
                    }),
                  ),
                );
                setSure(false);
                setRemoveMissing(false);
              } catch (e) {
                setSure(false);
                toast.show({
                  message:
                    problemCode(e) === "busy" ? m.media_reimport_busy() : m.media_link_failed(),
                });
              } finally {
                setBusy(false);
              }
            }}
          >
            {m.media_reimport()}
          </Button>
          <Button variant="quiet" onPress={() => setSure(false)}>
            {m.media_cancel()}
          </Button>
        </div>
      </div>
    );
  }
  return (
    <div className="flex flex-col gap-1">
      <div>
        <Button
          variant="quiet"
          onPress={() => {
            setRemoveMissing(false);
            setSure(true);
          }}
        >
          {m.media_reimport()}
        </Button>
      </div>
      {report && (
        <p className="t-meta text-ink-muted">
          {report.added + report.removed + report.unmatched === 0
            ? m.media_reimport_same()
            : m.media_reimport_report({
                added: report.added,
                removed: report.removed,
                unmatched: report.unmatched,
              })}
          {report.incomplete ? ` ${m.media_reimport_incomplete()}` : ""}
        </p>
      )}
    </div>
  );
}
