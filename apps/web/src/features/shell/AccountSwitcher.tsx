import { deviceAccounts, signOutDeviceAccount, switchAccount } from "@dimfall/api-client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { Check, Lock, UserPlus } from "lucide-react";
import { useState } from "react";
import { Form } from "react-aria-components";
import { endSessionLocally } from "../../app/session.ts";
import { m } from "../../i18n.ts";
import { replaceLocation } from "../../platform/index.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useSession } from "../tracking/queries.ts";

/** Changes not yet sent belong to the person who made them: no switching until they are out. */
/** Whether marks made here are still waiting to be sent (switching or signing out would lose them). */
export function useWritesWaiting() {
  const client = useQueryClient();
  return () =>
    client
      .getMutationCache()
      .getAll()
      .some((x) => x.state.isPaused || x.state.status === "pending");
}

/**
 * Quick user switching on a shared device: the accounts signed in here,
 * one tap to switch (with the PIN where one is set), and a way to add one without signing anyone
 * out. Switching clears what this device keeps of the previous person and starts afresh.
 */
export function AccountSwitcher({
  isOpen,
  onOpenChange,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const me = useSession().data?.user.id;
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const waiting = useWritesWaiting();
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<string | null>(null);
  const [pin, setPin] = useState("");
  const [pinError, setPinError] = useState<string | undefined>();
  const q = useQuery({
    queryKey: ["device-accounts"],
    queryFn: () => deviceAccounts(),
    enabled: isOpen,
  });

  async function switchTo(userId: string, withPin?: string) {
    if (waiting()) {
      toast.show({ message: m.switch_wait() });
      return;
    }
    setBusy(true);
    let r: Awaited<ReturnType<typeof switchAccount>> | undefined;
    // The switch is the server step: this device forgets the previous person only if it worked.
    let ended = false;
    try {
      ended = await endSessionLocally(async () => {
        r = await switchAccount(userId, withPin);
        return r.ok;
      }, client);
    } finally {
      setBusy(false);
    }
    if (!ended && r && !r.ok) {
      if (r.error.code === "pin_required") {
        setAsking(userId);
        setPin("");
        setPinError(undefined);
      } else if (r.error.code === "pin_wrong") {
        setPinError(m.switch_pin_wrong());
      } else if (r.error.code === "pin_locked") {
        setPinError(m.switch_pin_locked());
      } else {
        toast.show({ message: m.link_error() });
      }
      return;
    }
    if (!ended) {
      toast.show({ message: m.link_error() });
      return;
    }
    replaceLocation("/");
  }

  async function signOutOf(userId: string) {
    setBusy(true);
    await signOutDeviceAccount(userId);
    await q.refetch();
    setBusy(false);
  }

  const askingFor = q.data?.find((a) => a.user.id === asking);

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.switch_title()}>
      {askingFor ? (
        <Form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void switchTo(askingFor.user.id, pin);
          }}
        >
          <div className="flex items-center gap-3">
            <Avatar name={askingFor.user.name} src={askingFor.user.image} />
            <span className="t-label">{askingFor.user.name}</span>
          </div>
          <TextField
            label={m.switch_pin_label()}
            value={pin}
            onChange={(v) => {
              // A new try: the last error goes, so the form can be sent again.
              setPinError(undefined);
              setPin(v.replace(/\D/g, "").slice(0, 8));
            }}
            inputMode="numeric"
            type="password"
            autoComplete="off"
            autoFocus
            error={pinError}
          />
          <div className="flex gap-2">
            <Button type="submit" isDisabled={busy || pin.length < 4}>
              {m.switch_pin_go()}
            </Button>
            <Button variant="quiet" onPress={() => setAsking(null)}>
              {m.cancel()}
            </Button>
          </div>
        </Form>
      ) : (
        <>
          <p className="t-secondary -mt-2 text-ink-muted">{m.switch_body()}</p>
          <ul className="flex flex-col divide-y divide-hairline">
            {(q.data ?? []).map((a) => {
              const active = a.user.id === me;
              return (
                <li key={a.user.id} className="flex items-center gap-3 py-2">
                  <button
                    type="button"
                    disabled={active || busy}
                    onClick={() => void switchTo(a.user.id)}
                    aria-current={active}
                    className="flex min-h-12 min-w-0 flex-1 items-center gap-3 rounded-xl px-2 text-left outline-hidden hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent disabled:hover:bg-transparent"
                  >
                    <Avatar name={a.user.name} src={a.user.image} />
                    <span className="flex min-w-0 flex-1 flex-col">
                      <span className="t-label truncate">{a.user.name}</span>
                      {a.user.username && (
                        <span className="t-meta truncate text-ink-muted">@{a.user.username}</span>
                      )}
                    </span>
                    {active ? (
                      <span className="flex items-center gap-1 t-meta text-accent">
                        <Check size={16} aria-hidden="true" />
                        {m.switch_active()}
                      </span>
                    ) : (
                      a.hasPin && (
                        <Lock
                          size={16}
                          aria-label={m.switch_has_pin()}
                          className="text-ink-muted"
                        />
                      )
                    )}
                  </button>
                  {!active && (
                    <Button
                      variant="quiet"
                      isDisabled={busy}
                      aria-label={m.switch_sign_out_label({ name: a.user.name })}
                      onPress={() => void signOutOf(a.user.id)}
                    >
                      {m.switch_sign_out()}
                    </Button>
                  )}
                </li>
              );
            })}
          </ul>
          <div>
            <Button
              variant="secondary"
              onPress={() => {
                if (waiting()) {
                  toast.show({ message: m.switch_wait() });
                  return;
                }
                onOpenChange(false);
                void navigate({ to: "/sign-in", search: { add: true } });
              }}
            >
              <UserPlus size={18} aria-hidden="true" />
              {m.switch_add()}
            </Button>
          </div>
        </>
      )}
    </Sheet>
  );
}
