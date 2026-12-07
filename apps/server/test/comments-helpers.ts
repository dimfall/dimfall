import { expect } from "vitest";
import { boot, SAM } from "./public-instance.ts";

export type T = Awaited<ReturnType<typeof boot>>;
export const KIM = {
  name: "Kim Real Name",
  username: "kim",
  email: "kim@example.test",
  password: "another long one",
};
export const EP = "episode:5001";

/** A person signs up, confirms the address and signs in; returns the bearer header. */
export async function signsUp(t: T, who: typeof SAM) {
  await t.call("POST", "/api/auth/sign-up/email", who);
  const link = t.linkTo(who.email) as string;
  const u = new URL(link, "http://localhost");
  await t.call("GET", u.pathname + u.search);
  const r = await t.signIn("username", who.username, who.password);
  return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
}
export const idOf = (t: T, username: string) =>
  (t.core.dbs.app.prepare("SELECT id FROM user WHERE username = ?").get(username) as { id: string })
    .id;
export const DAY = 86_400_000;
export const older = (t: T, username: string, days: number) =>
  t.core.dbs.app
    .prepare("UPDATE user SET created_at = ? WHERE username = ?")
    .run(Date.now() - days * DAY, username);
export const watch = (t: T, username: string, item = EP) =>
  t.core.dbs.app
    .prepare(
      `INSERT INTO watch_events (id, user_id, item_id, title_key, precision, source, runtime_minutes, created_at, updated_at)
       VALUES (?, ?, ?, 'tv:9001', 'day', 'manual', 40, 1, 1)`,
    )
    .run(`ev-${username}-${item}`, idOf(t, username), item);

export const post = (
  t: T,
  h: Record<string, string>,
  text: string,
  extra: Record<string, unknown> = {},
) =>
  t.call(
    "POST",
    "/api/v1/comments",
    { titleKey: "tv:9001", target: EP, text, scope: "public", ...extra },
    h,
  );
export const list = async (t: T, h: Record<string, string>, scope = "public") =>
  (await (await t.call("GET", `/api/v1/comments/${EP}?scope=${scope}`, undefined, h)).json()) as {
    items: {
      id: string;
      text: string | null;
      parentId: string | null;
      removed: boolean;
      hidden: { by: string; reason: string | null } | null;
      person: { name: string; username: string | null } | null;
    }[];
  };

/** The operator fills in the legal details: the contact point comes before public comments. */
export async function fillLegal(t: T, op: Record<string, string>) {
  const r = await t.call(
    "PATCH",
    "/api/v1/legal",
    {
      operatorName: "Rowan",
      contactEmail: "help@dimfall.example",
      hostingProvider: "A VPS",
      backupRetention: "5 weeks",
    },
    op,
  );
  expect(r.status).toBe(200);
}

/** Operator switches public comments on; two people who may write. */
export async function ready() {
  const t = await boot();
  const op = await t.operatorAuth();
  await fillLegal(t, op);
  const sam = await signsUp(t, SAM);
  const kim = await signsUp(t, KIM);
  expect((await t.call("PATCH", "/api/v1/comments/settings", { enabled: true }, op)).status).toBe(
    200,
  );
  for (const u of ["sam", "kim"]) {
    older(t, u, 8);
    watch(t, u);
  }
  return { t, op, sam, kim };
}
