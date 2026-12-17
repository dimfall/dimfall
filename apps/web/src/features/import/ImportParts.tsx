import { Link } from "@tanstack/react-router";
import { Check, FileUp } from "lucide-react";
import { type ReactNode, useState } from "react";
import { Radio, RadioGroup } from "react-aria-components";
import { useCountUp } from "../../ui/easing.ts";
import { Poster } from "../../ui/Poster.tsx";
import { chosenChip } from "../../ui/Segmented.tsx";
import { useLibrary } from "../tracking/queries.ts";

/**
 * The sources as tiles: a name each and what comes along, the chosen one in gold. A radio group, so
 * arrow keys move between them.
 */
export function SourceTiles<T extends string>({
  label,
  value,
  onChange,
  options,
}: {
  label: string;
  value: T;
  onChange: (v: T) => void;
  options: { value: T; label: string; brings: string; badge?: string }[];
}) {
  return (
    <RadioGroup
      aria-label={label}
      value={value}
      onChange={(v) => onChange(v as T)}
      className="grid grid-cols-2 gap-2 sm:grid-cols-3"
    >
      {options.map((o) => (
        <Radio
          key={o.value}
          value={o.value}
          className={`group relative flex min-h-16 cursor-pointer flex-col justify-center gap-0.5 rounded-xl border border-hairline bg-surface-card px-4 py-3 outline-hidden transition-transform duration-[var(--duration-instant)] hover:border-ink-muted pressed:scale-[0.98] ${chosenChip} data-[focus-visible]:outline-2 data-[focus-visible]:outline-offset-2 data-[focus-visible]:outline-accent`}
        >
          {({ isSelected }) => (
            <>
              <span className="t-row-title pr-6">
                {o.label}
                {o.badge && " "}
                {o.badge && (
                  <span className="ml-0.5 inline-block rounded-full bg-raised px-1.5 align-middle t-meta whitespace-nowrap text-ink-muted">
                    {o.badge}
                  </span>
                )}
              </span>
              <span aria-hidden="true" className="t-meta text-ink-muted">
                {o.brings}
              </span>
              {isSelected && (
                <span
                  aria-hidden="true"
                  className="icon-in absolute top-2.5 right-2.5 flex size-5 items-center justify-center rounded-full bg-ink text-ground"
                >
                  <Check size={14} strokeWidth={3} />
                </span>
              )}
            </>
          )}
        </Radio>
      ))}
    </RadioGroup>
  );
}

/**
 * Where the export goes: drop it on the zone, or press it to choose a file. The file input itself is
 * visually hidden but keeps its label, so keyboards and screen readers use it as before.
 */
export function DropZone({
  label,
  hint,
  disabled,
  onFiles,
}: {
  label: string;
  hint: string;
  disabled: boolean;
  onFiles: (files: FileList | null) => void;
}) {
  const [over, setOver] = useState(false);
  return (
    <label
      onDragOver={(e) => {
        e.preventDefault();
        if (!disabled) setOver(true);
      }}
      onDragLeave={() => setOver(false)}
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        if (!disabled) onFiles(e.dataTransfer.files);
      }}
      className={`flex min-h-36 cursor-pointer flex-col items-center justify-center gap-2 rounded-xl border-2 border-dashed px-6 py-8 text-center transition-transform duration-[var(--duration-fast)] ease-[var(--ease-standard)] has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-offset-2 has-[:focus-visible]:outline-accent ${over ? "scale-[1.01] border-accent bg-accent-soft" : "border-field-edge bg-surface-card hover:border-ink-muted"} ${disabled ? "cursor-wait opacity-60" : ""}`}
    >
      <FileUp
        size={28}
        aria-hidden="true"
        className={`transition-transform duration-[var(--duration-fast)] ${over ? "-translate-y-1 text-accent" : "text-ink-muted"}`}
      />
      <span className="t-row-title">{label}</span>
      <span className="t-secondary text-ink-muted">{hint}</span>
      <input
        type="file"
        accept=".zip,.json,.csv,application/zip,application/json,text/csv"
        multiple
        disabled={disabled}
        aria-label={label}
        onChange={(e) => onFiles(e.target.files)}
        className="sr-only"
      />
    </label>
  );
}

/** One big number on the end screen, counting up; the sentence is what screen readers hear. */
export function BigNumber({
  value,
  label,
  sentence,
}: {
  value: number;
  label: string;
  sentence: string;
}) {
  const n = useCountUp(value, true);
  return (
    <div className="flex flex-col gap-1 rounded-xl bg-surface-card p-4">
      <span aria-hidden="true" className="t-large-title sm:t-display-hero tabular-nums text-accent">
        {new Intl.NumberFormat().format(n)}
      </span>
      <span aria-hidden="true" className="t-secondary text-ink-muted">
        {label}
      </span>
      <span className="sr-only">{sentence}</span>
    </div>
  );
}

const MOSAIC = 12;

/**
 * A wall of the posters that came in (from the library, which knows their artwork), each settling
 * in a stagger step after the one before.
 */
export function PosterMosaic({ keys }: { keys: string[] }) {
  const library = useLibrary("all");
  const wanted = new Set(keys);
  const items = (library.data?.items ?? [])
    .filter((i) => wanted.has(i.key) && i.posterPath)
    .slice(0, MOSAIC);
  if (items.length < 3) return null;
  return (
    <ul aria-hidden="true" className="grid grid-cols-4 gap-2 sm:grid-cols-6">
      {items.map((it, i) => (
        <li
          key={it.key}
          className="mosaic-in"
          style={{ animationDelay: `calc(var(--duration-stagger) * ${i})` }}
        >
          <Poster path={it.posterPath} title={it.title} size="grid" />
        </li>
      ))}
    </ul>
  );
}

/** The year in review of the newest year in the import. */
export function ReviewLink({ year, children }: { year: number; children: ReactNode }) {
  return (
    <Link
      to="/review/$period"
      params={{ period: String(year) }}
      className="inline-flex min-h-[var(--size-tap)] items-center rounded-full bg-raised px-6 t-label text-ink outline-hidden transition-transform duration-[var(--duration-instant)] hover:bg-raised-2 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent"
    >
      {children}
    </Link>
  );
}
