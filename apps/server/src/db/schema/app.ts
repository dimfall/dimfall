import {
  foreignKey,
  index,
  integer,
  primaryKey,
  sqliteTable,
  text,
  uniqueIndex,
} from "drizzle-orm/sqlite-core";
import { user } from "./auth.ts";

export * from "./auth.ts";

/**
 * app.db (ADR 0003): everything that belongs to people. Users and sessions arrive with Better Auth
 * (ADR 0009). Instance settings are the runtime settings of engineering §1.
 */
export const instanceSettings = sqliteTable("instance_settings", {
  key: text().primaryKey(),
  value: text({ mode: "json" }).$type<unknown>().notNull(),
  updatedAt: integer("updated_at").notNull(),
});

/** Self-hosted invites (ADR 0009). Only a hash of the token is stored; the link is shown once. */
export const invites = sqliteTable(
  "invites",
  {
    id: text().primaryKey(),
    tokenHash: text("token_hash").notNull().unique(),
    /** When set, the invite can only be accepted with this address. */
    email: text(),
    role: text().notNull(),
    createdBy: text("created_by")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
    expiresAt: integer("expires_at").notNull(),
    usedAt: integer("used_at"),
    usedBy: text("used_by").references(() => user.id, { onDelete: "set null" }),
  },
  (t) => [index("invites_created_by").on(t.createdBy)],
);

/**
 * Every viewing (ADR 0004, ADR 0017). The ID comes from the client; deletes are tombstones. The
 * episode is referred to by its TMDB ID, with the numbers it had copied alongside.
 */
export const watchEvents = sqliteTable(
  "watch_events",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** `episode:<tmdbEpisodeId>` or the film's title key. */
    itemId: text("item_id").notNull(),
    titleKey: text("title_key").notNull(),
    episodeId: integer("episode_id"),
    season: integer(),
    episodeNumber: integer("episode_number"),
    watchedAt: integer("watched_at"),
    precision: text().$type<"exact" | "day" | "unknown">().notNull(),
    source: text().notNull(),
    sourceRef: text("source_ref"),
    runtimeMinutes: integer("runtime_minutes").notNull(),
    /** True when TMDB had no runtime and a default was used; fixed up when it does. */
    runtimeEstimated: integer("runtime_estimated", { mode: "boolean" }).notNull().default(false),
    togetherGroup: text("together_group"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
    /** Change sequence for sync: grows with every write, in commit order (never a clock). */
    seq: integer().notNull().default(0),
  },
  (t) => [
    index("watch_events_user_title").on(t.userId, t.titleKey),
    index("watch_events_user_updated").on(t.userId, t.updatedAt),
    index("watch_events_user_seq").on(t.userId, t.seq),
  ],
);

/**
 * Per user and title: the status the user set, and everything derived from events and the
 * catalog (ADR 0004). Derived columns can be rebuilt from events at any time.
 */
export const userTitles = sqliteTable(
  "user_titles",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    kind: text().$type<"movie" | "tv">().notNull(),
    manualStatus: text("manual_status"),
    manualStatusAt: integer("manual_status_at"),
    includeSpecials: integer("include_specials", { mode: "boolean" }).notNull().default(false),
    addedAt: integer("added_at").notNull(),
    // Derived:
    status: text(),
    watchedCount: integer("watched_count").notNull().default(0),
    airedCount: integer("aired_count").notNull().default(0),
    totalCount: integer("total_count").notNull().default(0),
    nextEpisodeId: integer("next_episode_id"),
    viewingCount: integer("viewing_count").notNull().default(0),
    lastViewingAt: integer("last_viewing_at"),
    updatedAt: integer("updated_at").notNull(),
    deletedAt: integer("deleted_at"),
    seq: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.titleKey] }),
    index("user_titles_user_updated").on(t.userId, t.updatedAt),
    index("user_titles_user_seq").on(t.userId, t.seq),
    index("user_titles_title").on(t.titleKey),
  ],
);

