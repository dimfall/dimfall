// The shared pieces every settings page is built from: a group, its rows and the forms in them.
import { Link, type LinkProps } from "@tanstack/react-router";
import { ChevronDown, ChevronRight } from "lucide-react";
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import { Button as AriaButton, Switch } from "react-aria-components";
import { useOnline } from "../../app/online.ts";
import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { useUnsaved } from "./unsaved.tsx";

const row = "flex min-h-16 w-full items-center justify-between gap-4 py-3 text-left";

/** A heading with a card of rows under it. */
export function Group({
  title,
  tag,
  children,
}: {
  title?: string | undefined;
  /** A small pill beside the heading ("Beta"). */
  tag?: string;
  children: ReactNode;
}) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      {title && (
        <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
          <h3 className="t-label text-ink-muted">{title}</h3>
          {tag && (
            <span className="t-meta rounded-full border border-hairline px-2 text-ink-muted">
              {tag}
            </span>
          )}
        </div>
      )}
      <div className="@container flex flex-col divide-y divide-hairline card-sheen rounded-2xl bg-surface-card px-4 lg:px-5">
        {children}
      </div>
    </section>
  );
}

function Words({
  title,
  hint,
  titleId,
  hintId,
  pressable,
}: {
  title: ReactNode;
  hint?: ReactNode;
  titleId?: string;
  hintId?: string;
  pressable?: boolean;
}) {
  return (
    <span className="flex min-w-0 flex-1 flex-col gap-1">
      <span id={titleId} className={`t-label break-words ${pressable ? hoverTitle : ""}`}>
        {title}
      </span>
      {hint && (
        <span id={hintId} className="t-meta break-words text-ink-muted">
          {hint}
        </span>
      )}
    </span>
  );
}

/** The title of a row that can be pressed turns accent under the pointer. */
const hoverTitle = "group-hover:text-accent";

/** A row that only says something, with room for a control of its own. */
export function Row({
  title,
  hint,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <div className={row}>
      <Words title={title} hint={hint} />
      {children}
    </div>
  );
}

/*
 * The whole row is the control, but its name is only the title: the control holds the title and
 * stretches over the row, so what it shows and what it is called stay the same.
 */
const stretch =
  "text-left outline-hidden after:absolute after:inset-0 after:rounded-md focus-visible:after:outline-2 focus-visible:after:outline-accent";

function Stretched({
  title,
  hint,
  hintId,
  end,
  danger,
  disabled,
  children,
}: {
  title: ReactNode;
  hint?: ReactNode;
  hintId: string;
  end: ReactNode;
  danger?: boolean | undefined;
  disabled?: boolean | undefined;
  /** Wraps the title in the button or link. */
  children: (title: ReactNode) => ReactNode;
}) {
  return (
    <div className={`group relative ${row}`}>
      <span className="flex min-w-0 flex-1 flex-col items-start gap-1">
        <span
          className={`t-label break-words ${danger ? "text-danger" : disabled ? "" : hoverTitle}`}
        >
          {children(title)}
        </span>
        {hint && (
          <span id={hintId} className="t-meta break-words text-ink-muted">
            {hint}
          </span>
        )}
      </span>
      <span
        aria-hidden="true"
        className={`t-label flex-none ${danger ? "text-danger" : "text-ink-muted"}`}
      >
        {end}
      </span>
    </div>
  );
}

/** A row whose whole surface does one thing. */
export function ActionRow({
  title,
  hint,
  action,
  onPress,
  isDisabled,
  danger,
}: {
  title: string;
  hint?: ReactNode;
  /** The word at the end of the row; an arrow without one. */
  action?: string;
  onPress: () => void;
  isDisabled?: boolean;
  danger?: boolean;
}) {
  const id = useId();
  return (
    <Stretched
      title={title}
      hint={hint}
      hintId={id}
      danger={danger}
      disabled={isDisabled}
      end={action ?? <ChevronRight size={20} />}
    >
      {(label) => (
        <AriaButton
          onPress={onPress}
          isDisabled={isDisabled ?? false}
          aria-describedby={hint ? id : undefined}
          className={`${stretch} cursor-pointer disabled:cursor-default disabled:opacity-40`}
        >
          {label}
        </AriaButton>
      )}
    </Stretched>
  );
}

