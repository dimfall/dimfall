import { m } from "../../i18n.ts";

/** A full disk reads as that; every other error as the server said it. */
export const backupError = (error: string | null | undefined) =>
  error?.includes("ENOSPC") ? m.backups_disk_full() : (error ?? "");