export const userPreferences = sqliteTable("user_preferences", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  spoilerShield: integer("spoiler_shield", { mode: "boolean" }).notNull().default(true),
  country: text(),
  timezone: text(),
  /** Months without viewing before a series counts as stopped; 0 switches it off. */
  stoppedAfterMonths: integer("stopped_after_months").notNull().default(6),
  /** The streaming services I have, as TMDB provider IDs: "only what I can watch". */
  services: text({ mode: "json" }).$type<number[]>().notNull().default([]),
  /** When Up Next was last visited: New episodes are those aired since. Not synced. */
  lastSeenNewAt: integer("last_seen_new_at"),
  /** The starting line for notifications: nothing aired before it is announced (ADR 0018). */
  notifySince: integer("notify_since"),
  /** When the welcome step (pick what you watch) was finished or skipped; null until then. */
  onboardedAt: integer("onboarded_at"),
  /** Public instance: whether someone who types my exact e-mail address can send me a friend request. */
  findableByEmail: integer("findable_by_email", { mode: "boolean" }).notNull().default(false),
  /** Whether friends see what I watched lately in their feed. Off until I choose. */
  shareActivity: integer("share_activity", { mode: "boolean" }).notNull().default(false),
  /** Quick switching on a shared device: a PIN to switch to me (scrypt, salt:hash), or none. */
  switchPinHash: text("switch_pin_hash"),
  /** The profile showcase: up to four favourite films and four favourite series. */
  showcase: text({ mode: "json" })
    .$type<{ movies: string[]; series: string[] }>()
    .notNull()
    .default({ movies: [], series: [] }),
  updatedAt: integer("updated_at").notNull(),
  seq: integer().notNull().default(0),
});

/**
 * Comments on an episode or a film (ADR 0021, layer A): seen by the author and their friends. A
 * comment that was erased but has replies stays as a placeholder with no author and no text
 * (`user_id` null, `removed_at` set); one without replies is deleted.
 */
export const comments = sqliteTable(
  "comments",
  {
    id: text().primaryKey(),
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    /** Friends only (layer A, both modes) or everyone on a public instance (layer B, ADR 0022). */
    scope: text({ enum: ["friends", "public"] })
      .notNull()
      .default("friends"),
    titleKey: text("title_key").notNull(),
    /** `episode:<tmdbEpisodeId>` or the title's own key. */
    target: text().notNull(),
    /** The comment replied to; replies go one level deep. */
    parentId: text("parent_id"),
    text: text().notNull(),
    containsSpoilers: integer("contains_spoilers", { mode: "boolean" }).notNull().default(false),
    createdAt: integer("created_at").notNull(),
    removedAt: integer("removed_at"),
    /** Hidden: not shown to others, still shown to its author with the reason (ADR 0022). */
    state: text({ enum: ["visible", "hidden"] })
      .notNull()
      .default("visible"),
    hiddenReason: text("hidden_reason"),
    hiddenAt: integer("hidden_at"),
    /** `auto` (the report threshold) or `moderator`. */
    hiddenBy: text("hidden_by", { enum: ["auto", "moderator"] }),
  },
  (t) => [index("comments_target").on(t.target), index("comments_user").on(t.userId)],
);

/** What a person said was wrong with a public comment (ADR 0022). One report per person per comment. */
export const commentReports = sqliteTable(
  "comment_reports",
  {
    id: text().primaryKey(),
    commentId: text("comment_id")
      .notNull()
      .references(() => comments.id, { onDelete: "cascade" }),
    /** Null once the reporter's account is gone, or 6 months after the report was handled. */
    reporterId: text("reporter_id").references(() => user.id, { onDelete: "set null" }),
    reason: text({ enum: ["spam", "abuse", "spoiler", "illegal", "other"] }).notNull(),
    note: text(),
    createdAt: integer("created_at").notNull(),
    status: text({ enum: ["open", "actioned", "dismissed"] })
      .notNull()
      .default("open"),
    handledAt: integer("handled_at"),
  },
  (t) => [
    uniqueIndex("comment_reports_once").on(t.commentId, t.reporterId),
    index("comment_reports_status").on(t.status, t.createdAt),
  ],
);

