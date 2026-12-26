// The first-run setup wizard.
import { signInWithUsername } from "@dimfall/api-client";
import { PRODUCT_NAME } from "@dimfall/core";
import { Check } from "lucide-react";
import { AnimatePresence, MotionConfig, motion, useReducedMotion } from "motion/react";
import { forwardRef, type ReactNode, useEffect, useRef, useState } from "react";
import { Form } from "react-aria-components";
import { api, problemCode } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { origin } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Wordmark } from "../../ui/Logo.tsx";
import { duration, ease } from "../../ui/motion-tokens.ts";
import { TextField } from "../../ui/TextField.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { messageFor, text } from "./messages.ts";
import {
  type Draft,
  type Errors,
  emptyDraft,
  parseProxies,
  type Step,
  steps,
  validate,
} from "./state.ts";

const Heading = forwardRef<HTMLHeadingElement, { children: ReactNode }>(({ children }, ref) => (
  <h1 ref={ref} tabIndex={-1} className="t-large-title outline-hidden">
    {children}
  </h1>
));
Heading.displayName = "Heading";

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-lg bg-surface-card p-4">
      <h2 className="t-label">{title}</h2>
      <p className="t-secondary mt-1 text-ink-muted">{children}</p>
    </div>
  );
}

function Row({ label, value, change }: { label: string; value: string; change: () => void }) {
  return (
    <div className="flex items-center justify-between gap-4 py-3">
      <div className="min-w-0">
        <dt className="t-meta text-ink-muted">{label}</dt>
        <dd className="t-body truncate">{value}</dd>
      </div>
      <Button
        variant="quiet"
        type="button"
        onPress={change}
        aria-label={m.setup_change_field({ label })}
      >
        {m.setup_change()}
      </Button>
    </div>
  );
}

/**
 * The setup wizard. Self-hosted: it makes the admin, asks for the address and
 * offers the update check, off unless the admin switches it on (ADR 0011). Public instance: it makes the
 * operator account only; the address comes from the server's configuration (ADR 0009). Steps for
 * the metadata key: optional, tried and saved once the admin is signed in (Manage has it too).
 */
