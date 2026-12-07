import { fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SwipeToMark } from "../src/ui/SwipeToMark.tsx";
import {
  handedPoster,
  namePoster,
  SHARED_POSTER,
  watchTitleLinks,
} from "../src/ui/sharedPoster.ts";

afterEach(() => {
  document.body.innerHTML = "";
});

describe("the poster that grows into the title page", () => {
  test("only the tapped poster carries the shared name; the title page's gives it up", () => {
    document.body.innerHTML = `
      <div id="page" data-shared-poster style="view-transition-name: ${SHARED_POSTER}"></div>
      <div id="a" data-poster></div>
      <div id="b" data-poster></div>`;
    const el = (id: string) => document.getElementById(id) as HTMLElement;
    namePoster(el("a"));
    expect(el("a").style.viewTransitionName).toBe(SHARED_POSTER);
    expect(el("page").style.viewTransitionName).toBe("none");
    namePoster(el("b"));
    expect(el("b").style.viewTransitionName).toBe(SHARED_POSTER);
    expect(el("a").style.viewTransitionName).toBe("");
  });

  test("a tap on any title link names the poster in the link or in its row, and hands it over", () => {
    document.body.innerHTML = `
      <ul>
        <li><div data-poster data-poster-path="/a.jpg"></div><a id="t" href="/title/tv%3A1">Show</a></li>
        <li><a id="p" href="/person/3">Person</a><div data-poster></div></li>
      </ul>`;
    const stop = watchTitleLinks();
    const link = document.getElementById("t") as HTMLElement;
    link.addEventListener("click", (e) => e.preventDefault());
    link.click();
    const poster = document.querySelector("[data-poster]") as HTMLElement;
    expect(poster.style.viewTransitionName).toBe(SHARED_POSTER);
    expect(handedPoster("tv:1")).toBe("/a.jpg");
    expect(handedPoster("tv:2")).toBeUndefined();
    // Not a title: nothing is named.
    (document.getElementById("p") as HTMLElement).click();
    const other = document.querySelectorAll<HTMLElement>("[data-poster]")[1];
    expect(other?.style.viewTransitionName).toBe("");
    stop();
  });
});

describe("swipe to mark", () => {
  const row = (onMark: () => void, disabled = false) =>
    render(
      <SwipeToMark label="Watched" onMark={onMark} disabled={disabled}>
        <span>S1E2</span>
      </SwipeToMark>,
    );
  const swipe = (dx: number, dy = 0, pointerType = "touch") => {
    const target = screen.getByText("S1E2").parentElement as HTMLElement;
    fireEvent.pointerDown(target, {
      pointerId: 1,
      isPrimary: true,
      pointerType,
      clientX: 0,
      clientY: 0,
    });
    fireEvent.pointerMove(target, { pointerId: 1, pointerType, clientX: dx / 2, clientY: dy / 2 });
    fireEvent.pointerMove(target, { pointerId: 1, pointerType, clientX: dx, clientY: dy });
    fireEvent.pointerUp(target, { pointerId: 1, pointerType, clientX: dx, clientY: dy });
  };

  test("a swipe to the right past the threshold marks", () => {
    const onMark = vi.fn();
    row(onMark);
    swipe(200);
    expect(onMark).toHaveBeenCalledOnce();
  });

  test("a short swipe springs back, a scroll and a mouse drag do nothing, nor a marked row", () => {
    const onMark = vi.fn();
    const { unmount } = row(onMark);
    swipe(40);
    swipe(30, 200);
    swipe(-200);
    swipe(200, 0, "mouse");
    expect(onMark).not.toHaveBeenCalled();
    unmount();
    row(onMark, true);
    swipe(200);
    expect(onMark).not.toHaveBeenCalled();
  });
});