/** I never see the public comments of someone I blocked, and they do not know (ADR 0022). */
export const commentBlocks = sqliteTable(
  "comment_blocks",
  {
    blockerId: text("blocker_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    blockedId: text("blocked_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.blockerId, t.blockedId] })],
);

/** A person who may not write public comments for a while, or without end (`until` null). */
export const commentBans = sqliteTable("comment_bans", {
  userId: text("user_id")
    .primaryKey()
    .references(() => user.id, { onDelete: "cascade" }),
  until: integer(),
  reason: text().notNull(),
  createdAt: integer("created_at").notNull(),
});

/** What the operator did about comments, as codes only: no comment text (ADR 0022). */
export const moderationActions = sqliteTable(
  "moderation_actions",
  {
    id: text().primaryKey(),
    at: integer().notNull(),
    actorId: text("actor_id").references(() => user.id, { onDelete: "set null" }),
    action: text({
      enum: ["hide", "restore", "remove", "dismiss", "warn", "comment_ban", "lift_ban"],
    }).notNull(),
    commentId: text("comment_id"),
    /** The author the action was about; null once that account is gone. */
    userId: text("user_id").references(() => user.id, { onDelete: "set null" }),
    reason: text(),
  },
  (t) => [index("moderation_actions_at").on(t.at)],
);

/** New episodes the person dismissed from Up Next. */
export const newEpisodeDismissals = sqliteTable(
  "new_episode_dismissals",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    episodeId: integer("episode_id").notNull(),
    dismissedAt: integer("dismissed_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.episodeId] })],
);

/** One row: the last change sequence handed out (sync cursors, ADR 0004). */
export const syncCounter = sqliteTable("sync_counter", {
  id: integer().primaryKey(),
  value: integer().notNull(),
});

/**
 * Deletes of event IDs the server has not seen yet (an undo that overtook its own mark in an
 * offline queue). A later create with such an ID is refused, so the undo sticks.
 */
export const eventTombstones = sqliteTable("event_tombstones", {
  id: text().primaryKey(),
  userId: text("user_id")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  deletedAt: integer("deleted_at").notNull(),
});

/**
 * My ratings, reactions and reviews, one row per target: a film, series, season or
 * episode (`movie:603`, `tv:1399`, `season:1399:2`, `episode:63056`). Each field carries the time
 * the person changed it, so the newest change wins per field, offline included (engineering §4).
 * A cleared field keeps its time: that is its tombstone.
 */
export const opinions = sqliteTable(
  "opinions",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    target: text().notNull(),
    titleKey: text("title_key").notNull(),
    /** Episode targets: the numbers it had, for display and recovery when TMDB renumbers (ADR 0017). */
    season: integer(),
    episodeNumber: integer("episode_number"),
    /** Half stars as whole numbers, 1 to 10. */
    ratingHalves: integer("rating_halves"),
    ratingAt: integer("rating_at"),
    reaction: text(),
    reactionAt: integer("reaction_at"),
    reviewText: text("review_text"),
    reviewSpoilers: integer("review_spoilers", { mode: "boolean" }).notNull().default(false),
    reviewVisibility: text("review_visibility")
      .$type<"private" | "friends" | "link">()
      .notNull()
      .default("private"),
    reviewAt: integer("review_at"),
    reviewCreatedAt: integer("review_created_at"),
    /** Episode targets: the character of the episode I voted for, by TMDB person ID. */
    characterId: integer("character_id"),
    characterAt: integer("character_at"),
    updatedAt: integer("updated_at").notNull(),
    seq: integer().notNull().default(0),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.target] }),
    index("opinions_user_title").on(t.userId, t.titleKey),
    index("opinions_user_seq").on(t.userId, t.seq),
    // The votes of everyone on an episode, counted per character.
    index("opinions_target_character").on(t.target, t.characterId),
  ],
);

