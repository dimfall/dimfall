// The Settings screen.
import { setSwitchPin, signOut } from "@dimfall/api-client";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useMemo, useState } from "react";
import { Form, Switch } from "react-aria-components";
import { api, unwrap } from "../../app/api.ts";
import { useInstanceMode } from "../../app/instance.ts";
import { forgetCache } from "../../app/query.ts";
import { m } from "../../i18n.ts";
import {
  deviceTimeZone,
  motionPreference,
  reactionPromptOn,
  regionName,
  setMotionPreference,
  setReactionPrompt,
  timeZones,
} from "../../platform/index.ts";
import { unsubscribePush } from "../../platform/push.ts";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { TextField } from "../../ui/TextField.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { Toggle } from "../../ui/Toggle.tsx";
import { SupportAndAbout } from "../about/SupportAndAbout.tsx";
import { AccountSettings } from "../account/AccountSettings.tsx";
import { useOpenReports } from "../admin/openReports.ts";
import { CalendarLink } from "../calendar/CalendarLink.tsx";
import { useFriends } from "../friends/queries.ts";
import { NotificationChannels } from "../notifications/Channels.tsx";
import { NotificationSettings } from "../notifications/NotificationSettings.tsx";
import { MyRequests } from "../requests/MyRequests.tsx";
import { useMyRequests } from "../requests/queries.ts";
import { MyPlex } from "../settings/MyPlex.tsx";
import { keys } from "../tracking/keys.ts";
import { usePreferences, useSession, useSetPreferences } from "../tracking/queries.ts";
import { AccountSwitcher, useWritesWaiting } from "./AccountSwitcher.tsx";
import { COUNTRIES } from "./countries.ts";
import { InstallCard } from "./InstallCard.tsx";
import { MyServices } from "./MyServices.tsx";
import { SectionCard, SectionMenu, scrollToSection, useActiveSection } from "./sections.tsx";

const field =
  "min-h-12 w-full rounded-lg bg-raised px-4 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

function Row({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <div className="flex flex-col gap-2 py-4">
      <div className="flex items-center justify-between gap-4">
        <span className="t-label">{label}</span>
        {children}
      </div>
      {hint && <p className="t-meta text-ink-muted">{hint}</p>}
    </div>
  );
}

const linkButton =
  "inline-flex min-h-[var(--size-tap)] items-center rounded-full border border-hairline bg-raised px-5 t-label text-ink outline-hidden transition-colors duration-[var(--duration-fast)] hover:border-ink-muted hover:bg-hover focus-visible:outline-2 focus-visible:outline-accent";

/** A PIN for switching to me on a shared device: set, change or remove it. */
function SwitchPin({ has }: { has: boolean }) {
  const client = useQueryClient();
  const toast = useToast();
  const [pin, setPin] = useState("");
  // Changing or removing an existing PIN asks for the current PIN or the password.
  const [proof, setProof] = useState("");
  const save = async (value: string | null) => {
    // A PIN is 4 to 8 digits and a password is at least 10 characters, so they cannot be mixed up.
    const asPin = /^\d{4,8}$/.test(proof);
    const r = await setSwitchPin(
      value,
      has ? (asPin ? { currentPin: proof } : { password: proof }) : {},
    );
    if (!r.ok) {
      const wrong = r.status === 403 || r.status === 429;
      toast.show({ message: wrong ? m.switch_pin_proof_wrong() : m.switch_pin_invalid() });
      return;
    }
    setPin("");
    setProof("");
    await client.invalidateQueries({ queryKey: keys.preferences });
    toast.show({ message: value ? m.switch_pin_saved() : m.switch_pin_removed() });
  };
  return (
    <Form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        void save(pin);
      }}
    >
      <TextField
        label={m.switch_pin_setting()}
        hint={has ? m.switch_pin_on_hint() : m.switch_pin_hint()}
        value={pin}
        onChange={(v) => setPin(v.replace(/\D/g, "").slice(0, 8))}
        inputMode="numeric"
        type="password"
        autoComplete="new-password"
      />
      {has && (
        <TextField
          label={m.switch_pin_proof()}
          value={proof}
          onChange={setProof}
          type="password"
          autoComplete="current-password"
        />
      )}
      <div className="flex flex-wrap gap-2">
        <Button
          type="submit"
          variant="secondary"
          isDisabled={pin.length < 4 || (has && proof === "")}
        >
          {has ? m.switch_pin_change() : m.switch_pin_set()}
        </Button>
        {has && (
          <Button variant="quiet" isDisabled={proof === ""} onPress={() => void save(null)}>
            {m.switch_pin_remove()}
          </Button>
        )}
      </div>
    </Form>
  );
}

