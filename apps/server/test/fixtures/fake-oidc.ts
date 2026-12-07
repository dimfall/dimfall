import {
  createHash,
  createSign,
  generateKeyPairSync,
  type KeyObject,
  randomBytes,
} from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** What the fake IdP says about the person who signs in next. */
export interface IdpClaims {
  sub: string;
  email?: string;
  email_verified?: boolean;
  name?: string;
  preferred_username?: string;
}

export interface IdpTokenRequest {
  code: string;
  redirect_uri: string;
  client_id: string;
  client_secret: string;
  code_verifier: string;
}

/**
 * A tiny OpenID Connect provider on a local port: discovery, JWKS from a generated RSA key,
 * authorize (redirects at once, as if the person had approved), token and userinfo. The id_token is
 * signed with `node:crypto`. The test sets `claims` (who signs in next) and the knobs below.
 */
export async function startFakeIdp(o: { clientId?: string; clientSecret?: string } = {}) {
  const clientId = o.clientId ?? "dimfall";
  const kid = "key-1";
  const rsa = () => generateKeyPairSync("rsa", { modulusLength: 2048 });
  const main = rsa();
  const other = rsa();
  const jwk = { ...main.publicKey.export({ format: "jwk" }), kid, alg: "RS256", use: "sig" };
  const b64 = (v: unknown) => Buffer.from(JSON.stringify(v)).toString("base64url");
  const sign = (payload: Record<string, unknown>, key: KeyObject) => {
    const head = `${b64({ alg: "RS256", typ: "JWT", kid })}.${b64(payload)}`;
    return `${head}.${createSign("RSA-SHA256").update(head).sign(key).toString("base64url")}`;
  };

  const idp = {
    clientId,
    /** The secret the token endpoint expects; a wrong one gets `invalid_client`. */
    clientSecret: o.clientSecret ?? "idp-secret-4f9a1c",
    issuer: "",
    /** The issuer the discovery document claims; set it to something else to break the match. */
    advertisedIssuer: undefined as string | undefined,
    claims: { sub: "idp-user-1", email: "kim@idp.test", email_verified: true } as IdpClaims,
    /** Sign the id_token with a key that is not in the JWKS. */
    signWithUnknownKey: false,
    /** The `aud` of the id_token (default: the client). */
    audience: undefined as string | undefined,
    /** Every authorize request (its query) and token request, for what the app sent. */
    authorizeQueries: [] as URLSearchParams[],
    tokenRequests: [] as IdpTokenRequest[],
    stop: () => new Promise<void>((resolve) => server.close(() => resolve())),
  };

  const codes = new Map<
    string,
    { nonce: string; challenge: string; claims: IdpClaims; redirect: string }
  >();
  const tokens = new Map<string, IdpClaims>();

  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", idp.issuer);
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    if (url.pathname === "/.well-known/openid-configuration") {
      return json(200, {
        issuer: idp.advertisedIssuer ?? idp.issuer,
        authorization_endpoint: `${idp.issuer}/authorize`,
        token_endpoint: `${idp.issuer}/token`,
        userinfo_endpoint: `${idp.issuer}/userinfo`,
        jwks_uri: `${idp.issuer}/jwks`,
        response_types_supported: ["code"],
        subject_types_supported: ["public"],
        id_token_signing_alg_values_supported: ["RS256"],
        token_endpoint_auth_methods_supported: ["client_secret_post", "client_secret_basic"],
        code_challenge_methods_supported: ["S256"],
        scopes_supported: ["openid", "profile", "email"],
      });
    }
    if (url.pathname === "/jwks") return json(200, { keys: [jwk] });
    if (url.pathname === "/authorize") {
      idp.authorizeQueries.push(url.searchParams);
      const code = randomBytes(12).toString("hex");
      const redirect = url.searchParams.get("redirect_uri") ?? "";
      codes.set(code, {
        nonce: url.searchParams.get("nonce") ?? "",
        challenge: url.searchParams.get("code_challenge") ?? "",
        claims: { ...idp.claims },
        redirect,
      });
      const back = new URL(redirect);
      back.searchParams.set("code", code);
      back.searchParams.set("state", url.searchParams.get("state") ?? "");
      res.writeHead(302, { location: back.toString() });
      return res.end();
    }
    if (url.pathname === "/token" && req.method === "POST") {
      let raw = "";
      req.on("data", (c) => {
        raw += c;
      });
      req.on("end", () => {
        const form = new URLSearchParams(raw);
        const basic = /^Basic (.+)$/.exec(req.headers.authorization ?? "")?.[1];
        const [bid, ...bsecret] = basic
          ? Buffer.from(basic, "base64").toString().split(":")
          : [undefined];
        const given = {
          code: form.get("code") ?? "",
          redirect_uri: form.get("redirect_uri") ?? "",
          client_id: form.get("client_id") ?? (bid ? decodeURIComponent(bid) : ""),
          client_secret:
            form.get("client_secret") ?? (basic ? decodeURIComponent(bsecret.join(":")) : ""),
          code_verifier: form.get("code_verifier") ?? "",
        };
        idp.tokenRequests.push(given);
        const grant = codes.get(given.code);
        codes.delete(given.code);
        if (given.client_id !== idp.clientId || given.client_secret !== idp.clientSecret) {
          return json(401, { error: "invalid_client" });
        }
        const verifierHash = createHash("sha256").update(given.code_verifier).digest("base64url");
        if (!grant || grant.redirect !== given.redirect_uri || grant.challenge !== verifierHash) {
          return json(400, { error: "invalid_grant" });
        }
        const now = Math.floor(Date.now() / 1000);
        const idToken = sign(
          {
            iss: idp.advertisedIssuer ?? idp.issuer,
            aud: idp.audience ?? idp.clientId,
            iat: now,
            exp: now + 300,
            nonce: grant.nonce,
            ...grant.claims,
          },
          idp.signWithUnknownKey ? other.privateKey : main.privateKey,
        );
        const access = randomBytes(12).toString("hex");
        tokens.set(access, grant.claims);
        return json(200, {
          access_token: access,
          token_type: "Bearer",
          expires_in: 300,
          id_token: idToken,
          scope: "openid profile email",
        });
      });
      return;
    }
    if (url.pathname === "/userinfo") {
      const token = /^Bearer (.+)$/.exec(req.headers.authorization ?? "")?.[1] ?? "";
      const claims = tokens.get(token);
      return claims ? json(200, claims) : json(401, { error: "invalid_token" });
    }
    json(404, { error: "not_found" });
  });

  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  idp.issuer = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return idp;
}

export type FakeIdp = Awaited<ReturnType<typeof startFakeIdp>>;
