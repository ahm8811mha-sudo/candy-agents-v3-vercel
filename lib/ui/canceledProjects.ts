/**
 * Projects cancelled by the owner's order (status CANCELLED) are a read-only archive.
 * They are kept in the database untouched, but stay out of the main project lists and
 * are reached only through the dedicated "الملغية" icon (owner request, 21/12/2026).
 */
export function isCanceledProject(project: { status?: string | null; archived?: boolean | null }): boolean {
  if (project.archived === true) return true;
  const status = String(project.status || "").trim().toUpperCase();
  return status === "CANCELLED" || status === "CANCELED";
}

export function splitCanceledProjects<T extends { status?: string | null; archived?: boolean | null }>(projects: readonly T[]): { current: T[]; canceled: T[] } {
  const current: T[] = [];
  const canceled: T[] = [];
  for (const project of projects) (isCanceledProject(project) ? canceled : current).push(project);
  return { current, canceled };
}

export const NO_ACTIVE_PROJECTS_TEXT = "لا توجد مشاريع نشطة حالياً";
