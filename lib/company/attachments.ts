/** Pure rules for meeting attachments. A file path on the shared box is never a link: the site cannot open it. */
export const BOX_PATH = /^\/(workspace|home|tmp|root|mnt|Users|var|etc|opt|usr)(\/|$)/i;

export const isBoxPath = (url: string | null | undefined) => Boolean(url && BOX_PATH.test(url.trim()));

/** True for an https link or a path inside the site; false for box paths, other schemes and empty values. */
export function isOpenableUrl(url: string | null | undefined): boolean {
  const value = (url || "").trim();
  if (!value) return false;
  if (/^https:\/\//i.test(value)) return true;
  return value.startsWith("/") && !value.startsWith("//") && !isBoxPath(value);
}

export const BOX_PATH_MESSAGE = "هذا مسار ملف على جهاز الفريق ولا يفتحه الموقع. أرسل `content` (نص أو markdown) ليُحفظ ويُعرض في صفحة، أو رابط صفحة داخل الموقع مثل /policies/{id}.";
export const ATTACHMENT_CONTENT_MAX = 60_000;
