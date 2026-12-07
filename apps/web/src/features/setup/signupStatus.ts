import { useQuery } from "@tanstack/react-query";
import { api, unwrap } from "../../app/api.ts";

/** Whether people can sign up here, and whether this server sends e-mail. */
export const useSignupStatus = () =>
  useQuery({
    queryKey: ["signup-status"],
    queryFn: async () => unwrap(await api.GET("/signup")),
    staleTime: 30_000,
  });
