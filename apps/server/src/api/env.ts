import { ErrorCode, problemSchema } from "@dimfall/core";
import { OpenAPIHono, type z } from "@hono/zod-openapi";
import type { Context } from "hono";
import type { Accounts } from "../account/account.ts";
import type { Admin } from "../admin/admin.ts";
import type { System } from "../admin/system.ts";
import type { UpdateCheck } from "../admin/updates.ts";
import type { Auth } from "../auth/auth.ts";
import { isAdminRole } from "../auth/auth.ts";
import type { AuthService } from "../auth/service.ts";
import type { Backups } from "../backup/service.ts";
import type { Browse } from "../catalog/browse.ts";
import type { Catalog } from "../catalog/catalog.ts";
import type { MetadataKey } from "../catalog/metadata-key.ts";
import type { People } from "../catalog/people.ts";
import type { Ratings } from "../catalog/ratings.ts";
import type { Config } from "../config.ts";
import type { Databases } from "../db/open.ts";
import type { ProxyWatch } from "../http/proxy-watch.ts";
import type { Arr } from "../integrations/arr.ts";
import type { JellyfinPlugin } from "../integrations/jellyfin-plugin.ts";
import type { MediaServers } from "../integrations/mediaservers.ts";
import type { Channels } from "../notifications/channels.ts";
import type { Notifications } from "../notifications/notifications.ts";
import type { ServerNews } from "../notifications/server-news.ts";
import type { Comments } from "../social/comments.ts";
import type { Links } from "../social/links.ts";
import type { Social } from "../social/social.ts";
import type { Calendar } from "../tracking/calendar.ts";
import type { Diary } from "../tracking/diary.ts";
import type { Follows } from "../tracking/follows.ts";
import type { ForYou } from "../tracking/foryou.ts";
import type { Lists } from "../tracking/lists.ts";
import type { MyServer } from "../tracking/my-server.ts";
import type { StatsService } from "../tracking/stats.ts";
import type { Tracking } from "../tracking/tracking.ts";
import { ApiError, problem, sendProblem } from "./errors.ts";
import type { CheckPassword } from "./password-check.ts";

/**
 * What the route modules share: the services a handler can use (`Deps`), the request context
 * (`Env`), a router and the sign-in guards.
 */

/** The session Better Auth returns for a signed-in request. */
export type SessionInfo = NonNullable<Awaited<ReturnType<Auth["api"]["getSession"]>>>;

/** The services a route handler can use. */
export interface Deps {
  config: Config;
  dbs: Databases;
  authService: AuthService;
  now: () => number;
  /** The account password, asked for by actions that need it; limited per person. */
  checkPassword: CheckPassword;
  /** Forwarded headers from a peer that is not a trusted proxy (System page). */
  proxyWatch: ProxyWatch;
  catalog?: Catalog | undefined;
  browse?: Browse | undefined;
  tracking?: Tracking | undefined;
  calendar?: Calendar | undefined;
  diary?: Diary | undefined;
  notifications?: Notifications | undefined;
  /** Absent where there are no media servers. */
  serverNews?: ServerNews | undefined;
  accounts?: Accounts | undefined;
  admin?: Admin | undefined;
  ratings?: Ratings | undefined;
  people?: People | undefined;
  stats?: StatsService | undefined;
  lists?: Lists | undefined;
  social?: Social | undefined;
  comments?: Comments | undefined;
  metadataKey?: MetadataKey | undefined;
  links?: Links | undefined;
  channels?: Channels | undefined;
  arr?: Arr | undefined;
  follows?: Follows | undefined;
  media?: MediaServers | undefined;
  /** The Jellyfin plugin's calls (ADR 0024); self-hosted only. */
  jellyfinPlugin?: JellyfinPlugin | undefined;
  forYou?: ForYou | undefined;
  /** Choosing from what is on a person's own media server. */
  myServer?: MyServer | undefined;
  /** The opt-in update check; self-hosted only. */
  updates?: UpdateCheck | undefined;
  /** Server health for the System page and the operator page. */
  system?: System | undefined;
  /** Backups on the System page; self-hosted only. */
  backupAdmin?: Backups | undefined;
}

/** Hono context: the session the middleware sets, or null when signed out. */
export interface Env {
  Variables: { session: SessionInfo | null };
}

/** Validation failures become problem details with a field list (ADR 0014). */
function defaultHook(result: { success: boolean; error?: z.ZodError }, c: Context) {
  if (result.success || !result.error) return;
  const errors = result.error.issues.map((i) => ({ path: i.path.join("."), message: i.message }));
  return sendProblem(c, problem(422, ErrorCode.validation, "Validation failed", { errors }));
}

/** A router that answers validation failures with a problem response. */
export const router = () => new OpenAPIHono<Env>({ defaultHook });
export type Router = ReturnType<typeof router>;

/** The OpenAPI entry for an error answer. */
export const problemResponse = (description: string) => ({
  description,
  content: { "application/problem+json": { schema: problemSchema } },
});

/** The signed-in session, or a 401 problem. */
export function requireUser(c: Context<Env>): SessionInfo {
  const s = c.get("session");
  if (!s) throw new ApiError(401, ErrorCode.unauthorized, "Sign in required");
  return s;
}

/** The signed-in admin's session, or a 401 or 403 problem. */
export function requireAdmin(c: Context<Env>): SessionInfo {
  const s = requireUser(c);
  if (!isAdminRole(s.user.role)) throw new ApiError(403, ErrorCode.forbidden, "Admins only");
  return s;
}
