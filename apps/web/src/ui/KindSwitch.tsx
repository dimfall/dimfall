// The type switch, the same everywhere: one joined control, All, Films, Series.
import { m } from "../i18n.ts";
import { Segmented } from "./Segmented.tsx";

export type Kind = "all" | "movie" | "tv";

export function KindSwitch({
  value,
  onChange,
  label = m.kind_type(),
}: {
  value: Kind;
  onChange: (kind: Kind) => void;
  label?: string;
}) {
  return (
    <Segmented
      label={label}
      value={value}
      joined
      compact
      onChange={onChange}
      options={[
        { value: "all", label: m.kind_all() },
        { value: "movie", label: m.kind_films() },
        { value: "tv", label: m.kind_series() },
      ]}
    />
  );
}
