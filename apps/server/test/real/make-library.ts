// A tiny library for the real-server test (real-server.test.ts): the titles of the fake TMDB
// (test/fixtures/tmdb.ts), so a real Jellyfin or Emby reports the provider IDs Dimfall matches
// on, plus one film without any ID and one episode TMDB does not have, for the unmatched queue.
// Metadata comes from .nfo files only; the server runs without DNS, so it looks nothing up.
//
//   node apps/server/test/real/make-library.ts <dir>
//
// ffmpeg: the one inside FFMPEG_IMAGE (a Jellyfin image, in CI), else FFMPEG or `ffmpeg`.
import { spawnSync } from "node:child_process";
import { copyFileSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

/** What the library holds; real-server.test.ts reads it too. */
export const LIBRARY = {
  film: { title: "Northbound", year: 2019, tmdb: 7001, imdb: "tt7000001" },
  /** No ID at all: it waits in the unmatched queue. */
  unknownFilm: { title: "Nothing Real", year: 1901 },
  series: { title: "The Lantern Keepers", year: 2021, tmdb: 9001, imdb: "tt9000001" },
  /** Season and number; S1E9 is not in the fake TMDB. */
  episodes: [
    [1, 1],
    [1, 2],
    [1, 3],
    [1, 9],
    [2, 1],
    [2, 2],
  ] as [number, number][],
};

const pad = (n: number) => String(n).padStart(2, "0");

/** Runs ffmpeg with paths relative to the library folder. */
function ffmpegIn(dir: string) {
  const image = process.env.FFMPEG_IMAGE;
  const docker = [
    "run",
    "--rm",
    "--network",
    "none",
    ...(process.getuid ? ["--user", `${process.getuid()}:${process.getgid?.() ?? 0}`] : []),
    "-v",
    `${resolve(dir)}:/media`,
    "-w",
    "/media",
    "--entrypoint",
    "/usr/lib/jellyfin-ffmpeg/ffmpeg",
    image ?? "",
  ];
  return (args: string[]) => {
    const ff = ["-hide_banner", "-loglevel", "error", "-y", ...args];
    const r = image
      ? spawnSync("docker", [...docker, ...ff], { stdio: "inherit" })
      : spawnSync(process.env.FFMPEG || "ffmpeg", ff, { cwd: dir, stdio: "inherit" });
    if (r.status !== 0) throw new Error(`ffmpeg failed: ${args.join(" ")}`);
  };
}

export function makeLibrary(dir: string) {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  // Ten minutes of black and silence: Jellyfin and Emby keep a resume point only for videos
  // longer than five minutes.
  ffmpegIn(dir)([
    "-f",
    "lavfi",
    "-i",
    "color=c=black:s=160x90:r=1",
    "-f",
    "lavfi",
    "-i",
    "anullsrc=r=48000:cl=mono",
    "-t",
    "600",
    "-c:v",
    "libvpx-vp9",
    "-crf",
    "50",
    "-b:v",
    "0",
    "-deadline",
    "realtime",
    "-cpu-used",
    "8",
    "-c:a",
    "libopus",
    "-b:a",
    "8k",
    "sample.webm",
  ]);
  const video = join(dir, "sample.webm");
  const write = (path: string, text: string) => {
    mkdirSync(join(dir, path, ".."), { recursive: true });
    writeFileSync(join(dir, path), text);
  };
  const ids = (t: { title: string; tmdb?: number; imdb?: string }) =>
    t.tmdb
      ? `  <uniqueid type="tmdb" default="true">${t.tmdb}</uniqueid>
  <uniqueid type="imdb">${t.imdb}</uniqueid>
  <tmdbid>${t.tmdb}</tmdbid>
  <imdbid>${t.imdb}</imdbid>
`
      : "";

  for (const f of [LIBRARY.film, LIBRARY.unknownFilm]) {
    const base = `movies/${f.title} (${f.year})/${f.title} (${f.year})`;
    write(
      `movies/${f.title} (${f.year})/movie.nfo`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<movie>
  <title>${f.title}</title>
  <year>${f.year}</year>
${ids(f)}</movie>
`,
    );
    copyFileSync(video, join(dir, `${base}.webm`));
  }

  const s = LIBRARY.series;
  const show = `shows/${s.title} (${s.year})`;
  write(
    `${show}/tvshow.nfo`,
    `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<tvshow>
  <title>${s.title}</title>
  <year>${s.year}</year>
${ids(s)}</tvshow>
`,
  );
  for (const [season, n] of LIBRARY.episodes) {
    const base = `${show}/Season ${pad(season)}/${s.title} S${pad(season)}E${pad(n)}`;
    write(
      `${base}.nfo`,
      `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>
<episodedetails>
  <title>Episode ${n}</title>
  <season>${season}</season>
  <episode>${n}</episode>
  <aired>202${season}-0${Math.min(n, 9)}-01</aired>
</episodedetails>
`,
    );
    copyFileSync(video, join(dir, `${base}.webm`));
  }
  rmSync(video);
}

if (import.meta.main) {
  const dir = process.argv[2];
  if (!dir) {
    console.error("Usage: node apps/server/test/real/make-library.ts <dir>");
    process.exit(1);
  }
  makeLibrary(dir);
  console.log(`Library written to ${dir}.`);
}
