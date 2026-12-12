// The About page: what the app is, data credits, privacy and support.
import { PRODUCT_NAME } from "@dimfall/core";
import { Link } from "@tanstack/react-router";
import { m } from "../../i18n.ts";
import { copyText } from "../../platform/index.ts";
import { Button } from "../../ui/Button.tsx";
import { useToast } from "../../ui/Toast.tsx";
import { linkClass } from "../setup/AuthPage.tsx";
import { SupportEntry, useInstanceInfo } from "./SupportAndAbout.tsx";

function Block({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section aria-label={title} className="flex flex-col gap-2">
      <h2 className="t-section-title">{title}</h2>
      {children}
    </section>
  );
}

/** About: what it is, the data credits the providers require, privacy, support. */
export function About() {
  const info = useInstanceInfo();
  const toast = useToast();
  const version = info.data?.version;

  async function copyVersion() {
    if (!version) return;
    if (await copyText(version)) toast.show({ message: m.about_version_copied() });
  }

  return (
    <div className="flex max-w-[520px] flex-col gap-6">
      <h1 className="t-large-title">{m.about_title()}</h1>
      <p className="t-body text-ink-muted">{m.about_intro({ name: PRODUCT_NAME })}</p>

      {version && (
        <div className="flex flex-wrap items-center gap-3">
          <p className="t-secondary">{m.about_version({ version })}</p>
          <Button variant="quiet" onPress={() => void copyVersion()}>
            {m.about_copy_version()}
          </Button>
        </div>
      )}

      <Block title={m.about_tmdb_title()}>
        {/* TMDB's own logo, as its terms ask: smaller than ours, beside the notice. */}
        <img src="/tmdb-logo.svg" alt="TMDB" className="h-3 w-auto self-start" />
        <p className="t-body text-ink-muted">{m.about_tmdb_notice()}</p>
        <p className="t-body text-ink-muted">{m.about_justwatch()}</p>
        <p className="t-body text-ink-muted">{m.about_tvmaze()}</p>
      </Block>

      <Block title={m.about_privacy_title()}>
        <p className="t-body text-ink-muted">{m.about_privacy()}</p>
      </Block>

      <Block title={m.about_licences_title()}>
        <p className="t-body text-ink-muted">{m.about_licences({ name: PRODUCT_NAME })}</p>
      </Block>

      {info.data?.mode === "public" && (
        <p className="t-secondary">
          <Link to="/terms" className={linkClass}>
            {m.legal_terms_link()}
          </Link>
          {" · "}
          <Link to="/privacy" className={linkClass}>
            {m.legal_privacy_link()}
          </Link>
        </p>
      )}

      <SupportEntry />
    </div>
  );
}
