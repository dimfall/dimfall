// Import, my media servers, the calendar link and About.
import { m } from "../../../i18n.ts";
import { SupportAndAbout } from "../../about/SupportAndAbout.tsx";
import { CalendarLink } from "../../calendar/CalendarLink.tsx";
import { Group, LinkRow } from "../blocks.tsx";
import { MyPlex } from "../MyPlex.tsx";

export function Import() {
  return (
    <Group>
      <LinkRow to="/import" title={m.import_link()} hint={m.settings_import_body()} />
    </Group>
  );
}

export function MyServers() {
  return <MyPlex empty={m.settings_no_servers()} />;
}

export function Calendar() {
  return (
    <Group>
      <div className="py-4">
        <CalendarLink />
      </div>
    </Group>
  );
}

export function About() {
  return (
    <Group>
      <div className="flex flex-col gap-4 py-4">
        <SupportAndAbout />
      </div>
    </Group>
  );
}
