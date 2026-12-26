/** Query keys in one place, so a write knows what to refresh. */
export const keys = {
  title: (key: string) => ["title", key] as const,
  titleState: (key: string) => ["title-state", key] as const,
  characterVotes: (target: string) => ["character-votes", target] as const,
  upNext: ["up-next"] as const,
  library: ["library"] as const,
  preferences: ["preferences"] as const,
  calendar: (from: string, to: string, filter: string) => ["calendar", from, to, filter] as const,
  calendarFeed: ["calendar-feed"] as const,
  diary: ["diary"] as const,
  myServer: ["my-server"] as const,
  notifications: ["notifications"] as const,
  notificationRules: ["notification-rules"] as const,
  serverNews: ["server-news"] as const,
  pushDevices: ["push-devices"] as const,
  pushState: ["push-state"] as const,
  session: ["session"] as const,
};
