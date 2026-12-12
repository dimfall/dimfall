import { createRoute, z } from "@hono/zod-openapi";
import { legalDetails, setSetting } from "../../settings.ts";
import { type Deps, problemResponse, type Router, requireAdmin } from "../env.ts";

/** The privacy and terms texts of the instance. */

const json = <T extends z.ZodType>(schema: T) => ({ content: { "application/json": { schema } } });

const KEY = "legal";

const text = (max: number) => z.string().trim().max(max);

/** The facts the privacy statement and the terms of the public instance fill in. */
const legalSchema = z.object({
  operatorName: text(120),
  contactEmail: text(254),
  hostingProvider: text(120),
  /** How long backups are kept, in words, e.g. "5 weeks". */
  backupRetention: text(60),
});

const answerSchema = legalSchema.extend({
  /** Everything the pages need is filled in. */
  complete: z.boolean(),
});

const getRoute = createRoute({
  method: "get",
  path: "/legal",
  tags: ["instance"],
  summary: "Who runs the public instance, for the privacy statement and the terms (public)",
  responses: { 200: { description: "Legal details", ...json(answerSchema) } },
});

const patchRoute = createRoute({
  method: "patch",
  path: "/legal",
  tags: ["instance"],
  summary: "Fill in the legal details (admin)",
  request: { body: { required: true, ...json(legalSchema.partial()) } },
  responses: {
    200: { description: "Legal details", ...json(answerSchema) },
    401: problemResponse("Not signed in"),
    403: problemResponse("Admins only"),
  },
});

export function legalRoutes(r: Router, { dbs, now }: Deps) {
  const current = () => legalDetails(dbs.appDb);

  r.openapi(getRoute, (c) => c.json(current(), 200));

  r.openapi(patchRoute, (c) => {
    requireAdmin(c);
    const { complete: _complete, ...stored } = current();
    setSetting(dbs.appDb, KEY, { ...stored, ...c.req.valid("json") }, now());
    return c.json(current(), 200);
  });
}
