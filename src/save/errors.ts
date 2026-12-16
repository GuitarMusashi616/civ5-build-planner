/** The file is not a save we can read. The message is written to be shown to the user. */
export class SaveFormatError extends Error {
  override name = "SaveFormatError";
}
