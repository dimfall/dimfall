/**
 * The small drawings over empty states: line art in the tokens, no image files. On
 * first appearance the pieces settle into place (transform and opacity, `.art-in`); with reduced
 * motion they only fade in.
 */
export type EmptyArtKind = "posters" | "calendar";

export function EmptyArt({ kind = "posters" }: { kind?: EmptyArtKind }) {
  return kind === "calendar" ? <CalendarArt /> : <PosterFan />;
}

/** Three posters fanned out, the front one with a gold play mark. */
function PosterFan() {
  return (
    <svg width={132} height={104} viewBox="0 0 132 104" aria-hidden="true" className="block">
      <g
        className="art-in"
        style={{ "--r": "-14deg", animationDelay: "0ms" } as React.CSSProperties}
      >
        <rect
          x={30}
          y={18}
          width={48}
          height={72}
          rx={6}
          transform="rotate(-14 54 90)"
          className="fill-raised stroke-hairline"
        />
      </g>
      <g
        className="art-in"
        style={{ "--r": "14deg", animationDelay: "var(--duration-stagger)" } as React.CSSProperties}
      >
        <rect
          x={54}
          y={18}
          width={48}
          height={72}
          rx={6}
          transform="rotate(14 78 90)"
          className="fill-raised stroke-hairline"
        />
      </g>
      <g
        className="art-in"
        style={
          {
            "--r": "0deg",
            animationDelay: "calc(var(--duration-stagger) * 2)",
          } as React.CSSProperties
        }
      >
        <rect
          x={42}
          y={12}
          width={48}
          height={72}
          rx={6}
          className="fill-raised-2 stroke-hairline"
        />
        <circle cx={66} cy={48} r={12} className="fill-accent-soft" />
        <path d="M62 42 L72 48 L62 54 Z" className="fill-accent" />
      </g>
    </svg>
  );
}

/** A month page with one day marked. */
function CalendarArt() {
  const cells = Array.from({ length: 15 }, (_, i) => i);
  return (
    <svg width={132} height={104} viewBox="0 0 132 104" aria-hidden="true" className="block">
      <g className="art-in" style={{ "--r": "-4deg" } as React.CSSProperties}>
        <rect x={26} y={14} width={80} height={78} rx={8} className="fill-raised stroke-hairline" />
        <rect x={26} y={14} width={80} height={16} rx={8} className="fill-raised-2" />
        <rect x={40} y={8} width={4} height={12} rx={2} className="fill-ink-muted" />
        <rect x={88} y={8} width={4} height={12} rx={2} className="fill-ink-muted" />
        {cells.map((i) => (
          <rect
            key={i}
            x={34 + (i % 5) * 14}
            y={38 + Math.floor(i / 5) * 16}
            width={9}
            height={9}
            rx={2}
            className={i === 8 ? "fill-accent" : "fill-track"}
          />
        ))}
      </g>
    </svg>
  );
}
