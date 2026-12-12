// The install hint.
import { Share } from "lucide-react";
import { useState } from "react";
import { m } from "../../i18n.ts";
import { storage } from "../../platform/index.ts";
import { useInstall } from "../../platform/install.ts";
import { Button } from "../../ui/Button.tsx";

const DISMISSED = "install-card-dismissed";

/**
 * The install hint: a button where the browser can install, the steps by hand on an
 * iPhone or iPad (only an installed app gets push there). Nothing when installed already,
 * or when the browser offers nothing. `dismissible` adds "Not now", remembered on this device.
 */
export function InstallCard({ dismissible = false }: { dismissible?: boolean }) {
  const install = useInstall();
  const [away, setAway] = useState(() => dismissible && storage.get(DISMISSED) === "1");
  if (away || install.installed || !install.secure) return null;
  if (!install.canPrompt && !install.ios) return null;
  return (
    <section
      aria-label={m.install_title()}
      className="mb-4 flex flex-col gap-3 rounded-lg bg-surface-card p-4"
    >
      <h2 className="t-label">{m.install_title()}</h2>
      <p className="t-secondary text-ink-muted">{m.install_body()}</p>
      {install.ios && (
        <p className="t-secondary flex items-start gap-2">
          <Share size={18} className="mt-0.5 flex-none" aria-hidden="true" />
          <span>{m.install_ios_steps()}</span>
        </p>
      )}
      <div className="flex flex-wrap gap-3">
        {install.canPrompt && (
          <Button onPress={() => void install.prompt()}>{m.install_button()}</Button>
        )}
        {dismissible && (
          <Button
            variant="quiet"
            onPress={() => {
              storage.set(DISMISSED, "1");
              setAway(true);
            }}
          >
            {m.install_not_now()}
          </Button>
        )}
      </div>
    </section>
  );
}
