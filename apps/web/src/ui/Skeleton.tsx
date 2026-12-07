/**
 * A shaped placeholder instead of a spinner on the daily path (web rules). It only pulses
 * opacity, and not at all when reduced motion is on.
 */
export function Skeleton({
  className = "",
  style,
}: {
  className?: string;
  style?: React.CSSProperties;
}) {
  return (
    <div
      aria-hidden="true"
      className={`skeleton rounded-md bg-raised ${className}`}
      style={style}
    />
  );
}
