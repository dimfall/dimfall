import root from "../../../package.json" with { type: "json" };

/**
 * The running version. The Release workflow stamps the tag into the root package.json before it
 * builds, and the bundle carries it from there; any other build is `0.0.0` (engineering §9).
 */
export const SERVER_VERSION: string = root.version;
