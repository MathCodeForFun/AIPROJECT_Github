/** A problem worth showing to the user as it is. */
export class AiError extends Error {
  constructor(message: string, readonly needsKey = false) {
    super(message);
  }
}
