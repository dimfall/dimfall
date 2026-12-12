// The privacy and terms pages, filled from the operator's details.
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useRouter } from "@tanstack/react-router";
import { api, unwrap } from "../../app/api.ts";
import { usePublicComments } from "../../app/instance.ts";
import { m } from "../../i18n.ts";
import { ErrorState } from "../../ui/ErrorState.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { AuthPage, linkClass } from "../setup/AuthPage.tsx";

/** The operator's legal details and the public-comments switch. */
export const useLegal = () =>
  useQuery({
    queryKey: ["legal"],
    queryFn: async () => unwrap(await api.GET("/legal")),
    staleTime: 5 * 60_000,
  });

type Legal = {
  operatorName: string;
  contactEmail: string;
  hostingProvider: string;
  backupRetention: string;
};

function Page({ title, sections }: { title: string; sections: [string, string][] }) {
  const router = useRouter();
  const navigate = useNavigate();
  return (
    <AuthPage title={title}>
      <div className="flex flex-col gap-6">
        {sections.map(([heading, body]) => (
          <section key={heading} aria-label={heading} className="flex flex-col gap-2">
            <h2 className="t-section-title">{heading}</h2>
            <p className="t-body text-ink-muted">{body}</p>
          </section>
        ))}
      </div>
      {/* Back where the reader came from (an episode, sign-up); sign-in when there is nothing. */}
      <button
        type="button"
        onClick={() => {
          if (router.history.canGoBack()) router.history.back();
          else void navigate({ to: "/sign-in" });
        }}
        className={`${linkClass} self-start`}
      >
        {m.legal_back()}
      </button>
    </AuthPage>
  );
}

/** While the details load: the page's frame; when they cannot be loaded: say so, and retry. */
function Waiting({ title, failed, retry }: { title: string; failed: boolean; retry: () => void }) {
  return (
    <AuthPage title={title}>
      {failed ? (
        <ErrorState body={m.link_error()} onRetry={retry} />
      ) : (
        <Skeleton className="h-48 w-full" />
      )}
    </AuthPage>
  );
}

/** What the operator has not filled in yet shows as a plain placeholder, never as a blank. */
const fill = (v: string) => v.trim() || m.legal_not_set();

/** The details, once they and the public-comments switch are known (no section pops in later). */
function useDetails() {
  const legal = useLegal();
  const comments = usePublicComments();
  const ready = legal.data && !comments.isPending;
  return {
    d: ready ? (legal.data as Legal) : undefined,
    comments: comments.data === true,
    failed: legal.isError,
    retry: () => void legal.refetch(),
  };
}

/** The privacy statement of the public instance, in plain words (GDPR). */
export function Privacy() {
  const { d, comments, failed, retry } = useDetails();
  if (!d) return <Waiting title={m.legal_privacy_title()} failed={failed} retry={retry} />;
  const operator = fill(d.operatorName);
  const email = fill(d.contactEmail);
  return (
    <Page
      title={m.legal_privacy_title()}
      sections={[
        [m.legal_privacy_who_title(), m.legal_privacy_who({ operator, email })],
        [m.legal_privacy_stored_title(), m.legal_privacy_stored()],
        [m.legal_privacy_never_title(), m.legal_privacy_never()],
        ...(comments
          ? [
              [m.legal_privacy_comments_title(), m.legal_privacy_comments({ email })] as [
                string,
                string,
              ],
            ]
          : []),
        [
          m.legal_privacy_others_title(),
          m.legal_privacy_others({ hosting: fill(d.hostingProvider) }),
        ],
        [
          m.legal_privacy_keep_title(),
          m.legal_privacy_keep({ retention: fill(d.backupRetention) }),
        ],
        [m.legal_privacy_rights_title(), m.legal_privacy_rights({ email })],
      ]}
    />
  );
}

/** The terms of use of the public instance. */
export function Terms() {
  const { d, comments, failed, retry } = useDetails();
  if (!d) return <Waiting title={m.legal_terms_title()} failed={failed} retry={retry} />;
  return (
    <Page
      title={m.legal_terms_title()}
      sections={[
        [m.legal_terms_what_title(), m.legal_terms_what()],
        [m.legal_terms_you_title(), m.legal_terms_you()],
        [m.legal_terms_us_title(), m.legal_terms_us()],
        ...(comments
          ? [
              [
                m.legal_terms_comments_title(),
                m.legal_terms_comments({ email: fill(d.contactEmail) }),
              ] as [string, string],
            ]
          : []),
        [
          m.legal_terms_contact_title(),
          m.legal_terms_contact({ operator: fill(d.operatorName), email: fill(d.contactEmail) }),
        ],
      ]}
    />
  );
}

/**
 * The community rules for comments everyone can read (ADR 0022 §6): short, plain, and linked from
 * the composer and the report form. Public instance only, like the terms.
 */
export function Rules() {
  const { d, failed, retry } = useDetails();
  if (!d) return <Waiting title={m.rules_title()} failed={failed} retry={retry} />;
  return (
    <Page
      title={m.rules_title()}
      sections={[
        [m.rules_kind_title(), m.rules_kind()],
        [m.rules_spoilers_title(), m.rules_spoilers()],
        [m.rules_spam_title(), m.rules_spam()],
        [m.rules_lawful_title(), m.rules_lawful()],
        [m.rules_happens_title(), m.rules_happens()],
        [m.rules_object_title(), m.rules_object({ email: fill(d.contactEmail) })],
      ]}
    />
  );
}
