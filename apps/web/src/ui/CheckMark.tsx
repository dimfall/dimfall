/** The box of a checkbox: an edge you can see when empty, accent when on. Goes inside a React Aria Checkbox. */
export function CheckMark({ state }: { state: "on" | "mixed" | "off" }) {
  return (
    <span
      aria-hidden="true"
      className="flex size-6 flex-none items-center justify-center rounded-md bg-raised-2 t-label ring-1 ring-inset ring-field-edge [[data-selected]_&]:bg-accent [[data-selected]_&]:text-on-accent [[data-selected]_&]:ring-transparent [[data-indeterminate]_&]:bg-accent [[data-indeterminate]_&]:text-on-accent [[data-indeterminate]_&]:ring-transparent [[data-focus-visible]_&]:outline-2 [[data-focus-visible]_&]:outline-accent"
    >
      {state === "on" ? "✓" : state === "mixed" ? "–" : ""}
    </span>
  );
}