export function Wizard({
  onDone,
  mode = "selfhosted",
}: {
  onDone: () => void;
  mode?: "public" | "selfhosted";
}) {
  const publicInstance = mode === "public";
  const shown = publicInstance ? steps.filter((s) => s.id !== "address") : steps;
  const [step, setStep] = useState<Step>("code");
  const [reached, setReached] = useState(0);
  const [draft, setDraft] = useState<Draft>(() => ({ ...emptyDraft, publicUrl: origin() }));
  const [updates, setUpdates] = useState(false);
  const [errors, setErrors] = useState<Errors>({});
  const [formError, setFormError] = useState<string>();
  const [busy, setBusy] = useState(false);
  // The account exists and only the TMDB key was refused: the next press just goes on.
  const [keyRefused, setKeyRefused] = useState(false);
  const heading = useRef<HTMLHeadingElement>(null);
  const still = useReducedMotion() ?? false;
  const index = shown.findIndex((s) => s.id === step);

  // biome-ignore lint/correctness/useExhaustiveDependencies: focus the heading when the step changes
  useEffect(() => {
    heading.current?.focus();
  }, [step]);

  const set = (k: keyof Draft) => (v: string) => {
    setDraft((d) => ({ ...d, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
    setFormError(undefined);
  };
  const field = (k: keyof Draft, label: string, extra: Record<string, unknown> = {}) => (
    <TextField label={label} value={draft[k]} onChange={set(k)} error={errors[k]} {...extra} />
  );

  const go = (to: Step) => {
    setStep(to);
    setReached((r) =>
      Math.max(
        r,
        shown.findIndex((s) => s.id === to),
      ),
    );
  };

  async function checkCode() {
    setBusy(true);
    try {
      const { error, response } = await api.POST("/setup/code", {
        body: { code: draft.code.trim() },
      });
      if (response.ok) return go("account");
      setFormError(messageFor(problemCode(error)));
    } catch {
      setFormError(text.network);
    } finally {
      setBusy(false);
    }
  }

  async function finish() {
    if (keyRefused) return onDone();
    setBusy(true);
    setFormError(undefined);
    try {
      const email = draft.email.trim();
      const created = await api.POST("/setup", {
        body: {
          code: draft.code.trim(),
          name: draft.name.trim(),
          username: draft.username.trim(),
          password: draft.password,
          ...(email ? { email } : {}),
        },
      });
      if (!created.response.ok) return setFormError(messageFor(problemCode(created.error)));
      const signedIn = await signInWithUsername(draft.username.trim(), draft.password);
      if (!signedIn.ok) {
        return setFormError(m.setup_account_exists_sign_in_failed());
      }
      const url = publicInstance ? "" : draft.publicUrl.trim();
      const proxies = publicInstance ? [] : parseProxies(draft.proxies);
      // Not critical: the admin is signed in, and Manage has the same settings. A failure here must
      // not send them back to a wizard whose account already exists.
      try {
        if (url || proxies.length) {
          await api.PATCH("/instance/settings", {
            body: {
              ...(url ? { publicUrl: url } : {}),
              ...(proxies.length ? { trustedProxies: proxies } : {}),
            },
          });
        }
        if (!publicInstance && updates) {
          await api.PATCH("/instance/updates", { body: { enabled: true } });
        }
      } catch {
        // Set again in Settings.
      }
      // A key TMDB refuses is not kept; say so once, then the next press goes on to the app.
      const key = draft.tmdbKey.trim();
      if (key) {
        const saved = await api.PUT("/instance/tmdb", { body: { key } }).catch(() => undefined);
        if (!saved?.response.ok) {
          setKeyRefused(true);
          return setFormError(m.setup_tmdb_refused());
        }
      }
      onDone();
    } catch {
      setFormError(text.network);
    } finally {
      setBusy(false);
    }
  }

  function submit() {
    const found = validate(step, draft, text);
    setErrors(found);
    if (Object.keys(found).length) return;
    if (step === "code") return void checkCode();
    if (step === "account") return go(publicInstance ? "metadata" : "address");
    if (step === "address") return go("metadata");
    if (step === "metadata") return go("review");
    void finish();
  }

  const back = index > 0 ? shown[index - 1]?.id : undefined;
  const nextLabel =
    step === "review" && !keyRefused ? m.setup_create_and_sign_in() : m.setup_continue();

  return (
    <MotionConfig reducedMotion="user">
      <div className="flex min-h-dvh flex-col bg-ground text-ink">
        <header className="flex items-center gap-3 px-5 pt-6 lg:px-10">
          <Wordmark className="t-section-title" />
        </header>
        <main className="mx-auto w-full max-w-[960px] flex-1 px-5 pb-24 pt-8 lg:px-10 lg:pt-12">
          <div className="flex flex-col gap-8 lg:flex-row lg:gap-16">
            <nav aria-label={m.setup_steps_nav()} className="lg:w-60 lg:flex-none">
              <p className="t-secondary text-ink-muted lg:hidden">
                {m.setup_step_of({ current: index + 1, total: shown.length })}
              </p>
              <div className="mt-2 h-1 overflow-hidden rounded-full bg-track lg:hidden">
                <div
                  className="h-full w-full origin-left rounded-full bg-accent transition-transform duration-[var(--duration-base)] ease-[var(--ease-standard)]"
                  style={{ transform: `scaleX(${(index + 1) / shown.length})` }}
                />
              </div>
              <ol className="hidden flex-col gap-1 lg:flex">
                {shown.map((s, i) => {
                  const done = i < index || (i < reached && i !== index);
                  const current = i === index;
                  const reachable = i <= reached && !busy && !current && step !== "code";
                  const badge = current
                    ? "bg-accent text-on-accent"
                    : done
                      ? "bg-raised text-ink"
                      : "bg-raised text-ink-muted";
                  const inner = (
                    <>
                      <span
                        aria-hidden="true"
                        className={`flex size-7 flex-none items-center justify-center rounded-full t-meta font-bold ${badge}`}
                      >
                        {done ? <Check size={16} strokeWidth={2.5} /> : i + 1}
                      </span>
                      {s.label}
                      {done && <span className="sr-only">{m.setup_done_sr()}</span>}
                    </>
                  );
                  const cls = `flex min-h-[var(--size-tap)] w-full items-center gap-3 rounded-lg px-2 t-secondary ${
                    current ? "font-bold text-ink" : "text-ink-muted"
                  }`;
                  return (
                    <li key={s.id} aria-current={current ? "step" : undefined}>
                      {reachable ? (
                        <button
                          type="button"
                          className={`${cls} hover:bg-hover`}
                          onClick={() => setStep(s.id)}
                        >
                          {inner}
                        </button>
                      ) : (
                        <span className={cls}>{inner}</span>
                      )}
                    </li>
                  );
                })}
              </ol>
            </nav>

            <section aria-label={shown[index]?.label} className="min-w-0 max-w-[520px] flex-1">
              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={step}
                  // Reduced motion: no fade at all (Motion keeps opacity animations by default),
                  // the next step is simply there.
                  initial={still ? false : { opacity: 0, x: 24 }}
                  animate={{
                    opacity: 1,
                    x: 0,
                    transition: still
                      ? { duration: 0 }
                      : { duration: duration.base, ease: ease.enter },
                  }}
                  exit={
                    still
                      ? { opacity: 0, transition: { duration: 0 } }
                      : {
                          opacity: 0,
                          x: -12,
                          transition: { duration: duration.fast, ease: ease.exit },
                        }
                  }
                >
                  <Form
                    validationBehavior="aria"
                    className="flex flex-col gap-6"
                    onSubmit={(e) => {
                      e.preventDefault();
                      submit();
                    }}
                  >
                    {step === "code" && (
                      <>
                        <Heading ref={heading}>
                          {m.setup_welcome({ product: PRODUCT_NAME })}
                        </Heading>
                        <p className="t-body max-w-[44ch] text-ink-muted">
                          {publicInstance
                            ? m.setup_welcome_intro_public()
                            : m.setup_welcome_intro({ product: PRODUCT_NAME })}
                        </p>
                        {field("code", m.setup_code_label(), {
                          autoFocus: true,
                          autoComplete: "off",
                          hint: m.setup_code_hint(),
                        })}
                        <Card title={m.setup_privacy_title()}>{m.setup_privacy_body()}</Card>
                      </>
                    )}
                    {step === "account" && (
                      <>
                        <Heading ref={heading}>
                          {publicInstance ? m.setup_operator_title() : m.setup_account_title()}
                        </Heading>
                        <p className="t-body text-ink-muted">
                          {publicInstance ? m.setup_operator_intro() : m.setup_account_intro()}
                        </p>
                        {field("name", m.setup_name_label(), { autoComplete: "name" })}
                        {field("username", m.setup_username_label(), {
                          autoComplete: "username",
                          hint: m.setup_username_hint(),
                        })}
                        {field("email", m.setup_email_label(), {
                          type: "email",
                          autoComplete: "email",
                          hint: m.setup_email_hint(),
                        })}
                        {field("password", m.setup_password_label(), {
                          type: "password",
                          autoComplete: "new-password",
                          hint: m.setup_password_hint(),
                        })}
                        <p className="t-meta text-ink-muted">
                          {m.setup_forgot_before()}
                          <code>reset-admin</code>
                          {m.setup_forgot_after()}
                        </p>
                      </>
                    )}
                    {step === "address" && (
                      <>
                        <Heading ref={heading}>
                          {m.setup_address_title({ product: PRODUCT_NAME })}
                        </Heading>
                        <p className="t-body text-ink-muted">{m.setup_address_intro()}</p>
                        {field("publicUrl", m.setup_public_address_label(), {
                          type: "url",
                          autoComplete: "url",
                        })}
                        <Card title={m.setup_https_title()}>{m.setup_https_body()}</Card>
                        {field("proxies", m.setup_proxies_label(), {
                          hint: m.setup_proxies_hint(),
                        })}
                        <div className="flex items-center gap-4">
                          <div className="flex min-w-0 flex-1 flex-col gap-1">
                            <span className="t-label">{m.updates_toggle()}</span>
                            <span className="t-meta text-ink-muted">{m.updates_toggle_hint()}</span>
                          </div>
                          <Toggle
                            label={m.updates_toggle()}
                            isSelected={updates}
                            onChange={setUpdates}
                          />
                        </div>
                      </>
                    )}
                    {step === "metadata" && (
                      <>
                        <Heading ref={heading}>{m.setup_tmdb_title()}</Heading>
                        <p className="t-body text-ink-muted">
                          {m.setup_tmdb_intro({ product: PRODUCT_NAME })}
                        </p>
                        {field("tmdbKey", m.admin_tmdb_label(), {
                          hint: m.admin_tmdb_hint(),
                          autoComplete: "off",
                          spellCheck: false,
                        })}
                        <a
                          href="https://www.themoviedb.org/settings/api"
                          target="_blank"
                          rel="noreferrer"
                          className="t-label text-accent hover:underline"
                        >
                          {m.setup_tmdb_link()}
                        </a>
                        <p className="t-meta text-ink-muted">{m.setup_tmdb_later()}</p>
                      </>
                    )}
                    {step === "review" && (
                      <>
                        <Heading ref={heading}>
                          {m.setup_ready_title({ product: PRODUCT_NAME })}
                        </Heading>
                        <p className="t-body text-ink-muted">
                          {m.setup_ready_intro({ username: draft.username.trim() })}
                        </p>
                        <dl className="flex flex-col divide-y divide-hairline">
                          <Row
                            label={m.setup_name_label()}
                            value={draft.name}
                            change={() => setStep("account")}
                          />
                          <Row
                            label={m.setup_username_label()}
                            value={draft.username}
                            change={() => setStep("account")}
                          />
                          <Row
                            label={m.setup_review_email()}
                            value={draft.email || m.setup_none()}
                            change={() => setStep("account")}
                          />
                          <Row
                            label={m.admin_tmdb_label()}
                            value={
                              draft.tmdbKey.trim() ? m.setup_tmdb_entered() : m.setup_not_set()
                            }
                            change={() => setStep("metadata")}
                          />
                          {!publicInstance && (
                            <>
                              <Row
                                label={m.setup_review_public_address()}
                                value={draft.publicUrl || m.setup_not_set()}
                                change={() => setStep("address")}
                              />
                              <Row
                                label={m.setup_review_proxies()}
                                value={parseProxies(draft.proxies).join(", ") || m.setup_none()}
                                change={() => setStep("address")}
                              />
                              <Row
                                label={m.setup_review_updates()}
                                value={updates ? m.setup_on() : m.setup_off()}
                                change={() => setStep("address")}
                              />
                            </>
                          )}
                        </dl>
                      </>
                    )}

                    {formError && (
                      <p role="alert" className="t-secondary text-danger">
                        {formError}
                      </p>
                    )}
                    <div className="flex flex-wrap gap-3">
                      {back && (
                        <Button
                          variant="secondary"
                          type="button"
                          onPress={() => setStep(back)}
                          isDisabled={busy}
                        >
                          {m.setup_back()}
                        </Button>
                      )}
                      <Button type="submit" isDisabled={busy}>
                        {busy ? m.busy() : nextLabel}
                      </Button>
                    </div>
                  </Form>
                </motion.div>
              </AnimatePresence>
            </section>
          </div>
        </main>
      </div>
    </MotionConfig>
  );
}
