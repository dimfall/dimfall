/**
 * A damped spring solved per frame (mass 1), for direct manipulation: it can be stopped and
 * restarted from where it is with its speed, so a second change or a finger catching it never
 * makes a jump. The numbers come from the motion tokens (`spring.snappy`, `.gentle`, `.bouncy`);
 * callers only write transform and opacity from `onUpdate`.
 */
export interface SpringConfig {
  readonly stiffness: number;
  readonly damping: number;
}

export interface RunningSpring {
  stop: () => void;
  /** Where it is now, and how fast it is going (units per second). */
  readonly value: number;
  readonly velocity: number;
}

const frame = (f: (now: number) => void): (() => void) => {
  if (typeof requestAnimationFrame === "function") {
    const id = requestAnimationFrame(f);
    return () => cancelAnimationFrame(id);
  }
  const id = setTimeout(() => f(performance.now()), 16);
  return () => clearTimeout(id);
};

/** Animates a value from `from` to `to` on a damped spring, calling `onUpdate` each frame until it rests. */
export function runSpring(o: {
  from: number;
  to: number;
  velocity?: number;
  config: SpringConfig;
  /** How close to rest counts as arrived (in the unit of the value). */
  rest?: number;
  onUpdate: (x: number) => void;
  onDone?: () => void;
}): RunningSpring {
  const rest = o.rest ?? 0.5;
  let x = o.from;
  let v = o.velocity ?? 0;
  let last = performance.now();
  let cancel: (() => void) | null = null;
  let stopped = false;
  const step = (now: number) => {
    if (stopped) return;
    const dt = Math.min(0.064, Math.max(0, now - last) / 1000);
    last = now;
    const n = Math.max(1, Math.ceil(dt / 0.004));
    const h = dt / n;
    for (let i = 0; i < n; i++) {
      v += (-o.config.stiffness * (x - o.to) - o.config.damping * v) * h;
      x += v * h;
    }
    if (Math.abs(x - o.to) < rest && Math.abs(v) < rest * 10) {
      x = o.to;
      v = 0;
      o.onUpdate(x);
      stopped = true;
      o.onDone?.();
      return;
    }
    o.onUpdate(x);
    cancel = frame(step);
  };
  cancel = frame(step);
  return {
    stop() {
      stopped = true;
      cancel?.();
    },
    get value() {
      return x;
    },
    get velocity() {
      return v;
    },
  };
}
