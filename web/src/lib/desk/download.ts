/**
 * A download as Ruumble Client reports it once it is over (#38; signal `downloaded` of the desk, 0.42 and newer):
 * the address it came from, the file's final name and folder, and whether it arrived in full.
 */
export interface DeskDownload {
  url: string;
  /** the name it was saved under (the client may add a number when the name was taken) */
  name: string;
  folder: string;
  /** the whole path, for "Open folder" */
  path: string;
  ok: boolean;
}

/** what the client sent, or null when it is not a download report */
export function parseDownload(raw: unknown): DeskDownload | null {
  if (typeof raw !== "object" || raw === null) return null;
  const d = raw as Record<string, unknown>;
  const text = (key: string) => (typeof d[key] === "string" ? (d[key] as string) : null);
  const url = text("url");
  const name = text("name");
  const folder = text("folder");
  const path = text("path");
  if (url === null || name === null || folder === null || path === null || typeof d.ok !== "boolean") return null;
  return { url, name, folder, path, ok: d.ok };
}
