// The season sheet for a request that starts on a poster: it outlives the poster and its message.
import {
  createContext,
  lazy,
  type ReactNode,
  Suspense,
  useCallback,
  useContext,
  useState,
} from "react";
import type { SeasonChoice } from "../title/SeasonSheet.tsx";
import { useRequest } from "./useRequest.ts";

const SeasonSheet = lazy(() =>
  import("../title/SeasonSheet.tsx").then((x) => ({ default: x.SeasonSheet })),
);

type Ask = (title: { key: string; title: string }, seasons: SeasonChoice[]) => void;
const Context = createContext<Ask | null>(null);

/** Opens the season sheet for a title; null where there is none to open. */
export const useSeasonRequest = () => useContext(Context);

export function SeasonRequestProvider({ children }: { children: ReactNode }) {
  const [asked, setAsked] = useState<{
    id: number;
    titleKey: string;
    title: string;
    seasons: SeasonChoice[];
  } | null>(null);
  const [isOpen, setOpen] = useState(false);
  const { busy, send } = useRequest();
  const ask = useCallback<Ask>(({ key, title }, seasons) => {
    // A new ID each time: nothing picked before is still picked.
    setAsked((cur) => ({ id: (cur?.id ?? 0) + 1, titleKey: key, title, seasons }));
    setOpen(true);
  }, []);
  return (
    <Context.Provider value={ask}>
      {children}
      {asked && (
        <Suspense>
          <SeasonSheet
            key={asked.id}
            title={asked.title}
            seasons={asked.seasons}
            isOpen={isOpen}
            onOpenChange={setOpen}
            busy={busy}
            onSend={(chosen) =>
              void send(asked.titleKey, chosen).then((sent) => sent && setOpen(false))
            }
          />
        </Suspense>
      )}
    </Context.Provider>
  );
}
