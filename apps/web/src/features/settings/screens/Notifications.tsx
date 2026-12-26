// Notifications: when, where, and putting the app on the home screen.
import { NotificationChannels } from "../../notifications/Channels.tsx";
import { NotificationSettings } from "../../notifications/NotificationSettings.tsx";
import { InstallCard } from "../../shell/InstallCard.tsx";

export function Notifications() {
  return (
    <div className="flex flex-col gap-5">
      <NotificationSettings />
      <NotificationChannels />
      <InstallCard />
    </div>
  );
}
