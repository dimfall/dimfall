import { m } from "../i18n.ts";
import { Button } from "./Button.tsx";

/**
 * A screen or section that could not load: what happened in plain words, and a way to
 * try again. The same shape everywhere, so a failure always looks and reads the same.
 */
export function ErrorState({
  title,
  body,
  onRetry,
}: {
  title?: string;
  body: string;
  onRetry?: () => void;
}) {
  return (
    <div role="alert" className="flex max-w-[480px] flex-col items-start gap-3">
      {title && <h2 className="t-section-title">{title}</h2>}
      <p className="t-body text-ink-muted">{body}</p>
      {onRetry && (
        <Button variant="secondary" onPress={onRetry}>
          {m.try_again()}
        </Button>
      )}
    </div>
  );
}
