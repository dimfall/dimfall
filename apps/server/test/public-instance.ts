import { expect } from "vitest";
import { createApp } from "../src/api/app.ts";
import { loadConfig } from "../src/config.ts";
import type { Mail } from "../src/mail/mailer.ts";
import { start } from "../src/main.ts";
import { tempDir } from "./helpers.ts";

export const OPERATOR = {
  name: "Operator",
  username: "operator",
  email: "op@example.test",
  password: "correct horse 1",
};
export const SAM = {
  name: "Sam",
  username: "sam",
  email: "sam@example.test",
  password: "another long one",
};

let peer = 0;

/** A public (or self-hosted) instance with a mail sink, and the operator already set up. */
export async function boot(
  o: { env?: Record<string, string>; mail?: boolean; operator?: boolean } = {},
) {
  const lines: string[] = [];
  const sent: Mail[] = [];
  const config = loadConfig({
    DATA_DIR: tempDir(),
    WORKER: "off",
    MODE: "public",
    PUBLIC_URL: "https://dimfall.example",
    ...o.env,
  });
  const core = await start(config, {
    log: (l) => lines.push(l),
    ...(o.mail === false ? {} : { mailer: { send: async (m: Mail) => void sent.push(m) } }),
  });
  let remote = `198.51.100.${++peer}`;
  const { app } = createApp({
    config,
    dbs: core.dbs,
    authService: core.authService,
    accounts: core.accounts,
    admin: core.admin,
    social: core.social,
    comments: core.comments,
    notifications: core.notifications,
    tracking: core.tracking,
    system: core.system,
    backupAdmin: core.backupAdmin,
    remoteAddress: (c) => {
      const peerHeader = c.req.header("x-test-peer");
      return peerHeader ? `198.51.100.${200 + Number(peerHeader)}` : remote;
    },
  });
  const call = (
    method: string,
    path: string,
    body?: unknown,
    headers: Record<string, string> = {},
  ) =>
    app.request(path, {
      method,
      headers: { "content-type": "application/json", ...headers },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const code = /Setup code: (\S+)/.exec(lines.join("\n"))?.[1];
  if (o.operator !== false && code) {
    expect((await call("POST", "/api/v1/setup", { ...OPERATOR, code })).status).toBe(201);
  }
  const signIn = async (path: "username" | "email", id: string, password: string) =>
    call(
      "POST",
      `/api/auth/sign-in/${path}`,
      path === "username" ? { username: id, password } : { email: id, password },
    );
  const operatorAuth = async () => {
    const r = await signIn("username", OPERATOR.username, OPERATOR.password);
    return { authorization: `Bearer ${r.headers.get("set-auth-token")}` };
  };
  /** The link in the last mail to an address. */
  const linkTo = (to: string) => {
    const m = sent.filter((x) => x.to === to).at(-1);
    return m ? (/(https?:\/\/\S+|\/api\/auth\/\S+)/.exec(m.text)?.[1] ?? null) : null;
  };
  return {
    app,
    core,
    call,
    sent,
    signIn,
    operatorAuth,
    linkTo,
    setRemote: (ip: string) => {
      remote = ip;
    },
  };
}