/** A row that leads somewhere else. */
export function LinkRow({
  title,
  hint,
  ...link
}: {
  title: string;
  hint?: ReactNode;
} & Pick<LinkProps, "to" | "search" | "params">) {
  const id = useId();
  return (
    <Stretched title={title} hint={hint} hintId={id} end={<ChevronRight size={20} />}>
      {(label) => (
        <Link {...(link as LinkProps)} aria-describedby={hint ? id : undefined} className={stretch}>
          {label}
        </Link>
      )}
    </Stretched>
  );
}

export function ToggleRow({
  title,
  hint,
  isSelected,
  onChange,
  isDisabled,
}: {
  title: string;
  hint?: ReactNode;
  isSelected: boolean;
  onChange: (on: boolean) => void;
  isDisabled?: boolean;
}) {
  const id = useId();
  return (
    <Switch
      isSelected={isSelected}
      onChange={onChange}
      isDisabled={isDisabled ?? false}
      aria-labelledby={`${id}-t`}
      aria-describedby={hint ? `${id}-h` : undefined}
      className={`group ${row} cursor-pointer disabled:cursor-default disabled:opacity-40`}
    >
      <Words
        title={title}
        hint={hint}
        titleId={`${id}-t`}
        hintId={`${id}-h`}
        pressable={!isDisabled}
      />
      <span className="flex h-7 w-12 flex-none items-center rounded-full bg-raised-2 p-0.5 ring-1 ring-inset ring-field-edge group-data-[selected]:bg-accent group-data-[selected]:ring-transparent group-data-[focus-visible]:outline-2 group-data-[focus-visible]:outline-accent">
        <span className="size-6 rounded-full bg-ink transition-transform duration-[var(--duration-fast)] group-data-[selected]:translate-x-5 group-data-[selected]:bg-on-accent motion-reduce:transition-none" />
      </span>
    </Switch>
  );
}

/** A choice from a list. In a narrow card the value goes under the label, so nothing is cut off. */
export function MenuRow({
  title,
  hint,
  value,
  onChange,
  isDisabled,
  children,
}: {
  title: string;
  hint?: ReactNode;
  value: string | number;
  onChange: (value: string) => void;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div className="flex min-h-16 flex-col gap-2 py-3 @[28rem]:flex-row @[28rem]:items-center @[28rem]:justify-between @[28rem]:gap-4">
      <Words title={title} hint={hint} titleId={`${id}-t`} hintId={`${id}-h`} />
      {/* No box: the value and a chevron, as tall as any control. */}
      <span className="relative flex min-w-0 items-center @[28rem]:max-w-64 @[28rem]:flex-none">
        <select
          aria-label={title}
          aria-describedby={hint ? `${id}-h` : undefined}
          value={value}
          disabled={isDisabled}
          onChange={(e) => onChange(e.target.value)}
          className="min-h-[var(--size-tap)] w-full min-w-0 cursor-pointer appearance-none truncate rounded-md bg-transparent pr-7 t-label text-ink outline-hidden hover:text-accent focus-visible:outline-2 focus-visible:outline-accent disabled:cursor-default disabled:opacity-40 @[28rem]:text-right [&>option]:bg-raised [&>option]:text-ink"
        >
          {children}
        </select>
        <ChevronDown
          size={18}
          aria-hidden="true"
          className="pointer-events-none absolute right-0 text-ink-muted"
        />
      </span>
    </div>
  );
}

interface FormRowContext {
  close: () => void;
}
const InRow = createContext<FormRowContext | null>(null);

/** Inside a `FormRow`: closes it (Save and Cancel do this). */
export const useFormRow = () => useContext(InRow) ?? { close: () => {} };

