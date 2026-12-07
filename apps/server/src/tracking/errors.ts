/** A refused tracking write; `code` becomes the problem code of the API answer. */
export class TrackingError extends Error {
  readonly code: string;
  constructor(code: string, message: string) {
    super(message);
    this.code = code;
  }
}
