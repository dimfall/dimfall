// Reads picked export files (ZIP, JSON or CSV) in the browser.
import { readFileBytes, readFileText } from "../../platform/files.ts";

/** One file of an export: parsed JSON or CSV text. */
export interface ExportFile {
  name: string;
  /** A `.json` file, parsed. */
  json?: unknown;
  /** A `.csv` file, as text. */
  text?: string;
}

/** Zip bombs and mistakes: a few hundred files and not more than this much once unpacked. */
const MAX_ENTRIES = 500;
const MAX_UNPACKED = 300 * 1024 * 1024;
const MAX_JSON_FILE = 120 * 1024 * 1024;

/** A file that cannot be read, with a code the screen words. */
export class ReadError extends Error {
  readonly code: "too_big" | "not_json" | "no_files";
  constructor(code: ReadError["code"]) {
    super(code);
    this.code = code;
  }
}

const isZip = (file: File, bytes: Uint8Array) =>
  /\.zip$/i.test(file.name) || (bytes[0] === 0x50 && bytes[1] === 0x4b);

/**
 * Turns what was picked into JSON files: a ZIP is opened (only its `.json` files, with limits),
 * a `.json` file is parsed as it is. Everything happens in the browser; nothing is uploaded.
 */
export async function readExport(files: File[]): Promise<ExportFile[]> {
  const out: ExportFile[] = [];
  for (const file of files) {
    const bytes = await readFileBytes(file);
    if (isZip(file, bytes)) {
      const { unzipSync, strFromU8 } = await import("fflate");
      let entries = 0;
      let unpacked = 0;
      const unzipped = unzipSync(bytes, {
        filter: (f) => {
          if (++entries > MAX_ENTRIES) throw new ReadError("too_big");
          if (!/\.(json|csv)$/i.test(f.name) || f.name.includes("__MACOSX")) return false;
          unpacked += f.originalSize;
          if (f.originalSize > MAX_JSON_FILE || unpacked > MAX_UNPACKED) {
            throw new ReadError("too_big");
          }
          return true;
        },
      });
      for (const [name, data] of Object.entries(unzipped)) {
        if (/\.csv$/i.test(name)) {
          out.push({ name, text: strFromU8(data) });
          continue;
        }
        try {
          out.push({ name, json: JSON.parse(strFromU8(data)) });
        } catch {
          // One unreadable file does not stop the rest.
        }
      }
    } else if (/\.csv$/i.test(file.name)) {
      out.push({ name: file.name, text: await readFileText(file) });
    } else if (/\.json$/i.test(file.name)) {
      try {
        out.push({ name: file.name, json: JSON.parse(await readFileText(file)) });
      } catch {
        throw new ReadError("not_json");
      }
    }
  }
  if (out.length === 0) throw new ReadError("no_files");
  return out;
}