/** Which row is open: shared across the page, or the row's own where there is no page. */
function useOpen(id: string) {
  const shared = useUnsaved();
  const [own, setOwn] = useState(false);
  if (shared) {
    return {
      isOpen: shared.openRow === id,
      open: () => shared.open(id),
      close: shared.close,
    };
  }
  return { isOpen: own, open: () => setOwn(true), close: () => setOwn(false) };
}

/**
 * A row that opens its form in place. The first field gets the focus; Save and Cancel give it
 * back to the row.
 */
export function FormRow({
  id,
  title,
  hint,
  action,
  isDisabled,
  children,
}: {
  id: string;
  title: string;
  hint?: ReactNode;
  action: string;
  isDisabled?: boolean;
  children: ReactNode;
}) {
  const { isOpen, open, close } = useOpen(id);
  const button = useRef<HTMLButtonElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const back = useRef(false);
  const labelId = useId();

  useEffect(() => {
    if (isOpen) {
      const field = body.current?.querySelector<HTMLElement>(
        "input:not([readonly]):not([type=hidden]), select, textarea",
      );
      (field ?? body.current)?.focus();
    } else if (back.current) {
      back.current = false;
      button.current?.focus();
    }
  }, [isOpen]);

  if (!isOpen) {
    const hintId = `${labelId}-h`;
    return (
      <Stretched title={title} hint={hint} hintId={hintId} end={action} disabled={isDisabled}>
        {(label) => (
          <AriaButton
            ref={button}
            onPress={open}
            isDisabled={isDisabled ?? false}
            aria-describedby={hint ? hintId : undefined}
            className={`${stretch} cursor-pointer disabled:cursor-default disabled:opacity-40`}
          >
            {label}
          </AriaButton>
        )}
      </Stretched>
    );
  }
  const done = () => {
    back.current = true;
    close();
  };
  return (
    <InRow.Provider value={{ close: done }}>
      {/* biome-ignore lint/a11y/useSemanticElements: a fieldset cannot be a flex column everywhere */}
      <div
        ref={body}
        tabIndex={-1}
        role="group"
        aria-labelledby={labelId}
        className="fade-in flex flex-col gap-4 py-4 outline-hidden"
      >
        <span id={labelId} className="t-label">
          {title}
        </span>
        {children}
      </div>
    </InRow.Provider>
  );
}

/** Save and Cancel under a form. Save waits for a change and for a connection. */
export function FormActions({
  label,
  isDisabled,
  isBusy = false,
  onCancel,
  children,
}: {
  label: string;
  isDisabled: boolean;
  isBusy?: boolean;
  onCancel?: () => void;
  /** Quiet actions under Save: a test, turning off, disconnecting. */
  children?: ReactNode;
}) {
  const online = useOnline();
  const { close } = useFormRow();
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap gap-2">
        <Button type="submit" isDisabled={isDisabled || isBusy || !online}>
          {isBusy ? m.busy() : label}
        </Button>
        <Button
          variant="quiet"
          onPress={() => {
            onCancel?.();
            close();
          }}
        >
          {m.cancel()}
        </Button>
      </div>
      {!online && (
        <p role="status" className="t-meta text-ink-muted">
          {m.settings_offline()}
        </p>
      )}
      {children && <div className="-ml-3 flex flex-wrap gap-1">{children}</div>}
    </div>
  );
}

/**
 * For switches and menus: they save at once, then say so with Undo. The caller shows the new
 * value right away and puts the old one back when `run` fails.
 */
export function useInstantSave() {
  const toast = useToast();
  async function save<T>(
    next: T,
    previous: T,
    run: (value: T) => unknown | Promise<unknown>,
    undoable = true,
  ): Promise<void> {
    try {
      await run(next);
    } catch {
      toast.show({ message: m.settings_save_failed() });
      return;
    }
    toast.show({
      message: m.settings_saved(),
      ...(undoable
        ? { actionLabel: m.undo(), onAction: () => void save(previous, next, run, false) }
        : {}),
    });
  }
  return save;
}