/** The private calendar link of a person (ADR 0019): only the hash of the token is kept. */
export const calendarFeeds = sqliteTable(
  "calendar_feeds",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    tokenHash: text("token_hash").notNull(),
    createdAt: integer("created_at").notNull(),
  },
  (t) => [uniqueIndex("calendar_feeds_token").on(t.tokenHash)],
);

/** A browser that receives web push for a person (ADR 0018). Keys are the browser's own. */
export const pushSubscriptions = sqliteTable(
  "push_subscriptions",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    endpoint: text().notNull(),
    p256dh: text().notNull(),
    auth: text().notNull(),
    label: text(),
    createdAt: integer("created_at").notNull(),
    lastSuccessAt: integer("last_success_at"),
    /** Failed sends in a row; the device is dropped after five. */
    failures: integer().notNull().default(0),
  },
  (t) => [
    uniqueIndex("push_subscriptions_endpoint").on(t.endpoint),
    index("push_subscriptions_user").on(t.userId),
  ],
);

/** When a person wants to hear about something, per event kind and channel: the only place timing lives. */
export const notificationRules = sqliteTable(
  "notification_rules",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** An event kind, or `episodes` for new episodes, new seasons and returns together. */
    kind: text().notNull(),
    channel: text().notNull(),
    timing: text().$type<"instant" | "time_of_day" | "digest" | "off">().notNull(),
    /** `HH:MM` in the person's time zone, for time of day and digest. */
    localTime: text("local_time"),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind, t.channel] })],
);

/** The in-app list behind the bell; push delivers a copy (ADR 0018). */
export const notifications = sqliteTable(
  "notifications",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text().notNull(),
    /** One notification per thing, e.g. `episode:63056`. */
    dedupeKey: text("dedupe_key").notNull(),
    payload: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
    createdAt: integer("created_at").notNull(),
    readAt: integer("read_at"),
    /** When push is due; null when nothing is to be pushed. */
    deliverAt: integer("deliver_at"),
    deliveredAt: integer("delivered_at"),
  },
  (t) => [
    uniqueIndex("notifications_dedupe").on(t.userId, t.dedupeKey),
    index("notifications_user_created").on(t.userId, t.createdAt),
    index("notifications_due").on(t.deliveredAt, t.deliverAt),
  ],
);

/**
 * An account on a public instance that asked to be deleted: the data stays until `due_at` and a new sign-in
 * cancels it. Self-hosted deletion is immediate and never lands here.
 */
export const accountDeletions = sqliteTable(
  "account_deletions",
  {
    userId: text("user_id")
      .primaryKey()
      .references(() => user.id, { onDelete: "cascade" }),
    requestedAt: integer("requested_at").notNull(),
    dueAt: integer("due_at").notNull(),
  },
  (t) => [index("account_deletions_due").on(t.dueAt)],
);

/** My personal lists of films and series, in an order I choose (Trakt's custom lists). */
export const lists = sqliteTable(
  "lists",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    name: text().notNull(),
    description: text().notNull().default(""),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [index("lists_user").on(t.userId, t.updatedAt)],
);

