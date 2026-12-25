// The account page: signing in, this device, and my data.
import { changePassword, setSwitchPin, signOut } from "@dimfall/api-client";
import { DELETION_GRACE_DAYS, PRODUCT_NAME } from "@dimfall/core";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { ApiProblem, api, problemCode, unwrap } from "../../app/api.ts";
import { useInstanceMode } from "../../app/instance.ts";
import { endSessionLocally, signOutAndForget } from "../../app/session.ts";
import { m } from "../../i18n.ts";
import { downloadFile } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { ActionRow, FormActions, FormRow, Group, useFormRow } from "../settings/blocks.tsx";
import { useDirty, useGuard } from "../settings/unsaved.tsx";
import { AccountSwitcher, useWritesWaiting } from "../shell/AccountSwitcher.tsx";
import { keys } from "../tracking/keys.ts";
import { usePreferences, useSession } from "../tracking/queries.ts";
import { PasskeySettings } from "./PasskeySettings.tsx";
import { SignInMethods } from "./SignInMethods.tsx";

const MIN_PASSWORD = 10;

/** Change password: the other devices are signed out, this one stays. */
function PasswordForm() {
  const toast = useToast();
  const { close } = useFormRow();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "wrong" | "failed">("idle");
  useDirty(current !== "" || next !== "");

  async function submit() {
    setState("busy");
    try {
      const res = await changePassword(current, next);
      if (res.ok) {
        toast.show({ message: m.account_password_changed() });
        close();
      } else {
        setState(res.error.code === "INVALID_PASSWORD" ? "wrong" : "failed");
      }
    } catch {
      setState("failed");
    }
  }

  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
    >
      <TextField
        label={m.account_current_password()}
        type="password"
        value={current}
        onChange={setCurrent}
        autoComplete="current-password"
        isRequired
        error={state === "wrong" ? m.account_password_wrong() : undefined}
      />
      <TextField
        label={m.account_new_password()}
        type="password"
        value={next}
        onChange={setNext}
        autoComplete="new-password"
        minLength={MIN_PASSWORD}
        hint={m.account_password_hint({ min: MIN_PASSWORD })}
        isRequired
      />
      {state === "failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      <FormActions
        label={m.account_change_password()}
        isBusy={state === "busy"}
        isDisabled={!current || !next}
      />
    </Form>
  );
}

/** A PIN for switching to me on a shared device: set, change or remove it. */
function PinForm({ has }: { has: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const { close } = useFormRow();
  const [pin, setPin] = useState("");
  // Changing or removing an existing PIN asks for the current PIN or the password.
  const [proof, setProof] = useState("");
  const [error, setError] = useState<{ wrong: boolean } | null>(null);
  /** What is not about either field: no connection, or the server could not save it. */
  const [problem, setProblem] = useState<string>();
  const [busy, setBusy] = useState(false);
  useDirty(pin !== "" || proof !== "");

  async function save(value: string | null) {
    setBusy(true);
    setProblem(undefined);
    // A PIN is 4 to 8 digits and a password is at least 10 characters, so they cannot be mixed up.
    const asPin = /^\d{4,8}$/.test(proof);
    const r = await setSwitchPin(
      value,
      has ? (asPin ? { currentPin: proof } : { password: proof }) : {},
    )
      .catch(() => null)
      .finally(() => setBusy(false));
    if (!r) return setProblem(m.error_network());
    if (!r.ok) {
      if (r.status === 429) setProblem(m.sign_in_too_many());
      else if (r.status === 403) setError({ wrong: true });
      else if (r.status === 400 || r.status === 422) setError({ wrong: false });
      else setProblem(m.link_error());
      return;
    }
    await client.invalidateQueries({ queryKey: keys.preferences });
    toast.show({ message: value ? m.switch_pin_saved() : m.switch_pin_removed() });
    close();
  }

  return (
    <Form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void save(pin);
      }}
    >
      <TextField
        label={m.switch_pin_setting()}
        hint={has ? m.switch_pin_on_hint() : m.switch_pin_hint()}
        value={pin}
        onChange={(v) => {
          setError(null);
          setPin(v.replace(/\D/g, "").slice(0, 8));
        }}
        inputMode="numeric"
        type="password"
        autoComplete="new-password"
        error={error && !error.wrong ? m.switch_pin_invalid() : undefined}
      />
      {has && (
        <TextField
          label={m.switch_pin_proof()}
          value={proof}
          onChange={(v) => {
            setError(null);
            setProof(v);
          }}
          type="password"
          autoComplete="current-password"
          error={error?.wrong ? m.switch_pin_proof_wrong() : undefined}
        />
      )}
      {problem && (
        <p role="alert" className="t-secondary text-danger">
          {problem}
        </p>
      )}
      <FormActions
        label={has ? m.switch_pin_change() : m.switch_pin_set()}
        isBusy={busy}
        isDisabled={pin.length < 4 || (has && proof === "")}
      >
        {has && (
          <Button variant="quiet" isDisabled={busy || proof === ""} onPress={() => void save(null)}>
            {m.switch_pin_remove()}
          </Button>
        )}
      </FormActions>
    </Form>
  );
}

function Passkeys() {
  const { close } = useFormRow();
  return (
    <>
      <PasskeySettings />
      <div>
        <Button variant="quiet" className="-ml-6" onPress={close}>
          {m.settings_close()}
        </Button>
      </div>
    </>
  );
}

