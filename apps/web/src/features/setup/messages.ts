import { m } from "../../i18n.ts";

/** Strings for the setup wizard, read at the moment they are shown so a language change applies. */
export const text = {
  get codeInvalid() {
    return m.setup_code_invalid();
  },
  get codeLocked() {
    return m.setup_code_locked();
  },
  get done() {
    return m.setup_already_done();
  },
  get network() {
    return m.error_network();
  },
  get passwordShort() {
    return m.setup_password_short();
  },
  get usernameBad() {
    return m.setup_username_bad();
  },
  get usernameTaken() {
    return m.setup_username_taken();
  },
  get emailBad() {
    return m.setup_email_bad();
  },
  get addressBad() {
    return m.setup_address_bad();
  },
  get proxyBad() {
    return m.setup_proxy_bad();
  },
};

/** The words for a server error code on the sign-in pages. */
export function messageFor(code: string | undefined): string {
  switch (code) {
    case "setup_code_invalid":
      return text.codeInvalid;
    case "setup_locked":
      return text.codeLocked;
    case "setup_done":
      return text.done;
    case "username_is_already_taken":
    case "username_is_already_taken_please_try_another":
      return text.usernameTaken;
    default:
      return text.network;
  }
}