/** The people whose public comments I do not see, with a way back (ADR 0022). */
export function BlockedPeople() {
  const client = useQueryClient();
  const q = useQuery({
    queryKey: ["comment-blocks"],
    queryFn: async () => unwrap(await api.GET("/comment-blocks")),
  });
  const [failed, setFailed] = useState(false);
  const unblock = useMutation({
    mutationFn: async (userId: string) =>
      unwrap(await api.DELETE("/comment-blocks/{userId}", { params: { path: { userId } } })),
    onSuccess: () => setFailed(false),
    onError: () => setFailed(true),
    onSettled: () => {
      void client.invalidateQueries({ queryKey: ["comment-blocks"] });
      void client.invalidateQueries({ queryKey: ["comments"] });
    },
  });
  const items = q.data?.items ?? [];
  if (items.length === 0) return null;
  return (
    <div className="flex flex-col gap-2">
      <span className="t-label">{m.comments_blocked_title()}</span>
      <span className="t-meta text-ink-muted">{m.comments_blocked_hint()}</span>
      <ul className="flex flex-col">
        {items.map((b) => (
          <li
            key={b.userId}
            className="flex min-h-[var(--size-tap)] items-center justify-between gap-3"
          >
            <span className="t-body">@{b.username ?? "?"}</span>
            <Button
              variant="quiet"
              isDisabled={unblock.isPending}
              onPress={() => unblock.mutate(b.userId)}
            >
              {m.comments_unblock()}
            </Button>
          </li>
        ))}
      </ul>
      {failed && (
        <p role="alert" className="t-secondary text-danger">
          {m.comments_failed()}
        </p>
      )}
    </div>
  );
}

/** Friends: a link to the page, and (public instance) whether my e-mail address finds me. */
function FriendsSettings() {
  const friends = useFriends();
  const prefs = usePreferences();
  const set = useSetPreferences();
  const byEmail = friends.data?.canAddByEmail ?? false;
  return (
    <SectionCard id="friends" title={m.friends_title()}>
      {prefs.data && (
        <div className="flex items-center gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="t-label">{m.feed_share()}</span>
            <span className="t-meta text-ink-muted">{m.feed_share_hint()}</span>
          </div>
          <Toggle
            label={m.feed_share()}
            isSelected={prefs.data.shareActivity}
            onChange={(v) => set.mutate({ shareActivity: v })}
          />
        </div>
      )}
      {byEmail && prefs.data && (
        <div className="flex items-center gap-4">
          <div className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="t-label">{m.friends_findable()}</span>
            <span className="t-meta text-ink-muted">{m.friends_findable_hint()}</span>
          </div>
          <Toggle
            label={m.friends_findable()}
            isSelected={prefs.data.findableByEmail}
            onChange={(v) => set.mutate({ findableByEmail: v })}
          />
        </div>
      )}
      <BlockedPeople />
      <div>
        <Link to="/friends" className={linkButton}>
          {m.friends_open()}
        </Link>
      </div>
    </SectionCard>
  );
}

/**
 * Settings (separate from the profile, which is about what you watch): account, viewing and
 * region, notifications, the calendar link, import, requests (with Seerr), admin and About, with a menu that jumps to
 * each section.
 */
