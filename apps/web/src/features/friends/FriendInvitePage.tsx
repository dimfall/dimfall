import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Link, useNavigate } from "@tanstack/react-router";
import { useState } from "react";
import { api, problemCode, unwrap } from "../../app/api.ts";
import { m } from "../../i18n.ts";
import { Avatar } from "../../ui/Avatar.tsx";
import { Button } from "../../ui/Button.tsx";
import { Skeleton } from "../../ui/Skeleton.tsx";
import { friendKeys } from "./queries.ts";

/** A friend invite link opened (public instance): who it is from, and one tap to become friends. */
export function FriendInvitePage({ token }: { token: string }) {
  const navigate = useNavigate();
  const client = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const inv = useQuery({
    queryKey: ["friends", "invite", token],
    retry: false,
    queryFn: async () =>
      unwrap(await api.GET("/friends/invites/{token}", { params: { path: { token } } })),
  });

  async function accept() {
    setBusy(true);
    try {
      unwrap(await api.POST("/friends/invites/{token}/accept", { params: { path: { token } } }));
      await client.invalidateQueries({ queryKey: friendKeys.all });
      await navigate({ to: "/friends", replace: true });
    } catch (e) {
      setError(problemCode(e) === "self" ? m.friends_invite_own() : m.friends_invite_bad());
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="mx-auto flex max-w-[480px] flex-col items-start gap-5 py-6">
      {inv.isPending ? (
        <Skeleton className="h-32 w-full" />
      ) : inv.isError || !inv.data ? (
        <>
          <h1 className="t-large-title">{m.friends_invite_title()}</h1>
          <p className="t-body text-ink-muted">{m.friends_invite_bad()}</p>
          <Link to="/friends" className="t-label text-accent">
            {m.friends_title()}
          </Link>
        </>
      ) : (
        <>
          <Avatar name={inv.data.from.name} src={inv.data.from.image} large />
          <h1 className="t-large-title">{m.friends_invite_from({ name: inv.data.from.name })}</h1>
          <p className="t-body text-ink-muted">{m.friends_invite_explain()}</p>
          {error && (
            <p role="alert" className="t-secondary text-danger">
              {error}
            </p>
          )}
          <div className="flex gap-3">
            <Button isDisabled={busy} onPress={() => void accept()}>
              {m.friends_invite_accept()}
            </Button>
            <Button variant="quiet" onPress={() => void navigate({ to: "/" })}>
              {m.friends_invite_not_now()}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}
