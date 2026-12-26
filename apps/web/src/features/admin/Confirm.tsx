import { m } from "../../i18n.ts";
import { Button } from "../../ui/Button.tsx";

/** A second step for what cannot be undone: the consequence, then the action or cancel. */
export function Confirm({
  text,
  action,
  onConfirm,
  onCancel,
}: {
  text: string;
  action: string;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <div role="alert" className="fade-in flex flex-col gap-2 sm:col-span-2">
      <p className="t-secondary">{text}</p>
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" onPress={onConfirm}>
          {action}
        </Button>
        {/* The safe answer has the focus. */}
        <Button variant="quiet" autoFocus onPress={onCancel}>
          {m.media_cancel()}
        </Button>
      </div>
    </div>
  );
}
