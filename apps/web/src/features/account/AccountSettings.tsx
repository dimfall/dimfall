// Profile account section: change password, export my data, delete the account.
import { changePassword, signOut } from "@dimfall/api-client";
import { DELETION_GRACE_DAYS, PRODUCT_NAME } from "@dimfall/core";
import { useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { Form } from "react-aria-components";
import { ApiProblem, api, problemCode, unwrap } from "../../app/api.ts";
import { useInstanceMode } from "../../app/instance.ts";
import { endSessionLocally } from "../../app/session.ts";
import { m } from "../../i18n.ts";
import { downloadFile } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useWritesWaiting } from "../shell/AccountSwitcher.tsx";
import { PasskeySettings } from "./PasskeySettings.tsx";
import { SignInMethods } from "./SignInMethods.tsx";

const MIN_PASSWORD = 10;

/** Change password: the other devices are signed out, this one stays. */
function PasswordForm() {
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [state, setState] = useState<"idle" | "busy" | "done" | "wrong" | "failed">("idle");

  async function submit() {
    setState("busy");
    try {
      const res = await changePassword(current, next);
      if (res.ok) {
        setCurrent("");
        setNext("");
        setState("done");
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
      {state === "done" && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.account_password_changed()}
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
      <div>
        <Button type="submit" variant="secondary" isDisabled={state === "busy"}>
          {m.account_change_password()}
        </Button>
      </div>
    </Form>
  );
}

/** The whole account as one JSON file, built on the server and saved by the browser. */
function ExportButton() {
  const [state, setState] = useState<"idle" | "busy" | "done" | "failed">("idle");

  async function run() {
    setState("busy");
    try {
      const res = await api.GET("/account/export", { parseAs: "blob" });
      unwrap(res);
      downloadFile(`${PRODUCT_NAME.toLowerCase()}-export.json`, res.data as Blob);
      setState("done");
    } catch {
      setState("failed");
    }
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">{m.account_export_intro()}</p>
      <div>
        <Button variant="secondary" onPress={() => void run()} isDisabled={state === "busy"}>
          {m.account_export()}
        </Button>
      </div>
      {state === "done" && (
        <p role="status" className="t-secondary text-ink-muted">
          {m.account_export_done()}
        </p>
      )}
      {state === "failed" && (
        <p role="alert" className="t-secondary text-danger">
          {m.link_error()}
        </p>
      )}
    </div>
  );
}

/** Delete the account: a public instance gives 14 days to change your mind, self-hosted is final. */
function DeleteAccount({ publicInstance }: { publicInstance: boolean }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const waiting = useWritesWaiting();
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
    <div className="flex flex-col gap-3">
      <p className="t-body text-ink-muted">
        {publicInstance
          ? m.account_delete_intro_public({ days: DELETION_GRACE_DAYS })
          : m.account_delete_intro_selfhosted()}
      </p>
      <div>
        <Button
          variant="secondary"
          onPress={() => {
            // Marks still waiting would be lost with the account's sign-out.
            if (waiting()) toast.show({ message: m.signout_wait() });
            else setOpen(true);
          }}
        >
          {m.account_delete()}
        </Button>
      </div>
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
    </div>
  );
}

/** Profile → account: password, a copy of my data, and leaving. */
export function AccountSettings() {
  const mode = useInstanceMode();
  const publicInstance = mode.data === "public";
  return (
    <>
      <section aria-label={m.account_password_title()} className="flex flex-col gap-3">
        <h3 className="t-row-title">{m.account_password_title()}</h3>
        <PasswordForm />
      </section>
      <section aria-label={m.passkey_title()} className="flex flex-col gap-3">
        <h3 className="t-row-title">{m.passkey_title()}</h3>
        <PasskeySettings />
      </section>
      <SignInMethods />
      <section aria-label={m.account_export_title()} className="flex flex-col gap-3">
        <h3 className="t-row-title">{m.account_export_title()}</h3>
        <ExportButton />
      </section>
      <section aria-label={m.account_delete_title()} className="flex flex-col gap-3">
        <h3 className="t-row-title">{m.account_delete_title()}</h3>
        <DeleteAccount publicInstance={publicInstance} />
      </section>
    </>
  );
}
