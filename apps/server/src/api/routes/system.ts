import { createRoute, z } from "@hono/zod-openapi";
import { DEFAULT_RETENTION } from "../../backup/retention.ts";
import { BackupBusy, type Backups } from "../../backup/service.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";
import { ApiError } from "../errors.ts";

/** The System page for admins: health, failing jobs and backups. */

const json = <T extends z.ZodType>(description: string, schema: T) => ({
  description,
  content: { "application/json": { schema } },
});
const guard = {
  401: problemResponse("Not signed in"),
  403: problemResponse("Admins only"),
};
const selfHostedGuard = {
  ...guard,
  404: problemResponse("No backups here (the public instance: the operator runs them)"),
};

const proxyStatus = z.object({
  /** A peer that sent forwarded headers without being a trusted proxy, in the last day. */
  untrustedPeer: z.string().nullable(),
  seenAt: z.number().nullable(),
});

const systemStatus = z.object({
  version: z.string(),
  startedAt: z.number(),
  uptimeMs: z.number(),
  dataDir: z.string(),
  disk: z.object({ freeBytes: z.number(), totalBytes: z.number() }).nullable(),
  storage: z.object({
    appDb: z.number(),
    catalogDb: z.number(),
    images: z.number(),
    avatars: z.number(),
    backups: z.number(),
  }),
  proxy: proxyStatus,
  jobs: z.object({
    loop: z.boolean(),
    waiting: z.number(),
    overdue: z.number(),
    failingCount: z.number(),
    failing: z.array(
      z.object({
        id: z.number(),
        kind: z.string(),
        error: z.string(),
        stopped: z.boolean(),
        failedAt: z.number().nullable(),
        nextAt: z.number().nullable(),
        periodic: z.boolean(),
      }),
    ),
  }),
});

const backupKind = z.enum(["nightly", "manual", "pre-update", "before-restore"]);
const settingsBody = z.object({
  hour: z.number().int().min(0).max(23),
  nightly: z.number().int().min(1).max(30),
  weekly: z.number().int().min(0).max(12),
  manual: z.number().int().min(1).max(10),
});

const backupsView = z.object({
  settings: settingsBody,
  /** Pre-update backups keep their own fixed number. */
  preUpdateKept: z.number(),
  /** The server's time zone, which the hour is in. */
  timeZone: z.string(),
  running: z
    .object({
      kind: backupKind,
      step: z.enum(["app", "catalog", "files"]),
      startedAt: z.number(),
    })
    .nullable(),
  last: z
    .object({
      kind: backupKind,
      at: z.number(),
      ok: z.boolean(),
      name: z.string().nullable(),
      error: z.string().nullable(),
      durationMs: z.number(),
    })
    .nullable(),
  nextAt: z.number().nullable(),
  backups: z.array(
    z.object({ name: z.string(), kind: backupKind, createdAt: z.number(), bytes: z.number() }),
  ),
});

const getSystem = createRoute({
  method: "get",
  path: "/instance/system",
  tags: ["instance"],
  summary: "Server health for the admin: version, uptime, storage, the job loop and failing jobs",
  responses: { 200: json("Server health", systemStatus), ...guard },
});

const retryJob = createRoute({
  method: "post",
  path: "/instance/jobs/{id}/retry",
  tags: ["instance"],
  summary: "Run a failing job again now (admin)",
  request: { params: z.object({ id: z.coerce.number().int().positive() }) },
  responses: {
    204: { description: "Queued to run now" },
    ...guard,
    404: problemResponse("No such failing job"),
  },
});

const getBackups = createRoute({
  method: "get",
  path: "/instance/backups",
  tags: ["instance"],
  summary: "Backups (admin, self-hosted): the list, the last result, the schedule and retention",
  responses: { 200: json("Backups", backupsView), ...selfHostedGuard },
});

const patchBackups = createRoute({
  method: "patch",
  path: "/instance/backups",
  tags: ["instance"],
  summary: "Change the backup hour or how many backups are kept (admin, self-hosted)",
  request: {
    body: { required: true, content: { "application/json": { schema: settingsBody.partial() } } },
  },
  responses: { 200: json("Backups", backupsView), ...selfHostedGuard },
});

const runBackup = createRoute({
  method: "post",
  path: "/instance/backups",
  tags: ["instance"],
  summary: "Run backup now (admin, self-hosted); it runs in the background, one at a time",
  responses: {
    202: json("Started; poll the list for the result", backupsView),
    ...selfHostedGuard,
    409: problemResponse("A backup is already running"),
  },
});

const timeZone = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

function view(b: Backups) {
  return {
    settings: b.settings(),
    preUpdateKept: DEFAULT_RETENTION.preUpdate,
    timeZone: timeZone(),
    ...b.status(),
    backups: b.list(),
  };
}

/** The System page (engineering §2 and §8) and the operator's service health. */
export function systemRoutes(r: Router, { system, backupAdmin, proxyWatch }: Deps) {
  const sys = () => {
    if (!system) throw new ApiError(404, "not_found", "Not found");
    return system;
  };
  const backups = () => {
    if (!backupAdmin) throw new ApiError(404, "not_found", "Not found");
    return backupAdmin;
  };

  r.openapi(getSystem, (c) => {
    requireAdmin(c);
    return c.json({ ...sys().status(), proxy: proxyWatch.status() }, 200);
  });

  r.openapi(retryJob, (c) => {
    requireAdmin(c);
    if (!sys().retry(c.req.valid("param").id)) {
      throw new ApiError(404, "not_found", "No such failing job");
    }
    return c.body(null, 204);
  });

  r.openapi(getBackups, (c) => {
    requireAdmin(c);
    return c.json(view(backups()), 200);
  });

  r.openapi(patchBackups, (c) => {
    requireAdmin(c);
    const b = backups();
    const body = c.req.valid("json");
    b.configure(Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
    return c.json(view(b), 200);
  });

  r.openapi(runBackup, (c) => {
    requireAdmin(c);
    const b = backups();
    try {
      b.startManual();
    } catch (e) {
      if (e instanceof BackupBusy) {
        throw new ApiError(409, "backup_running", "A backup is already running");
      }
      throw e;
    }
    return c.json(view(b), 202);
  });
}
