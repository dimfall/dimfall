import { m } from "../../i18n.ts";

export type Step = "code" | "account" | "address" | "metadata" | "review";
export const steps: { id: Step; label: string }[] = [
  {
    id: "code",
    get label() {
      return m.setup_step_code();
    },
  },
  {
    id: "account",
    get label() {
      return m.setup_step_account();
    },
  },
  {
    id: "address",
    get label() {
      return m.setup_step_address();
    },
  },
  {
    id: "metadata",
    get label() {
      return m.setup_step_metadata();
    },
  },
  {
    id: "review",
    get label() {
      return m.setup_step_review();
    },
  },
];

export interface Draft {
  code: string;
  name: string;
  username: string;
  email: string;
  password: string;
  publicUrl: string;
  proxies: string;
  /** Optional: a TMDB key, saved (and tried) once the admin is signed in. */
  tmdbKey: string;
}

export const emptyDraft: Draft = {
  code: "",
  name: "",
  username: "",
  email: "",
  password: "",
  publicUrl: "",
  proxies: "",
  tmdbKey: "",
};

export const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const USERNAME = /^[A-Za-z0-9_.]{3,32}$/;

export type Errors = Partial<Record<keyof Draft, string>>;

export function parseProxies(input: string): string[] {
  return input
    .split(/[,\s]+/)
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Cheap client-side checks so people see problems early; the server checks again. */
export function validate(step: Step, d: Draft, msg: Record<string, string>): Errors {
  const e: Errors = {};
  if (step === "code" && d.code.trim().length < 4) e.code = msg.codeInvalid as string;
  if (step === "account") {
    if (d.name.trim().length < 1) e.name = m.setup_name_required();
    if (!USERNAME.test(d.username.trim())) e.username = msg.usernameBad as string;
    if (d.email.trim() && !EMAIL.test(d.email.trim())) e.email = msg.emailBad as string;
    if (d.password.length < 10) e.password = msg.passwordShort as string;
  }
  if (step === "address") {
    if (d.publicUrl.trim()) {
      try {
        const u = new URL(d.publicUrl.trim());
        if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("scheme");
      } catch {
        e.publicUrl = msg.addressBad as string;
      }
    }
    const IP = /^[0-9a-fA-F:.]+(\/\d{1,2})?$/;
    if (parseProxies(d.proxies).some((p) => !IP.test(p))) e.proxies = msg.proxyBad as string;
  }
  if (step === "metadata" && d.tmdbKey.trim() && d.tmdbKey.trim().length < 16) {
    e.tmdbKey = m.setup_tmdb_short();
  }
  return e;
}
