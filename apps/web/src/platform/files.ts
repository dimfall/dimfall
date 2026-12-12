/** Reading files the person picked (an export to import). Browser APIs stay in this module. */

/** The file's content as bytes. */
export async function readFileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

/** The file's content as text. */
export async function readFileText(file: File): Promise<string> {
  return file.text();
}
