import { render, screen, waitFor } from "@testing-library/react";
import { userEvent } from "@testing-library/user-event";
import { afterEach, describe, expect, test, vi } from "vitest";
import { InsecureBanner } from "../src/features/shell/InsecureBanner.tsx";
import { InstallCard } from "../src/features/shell/InstallCard.tsx";
import { detectInstall } from "../src/platform/install.ts";

const IPHONE =
  "Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1";
const ANDROID =
  "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36";
const DESKTOP =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/126.0 Safari/537.36";

describe("what this browser can do about installing", () => {
  test("an iPhone in Safari: the steps by hand; installed apps need nothing", () => {
    expect(
      detectInstall({ ua: IPHONE, standalone: false, secure: true, canPrompt: false }),
    ).toEqual({
      installed: false,
      ios: true,
      canPrompt: false,
      secure: true,
    });
    expect(
      detectInstall({ ua: IPHONE, standalone: true, secure: true, canPrompt: false }).installed,
    ).toBe(true);
  });

  test("an iPad that calls itself a Mac is still an iPad", () => {
    const ipad =
      "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Version/17.4 Safari/605.1.15";
    expect(
      detectInstall({ ua: ipad, standalone: false, secure: true, canPrompt: false, touchPoints: 5 })
        .ios,
    ).toBe(true);
    expect(
      detectInstall({ ua: ipad, standalone: false, secure: true, canPrompt: false, touchPoints: 0 })
        .ios,
    ).toBe(false);
  });

  test("Chrome on Android or desktop offers a prompt once the browser allows it", () => {
    expect(
      detectInstall({ ua: ANDROID, standalone: false, secure: true, canPrompt: true }).canPrompt,
    ).toBe(true);
    expect(
      detectInstall({ ua: DESKTOP, standalone: false, secure: true, canPrompt: false }).canPrompt,
    ).toBe(false);
  });

  test("an insecure page cannot be installed, whatever the browser says", () => {
    const i = detectInstall({ ua: ANDROID, standalone: false, secure: false, canPrompt: true });
    expect(i.secure).toBe(false);
    expect(i.canPrompt).toBe(false);
  });
});

vi.mock("../src/platform/install.ts", async (orig) => {
  const real = await orig<typeof import("../src/platform/install.ts")>();
  return { ...real, useInstall: () => mockInstall.value };
});
const mockInstall = {
  value: {
    installed: false,
    ios: false,
    canPrompt: false,
    secure: true,
    prompt: vi.fn(async () => "accepted" as const),
  },
};
afterEach(() => {
  mockInstall.value = {
    installed: false,
    ios: false,
    canPrompt: false,
    secure: true,
    prompt: vi.fn(async () => "accepted" as const),
  };
  localStorage.clear();
});

describe("the install card", () => {
  test("a browser that can install shows a button", async () => {
    mockInstall.value = { ...mockInstall.value, canPrompt: true };
    const user = userEvent.setup();
    render(<InstallCard />);
    await user.click(screen.getByRole("button", { name: "Install the app" }));
    expect(mockInstall.value.prompt).toHaveBeenCalled();
  });

  test("on an iPhone: the steps, with the share button named", () => {
    mockInstall.value = { ...mockInstall.value, ios: true };
    render(<InstallCard />);
    expect(screen.getByText(/Tap Share/)).toBeInTheDocument();
    expect(screen.getByText(/Add to Home Screen/)).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Install the app" })).toBeNull();
  });

  test("nothing when it is installed already, or when there is nothing to offer", () => {
    mockInstall.value = { ...mockInstall.value, installed: true, canPrompt: true };
    const { container } = render(<InstallCard />);
    expect(container).toBeEmptyDOMElement();
  });

  test("it can be put away, and stays away", async () => {
    mockInstall.value = { ...mockInstall.value, canPrompt: true };
    const user = userEvent.setup();
    const { container, rerender } = render(<InstallCard dismissible />);
    await user.click(screen.getByRole("button", { name: "Not now" }));
    expect(container).toBeEmptyDOMElement();
    rerender(<InstallCard dismissible />);
    await waitFor(() => expect(container).toBeEmptyDOMElement());
  });
});

describe("the insecure-connection banner", () => {
  test("over plain http it says what does not work and why", () => {
    mockInstall.value = { ...mockInstall.value, secure: false };
    render(<InsecureBanner />);
    expect(screen.getByRole("status")).toHaveTextContent(/https/);
    expect(screen.getByRole("status")).toHaveTextContent(/install/i);
    expect(screen.getByRole("status")).toHaveTextContent(/notifications/i);
  });

  test("over https there is no banner", () => {
    const { container } = render(<InsecureBanner />);
    expect(container).toBeEmptyDOMElement();
  });

  test("it can be closed, and stays closed on this device", async () => {
    localStorage.clear();
    mockInstall.value = { ...mockInstall.value, secure: false };
    const user = userEvent.setup();
    const first = render(<InsecureBanner />);
    await user.click(screen.getByRole("button", { name: "Close this notice" }));
    expect(first.container).toBeEmptyDOMElement();
    first.unmount();
    const again = render(<InsecureBanner />);
    expect(again.container).toBeEmptyDOMElement();
    localStorage.clear();
  });
});
