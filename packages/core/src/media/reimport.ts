/** A viewing that is stored, as far as reading a link again needs to know it. */
export interface LinkViewing {
  id: string;
  source: string;
  /** `episode:<id>` or the film's title key: what it is a viewing of. */
  item: string;
  /** The media server it came from; null for viewings imported before servers were recorded. */
  sourceRef: string | null;
  /** A viewing with a real time (from the server's log or the poll), not a slot of a play count. */
  exact: boolean;
  deleted: boolean;
}

/**
 * Reading a linked account's history again (import again): which of the person's stored viewings
 * the new run no longer produces, so they can be removed. Only viewings of this link count, and
 * only when all of this holds:
 * - the run matched the same film or episode (`covered`) and its result no longer holds the viewing
 *   (what did not match, or was not reached, keeps its viewings);
 * - it is tagged with this server, or it is untagged (imported before servers were recorded) and
 *   its ID is one this link's own derivation gives for an item the server has (`derived`), so
 *   history from a former server or from an export restored with this source stays;
 * - a viewing with a real time goes only where the run had dated viewings of that item (`dated`):
 *   without a log, the play-count slots would only replace times the poll recorded.
 * Viewings already deleted, and every other source, are never touched. Pure.
 */
export function viewingsToRemove(
  stored: LinkViewing[],
  produced: Set<string>,
  run: {
    covered: Set<string>;
    derived: Set<string>;
    /** Items (as `covered`) for which the run produced viewings with real times. */
    dated: Set<string>;
  },
  link: { kind: string; serverId: string },
): string[] {
  return stored
    .filter(
      (v) =>
        !v.deleted &&
        v.source === link.kind &&
        !produced.has(v.id) &&
        run.covered.has(v.item) &&
        (v.sourceRef === link.serverId || (v.sourceRef === null && run.derived.has(v.id))) &&
        (!v.exact || run.dated.has(v.item)),
    )
    .map((v) => v.id);
}
