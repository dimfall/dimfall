/** Reading files the person picked (an export to import). Browser APIs stay in this module. */

export async function readFileBytes(file: File): Promise<Uint8Array> {
  return new Uint8Array(await file.arrayBuffer());
}

export async function readFileText(file: File): Promise<string> {
  return file.text();
}
