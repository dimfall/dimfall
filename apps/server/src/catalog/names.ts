// Display names of titles in the instance languages.

import { and, eq, inArray, isNotNull } from "drizzle-orm";
import type { NodeSQLiteDatabase } from "drizzle-orm/node-sqlite";
import { episodeTexts, titles, titleTexts } from "../db/schema/catalog.ts";

/** What a list needs to show a title. */
export interface TitleName {
  title: string;
  year: number | null;
  posterPath: string | null;
  backdropPath: string | null;
}

/** Display names from the catalog in the instance languages (ADR 0005: language, English, original). */
export function createNames(db: NodeSQLiteDatabase, languages: () => string[]) {
  /** Names, years and posters for a set of titles. */
  function titleNames(keys: string[]): Map<string, TitleName> {
    const out = new Map<string, TitleName>();
    if (!keys.length) return out;
    const order = languages();
    for (let i = 0; i < keys.length; i += 500) {
      const chunk = keys.slice(i, i + 500);
      const rows = db
        .select({
          key: titles.key,
          originalTitle: titles.originalTitle,
          firstDate: titles.firstDate,
          posterPath: titles.posterPath,
          backdropPath: titles.backdropPath,
        })
        .from(titles)
        .where(inArray(titles.key, chunk))
        .all();
      const texts = new Map<string, { lang: string; name: string }[]>();
      for (const x of db
        .select({ titleKey: titleTexts.titleKey, lang: titleTexts.lang, name: titleTexts.name })
        .from(titleTexts)
        .where(inArray(titleTexts.titleKey, chunk))
        .all()) {
        if (!x.name) continue;
        const l = texts.get(x.titleKey) ?? [];
        l.push({ lang: x.lang, name: x.name });
        texts.set(x.titleKey, l);
      }
      for (const t of rows) {
        const mine = texts.get(t.key) ?? [];
        const name =
          order.map((l) => mine.find((x) => x.lang === l)?.name).find(Boolean) ?? t.originalTitle;
        out.set(t.key, {
          title: name,
          year: t.firstDate ? Number(t.firstDate.slice(0, 4)) || null : null,
          posterPath: t.posterPath,
          backdropPath: t.backdropPath,
        });
      }
    }
    return out;
  }

  function episodeName(id: number): string | undefined {
    const rows = db
      .select({ lang: episodeTexts.lang, name: episodeTexts.name })
      .from(episodeTexts)
      .where(and(eq(episodeTexts.episodeId, id), isNotNull(episodeTexts.name)))
      .all();
    return (
      languages()
        .map((l) => rows.find((x) => x.lang === l)?.name)
        .find(Boolean) ??
      rows[0]?.name ??
      undefined
    );
  }

  /** Names for many episodes: one query per few hundred. */
  function episodeNames(ids: number[]): Map<number, string> {
    const out = new Map<number, string>();
    const order = languages();
    for (let i = 0; i < ids.length; i += 400) {
      const rows = db
        .select({ id: episodeTexts.episodeId, lang: episodeTexts.lang, name: episodeTexts.name })
        .from(episodeTexts)
        .where(
          and(inArray(episodeTexts.episodeId, ids.slice(i, i + 400)), isNotNull(episodeTexts.name)),
        )
        .all();
      const by = new Map<number, typeof rows>();
      for (const r of rows) by.set(r.id, [...(by.get(r.id) ?? []), r]);
      for (const [id, mine] of by) {
        const name =
          order.map((l) => mine.find((x) => x.lang === l)?.name).find(Boolean) ?? mine[0]?.name;
        if (name) out.set(id, name);
      }
    }
    return out;
  }

  return { titleNames, episodeName, episodeNames };
}
