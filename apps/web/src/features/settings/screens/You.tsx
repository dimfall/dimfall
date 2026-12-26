// Viewing and region, and Friends.
import { useMemo, useState } from "react";
import { m } from "../../../i18n.ts";
import {
  deviceTimeZone,
  motionPreference,
  reactionPromptOn,
  regionName,
  setMotionPreference,
  setReactionPrompt,
  timeZones,
} from "../../../platform/index.ts";
import { ErrorState } from "../../../ui/ErrorState.tsx";
import { Skeleton } from "../../../ui/Skeleton.tsx";
import { useFriends } from "../../friends/queries.ts";
import { COUNTRIES } from "../../shell/countries.ts";
import { MyServices } from "../../shell/MyServices.tsx";
import { usePreferences, useSetPreferences } from "../../tracking/queries.ts";
import type { Preferences } from "../../tracking/types.ts";
import { BlockedPeople } from "../BlockedPeople.tsx";
import { Group, LinkRow, MenuRow, ToggleRow, useInstantSave } from "../blocks.tsx";

/** My preferences, and a save for one of them that can be undone. */
function usePreferenceSave() {
  const prefs = usePreferences();
  const set = useSetPreferences();
  const save = useInstantSave();
  return {
    prefs,
    change: <K extends keyof Preferences>(key: K, value: Preferences[K]) => {
      const before = prefs.data?.[key] as Preferences[K];
      void save(value, before, (v) => set.mutateAsync({ [key]: v } as Partial<Preferences>));
    },
  };
}

const Loading = () => (
  <div role="status" aria-label={m.profile_loading()} className="flex flex-col gap-4">
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
    <Skeleton className="h-16" />
  </div>
);

export function Viewing() {
  const { prefs, change } = usePreferenceSave();
  const save = useInstantSave();
  const zones = useMemo(() => {
    const all = timeZones();
    const own = deviceTimeZone();
    return own && !all.includes(own) ? [own, ...all] : all;
  }, []);
  // Reduced motion in the app itself, per device (like the device setting it adds to).
  const [reduce, setReduce] = useState(() => motionPreference() === "reduce");
  const [askReaction, setAskReaction] = useState(reactionPromptOn);
  const p = prefs.data;

  if (!p) {
    if (prefs.isError) {
      return <ErrorState body={m.link_error()} onRetry={() => void prefs.refetch()} />;
    }
    return <Loading />;
  }
  return (
    <div className="flex flex-col gap-5">
      <Group title={m.settings_group_using()}>
        <ToggleRow
          title={m.profile_spoiler_shield()}
          hint={m.profile_spoiler_shield_hint()}
          isSelected={p.spoilerShield}
          onChange={(v) => change("spoilerShield", v)}
        />
        <ToggleRow
          title={m.settings_reaction_prompt()}
          hint={m.settings_reaction_prompt_hint()}
          isSelected={askReaction}
          onChange={(v) =>
            void save(v, askReaction, (on) => {
              setReactionPrompt(on);
              setAskReaction(on);
            })
          }
        />
        <ToggleRow
          title={m.settings_reduce_motion()}
          hint={m.settings_reduce_motion_hint()}
          isSelected={reduce}
          onChange={(v) =>
            void save(v, reduce, (on) => {
              setMotionPreference(on ? "reduce" : "system");
              setReduce(on);
            })
          }
        />
      </Group>
      <Group title={m.settings_group_region()}>
        <MenuRow
          title={m.profile_country()}
          hint={m.profile_country_hint()}
          value={p.country ?? ""}
          onChange={(v) => change("country", v || null)}
        >
          <option value="">{m.profile_country_not_set()}</option>
          {COUNTRIES.map((c) => (
            <option key={c} value={c}>
              {regionName(c)}
            </option>
          ))}
        </MenuRow>
        <MenuRow
          title={m.profile_timezone()}
          hint={m.profile_timezone_hint()}
          value={p.timezone ?? ""}
          onChange={(v) => change("timezone", v || null)}
        >
          <option value="">
            {m.profile_timezone_device({ zone: deviceTimeZone() ?? m.profile_timezone_unknown() })}
          </option>
          {zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </MenuRow>
      </Group>
      <Group title={m.settings_group_list()}>
        <MenuRow
          title={m.profile_stopped_after()}
          hint={m.profile_stopped_hint()}
          value={p.stoppedAfterMonths}
          onChange={(v) => change("stoppedAfterMonths", Number(v))}
        >
          <option value={0}>{m.profile_stopped_never()}</option>
          {[3, 6, 12].map((months) => (
            <option key={months} value={months}>
              {m.profile_stopped_months({ months })}
            </option>
          ))}
        </MenuRow>
      </Group>
      <Group title={m.services_title()}>
        <div className="py-4">
          <MyServices inSettings />
        </div>
      </Group>
    </div>
  );
}

export function Friends() {
  const friends = useFriends();
  const { prefs, change } = usePreferenceSave();
  const p = prefs.data;
  return (
    <div className="flex flex-col gap-5">
      {p ? (
        <Group>
          <ToggleRow
            title={m.feed_share()}
            hint={m.feed_share_hint()}
            isSelected={p.shareActivity}
            onChange={(v) => change("shareActivity", v)}
          />
          {friends.data?.canAddByEmail && (
            <ToggleRow
              title={m.friends_findable()}
              hint={m.friends_findable_hint()}
              isSelected={p.findableByEmail}
              onChange={(v) => change("findableByEmail", v)}
            />
          )}
        </Group>
      ) : prefs.isError ? (
        <ErrorState body={m.link_error()} onRetry={() => void prefs.refetch()} />
      ) : (
        <Loading />
      )}
      <BlockedPeople />
      <Group>
        <LinkRow to="/friends" title={m.friends_open()} />
      </Group>
    </div>
  );
}