export const listItems = sqliteTable(
  "list_items",
  {
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    position: integer().notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [
    primaryKey({ columns: [t.listId, t.titleKey] }),
    index("list_items_order").on(t.listId, t.position),
  ],
);

/**
 * Friends (phase 6): one row per pair, the lower user ID first. A request becomes a
 * friendship when the other person accepts it. On a self-hosted instance with "everyone here is
 * connected" on, everyone is a friend without a row.
 */
export const friendships = sqliteTable(
  "friendships",
  {
    userA: text("user_a")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    userB: text("user_b")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    requestedBy: text("requested_by").notNull(),
    status: text({ enum: ["requested", "accepted"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    acceptedAt: integer("accepted_at"),
  },
  (t) => [primaryKey({ columns: [t.userA, t.userB] }), index("friendships_b").on(t.userB)],
);

/** A friend invite link (public instance): single use, expires; only the token's hash is stored. */
export const friendInvites = sqliteTable("friend_invites", {
  tokenHash: text("token_hash").primaryKey(),
  createdBy: text("created_by")
    .notNull()
    .references(() => user.id, { onDelete: "cascade" }),
  createdAt: integer("created_at").notNull(),
  expiresAt: integer("expires_at").notNull(),
  usedAt: integer("used_at"),
});

/**
 * "Watched together": the marker named a friend as "watched with". The friend approves or
 * declines; only an approved request adds a viewing to their own history (ADR 0004).
 */
export const togetherRequests = sqliteTable(
  "together_requests",
  {
    id: text().primaryKey(),
    fromUser: text("from_user")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    toUser: text("to_user")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    /** The marker's own viewing, which the friend's copy is linked to (`together_group`). */
    sourceEventId: text("source_event_id").notNull(),
    titleKey: text("title_key").notNull(),
    episodeId: integer("episode_id"),
    watchedAt: integer("watched_at"),
    precision: text({ enum: ["exact", "day", "unknown"] }).notNull(),
    status: text({ enum: ["pending", "approved", "declined"] }).notNull(),
    createdAt: integer("created_at").notNull(),
    answeredAt: integer("answered_at"),
  },
  (t) => [
    uniqueIndex("together_once").on(t.sourceEventId, t.toUser),
    index("together_to").on(t.toUser, t.status),
  ],
);

/** A list shared with a friend, to view or to edit. */
export const listMembers = sqliteTable(
  "list_members",
  {
    listId: text("list_id")
      .notNull()
      .references(() => lists.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    role: text({ enum: ["view", "edit"] }).notNull(),
    addedAt: integer("added_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.listId, t.userId] }), index("list_members_user").on(t.userId)],
);

/**
 * Public links: a list, a review or my profile, readable by anyone with the link, until
 * I take it back. The ID is the link: 128 random bits, nothing to guess.
 */
export const publicLinks = sqliteTable(
  "public_links",
  {
    id: text().primaryKey(),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text({ enum: ["list", "review", "profile", "recap"] }).notNull(),
    /** The list ID, the review's target, or the recap's period (`2026`, `2026-10`); empty for the profile. */
    target: text().notNull().default(""),
    titleKey: text("title_key"),
    createdAt: integer("created_at").notNull(),
    revokedAt: integer("revoked_at"),
  },
  (t) => [index("public_links_owner").on(t.userId, t.kind, t.target)],
);

/**
 * Where my notifications go besides the in-app list and web push (phase 6): ntfy,
 * e-mail or a webhook. Settings with a token or secret are sealed with the instance key, like
 * every integration credential (engineering §1.1).
 */
export const notificationChannels = sqliteTable(
  "notification_channels",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    kind: text({ enum: ["ntfy", "email", "webhook"] }).notNull(),
    /** The channel's settings as sealed JSON. */
    sealed: text().notNull(),
    lastSentAt: integer("last_sent_at"),
    lastError: text("last_error"),
    createdAt: integer("created_at").notNull(),
    updatedAt: integer("updated_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.userId, t.kind] })],
);

/**
 * Titles someone requested through Seerr from here (phase 6): when one becomes available on the
 * server, they get a notification once (`notified_at`).
 */
export const serverRequests = sqliteTable(
  "server_requests",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    requestedAt: integer("requested_at").notNull(),
    notifiedAt: integer("notified_at"),
    /**
     * Seerr's ID for the request, so its state can be asked of Seerr when the person has no Seerr
     * account of their own; null for requests made before it was kept.
     */
    seerrRequestId: integer("seerr_request_id"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.titleKey] }),
    index("server_requests_waiting").on(t.notifiedAt),
  ],
);

/**
 * People I follow: a new film or series with them is announced. `known` holds the titles
 * they already had when last looked at, so only what is new since then is announced.
 */
export const followedPeople = sqliteTable(
  "followed_people",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    personId: integer("person_id").notNull(),
    name: text().notNull(),
    profilePath: text("profile_path"),
    known: text({ mode: "json" }).$type<string[]>().notNull().default([]),
    followedAt: integer("followed_at").notNull(),
    checkedAt: integer("checked_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.personId] }),
    index("followed_people_person").on(t.personId),
  ],
);

/**
 * A Jellyfin or Emby server connected by the admin (phase 5, ADR 0007). The API key is sealed with
 * the instance key. Health is what the last call said.
 */
export const mediaServers = sqliteTable("media_servers", {
  id: text().primaryKey(),
  kind: text({ enum: ["jellyfin", "emby", "plex"] }).notNull(),
  url: text().notNull(),
  /** Plex: the server's machine identifier, to find its access token for each person. */
  machineId: text("machine_id"),
  /** `{ apiKey }`, sealed. */
  sealed: text().notNull(),
  name: text().notNull(),
  version: text(),
  lastOkAt: integer("last_ok_at"),
  lastError: text("last_error"),
  createdAt: integer("created_at").notNull(),
  /**
   * The secret in this server's webhook address, sealed; null when the webhook is off. A call to
   * it only makes the poll run now (ADR 0007, ADR 0008).
   */
  hookSealed: text("hook_sealed"),
  /** What a new link starts with for write back; the admin's choice, off unless turned on. */
  writeBackDefault: integer("write_back_default", { mode: "boolean" }).notNull().default(false),
  /**
   * Plex: the Tautulli that watches this server, `{ url, apiKey }` sealed; null without one. Its
   * history is then where a person's history comes from (ADR 0008).
   */
  tautulliSealed: text("tautulli_sealed"),
  /** Why Tautulli could not be read the last time; null when it worked or was not asked. */
  tautulliError: text("tautulli_error"),
  /**
   * Jellyfin: the Jellystat that watches this server, `{ url, apiKey }` sealed; null without one.
   * Its sessions join the Playback Reporting log (ADR 0007).
   */
  jellystatSealed: text("jellystat_sealed"),
  /** Why Jellystat could not be read the last time; null when it worked or was not asked. */
  jellystatError: text("jellystat_error"),
  /**
   * Where people open this server in a browser, when that is not the address the app itself uses;
   * null for the same address. Plex always opens through app.plex.tv.
   */
  openUrl: text("open_url"),
});

/**
 * An app user linked to a user on a media server. `cursor` is when the last poll started, by our
 * clock (the poll looks back some time before it); `importedAt` when the history was brought in.
 */
export const mediaLinks = sqliteTable(
  "media_links",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    remoteUserId: text("remote_user_id").notNull(),
    remoteName: text("remote_name").notNull(),
    /** Plex: this person's own access token to the server, sealed; null uses the server's key. */
    sealed: text(),
    /** What went wrong with this person's own token (sharing stopped, say); null when fine. */
    lastError: text("last_error"),
    cursor: integer(),
    importedAt: integer("imported_at"),
    createdAt: integer("created_at").notNull(),
    /**
     * The person's choice: what they mark in the app is also marked played (or unplayed) on this
     * server (ADR 0007, ADR 0008). Off unless they turn it on.
     */
    writeBack: integer("write_back", { mode: "boolean" }).notNull().default(false),
    /** What the last "import again" did: `{ added, removed, unmatched }` as JSON; null before one. */
    lastReimport: text("last_reimport"),
    /**
     * Viewings an import again removed, as JSON `{ id: deletedAt }`: not the person's own deletes,
     * so a later run that produces them again brings them back.
     */
    reimportRemoved: text("reimport_removed"),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.userId] }),
    uniqueIndex("media_links_remote").on(t.serverId, t.remoteUserId),
  ],
);

/**
 * What the server last said about an item for a linked user: its play count and last played time,
 * so the poll knows a new viewing from one it has seen.
 */
export const mediaItemState = sqliteTable(
  "media_item_state",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    playCount: integer("play_count").notNull(),
    lastPlayedAt: integer("last_played_at"),
    /** Jellyfin: when write back last wrote this item and what, to know its echo (ADR 0024). */
    writtenAt: integer("written_at"),
    writtenPlayed: integer("written_played", { mode: "boolean" }),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.userId, t.itemId] })],
);

