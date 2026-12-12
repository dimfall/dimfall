// The banner shown over plain http.
import { ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { Button } from "react-aria-components";
import { m } from "../../i18n.ts";
import { storage } from "../../platform/index.ts";
import { useInstall } from "../../platform/install.ts";

const KEY = "insecure-dismissed";

/**
 * Over plain http: the app works, but install, offline and push need https. It
 * can be closed; that is remembered on this device, so it does not take room on every visit.
 */
export function InsecureBanner() {
  const { secure } = useInstall();
  const [dismissed, setDismissed] = useState(() => storage.get(KEY) === "1");
  if (secure || dismissed) return null;
  return (
    <div role="status" className="mb-4 flex items-start gap-3 rounded-lg bg-raised px-4 py-3">
      <ShieldAlert size={20} className="mt-0.5 flex-none text-ink-muted" aria-hidden="true" />
      <div className="flex flex-1 flex-col gap-1">
        <p className="t-label">{m.insecure_title()}</p>
        <p className="t-secondary text-ink-muted">{m.insecure_body()}</p>
      </div>
      <Button
        aria-label={m.insecure_dismiss()}
        onPress={() => {
          storage.set(KEY, "1");
          setDismissed(true);
        }}
        className="-my-2 -mr-2 flex size-[var(--size-tap)] flex-none items-center justify-center rounded-full text-ink-muted outline-hidden hover:text-ink focus-visible:outline-2 focus-visible:outline-accent"
      >
        <X size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}
