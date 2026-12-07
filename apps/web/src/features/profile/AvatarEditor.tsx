import { removeAvatar, uploadAvatar } from "@dimfall/api-client";
import { useQueryClient } from "@tanstack/react-query";
import { ImagePlus, Trash2 } from "lucide-react";
import { type PointerEvent, useEffect, useRef, useState } from "react";
import { m } from "../../i18n.ts";
import { cropSquare, type Picked, pickImage, release } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { Sheet } from "../../ui/Sheet.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { keys } from "../tracking/keys.ts";

/** The square the photo is framed in on screen, in CSS pixels. */
const VIEW = 240;

/**
 * The profile photo: pick one, drag it into place and zoom, then save; or remove it.
 * The square is cut out in the browser and only that small image is sent.
 */
export function AvatarEditor({
  isOpen,
  onOpenChange,
  current,
}: {
  isOpen: boolean;
  onOpenChange: (open: boolean) => void;
  current: string | null;
}) {
  const client = useQueryClient();
  const toast = useToast();
  const input = useRef<HTMLInputElement>(null);
  const [picked, setPicked] = useState<Picked | null>(null);
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [busy, setBusy] = useState(false);
  const drag = useRef<{ x: number; y: number; ox: number; oy: number } | null>(null);

  useEffect(() => () => release(picked), [picked]);

  // The photo covers the square at zoom 1; it can never leave a gap at the edges.
  const base = picked ? VIEW / Math.min(picked.width, picked.height) : 1;
  const scale = base * zoom;
  const clamp = (o: { x: number; y: number }, s = scale) =>
    picked
      ? {
          x: Math.min(0, Math.max(VIEW - picked.width * s, o.x)),
          y: Math.min(0, Math.max(VIEW - picked.height * s, o.y)),
        }
      : o;

  async function choose(file: File | undefined) {
    if (!file) return;
    try {
      const p = await pickImage(file);
      const s = VIEW / Math.min(p.width, p.height);
      setPicked(p);
      setZoom(1);
      setOffset({ x: (VIEW - p.width * s) / 2, y: (VIEW - p.height * s) / 2 });
    } catch {
      toast.show({ message: m.avatar_unreadable() });
    }
  }

  const changeZoom = (z: number) => {
    if (!picked) return;
    // Zoom around the middle of the square.
    const c = VIEW / 2;
    const k = z / zoom;
    setOffset(clamp({ x: c - (c - offset.x) * k, y: c - (c - offset.y) * k }, base * z));
    setZoom(z);
  };

  const down = (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture?.(e.pointerId);
    drag.current = { x: e.clientX, y: e.clientY, ox: offset.x, oy: offset.y };
  };
  const move = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    setOffset(clamp({ x: d.ox + e.clientX - d.x, y: d.oy + e.clientY - d.y }));
  };
  const up = () => {
    drag.current = null;
  };

  async function save() {
    if (!picked) return;
    setBusy(true);
    try {
      const blob = await cropSquare(picked, {
        x: -offset.x / scale,
        y: -offset.y / scale,
        size: VIEW / scale,
      });
      const r = await uploadAvatar(blob);
      if (!r.ok) throw new Error(r.error.code);
      await client.invalidateQueries({ queryKey: keys.session });
      toast.show({ message: m.avatar_saved() });
      setPicked(null);
      onOpenChange(false);
    } catch {
      toast.show({ message: m.avatar_failed() });
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    await removeAvatar();
    await client.invalidateQueries({ queryKey: keys.session });
    setBusy(false);
    onOpenChange(false);
  }

  return (
    <Sheet isOpen={isOpen} onOpenChange={onOpenChange} title={m.avatar_title()}>
      <input
        ref={input}
        type="file"
        accept="image/jpeg,image/png,image/webp"
        className="sr-only"
        tabIndex={-1}
        aria-label={m.avatar_choose()}
        onChange={(e) => void choose(e.target.files?.[0])}
      />
      {picked ? (
        <div className="flex flex-col items-center gap-4">
          <div
            onPointerDown={down}
            onPointerMove={move}
            onPointerUp={up}
            onPointerCancel={up}
            className="relative cursor-grab touch-none overflow-hidden rounded-2xl bg-raised-2 active:cursor-grabbing"
            style={{ width: VIEW, height: VIEW }}
          >
            <img
              src={picked.url}
              alt=""
              draggable={false}
              className="pointer-events-none absolute left-0 top-0 max-w-none select-none"
              style={{
                width: picked.width,
                height: picked.height,
                transform: `translate(${offset.x}px, ${offset.y}px) scale(${scale})`,
                transformOrigin: "0 0",
              }}
            />
            {/* Outside the circle is dimmed: that is how the photo will show. */}
            <div
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 bg-scrim"
              style={{
                maskImage: `radial-gradient(circle ${VIEW / 2}px at center, transparent ${VIEW / 2 - 1}px, black ${VIEW / 2}px)`,
              }}
            />
          </div>
          <label className="flex w-full max-w-[240px] flex-col gap-1 t-label">
            {m.avatar_zoom()}
            <input
              type="range"
              min={1}
              max={3}
              step={0.01}
              value={zoom}
              onChange={(e) => changeZoom(Number(e.target.value))}
              className="w-full accent-[var(--c-accent)]"
            />
          </label>
          <p className="t-meta text-ink-muted">{m.avatar_drag()}</p>
          <div className="flex flex-wrap gap-2">
            <Button isDisabled={busy} onPress={() => void save()}>
              {m.avatar_save()}
            </Button>
            <Button variant="quiet" onPress={() => input.current?.click()}>
              {m.avatar_other()}
            </Button>
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start gap-3">
          <p className="t-secondary text-ink-muted">{m.avatar_body()}</p>
          <div className="flex flex-wrap gap-2">
            <Button onPress={() => input.current?.click()}>
              <ImagePlus size={18} aria-hidden="true" />
              {current ? m.avatar_change() : m.avatar_choose()}
            </Button>
            {current && (
              <Button variant="quiet" isDisabled={busy} onPress={() => void remove()}>
                <Trash2 size={18} aria-hidden="true" />
                {m.avatar_remove()}
              </Button>
            )}
          </div>
        </div>
      )}
    </Sheet>
  );
}
