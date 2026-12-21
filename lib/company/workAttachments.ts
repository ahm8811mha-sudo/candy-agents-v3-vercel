import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantId } from "@/lib/tenant";

export const ALLOWED_ATTACHMENT_MIMES = new Set([
  "application/pdf",
  "image/png",
  "image/jpeg",
  "image/webp",
]);

export const ALLOWED_ATTACHMENT_CATEGORIES = new Set([
  "master_plan",
  "design",
  "deliverable",
  "reference",
]);

export type AttachmentCategory = "master_plan" | "design" | "deliverable" | "reference";

export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024; // 15 MB

export type WorkAttachmentMeta = {
  id: string;
  projectId: string | null;
  commandId: string | null;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  category: AttachmentCategory;
  uploadedBy: string;
  createdAt: string;
  url: string;
  downloadUrl: string;
};

type AttachmentRow = {
  id: string;
  tenant_id: string;
  project_id: string | null;
  command_id: string | null;
  title: string;
  filename: string;
  mime_type: string;
  size_bytes: number;
  category: string;
  uploaded_by: string;
  created_at: string;
  content_base64?: string;
};

const META_COLUMNS =
  "id,tenant_id,project_id,command_id,title,filename,mime_type,size_bytes,category,uploaded_by,created_at";

export function sanitizeFilename(raw: string, mimeType: string): string {
  const cleaned = raw
    .replace(/[\/\0<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (cleaned) return cleaned;
  const ext =
    mimeType === "application/pdf"
      ? "pdf"
      : mimeType === "image/png"
        ? "png"
        : mimeType === "image/jpeg"
          ? "jpg"
          : "webp";
  return `attachment.${ext}`;
}

export function verifyMagicBytes(buffer: Buffer, mimeType: string): boolean {
  if (buffer.length < 4) return false;
  if (mimeType === "application/pdf") {
    return buffer.subarray(0, 5).toString("ascii") === "%PDF-";
  }
  if (mimeType === "image/png") {
    return (
      buffer.length >= 8 &&
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    );
  }
  if (mimeType === "image/jpeg") {
    return buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff;
  }
  if (mimeType === "image/webp") {
    return (
      buffer.length >= 12 &&
      buffer.subarray(0, 4).toString("ascii") === "RIFF" &&
      buffer.subarray(8, 12).toString("ascii") === "WEBP"
    );
  }
  return false;
}

export function validateAttachmentInput(input: {
  projectId?: string | null;
  commandId?: string | null;
  title: string;
  filename: string;
  mimeType: string;
  buffer: Buffer;
  category?: string;
  uploadedBy?: string;
}) {
  const projectId = input.projectId?.trim() || null;
  const commandId = input.commandId?.trim() || null;
  if (!projectId && !commandId) {
    throw new Error("يلزم ربط المرفق بمشروع (projectId) أو أمر (commandId) على الأقل.");
  }
  const title = input.title.trim().slice(0, 200);
  if (title.length < 2) {
    throw new Error("عنوان المرفق قصير جداً.");
  }
  const mimeType = input.mimeType.trim().toLowerCase();
  if (!ALLOWED_ATTACHMENT_MIMES.has(mimeType)) {
    throw new Error("نوع الملف غير مسموح. الأنواع المسموحة: PDF, PNG, JPEG, WEBP فقط.");
  }
  if (input.buffer.length <= 0) {
    throw new Error("الملف فارغ.");
  }
  if (input.buffer.length > MAX_ATTACHMENT_BYTES) {
    throw new Error("حجم الملف يتجاوز الحد الأقصى المسموح (15 ميجابايت).");
  }
  if (!verifyMagicBytes(input.buffer, mimeType)) {
    throw new Error("محتوى الملف لا يطابق نوعه المعلن (MIME mismatch).");
  }
  const rawCategory = (input.category || "deliverable").trim().toLowerCase();
  const category: AttachmentCategory = ALLOWED_ATTACHMENT_CATEGORIES.has(rawCategory)
    ? (rawCategory as AttachmentCategory)
    : "deliverable";
  const uploadedBy = (input.uploadedBy || "bridge").trim().slice(0, 80) || "bridge";
  const filename = sanitizeFilename(input.filename || title, mimeType);

  return {
    projectId,
    commandId,
    title,
    filename,
    mimeType,
    sizeBytes: input.buffer.length,
    category,
    uploadedBy,
    contentBase64: input.buffer.toString("base64"),
  };
}

function toMeta(row: AttachmentRow): WorkAttachmentMeta {
  return {
    id: row.id,
    projectId: row.project_id,
    commandId: row.command_id,
    title: row.title,
    filename: row.filename,
    mimeType: row.mime_type,
    sizeBytes: Number(row.size_bytes || 0),
    category: (ALLOWED_ATTACHMENT_CATEGORIES.has(row.category)
      ? row.category
      : "deliverable") as AttachmentCategory,
    uploadedBy: row.uploaded_by,
    createdAt: row.created_at,
    url: `/api/attachments/${encodeURIComponent(row.id)}`,
    downloadUrl: `/api/attachments/${encodeURIComponent(row.id)}?download=1`,
  };
}

function isMissingTableError(error: unknown): boolean {
  const msg = error && typeof error === "object" && "message" in error ? String((error as { message?: unknown }).message) : "";
  const code = error && typeof error === "object" && "code" in error ? String((error as { code?: unknown }).code) : "";
  return code === "42P01" || code === "PGRST205" || /work_attachments/i.test(msg) && /does not exist|schema cache/i.test(msg);
}

export async function createWorkAttachment(
  input: {
    projectId?: string | null;
    commandId?: string | null;
    title: string;
    filename: string;
    mimeType: string;
    buffer: Buffer;
    category?: string;
    uploadedBy?: string;
  },
  tenantId = getTenantId(),
): Promise<WorkAttachmentMeta> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const validated = validateAttachmentInput(input);
  const id = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const now = new Date().toISOString();
  const { data, error } = await client
    .from("work_attachments")
    .insert({
      id,
      tenant_id: tenantId,
      project_id: validated.projectId,
      command_id: validated.commandId,
      title: validated.title,
      filename: validated.filename,
      mime_type: validated.mimeType,
      size_bytes: validated.sizeBytes,
      category: validated.category,
      uploaded_by: validated.uploadedBy,
      content_base64: validated.contentBase64,
      created_at: now,
    })
    .select(META_COLUMNS)
    .single();
  if (error) throw error;
  return toMeta(data as AttachmentRow);
}

export async function listWorkAttachments(
  filter: {
    projectId?: string;
    commandId?: string;
    projectIds?: string[];
    commandIds?: string[];
  },
  tenantId = getTenantId(),
): Promise<WorkAttachmentMeta[]> {
  const client = getSupabaseAdmin();
  if (!client) return [];

  let query = client
    .from("work_attachments")
    .select(META_COLUMNS)
    .eq("tenant_id", tenantId)
    .order("created_at", { ascending: false })
    .limit(200);

  if (filter.projectId) {
    query = query.eq("project_id", filter.projectId);
  } else if (filter.projectIds && filter.projectIds.length > 0) {
    query = query.in("project_id", filter.projectIds.slice(0, 200));
  }

  if (filter.commandId) {
    query = query.eq("command_id", filter.commandId);
  } else if (filter.commandIds && filter.commandIds.length > 0) {
    query = query.in("command_id", filter.commandIds.slice(0, 200));
  }

  const { data, error } = await query;
  if (error) {
    if (isMissingTableError(error)) return [];
    throw error;
  }
  return ((data || []) as AttachmentRow[]).map(toMeta);
}

export async function getWorkAttachmentBinary(
  id: string,
  tenantId = getTenantId(),
): Promise<{ meta: WorkAttachmentMeta; buffer: Buffer } | null> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  const { data, error } = await client
    .from("work_attachments")
    .select(`${META_COLUMNS},content_base64`)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  if (!data) return null;
  const row = data as AttachmentRow;
  const buffer = Buffer.from(row.content_base64 || "", "base64");
  return { meta: toMeta(row), buffer };
}

export async function deleteWorkAttachment(
  id: string,
  tenantId = getTenantId(),
): Promise<boolean> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const { data, error } = await client
    .from("work_attachments")
    .delete()
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .select("id");
  if (error) throw error;
  return Array.isArray(data) && data.length > 0;
}