/** The Jellyfin plugin paired with a server (ADR 0024). Of its key only the hash is kept. */
export const jellyfinPlugins = sqliteTable(
  "jellyfin_plugins",
  {
    serverId: text("server_id")
      .primaryKey()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    keyHash: text("key_hash").notNull(),
    pluginVersion: text("plugin_version").notNull(),
    serverVersion: text("server_version"),
    pairedAt: integer("paired_at").notNull(),
    /** The last status call, and what it said. */
    statusAt: integer("status_at"),
    lastEventAt: integer("last_event_at"),
    waiting: integer().notNull().default(0),
    playing: text({ mode: "json" })
      .$type<{ userId: string; itemId: string; startedAt: number }[]>()
      .notNull()
      .default([]),
    /** The plugin's clock minus ours, in milliseconds. */
    clockSkewMs: integer("clock_skew_ms"),
  },
  (t) => [uniqueIndex("jellyfin_plugins_key").on(t.keyHash)],
);

/**
 * What the plugin reported, per linked person: sessions (kept: they decide what the poll and an
 * import may count) and marks by hand. Item IDs are written without dashes, in lower case.
 */
export const jellyfinEvents = sqliteTable(
  "jellyfin_events",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    id: text().notNull(),
    type: text({ enum: ["session", "marked", "unmarked"] }).notNull(),
    itemId: text("item_id").notNull(),
    at: integer().notNull(),
    /** Sessions only: the start, and whether it was a viewing. */
    startedAt: integer("started_at"),
    counted: integer({ mode: "boolean" }).notNull().default(false),
    /** An unfinished session that a later mark by hand overrides. */
    lifted: integer({ mode: "boolean" }).notNull().default(false),
    /** What the event said the item is, for when the server no longer has it. */
    item: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
    handledAt: integer("handled_at"),
    /** Marks only: the viewings the poll recorded because of it, so a slip can be undone. */
    viewings: text({ mode: "json" }).$type<string[]>(),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.id] }),
    index("jellyfin_events_item").on(t.serverId, t.userId, t.itemId),
  ],
);

