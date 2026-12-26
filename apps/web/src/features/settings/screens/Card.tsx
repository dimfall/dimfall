import type { ReactNode } from "react";
import { Group } from "../blocks.tsx";

/** A section that brings its own controls, on the same surface as the rows. */
export function Card({ title, children }: { title?: string; children: ReactNode }) {
  return (
    <Group title={title}>
      <div className="@container flex flex-col gap-4 py-4">{children}</div>
    </Group>
  );
}
