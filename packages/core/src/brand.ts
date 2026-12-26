/** The product name lives here and nowhere else. */
export const PRODUCT_NAME = "Dimfall";

/** The project's donation page: the default support link in both modes. */
export const SUPPORT_LINK = "https://buymeacoffee.com/dimfallappm";

/** The Jellyfin plugin's own public repository; its README says how to install it. */
export const PLUGIN_PAGE = "https://github.com/dimfall/dimfall-jellyfin-plugin";

/**
 * The public repository on GitHub, as `owner/name`: where releases and the update check look.
 * Written as a placeholder in the source and filled in for the public repository, like every other
 * placeholder for the repository's name.
 */
export const REPOSITORY = "dimfall/dimfall";

/** Whether `REPOSITORY` is still the placeholder (written so the fill-in cannot change it). */
export const repositoryKnown = (repo: string = REPOSITORY) =>
  repo !== ["OWNER", "REPO"].join("/") && /^[\w.-]+\/[\w.-]+$/.test(repo);
