// Report a problem with a title on the server, as a Seerr issue.
import { useId, useState } from "react";
import { Label, Radio, RadioGroup } from "react-aria-components";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { Select } from "../../ui/Select.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { useToast } from "../../ui/Toast.tsx";
import type { SeasonChoice } from "./SeasonSheet.tsx";

type Kind = "video" | "audio" | "subtitles" | "other";
const KINDS: { value: Kind; label: () => string }[] = [
  { value: "video", label: () => m.problem_video() },
  { value: "audio", label: () => m.problem_audio() },
  { value: "subtitles", label: () => m.problem_subtitles() },
  { value: "other", label: () => m.problem_other() },
];

/**
 * Report a problem with a title on the server: it becomes an issue in Seerr, as the
 * person's own Seerr account, where the admin fixes it. For a series, a season and an episode can
 * be named; left as they are, the problem is with the whole series.
 */
export function ProblemSheet({
  titleKey,
  seasons,
  isOpen,
  onOpenChange,
}: {
  titleKey: string;
  /** The seasons on the server (series), or null for a film. */
  seasons: SeasonChoice[] | null;
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const id = useId();
  const online = useOnline();
  const toast = useToast();
  const [kind, setKind] = useState<Kind | null>(null);
  const [message, setMessage] = useState("");
  const [season, setSeason] = useState("all");
  const [episode, setEpisode] = useState("all");
  const [busy, setBusy] = useState(false);
  const there = (seasons ?? []).filter((s) => s.state === "available" || s.state === "partial");
  const chosen = there.find((s) => String(s.number) === season);

  async function send() {
    if (!kind) return;
    setBusy(true);
    try {
      const r = unwrap(
        await api.POST("/titles/{key}/issue", {
          params: { path: { key: titleKey } },
          body: {
            type: kind,
            message: message.trim(),
            ...(chosen ? { season: chosen.number } : {}),
            ...(chosen && episode !== "all" ? { episode: Number(episode) } : {}),
          },
        }),
      );
      toast.show({ message: r.asOwnAccount ? m.problem_sent() : m.problem_sent_shared() });
      setKind(null);
      setMessage("");
      setSeason("all");
      setEpisode("all");
      onOpenChange(false);
    } catch (e) {
      const code = problemCode(e);
      toast.show({
        message:
          code === "no_account"
            ? m.server_request_no_account()
            : code === "not_allowed"
              ? m.problem_not_allowed()
              : code === "not_on_server"
                ? m.problem_not_on_server()
                : m.problem_failed(),
      });
    } finally {
      setBusy(false);
    }
  }

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.problem_title()}>
      <p className="t-secondary -mt-2 text-ink-muted">{m.problem_intro()}</p>
      <RadioGroup value={kind} onChange={(v) => setKind(v as Kind)} className="flex flex-col">
        <Label className="t-label pb-1">{m.problem_kind()}</Label>
        {KINDS.map((k) => (
          <Radio
            key={k.value}
            value={k.value}
            className="flex min-h-[var(--size-tap)] cursor-pointer items-center gap-3 rounded-lg outline-hidden data-[focus-visible]:outline-2 data-[focus-visible]:outline-accent"
          >
            {({ isSelected }) => (
              <>
                <span
                  aria-hidden="true"
                  className="flex size-5 flex-none items-center justify-center rounded-full border-2 border-ink-muted"
                >
                  <span
                    className={`size-2.5 rounded-full bg-accent ${isSelected ? "opacity-100" : "opacity-0"}`}
                  />
                </span>
                <span className="t-body">{k.label()}</span>
              </>
            )}
          </Radio>
        ))}
      </RadioGroup>
      {there.length > 0 && (
        <div className="grid gap-3 sm:grid-cols-2">
          <Select
            label={m.problem_season()}
            value={season}
            onChange={(v) => {
              setSeason(v);
              setEpisode("all");
            }}
            options={[
              { value: "all", label: m.problem_season_all() },
              ...there.map((s) => ({
                value: String(s.number),
                label: s.name ?? m.season_name({ number: s.number }),
              })),
            ]}
          />
          {chosen && (
            <Select
              label={m.problem_episode()}
              value={episode}
              onChange={setEpisode}
              options={[
                { value: "all", label: m.problem_episode_all() },
                ...Array.from({ length: chosen.episodeCount }, (_, i) => ({
                  value: String(i + 1),
                  label: m.problem_episode_name({ number: i + 1 }),
                })),
              ]}
            />
          )}
        </div>
      )}
      <div className="flex flex-col gap-2">
        <label htmlFor={id} className="t-label">
          {m.problem_message()}
        </label>
        <textarea
          id={id}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          rows={3}
          maxLength={1000}
          aria-describedby={`${id}-hint`}
          className="w-full resize-y field p-3 t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent"
        />
        <p id={`${id}-hint`} className="t-meta text-ink-muted">
          {m.problem_message_hint()}
        </p>
      </div>
      {!online && <p className="t-secondary text-ink-muted">{m.problem_offline()}</p>}
      <div className="flex flex-wrap gap-3">
        <Button
          isDisabled={kind === null || !message.trim() || busy || !online}
          onPress={() => void send()}
        >
          {m.problem_send()}
        </Button>
        <Button variant="quiet" onPress={() => onOpenChange(false)}>
          {m.sheet_cancel()}
        </Button>
      </div>
    </Sheet>
  );
}
