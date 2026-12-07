import { afterEach, describe, expect, test, vi } from "vitest";
import { notificationFrom, safePath } from "../src/platform/notification.ts";
import { pushState, subscribePush, unsubscribePush } from "../src/platform/push.ts";

describe("a push message becomes a notification", () => {
  test("title, body, a tag that replaces older ones, the icon, and where a tap goes", () => {
    const n = notificationFrom({
      title: "The Lantern Keepers",
      body: "S1E2 is out",
      url: "/title/tv:9001",
      tag: "episode:12",
    });
    expect(n.title).toBe("The Lantern Keepers");
    expect(n.options).toMatchObject({
      body: "S1E2 is out",
      tag: "episode:12",
      icon: "/icon-192.png",
      data: { url: "/title/tv:9001" },
    });
  });

  test("a message that is not what the server sends still shows something sensible", () => {
    expect(notificationFrom(null).title).toBe("Dimfall");
    expect(notificationFrom("text").options.data.url).toBe("/");
    expect(notificationFrom({ title: 7, body: {} }).options.body).toBe("");
  });

  test("a tap only ever opens a page of this app", () => {
    expect(safePath("/title/tv:1")).toBe("/title/tv:1");
    expect(safePath("https://evil.example/")).toBe("/");
    expect(safePath("//evil.example/x")).toBe("/");
    expect(safePath("/\\evil.example")).toBe("/");
    expect(safePath("javascript:alert(1)")).toBe("/");
    expect(safePath(undefined)).toBe("/");
  });
});

describe("push in this browser", () => {
  afterEach(() => vi.unstubAllGlobals());

  test("unsupported without a service worker or the Push API", async () => {
    vi.stubGlobal("navigator", {});
    expect(await pushState()).toBe("unsupported");
  });

  test("subscribing asks for permission, then subscribes with the server's key", async () => {
    const subscribe = vi.fn(async (o: { applicationServerKey: Uint8Array }) => ({
      toJSON: () => ({
        endpoint: "https://fcm.googleapis.com/fcm/send/x",
        keys: { p256dh: "P", auth: "A" },
        key: o.applicationServerKey,
      }),
    }));
    const reg = { pushManager: { subscribe, getSubscription: async () => null } };
    vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(reg) } });
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: async () => "granted",
    });
    const s = await subscribePush("BAAA");
    expect(s).toEqual({
      endpoint: "https://fcm.googleapis.com/fcm/send/x",
      keys: { p256dh: "P", auth: "A" },
    });
    expect(subscribe.mock.calls[0]?.[0]).toMatchObject({ userVisibleOnly: true });
  });

  test("a refused permission is said plainly", async () => {
    const reg = { pushManager: { subscribe: vi.fn(), getSubscription: async () => null } };
    vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(reg) } });
    vi.stubGlobal("PushManager", function PushManager() {});
    vi.stubGlobal("Notification", {
      permission: "default",
      requestPermission: async () => "denied",
    });
    expect(await subscribePush("BAAA")).toBe("denied");
    expect(reg.pushManager.subscribe).not.toHaveBeenCalled();
  });

  test("unsubscribing hands back the endpoint, so the server can forget it too", async () => {
    const unsubscribe = vi.fn(async () => true);
    const reg = {
      pushManager: {
        getSubscription: async () => ({
          endpoint: "https://fcm.googleapis.com/fcm/send/x",
          unsubscribe,
        }),
      },
    };
    vi.stubGlobal("navigator", { serviceWorker: { ready: Promise.resolve(reg) } });
    vi.stubGlobal("PushManager", function PushManager() {});
    expect(await unsubscribePush()).toBe("https://fcm.googleapis.com/fcm/send/x");
    expect(unsubscribe).toHaveBeenCalled();
  });
});
