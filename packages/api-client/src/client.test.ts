import { HttpResponse, http } from "msw";
import { setupServer } from "msw/node";
import { afterAll, afterEach, beforeAll, expect, test } from "vitest";
import { createApiClient } from "./index.ts";

const server = setupServer();
beforeAll(() => server.listen({ onUnhandledFrame: "error" }));
afterEach(() => server.resetHandlers());
afterAll(() => server.close());

test("typed client calls the generated path and parses the answer", async () => {
  server.use(
    http.get("http://localhost/api/v1/instance", () =>
      HttpResponse.json({ name: "Dimfall", version: "0.0.0", mode: "selfhosted" }),
    ),
  );
  const client = createApiClient({ baseUrl: "http://localhost/api/v1" });
  const { data, error } = await client.GET("/instance");
  expect(error).toBeUndefined();
  expect(data?.name).toBe("Dimfall");
});

test("an RFC 9457 problem arrives as `error`", async () => {
  server.use(
    http.get("http://localhost/api/v1/instance/settings", () =>
      HttpResponse.json(
        {
          type: "about:blank#unauthorized",
          title: "Sign in required",
          status: 401,
          code: "unauthorized",
        },
        { status: 401, headers: { "content-type": "application/problem+json" } },
      ),
    ),
  );
  const client = createApiClient({ baseUrl: "http://localhost/api/v1" });
  const { data, error } = await client.GET("/instance/settings");
  expect(data).toBeUndefined();
  expect(error?.code).toBe("unauthorized");
});
