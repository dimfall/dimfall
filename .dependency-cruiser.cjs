/** Architecture rules (ADR 0010, ADR 0003, CONTRIBUTING.md). Run with `pnpm arch`. */
module.exports = {
  forbidden: [
    {
      name: "core-is-pure",
      comment: "packages/core holds domain logic and imports nothing from apps or other packages.",
      severity: "error",
      from: { path: "^packages/core/" },
      to: { path: "^(apps|packages/(?!core/))" },
    },
    {
      name: "api-client-is-standalone",
      comment: "packages/api-client may use core types only.",
      severity: "error",
      from: { path: "^packages/api-client/" },
      to: { path: "^(apps/|packages/(?!api-client/|core/))" },
    },
    {
      name: "web-only-via-api-client",
      comment: "The web app reaches the backend only through packages/api-client (ADR 0010).",
      severity: "error",
      from: { path: "^apps/web/" },
      to: { path: "^(apps/(?!web/)|packages/(?!api-client/|core/))" },
    },
    {
      name: "server-not-web",
      severity: "error",
      from: { path: "^apps/server/" },
      to: { path: "^(apps/(?!server/)|packages/api-client/)" },
    },
    {
      name: "no-native-modules",
      comment: "Zero native modules in the server (ADR 0003).",
      severity: "error",
      from: {},
      to: { path: "node_modules/(better-sqlite3|sharp|sqlite3|bcrypt|canvas)/" },
    },
    {
      name: "no-circular",
      severity: "error",
      from: {},
      to: { circular: true },
    },
  ],
  options: {
    tsConfig: { fileName: "tsconfig.base.json" },
    doNotFollow: { path: "node_modules" },
    exclude: { path: "([.]test[.]ts$|/dist/|^dist/)" },
    enhancedResolveOptions: { exportsFields: ["exports"], conditionNames: ["import", "types"] },
  },
};
