import { Check, ChevronDown } from "lucide-react";
import {
  Select as AriaSelect,
  Button,
  Label,
  ListBox,
  ListBoxItem,
  Popover,
  SelectValue,
  Text,
} from "react-aria-components";

export interface SelectProps<T extends string> {
  label: string;
  hint?: string | undefined;
  value: T;
  onChange: (v: T) => void;
  isDisabled?: boolean;
  options: { value: T; label: string }[];
}

/** A labelled choice from a list: the field looks like a text field, the list floats below it. */
export function Select<T extends string>({
  label,
  hint,
  value,
  onChange,
  isDisabled = false,
  options,
}: SelectProps<T>) {
  return (
    <AriaSelect
      isDisabled={isDisabled}
      selectedKey={value}
      onSelectionChange={(k) => onChange(k as T)}
      className="flex min-w-0 flex-col gap-2"
    >
      <Label className="t-label">{label}</Label>
      <Button className="flex min-h-12 items-center justify-between gap-2 field px-4 text-left t-body text-ink outline-hidden focus-visible:outline-2 focus-visible:outline-accent">
        <SelectValue className="truncate" />
        <ChevronDown size={18} aria-hidden="true" className="flex-none text-ink-muted" />
      </Button>
      {hint && (
        <Text slot="description" className="t-meta text-ink-muted">
          {hint}
        </Text>
      )}
      <Popover className="z-60 w-[var(--trigger-width)] overflow-auto rounded-lg border border-hairline bg-surface-card p-1 shadow-float outline-hidden">
        <ListBox className="outline-hidden">
          {options.map((o) => (
            <ListBoxItem
              key={o.value}
              id={o.value}
              textValue={o.label}
              className="flex min-h-[var(--size-tap)] cursor-pointer items-center justify-between gap-2 rounded-md px-3 t-body text-ink outline-hidden data-[focused]:bg-raised data-[focused]:outline-2 data-[focused]:-outline-offset-2 data-[focused]:outline-accent selected:text-accent"
            >
              {({ isSelected }) => (
                <>
                  <span className="truncate">{o.label}</span>
                  {isSelected && <Check size={16} aria-hidden="true" className="flex-none" />}
                </>
              )}
            </ListBoxItem>
          ))}
        </ListBox>
      </Popover>
    </AriaSelect>
  );
}
