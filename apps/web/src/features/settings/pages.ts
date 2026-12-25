// The pages of Settings: their groups, names and what "Find a setting" knows them by.
import {
  Activity,
  Bell,
  CalendarDays,
  Download,
  Eye,
  Film,
  Flag,
  Gauge,
  Globe,
  HardDriveDownload,
  Inbox,
  Info,
  KeyRound,
  type LucideIcon,
  MessageSquare,
  MonitorPlay,
  RefreshCw,
  Server,
  Tag,
  User,
  UserPlus,
  Users,
} from "lucide-react";
import { m } from "../../i18n.ts";

export type PageId =
  | "account"
  | "viewing"
  | "notifications"
  | "friends"
  | "import"
  | "my-servers"
  | "calendar"
  | "my-requests"
  | "accounts"
  | "sign-in"
  | "media-servers"
  | "requests"
  | "titles"
  | "address"
  | "updates"
  | "system"
  | "backups"
  | "numbers"
  | "signing-up"
  | "legal"
  | "comments"
  | "reports"
  | "health"
  | "about";

export type EntryId = PageId;

export interface Entry {
  id: EntryId;
  icon: LucideIcon;
  name: string;
  /** Extra words "Find a setting" matches, apart from the name. */
  words: string;
}

export interface Who {
  publicInstance: boolean;
  admin: boolean;
  /** Seerr is connected. */
  requests: boolean;
}

const entry = (id: EntryId, icon: LucideIcon, name: () => string, words: () => string): Entry => ({
  id,
  icon,
  name: name(),
  words: words(),
});

/** The groups this person sees, in the order of the list. */
export function groupsFor(who: Who): { title: string | undefined; entries: Entry[] }[] {
  const { publicInstance, admin, requests } = who;
  const you = [
    entry("account", User, m.settings_account, m.settings_words_account),
    entry("viewing", Eye, m.settings_viewing, m.settings_words_viewing),
    entry("notifications", Bell, m.settings_notifications, m.settings_words_notifications),
    entry("friends", Users, m.friends_title, m.settings_words_friends),
  ];
  const history = [
    entry("import", Download, m.settings_import, m.settings_words_import),
    ...(publicInstance
      ? []
      : [entry("my-servers", MonitorPlay, m.settings_my_servers, m.settings_words_my_servers)]),
    entry("calendar", CalendarDays, m.link_title, m.settings_words_calendar),
    ...(requests
      ? [entry("my-requests", Inbox, m.settings_my_requests, m.settings_words_my_requests)]
      : []),
  ];
  // The one place that chooses the admin group: your own server, or a public instance.
  const manage = publicInstance
    ? [
        entry("numbers", Gauge, m.admin_stats_title, m.settings_words_numbers),
        entry("signing-up", UserPlus, m.settings_signing_up, m.settings_words_signing_up),
        entry("legal", Tag, m.settings_legal, m.settings_words_legal),
        entry("comments", MessageSquare, m.admin_comments_title, m.settings_words_comments),
        entry("reports", Flag, m.admin_reports_title, m.settings_words_reports),
        entry("health", Activity, m.system_health_title, m.settings_words_system),
        entry("accounts", Users, m.admin_accounts_title, m.settings_words_accounts),
        entry("address", Globe, m.admin_server_title, m.settings_words_address),
        entry("titles", Film, m.admin_tmdb_title, m.settings_words_titles),
      ]
    : [
        entry("accounts", UserPlus, m.settings_accounts_invites, m.settings_words_accounts),
        entry("sign-in", KeyRound, m.settings_sign_in_ways, m.settings_words_sign_in),
        entry("media-servers", Server, m.media_title, m.settings_words_media),
        entry("requests", Film, m.settings_arr, m.settings_words_arr),
        entry("titles", Tag, m.admin_tmdb_title, m.settings_words_titles),
        entry("address", Globe, m.admin_server_title, m.settings_words_address),
        entry("updates", RefreshCw, m.updates_title, m.settings_words_updates),
        entry("system", Activity, m.system_title, m.settings_words_system),
        entry("backups", HardDriveDownload, m.backups_title, m.settings_words_backups),
      ];
  return [
    { title: m.settings_group_you(), entries: you },
    { title: m.settings_group_history(), entries: history },
    ...(admin
      ? [
          {
            title: publicInstance ? m.settings_group_service() : m.settings_group_server(),
            entries: manage,
          },
        ]
      : []),
    {
      title: undefined,
      entries: [entry("about", Info, m.settings_about_support, m.settings_words_about)],
    },
  ];
}

/** Whether the typed words are in the name or the search words. */
export function matches(e: Entry, query: string): boolean {
  const q = query.trim().toLocaleLowerCase();
  return !q || `${e.name} ${e.words}`.toLocaleLowerCase().includes(q);
}
