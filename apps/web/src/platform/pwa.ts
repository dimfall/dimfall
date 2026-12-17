import { useRegisterSW } from "virtual:pwa-register/react";

const HOUR = 3_600_000;

/**
 * The installed app's updates (engineering §11): a new version waits, and the person chooses when
 * to reload. The service worker itself is registered here, not in feature code (ADR 0010).
 */
export function useAppUpdate() {
  const { needRefresh, updateServiceWorker } = useRegisterSW({
    // An installed app can stay open for days: ask for a new version once an hour.
    onRegisteredSW(_url, r) {
      if (!r) return;
      setInterval(() => {
        if (r.installing || !navigator.onLine) return;
        void r.update();
      }, HOUR);
    },
  });
  return {
    available: needRefresh[0],
    dismiss: () => needRefresh[1](false),
    // The plugin reloads only when the browser calls the takeover an update; a version that was
    // already waiting from an earlier visit counts as external and nothing happened. So reload
    // ourselves once the new worker takes control, and after a few seconds in any case.
    reload: () => {
      let done = false;
      const go = () => {
        if (done) return;
        done = true;
        window.location.reload();
      };
      navigator.serviceWorker?.addEventListener("controllerchange", go, { once: true });
      void updateServiceWorker(true);
      setTimeout(go, 3000);
    },
  };
}
