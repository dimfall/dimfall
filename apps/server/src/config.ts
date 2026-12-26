import { SUPPORT_LINK } from "@dimfall/core";
import { z } from "zod";

/**
 * Environment configuration (engineering §1). Read once at start-up; an invalid value stops the
 * server with a clear message. Runtime settings live in the database (see settings.ts).
 *
 * Every variable carries its documentation (`meta`): the configuration reference of the docs site
 * is generated from it (`config-docs.ts`, `pnpm gen:config-docs`), and a test fails when the page
 * is out of date. Change the text here, never on the page.
 */
const csv = z.string().transform((s) =>
  s
    .split(",")
    .map((p) => p.trim())
    .filter(Boolean),
);

/** Where a variable is listed on the reference page. */
export const CONFIG_GROUPS = {
  core: "Start-up",
  metadata: "Titles and scores",
  mail: "E-mail",
  public: "Public instance",
  network: "Network and integrations",
  testing: "Tests and mirrors",
} as const;

// A type, not an interface, so it fits zod's metadata record.
export type ConfigDoc = {
  description: string;
  group: keyof typeof CONFIG_GROUPS;
  /** What happens when the variable is not set and it has no default value. */
  unset?: string;
};

const doc = (d: ConfigDoc) => d;

const schema = z.object({
  MODE: z
    .enum(["selfhosted", "public"])
    .default("selfhosted")
    .meta(
      doc({
        group: "core",
        description:
          "`selfhosted` for your own server, `public` for a public instance with open sign-up.",
      }),
    ),
  PUBLIC_URL: z
    .url()
    .transform((v) => v.replace(/\/+$/, ""))
    .optional()
    .meta(
      doc({
        group: "core",
        unset: "The address saved in the setup wizard",
        description:
          "The address people open the app on, such as `https://tv.example.com`. Links, invitations, webhooks and passkeys use it. When set, it wins over the address saved in the wizard, and Manage shows the field as set by the environment.",
      }),
    ),
  PORT: z.coerce
    .number()
    .int()
    .min(1)
    .max(65535)
    .default(8080)
    .meta(
      doc({
        group: "core",
        description: "The plain-HTTP port the app listens on. HTTPS is your reverse proxy's job.",
      }),
    ),
  DATA_DIR: z
    .string()
    .min(1)
    .default("/data")
    .meta(
      doc({
        group: "core",
        description:
          "Where the two databases, the image cache, the backups and the secret key live. The Docker image uses `/data`; the Proxmox installer sets `/var/lib/dimfall`.",
      }),
    ),
  TRUSTED_PROXIES: csv.optional().meta(
    doc({
      group: "core",
      unset: "The list saved in the wizard or Settings (none at first)",
      description:
        "Comma-separated addresses or ranges of your reverse proxy, such as `10.0.0.2` or `172.18.0.0/16`. Only these may set `X-Forwarded-For`, which the per-address limits rely on. When set, it wins over the stored list.",
    }),
  ),
  WORKER: z
    .enum(["off"], {
      error: "WORKER only takes `off`; leave it unset to run the background jobs",
    })
    .optional()
    .meta(
      doc({
        group: "core",
        unset: "One process serves the app and runs the background jobs",
        description:
          "`off` starts the server without the background jobs: no scheduled backups, metadata refresh, imports, polling or notifications until it is started again without it. For troubleshooting and tests; the System page in Settings then says the jobs are paused. There is no jobs-only process: the server is one process.",
      }),
    ),
  LOG_LEVEL: z
    .enum(["debug", "info", "warn", "error"])
    .default("info")
    .meta(
      doc({
        group: "core",
        description:
          "`debug`, `info`, `warn` or `error`. Logs are JSON lines on standard output and never contain passwords, tokens or e-mail addresses.",
      }),
    ),
  IMAGE_CACHE_MAX_MB: z.coerce
    .number()
    .int()
    .positive()
    .default(2048)
    .meta(
      doc({
        group: "core",
        description:
          "Size limit of the poster and backdrop cache, in megabytes. The least recently used images go first.",
      }),
    ),
  WEB_DIR: z
    .string()
    .min(1)
    .optional()
    .meta(
      doc({
        group: "core",
        unset: "`web/` next to the server",
        description:
          "The folder of the built web app the server serves. The release, the Docker image and the Proxmox install all use the default.",
      }),
    ),
  TMDB_API_KEY: z
    .string()
    .min(1)
    .optional()
    .meta(
      doc({
        group: "metadata",
        unset: "None: enter a key in Settings",
        description:
          "Your free TMDB key: the API Read Access Token (starts with `eyJ`) or the short v3 key. Titles, posters and air dates come from TMDB. A key entered in Settings, under Titles (TMDB), wins over this one.",
      }),
    ),
  MDBLIST_API_KEY: z
    .string()
    .min(8)
    .optional()
    .meta(
      doc({
        group: "metadata",
        unset: "No scores from other sites",
        description:
          "An MDBList key for IMDb, Rotten Tomatoes, Metacritic and Letterboxd scores on title pages. Free at mdblist.com (Preferences, API key), 1,000 requests a day; scores are cached and refreshed weekly.",
      }),
    ),
  SMTP_URL: z
    .string()
    .regex(/^smtps?:\/\//, "An smtp:// or smtps:// address")
    .optional()
    .meta(
      doc({
        group: "mail",
        unset: "No e-mail",
        description:
          "The mail server, such as `smtps://user:password@smtp.example.com:465`. Needed for password reset by e-mail and the e-mail notification channel. Required on a public instance: without it, nobody can sign up.",
      }),
    ),
  MAIL_FROM: z
    .string()
    .min(3)
    .optional()
    .meta(
      doc({
        group: "mail",
        unset: "None",
        description: "The sender of every e-mail, such as `Dimfall <no-reply@example.com>`.",
      }),
    ),
  MAX_ACCOUNTS: z.coerce
    .number()
    .int()
    .min(0)
    .optional()
    .meta(
      doc({
        group: "public",
        unset: "No cap",
        description:
          "Public instance: how many accounts the service takes; the operator account is not counted. The operator can change it on the operator page, and that stored value wins.",
      }),
    ),
  SUPPORT_URL: z
    .union([z.literal("off"), z.literal(""), z.url({ protocol: /^https$/ })])
    .default(SUPPORT_LINK)
    .transform((v) => (v === "off" ? undefined : v === "" ? SUPPORT_LINK : v))
    .meta(
      doc({
        group: "core",
        description:
          "The donation link shown in About and Settings: the project's own page unless you set another `https` link, or `off` to show none.",
      }),
    ),
  ALLOW_LOOPBACK_URLS: z
    .enum(["true", "false"])
    .default("false")
    .transform((v) => v === "true")
    .meta(
      doc({
        group: "network",
        description:
          "Self-hosted: `true` lets addresses people enter (ntfy, webhooks, Seerr, Sonarr, Radarr, media servers) reach this machine itself, for a service on the same host. Link-local addresses and cloud metadata stay closed. Ignored on a public instance.",
      }),
    ),
  TMDB_API_BASE: z
    .url()
    .optional()
    .meta(
      doc({
        group: "testing",
        unset: "TMDB itself",
        description: "Where the TMDB API is fetched from. For tests and mirrors only.",
      }),
    ),
  TMDB_IMAGE_BASE: z
    .url()
    .optional()
    .meta(
      doc({
        group: "testing",
        unset: "TMDB itself",
        description: "Where TMDB images are fetched from. For tests and mirrors only.",
      }),
    ),
  TVMAZE_API_BASE: z
    .url()
    .optional()
    .meta(
      doc({
        group: "testing",
        unset: "TVmaze itself",
        description: "Where TVmaze (air times) is fetched from. For tests and mirrors only.",
      }),
    ),
  MDBLIST_API_BASE: z
    .url()
    .optional()
    .meta(
      doc({
        group: "testing",
        unset: "MDBList itself",
        description: "Where MDBList is fetched from. For tests only.",
      }),
    ),
});

/** The schema itself, for the generated reference (config-docs.ts). */
export const configSchema = schema;

export type Config = z.infer<typeof schema>;

/** The environment has an invalid value. */
export class ConfigError extends Error {}

/** Parses and validates the environment; throws `ConfigError`. */
export function loadConfig(env: Record<string, string | undefined> = process.env): Config {
  // Treat empty strings as unset, as compose files often pass `VAR=`.
  const cleaned = Object.fromEntries(
    Object.entries(env).filter(([, v]) => v !== undefined && v !== ""),
  );
  const result = schema.safeParse(cleaned);
  if (!result.success) {
    const lines = result.error.issues.map((i) => `  ${i.path.join(".")}: ${i.message}`);
    throw new ConfigError(`Invalid configuration:\n${lines.join("\n")}`);
  }
  return result.data;
}
