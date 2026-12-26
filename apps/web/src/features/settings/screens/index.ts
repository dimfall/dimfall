// One lazy chunk per page, so a page's code (and every admin page) loads only when it is opened.
import { type ComponentType, type LazyExoticComponent, lazy } from "react";
import type { PageId } from "../pages.ts";

const page = <K extends string>(load: () => Promise<Record<K, ComponentType>>, name: K) =>
  lazy(async () => ({ default: (await load())[name] }));

const you = () => import("./You.tsx");
const history = () => import("./History.tsx");
const server = () => import("./Server.tsx");
const operator = () => import("./Operator.tsx");

export const SCREENS: Record<PageId, LazyExoticComponent<ComponentType>> = {
  account: page(() => import("./Account.tsx"), "Account"),
  viewing: page(you, "Viewing"),
  friends: page(you, "Friends"),
  notifications: page(() => import("./Notifications.tsx"), "Notifications"),
  import: page(history, "Import"),
  "my-servers": page(history, "MyServers"),
  calendar: page(history, "Calendar"),
  "my-requests": page(() => import("./MyRequests.tsx"), "MyRequests"),
  about: page(history, "About"),
  accounts: page(() => import("./Accounts.tsx"), "AccountsPage"),
  "sign-in": page(server, "SignIn"),
  "media-servers": page(server, "Media"),
  requests: page(server, "Arr"),
  titles: page(server, "Titles"),
  address: page(server, "Address"),
  updates: page(server, "UpdatesPage"),
  system: page(server, "System"),
  health: page(server, "System"),
  backups: page(server, "BackupsPage"),
  numbers: page(operator, "Numbers"),
  "signing-up": page(operator, "SigningUp"),
  legal: page(operator, "LegalPage"),
  comments: page(operator, "CommentsPage"),
  reports: page(operator, "Reports"),
};
