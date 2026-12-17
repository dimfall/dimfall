import { Switch } from "react-aria-components";

/** An on/off switch: gold when on, the knob slides (transform only). */
export function Toggle({
  label,
  isSelected,
  onChange,
  isDisabled,
}: {
  label: string;
  isSelected: boolean;
  onChange: (on: boolean) => void;
  isDisabled?: boolean;
}) {
  return (
    <Switch
      isSelected={isSelected}
      onChange={onChange}
      isDisabled={isDisabled ?? false}
      aria-label={label}
      className="group flex min-h-[var(--size-tap)] flex-none items-center disabled:opacity-40"
    >
      <span className="flex h-7 w-12 items-center rounded-full bg-raised-2 p-0.5 ring-1 ring-inset ring-field-edge group-data-[selected]:bg-accent group-data-[selected]:ring-transparent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
        <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent" />
      </span>
    </Switch>
  );
}
