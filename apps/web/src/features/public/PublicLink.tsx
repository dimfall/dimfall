// Make, copy and take back a public link.
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link2, Link2Off, Share2 } from "lucide-react";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { canShareLinks, copyText, origin, shareLink } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";

type Kind = "list" | "review" | "profile" | "recap";
const linkKey = (kind: Kind, target: string) => ["links", kind, target] as const;
/** The address a public link opens. */
export const publicUrl = (id: string) => `${origin()}/p/${id}`;

/**
 * A public link for a list, a review or my profile: make it, copy it, take it back. Anyone with the
 * link can read what it shows without an account, until it is taken back.
 */
export function PublicLink({
  kind,
  target = "",
  hint,
}: {
  kind: Kind;
  target?: string;
  /** What the link shows, in a sentence. */
  hint: string;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const q = useQuery({
    queryKey: linkKey(kind, target),
    queryFn: async () =>
      unwrap(await api.GET("/links", { params: { query: { kind, target } } })).items,
  });
  const link = q.data?.[0];
  const refresh = () => client.invalidateQueries({ queryKey: ["links"] });

  async function make() {
    setBusy(true);
    try {
      const l = unwrap(await api.POST("/links", { body: { kind, target } }));
      await refresh();
      const copied = await copyText(publicUrl(l.id));
      toast.show({ message: copied ? m.public_link_copied() : m.public_link_made() });
    } catch (e) {
      toast.show({
        message: problemCode(e) === "no_review" ? m.public_link_no_review() : m.link_error(),
      });
    } finally {
      setBusy(false);
    }
  }

  async function revoke(id: string) {
    setBusy(true);
    try {
      unwrap(await api.DELETE("/links/{id}", { params: { path: { id } } }));
      await refresh();
      toast.show({ message: m.public_link_revoked() });
    } catch {
      toast.show({ message: m.link_error() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="flex flex-col gap-3 rounded-xl bg-raised p-4">
      <div className="flex items-start gap-3">
        <Link2 size={20} aria-hidden="true" className="mt-0.5 flex-none text-accent" />
        <div className="flex min-w-0 flex-col gap-1">
          <span className="t-label">{m.public_link_title()}</span>
          <span className="t-meta text-ink-muted">{hint}</span>
        </div>
      </div>
      {link ? (
        <>
          <input
            readOnly
            aria-label={m.public_link_title()}
            value={publicUrl(link.id)}
            onFocus={(e) => e.currentTarget.select()}
            className="min-h-11 w-full rounded-lg bg-surface-card px-3 t-secondary text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
          />
          <div className="flex flex-wrap gap-2">
            {canShareLinks() && (
              <Button
                onPress={async () => {
                  const r = await shareLink(publicUrl(link.id), m.public_link_share_title());
                  if (r === "copied") toast.show({ message: m.public_link_copied() });
                }}
              >
                <Share2 size={18} aria-hidden="true" />
                {m.share_link()}
              </Button>
            )}
            <Button
              variant="secondary"
              onPress={async () =>
                toast.show({
                  message: (await copyText(publicUrl(link.id)))
                    ? m.public_link_copied()
                    : m.public_link_copy_failed(),
                })
              }
            >
              {m.public_link_copy()}
            </Button>
            <Button variant="quiet" isDisabled={busy} onPress={() => void revoke(link.id)}>
              <Link2Off size={18} aria-hidden="true" />
              {m.public_link_revoke()}
            </Button>
          </div>
        </>
      ) : (
        <div>
          <Button variant="secondary" isDisabled={busy || q.isPending} onPress={() => void make()}>
            {m.public_link_make()}
          </Button>
        </div>
      )}
    </div>
  );
}
