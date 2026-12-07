import { api, unwrap } from "../../app/api.ts";
import { deviceLabel, subscribePush } from "../../platform/push.ts";

/**
 * Turns push on for this device (ADR 0018): the browser asks for permission now, then the
 * subscription goes to the server. Settings and the welcome steps both use it.
 */
export async function turnOnPush(): Promise<"on" | "denied" | "unsupported"> {
  const { publicKey } = unwrap(await api.GET("/push/key"));
  const sub = await subscribePush(publicKey);
  if (sub === "denied" || sub === "unsupported") return sub;
  unwrap(await api.POST("/push/subscriptions", { body: { ...sub, label: deviceLabel() } }));
  return "on";
}
