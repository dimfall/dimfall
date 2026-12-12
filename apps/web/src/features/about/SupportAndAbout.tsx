// The support entry and the way to About, plus the instance info they depend on.
import { PRODUCT_NAME } from "@dimfall/core";
import { useQuery } from "@tanstack/react-query";
import { Link } from "@tanstack/react-router";
import { instanceInfo } from "../../app/instance.ts";
import { m } from "../../i18n.ts";

/** The instance's public details, such as the support link. */
export const useInstanceInfo = () =>
  useQuery({ queryKey: ["instance-info"], queryFn: instanceInfo, staleTime: 5 * 60_000 });

const linkClass =
  "t-label text-ink underline underline-offset-4 outline-hidden focus-visible:outline-2 focus-visible:outline-accent";

/** The one discreet "Support the project" entry: shown only when a link is set. */
export function SupportEntry() {
  const url = useInstanceInfo().data?.supportUrl;
  if (!url) return null;
  return (
    <section aria-label={m.support_title()} className="flex flex-col gap-3">
      <h3 className="t-row-title">{m.support_title()}</h3>
      <p className="t-body text-ink-muted">{m.support_text()}</p>
      <div>
        <a href={url} target="_blank" rel="noopener noreferrer" className={linkClass}>
          {m.support_link()}
        </a>
      </div>
    </section>
  );
}

/** On the profile page: the support entry and the way to About. */
export function SupportAndAbout() {
  return (
    <>
      <SupportEntry />
      <div>
        <Link to="/about" className={linkClass}>
          {m.about_link({ name: PRODUCT_NAME })}
        </Link>
      </div>
    </>
  );
}
