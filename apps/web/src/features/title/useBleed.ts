// How far the title page's picture reaches: up to the top of the window, out to both sides of the
// content and down to where the tabs start. The bar above it turns clear while the page is at the top.
import { type CSSProperties, type RefObject, useLayoutEffect, useState } from "react";
import { watchLayout } from "../../platform/index.ts";

export function useBleed(
  frame: RefObject<HTMLElement | null>,
  words: RefObject<HTMLElement | null>,
  on: boolean,
): CSSProperties | undefined {
  const [box, setBox] = useState<{ top: number; left: number; right: number; height: number }>();
  useLayoutEffect(() => {
    const el = frame.current;
    const page = el?.closest("main")?.parentElement;
    if (!on || !el || !page) return;
    const measure = () => {
      const at = el.getBoundingClientRect();
      const around = page.getBoundingClientRect();
      const style = getComputedStyle(page);
      const top = at.top + window.scrollY;
      const next = {
        top: -top,
        left: around.left + Number.parseFloat(style.paddingLeft || "0") - at.left,
        right: at.right - around.right,
        height: (words.current?.getBoundingClientRect().bottom ?? at.top) + window.scrollY,
      };
      setBox((was) =>
        was &&
        was.top === next.top &&
        was.left === next.left &&
        was.right === next.right &&
        was.height === next.height
          ? was
          : next,
      );
    };
    const atTop = () =>
      document.documentElement.toggleAttribute("data-picture-top", window.scrollY < 8);
    measure();
    atTop();
    const stopSize = watchLayout(el, measure);
    const stopScroll = watchLayout(el, atTop, true);
    return () => {
      stopSize();
      stopScroll();
      document.documentElement.removeAttribute("data-picture-top");
    };
  }, [frame, words, on]);
  return box;
}
