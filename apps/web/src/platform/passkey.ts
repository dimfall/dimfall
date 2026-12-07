/**
 * The browser side of passkeys (ADR 0009, ADR 0010: browser APIs only here). The WebAuthn library
 * is loaded when it is first needed, so it never weighs on the first screen.
 */

/** Passkeys work in a secure context (HTTPS, or localhost) in a browser that knows WebAuthn. */
export function passkeysSupported(): boolean {
  try {
    return window.isSecureContext && typeof window.PublicKeyCredential === "function";
  } catch {
    return false;
  }
}

/** The person closed the dialog, or the device said no: not an error worth a message. */
export class PasskeyCancelled extends Error {}

const cancelled = (e: unknown) =>
  e instanceof Error && (e.name === "NotAllowedError" || e.name === "AbortError");

/** Creates a passkey on this device from the server's options; the answer goes back unchanged. */
export async function createPasskey(options: Record<string, unknown>) {
  const { startRegistration } = await import("@simplewebauthn/browser");
  try {
    return (await startRegistration({ optionsJSON: options as never })) as unknown as Record<
      string,
      unknown
    >;
  } catch (e) {
    if (cancelled(e)) throw new PasskeyCancelled();
    throw e;
  }
}

/** Asks this device for a passkey of this server. */
export async function getPasskey(options: Record<string, unknown>) {
  const { startAuthentication } = await import("@simplewebauthn/browser");
  try {
    return (await startAuthentication({ optionsJSON: options as never })) as unknown as Record<
      string,
      unknown
    >;
  } catch (e) {
    if (cancelled(e)) throw new PasskeyCancelled();
    throw e;
  }
}