/**
 * Viewings from a media server that could not be matched to a TMDB title or episode (ADR 0006):
 * `raw` keeps the item's part with its exact viewings, so trying again (after a matcher fix, or
 * when the catalog caught up) records them under the same IDs.
 */
export const mediaUnmatched = sqliteTable(
  "media_unmatched",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    /** "Show · S1E2" or the film's name, for the queue. */
    label: text().notNull(),
    raw: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
    reason: text({ enum: ["title", "episode"] }).notNull(),
    seenAt: integer("seen_at").notNull(),
    ignoredAt: integer("ignored_at"),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.userId, t.itemId] })],
);

/**
 * A title the admin chose by hand for a film or a series on a media server (pick
 * match). Keyed by the item's lookup reference, so it holds for everyone on that server and for
 * every later poll, and wins over what the matcher would find.
 */
export const mediaMatches = sqliteTable(
  "media_matches",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    ref: text().notNull(),
    titleKey: text("title_key").notNull(),
    chosenAt: integer("chosen_at").notNull(),
  },
  (t) => [primaryKey({ columns: [t.serverId, t.ref] })],
);

/**
 * A film or series on a media server, as anyone linked to it may see it (engineering §7). Who may
 * see it is in `media_index_access`; an item nobody can see is removed.
 */