/** The whole account as one JSON file, built on the server and saved by the browser. */
function ExportRow() {
  const toast = useToast();
  const [busy, setBusy] = useState(false);

  async function run() {
    setBusy(true);
    try {
      const res = await api.GET("/account/export", { parseAs: "blob" });
      unwrap(res);
      downloadFile(`${PRODUCT_NAME.toLowerCase()}-export.json`, res.data as Blob);
      toast.show({ message: m.account_export_done() });
    } catch {
      toast.show({ message: m.link_error() });
    } finally {
      setBusy(false);
    }
  }

  return (
    <ActionRow
      title={m.account_export()}
      hint={m.account_export_intro()}
      action={m.settings_download()}
      isDisabled={busy}
      onPress={() => void run()}
    />
  );
}

/** Delete the account: a public instance gives 14 days to change your mind, self-hosted is final. */
function DeleteRow({ publicInstance }: { publicInstance: boolean }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const waiting = useWritesWaiting();
  const guard = useGuard();
  const [open, setOpen] = useState(false);
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);

  async function confirm() {
    setBusy(true);
    setError(undefined);
    try {
      unwrap(await api.POST("/account/delete", { body: { password } }));
      // Nothing more may reach this device: the server dropped the subscription, the browser too.
      await endSessionLocally(async () => {
        await signOut().catch(() => undefined);
        return true;
      }, client);
      await navigate({ to: "/sign-in" });
    } catch (e) {
      const code = problemCode(e);
      setError(
        code === "wrong_password"
          ? m.account_password_wrong()
          : code === "too_many_attempts"
            ? m.sign_in_too_many()
            : code === "last_admin"
              ? m.account_delete_last_admin()
              : e instanceof ApiProblem
                ? m.link_error()
                : m.error_network(),
      );
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <ActionRow
        title={m.account_delete()}
        hint={
          publicInstance
            ? m.account_delete_intro_public({ days: DELETION_GRACE_DAYS })
            : m.account_delete_intro_selfhosted()
        }
        action={m.settings_delete()}
        danger
        onPress={() =>
          guard(() => {
            // Marks still waiting would be lost with the account's sign-out.
            if (waiting()) toast.show({ message: m.signout_wait() });
            else setOpen(true);
          })
        }
      />
      <Sheet isOpen={open} onOpenChange={setOpen} title={m.account_delete_title()}>
        <p className="t-body text-ink-muted">
          {publicInstance
            ? m.account_delete_confirm_public({ days: DELETION_GRACE_DAYS })
            : m.account_delete_confirm_selfhosted()}
        </p>
        <Form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void confirm();
          }}
        >
          <TextField
            label={m.sign_in_password()}
            type="password"
            value={password}
            onChange={setPassword}
            autoComplete="current-password"
            isRequired
            error={error}
          />
          <div className="flex flex-wrap gap-3">
            <Button type="submit" variant="danger" isDisabled={busy}>
              {m.account_delete_confirm_button()}
            </Button>
            <Button variant="quiet" onPress={() => setOpen(false)}>
              {m.cancel()}
            </Button>
          </div>
        </Form>
      </Sheet>
    </>
  );
}

/** Switching to someone else on this device, and signing out. */
function ThisDevice() {
  const client = useQueryClient();
  const navigate = useNavigate();
  const toast = useToast();
  const waiting = useWritesWaiting();
  const guard = useGuard();
  const [switching, setSwitching] = useState(false);

  async function leave() {
    if (waiting()) {
      toast.show({ message: m.signout_wait() });
      return;
    }
    // Someone else may use this device next. Only when the server really ended the session is
    // everything kept here dropped; otherwise the cookie is still valid and the cache stays.
    if (!(await signOutAndForget(client))) {
      toast.show({ message: m.link_error() });
      return;
    }
    await navigate({ to: "/sign-in" });
  }

  return (
    <Group title={m.settings_this_device()}>
      <ActionRow
        title={m.switch_title()}
        hint={m.settings_switch_hint()}
        onPress={() => guard(() => setSwitching(true))}
      />
      <ActionRow title={m.profile_sign_out()} onPress={() => guard(() => void leave())} />
      <AccountSwitcher isOpen={switching} onOpenChange={setSwitching} />
    </Group>
  );
}

export function AccountSettings() {
  const publicInstance = useInstanceMode().data === "public";
  const session = useSession();
  const hasPin = usePreferences().data?.hasSwitchPin ?? false;
  const name = session.data?.user.name;
  return (
    <div className="flex flex-col gap-5">
      {name && <p className="t-body text-ink-muted">{m.profile_signed_in_as({ name })}</p>}
      <Group title={m.settings_signing_in()}>
        <FormRow
          id="password"
          title={m.account_password_title()}
          hint={m.settings_password_hint()}
          action={m.settings_change()}
        >
          <PasswordForm />
        </FormRow>
        <FormRow
          id="passkeys"
          title={m.passkey_title()}
          hint={m.settings_passkeys_hint()}
          action={m.settings_manage_action()}
        >
          <Passkeys />
        </FormRow>
        <FormRow
          id="pin"
          title={m.switch_pin_setting()}
          hint={hasPin ? m.settings_state_on() : m.settings_pin_off()}
          action={hasPin ? m.settings_change() : m.settings_set()}
        >
          <PinForm has={hasPin} />
        </FormRow>
      </Group>
      <SignInMethods />
      <ThisDevice />
      <Group title={m.settings_your_data()}>
        <ExportRow />
        <DeleteRow publicInstance={publicInstance} />
      </Group>
    </div>
  );
}