export function SettingsPage() {
  const prefs = usePreferences();
  const session = useSession();
  const [switching, setSwitching] = useState(false);
  const waiting = useWritesWaiting();
  const toast = useToast();
  const set = useSetPreferences();
  const navigate = useNavigate();
  const zones = useMemo(() => {
    const all = timeZones();
    const own = deviceTimeZone();
    return own && !all.includes(own) ? [own, ...all] : all;
  }, []);
  const p = prefs.data;
  const isAdmin = (session.data?.user.role ?? "").split(",").includes("admin");
  const reports = useOpenReports(isAdmin).data ?? 0;
  // Requests through Seerr: a section only when Seerr is connected (standalone first).
  const publicInstance = useInstanceMode().data === "public";
  const requests = useMyRequests().data?.connected === true;
  const active = useActiveSection(Boolean(p));
  // Reduced motion in the app itself, per device (like the device setting it adds to).
  const [reduce, setReduce] = useState(() => motionPreference() === "reduce");
  const [askReaction, setAskReaction] = useState(reactionPromptOn);

  async function leave() {
    if (waiting()) {
      toast.show({ message: m.signout_wait() });
      return;
    }
    // Someone else may use this device next: stop push here before signing out.
    const endpoint = await unsubscribePush();
    if (endpoint)
      await api.DELETE("/push/subscriptions", { body: { endpoint } }).catch(() => undefined);
    await signOut();
    await forgetCache();
    await navigate({ to: "/sign-in" });
  }

  const adminLabel = publicInstance ? m.admin_public_label() : m.settings_admin();
  const sections = [
    { id: "account", label: m.settings_account() },
    { id: "viewing", label: m.settings_viewing() },
    { id: "friends", label: m.friends_title() },
    { id: "notifications", label: m.settings_notifications() },
    { id: "calendar", label: m.link_title() },
    { id: "import", label: m.settings_import() },
    ...(requests ? [{ id: "requests", label: m.requests_title() }] : []),
    ...(isAdmin ? [{ id: "admin", label: adminLabel }] : []),
    { id: "about", label: m.settings_about() },
  ];

  return (
    <div className="flex flex-col gap-6">
      <h1 className="t-large-title">{m.settings_title()}</h1>
      <div className="grid gap-8 lg:grid-cols-[220px_minmax(0,680px)]">
        <SectionMenu label={m.settings_sections()} sections={sections} active={active} />

        <div className="flex min-w-0 flex-col gap-10">
          <SectionCard id="account" title={m.settings_account()}>
            <p className="t-body text-ink-muted">
              {session.data?.user.name
                ? m.profile_signed_in_as({ name: session.data.user.name })
                : null}
            </p>
            <AccountSettings />
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onPress={() => setSwitching(true)}>
                {m.switch_title()}
              </Button>
              <Button variant="secondary" onPress={() => void leave()}>
                {m.profile_sign_out()}
              </Button>
            </div>
            <AccountSwitcher isOpen={switching} onOpenChange={setSwitching} />
            <SwitchPin has={p?.hasSwitchPin ?? false} />
          </SectionCard>

          <SectionCard id="viewing" title={m.settings_viewing()}>
            {!p ? (
              <div className="flex flex-col gap-4" role="status" aria-label={m.profile_loading()}>
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
                <Skeleton className="h-12" />
              </div>
            ) : (
              <section
                aria-label={m.profile_settings()}
                className="flex flex-col divide-y divide-hairline"
              >
                <Row label={m.profile_spoiler_shield()} hint={m.profile_spoiler_shield_hint()}>
                  <Switch
                    isSelected={p.spoilerShield}
                    onChange={(v) => set.mutate({ spoilerShield: v })}
                    aria-label={m.profile_spoiler_shield()}
                    className="group flex min-h-[var(--size-tap)] items-center"
                  >
                    <span className="flex h-7 w-12 items-center rounded-full bg-raised-2 p-0.5 group-data-[selected]:bg-accent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
                      <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
                    </span>
                  </Switch>
                </Row>

                <Row label={m.settings_reaction_prompt()} hint={m.settings_reaction_prompt_hint()}>
                  <Switch
                    isSelected={askReaction}
                    onChange={(v) => {
                      setReactionPrompt(v);
                      setAskReaction(v);
                    }}
                    aria-label={m.settings_reaction_prompt()}
                    className="group flex min-h-[var(--size-tap)] items-center"
                  >
                    <span className="flex h-7 w-12 items-center rounded-full bg-raised-2 p-0.5 group-data-[selected]:bg-accent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
                      <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
                    </span>
                  </Switch>
                </Row>

                <Row label={m.settings_reduce_motion()} hint={m.settings_reduce_motion_hint()}>
                  <Switch
                    isSelected={reduce}
                    onChange={(v) => {
                      setMotionPreference(v ? "reduce" : "system");
                      setReduce(v);
                    }}
                    aria-label={m.settings_reduce_motion()}
                    className="group flex min-h-[var(--size-tap)] items-center"
                  >
                    <span className="flex h-7 w-12 items-center rounded-full bg-raised-2 p-0.5 group-data-[selected]:bg-accent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
                      <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
                    </span>
                  </Switch>
                </Row>

                <Row label={m.profile_country()} hint={m.profile_country_hint()}>
                  <select
                    aria-label={m.profile_country()}
                    className={`${field} max-w-56`}
                    value={p.country ?? ""}
                    onChange={(e) => set.mutate({ country: e.target.value || null })}
                  >
                    <option value="">{m.profile_country_not_set()}</option>
                    {COUNTRIES.map((c) => (
                      <option key={c} value={c}>
                        {regionName(c)}
                      </option>
                    ))}
                  </select>
                </Row>

                <Row label={m.profile_timezone()} hint={m.profile_timezone_hint()}>
                  <select
                    aria-label={m.profile_timezone()}
                    className={`${field} max-w-56`}
                    value={p.timezone ?? ""}
                    onChange={(e) => set.mutate({ timezone: e.target.value || null })}
                  >
                    <option value="">
                      {m.profile_timezone_device({
                        zone: deviceTimeZone() ?? m.profile_timezone_unknown(),
                      })}
                    </option>
                    {zones.map((z) => (
                      <option key={z} value={z}>
                        {z}
                      </option>
                    ))}
                  </select>
                </Row>

                <Row label={m.profile_stopped()} hint={m.profile_stopped_hint()}>
                  <select
                    aria-label={m.profile_stopped_after()}
                    className={`${field} max-w-56`}
                    value={p.stoppedAfterMonths}
                    onChange={(e) => set.mutate({ stoppedAfterMonths: Number(e.target.value) })}
                  >
                    <option value={0}>{m.profile_stopped_never()}</option>
                    {[3, 6, 12].map((months) => (
                      <option key={months} value={months}>
                        {m.profile_stopped_months({ months })}
                      </option>
                    ))}
                  </select>
                </Row>
              </section>
            )}

            <h3 className="t-row-title">{m.services_title()}</h3>
            <MyServices onOwnServer={() => scrollToSection("import")} />
          </SectionCard>

          <FriendsSettings />

          <SectionCard id="notifications" title={m.settings_notifications()}>
            <NotificationSettings />
            <NotificationChannels />
            <InstallCard />
          </SectionCard>

          <SectionCard id="calendar" title={m.link_title()}>
            <CalendarLink />
          </SectionCard>

          <SectionCard id="import" title={m.settings_import()}>
            <p className="t-body text-ink-muted">{m.settings_import_body()}</p>
            <div>
              <Link to="/import" className={linkButton}>
                {m.import_link()}
              </Link>
            </div>
            <MyPlex />
          </SectionCard>

          {requests && (
            <SectionCard id="requests" title={m.requests_title()}>
              <MyRequests />
            </SectionCard>
          )}

          {isAdmin && (
            <SectionCard id="admin" title={adminLabel}>
              <p className="t-meta -mt-3 text-ink-muted">
                {publicInstance ? m.admin_public_hint() : m.admin_manage_hint()}
              </p>
              {reports > 0 && (
                <p className="t-secondary">{m.admin_reports_waiting({ count: reports })}</p>
              )}
              <div>
                <Link to="/manage" className={linkButton}>
                  {publicInstance ? m.admin_public_open() : m.admin_manage_link()}
                </Link>
              </div>
            </SectionCard>
          )}

          <SectionCard id="about" title={m.settings_about()}>
            <SupportAndAbout />
          </SectionCard>
        </div>
      </div>
    </div>
  );
}
