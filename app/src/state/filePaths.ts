/** The file's own name, from a Windows or a POSIX path. */
export function fileNameOf(path: string): string {
  return path.split(/[\\/]/).pop() || path;
}

/** Extensions of the bike photos the Simulate screen takes, lower case. */
export const PHOTO_EXTENSIONS = ["jpg", "jpeg", "png", "webp"] as const;

/** Whether `path` is a photo, going by its extension. */
export function isPhotoPath(path: string): boolean {
  return path.includes(".") && (PHOTO_EXTENSIONS as readonly string[]).includes(extensionOf(path));
}

/** Whether `path` is a video: linked to a ride, not imported as one. */
export function isVideoPath(path: string): boolean {
  return path.includes(".") && extensionOf(path) === "mp4";
}

function extensionOf(path: string): string {
  return path.split(".").pop()?.toLowerCase() ?? "";
}