export const mediaIndexItems = sqliteTable(
  "media_index_items",
  {
    serverId: text("server_id")
      .notNull()
      .references(() => mediaServers.id, { onDelete: "cascade" }),
    itemId: text("item_id").notNull(),
    kind: text({ enum: ["movie", "tv"] }).notNull(),
    /** The matcher's reference, the same one a viewing of it has. */
    ref: text().notNull(),
    /** What to ask the matcher again: name, year and the server's provider IDs. */
    lookup: text({ mode: "json" }).$type<Record<string, unknown>>().notNull(),
    name: text().notNull(),
    year: integer(),
    titleKey: text("title_key"),
    /** When it was added to the server; null when the server does not say. */
    addedAt: integer("added_at"),
    seenAt: integer("seen_at").notNull(),
    /** When a title was last searched for, for an item its IDs did not settle. */
    matchedAt: integer("matched_at"),
    /** When the title's facts were last asked for. */
    factsAt: integer("facts_at"),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.itemId] }),
    index("media_index_items_title").on(t.titleKey),
    index("media_index_items_ref").on(t.serverId, t.ref),
  ],
);

/** Which items a linked person can see, read through their own access to the server. */
export const mediaIndexAccess = sqliteTable(
  "media_index_access",
  {
    serverId: text("server_id").notNull(),
    userId: text("user_id").notNull(),
    itemId: text("item_id").notNull(),
    /** A series: the seasons this person can see. */
    seasons: text({ mode: "json" }).$type<number[]>().notNull(),
    /** When it was first listed; null for what was there at the first complete look. */
    arrivedAt: integer("arrived_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.serverId, t.itemId] }),
    index("media_index_access_item").on(t.serverId, t.itemId),
    foreignKey({
      columns: [t.serverId, t.userId],
      foreignColumns: [mediaLinks.serverId, mediaLinks.userId],
    }).onDelete("cascade"),
    foreignKey({
      columns: [t.serverId, t.itemId],
      foreignColumns: [mediaIndexItems.serverId, mediaIndexItems.itemId],
    }).onDelete("cascade"),
  ],
);

/**
 * Titles a person has had on their servers, kept when a file goes: a replaced file is a new item
 * there, and must not count as something new here.
 */
export const serverTitles = sqliteTable(
  "server_titles",
  {
    userId: text("user_id")
      .notNull()
      .references(() => user.id, { onDelete: "cascade" }),
    titleKey: text("title_key").notNull(),
    /** Null for what was there before anyone looked: that is never announced. */
    arrivedAt: integer("arrived_at"),
    /** When the person was told that it is there. */
    toldAt: integer("told_at"),
  },
  (t) => [
    primaryKey({ columns: [t.userId, t.titleKey] }),
    index("server_titles_arrived").on(t.userId, t.arrivedAt),
  ],
);

/** How the looks at a linked person's libraries went. */
export const mediaIndexState = sqliteTable(
  "media_index_state",
  {
    serverId: text("server_id").notNull(),
    userId: text("user_id").notNull(),
    /** The last complete look. */
    fullAt: integer("full_at"),
    /** The last try of any kind. */
    lookedAt: integer("looked_at").notNull(),
    /** The latest date added seen, by the server's clock: the next short look starts there. */
    newest: integer(),
    error: text(),
    /** Full looks in a row that found nothing where there was something, since when, the last. */
    emptyCount: integer("empty_count").notNull().default(0),
    emptySince: integer("empty_since"),
    emptyAt: integer("empty_at"),
  },
  (t) => [
    primaryKey({ columns: [t.serverId, t.userId] }),
    foreignKey({
      columns: [t.serverId, t.userId],
      foreignColumns: [mediaLinks.serverId, mediaLinks.userId],
    }).onDelete("cascade"),
  ],
);
