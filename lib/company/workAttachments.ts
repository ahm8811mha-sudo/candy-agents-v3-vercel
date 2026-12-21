import { getSupabaseAdmin } from "@/lib/supabase";
import { getTenantId } from "@/lib/tenant";

export const ATTACHMENTS_BUCKET = "orvanta-attachments";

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

export const MAX_ATTACHMENT_BYTES = 20 * 1024 * 1024; // 20 MB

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
  storage_path?: string | null;
  content_base64?: string | null;
};

const META_COLUMNS =
  "id,tenant_id,project_id,command_id,title,filename,mime_type,size_bytes,category,uploaded_by,created_at";

function extForMime(mimeType: string): string {
  if (mimeType === "application/pdf") return "pdf";
  if (mimeType === "image/png") return "png";
  if (mimeType === "image/jpeg") return "jpg";
  return "webp";
}

export function sanitizeFilename(raw: string, mimeType: string): string {
  const cleaned = raw
    .replace(/[\\/\0<>:"|?*]/g, "_")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 180);
  if (cleaned) return cleaned;
  return `attachment.${extForMime(mimeType)}`;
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

export function validateAttachmentMetadata(input: {
  projectId?: string | null;
  commandId?: string | null;
  title: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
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
  const sizeBytes = Math.floor(Number(input.sizeBytes));
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    throw new Error("الملف فارغ أو حجمه غير صالح.");
  }
  if (sizeBytes > MAX_ATTACHMENT_BYTES) {
    throw new Error("حجم الملف يتجاوز الحد الأقصى المسموح (20 ميجابايت).");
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
    sizeBytes,
    category,
    uploadedBy,
  };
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
  const meta = validateAttachmentMetadata({
    ...input,
    sizeBytes: input.buffer.length,
  });
  if (!verifyMagicBytes(input.buffer, meta.mimeType)) {
    throw new Error("محتوى الملف لا يطابق نوعه المعلن (MIME mismatch).");
  }
  return {
    ...meta,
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
  return code === "42P01" || code === "PGRST205" || (/work_attachments/i.test(msg) && /does not exist|schema cache/i.test(msg));
}

async function ensureAttachmentsBucket(client: NonNullable<ReturnType<typeof getSupabaseAdmin>>) {
  const { data: bucket, error: getErr } = await client.storage.getBucket(ATTACHMENTS_BUCKET);
  if (bucket && !getErr) return;
  const { error: createErr } = await client.storage.createBucket(ATTACHMENTS_BUCKET, {
    public: false,
    fileSizeLimit: MAX_ATTACHMENT_BYTES,
    allowedMimeTypes: Array.from(ALLOWED_ATTACHMENT_MIMES),
  });
  if (createErr && !/already exists/i.test(createErr.message || "")) {
    throw new Error(`تعذر تهيئة حاوية المرفقات: ${createErr.message}`);
  }
}

function buildStoragePath(tenantId: string, scopeId: string, attachmentId: string, mimeType: string): string {
  const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
  const safeScope = scopeId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 80) || "general";
  return `${safeTenant}/${safeScope}/${attachmentId}.${extForMime(mimeType)}`;
}

/**
 * Step 1 of large-file upload (up to 20 MB): issues a short-lived signed upload URL
 * directly to private Supabase Storage, bypassing Vercel's 4.5 MB function payload limit.
 */
export async function prepareWorkAttachmentUpload(
  input: {
    projectId?: string | null;
    commandId?: string | null;
    title: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    category?: string;
    uploadedBy?: string;
  },
  tenantId = getTenantId(),
) {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const meta = validateAttachmentMetadata(input);
  await ensureAttachmentsBucket(client);
  const attachmentId = `att-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
  const storagePath = buildStoragePath(
    tenantId,
    meta.projectId || meta.commandId || "general",
    attachmentId,
    meta.mimeType,
  );
  const { data, error } = await client.storage.from(ATTACHMENTS_BUCKET).createSignedUploadUrl(storagePath);
  if (error || !data?.signedUrl) {
    throw new Error(`تعذر إنشاء رابط الرفع الموقّع: ${error?.message || "unknown"}`);
  }
  return {
    attachmentId,
    storagePath,
    bucket: ATTACHMENTS_BUCKET,
    signedUrl: data.signedUrl,
    token: data.token,
    mimeType: meta.mimeType,
    filename: meta.filename,
    sizeBytes: meta.sizeBytes,
  };
}

/**
 * Step 2 of large-file upload: verifies the uploaded object exists in private Storage
 * and records its metadata row in public.work_attachments.
 */
export async function finalizeWorkAttachmentUpload(
  input: {
    attachmentId: string;
    storagePath: string;
    projectId?: string | null;
    commandId?: string | null;
    title: string;
    filename: string;
    mimeType: string;
    sizeBytes: number;
    category?: string;
    uploadedBy?: string;
  },
  tenantId = getTenantId(),
): Promise<WorkAttachmentMeta> {
  const client = getSupabaseAdmin();
  if (!client) throw new Error("يتطلب قاعدة البيانات.");
  const meta = validateAttachmentMetadata(input);
  const safeTenant = tenantId.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 64) || "default";
  const storagePath = input.storagePath.trim();
  if (!storagePath.startsWith(`${safeTenant}/`) || storagePath.includes("..")) {
    throw new Error("مسار التخزين غير صالح.");
  }
  const attachmentId = input.attachmentId.trim();
  if (!/^att-[a-z0-9-]+$/i.test(attachmentId)) {
    throw new Error("معرّف المرفق غير صالح.");
  }

  // Verify the uploaded file exists in Supabase Storage before inserting metadata.
  const { data: signed, error: signErr } = await client.storage
    .from(ATTACHMENTS_BUCKET)
    .createSignedUrl(storagePath, 60);
  if (signErr || !signed?.signedUrl) {
    throw new Error("الملف غير موجود في التخزين بعد؛ أتمّ الرفع على الرابط الموقّع أولاً.");
  }

  const now = new Date().toISOString();
  const { data, error } = await client
    .from("work_attachments")
    .insert({
      id: attachmentId,
      tenant_id: tenantId,
      project_id: meta.projectId,
      command_id: meta.commandId,
      title: meta.title,
      filename: meta.filename,
      mime_type: meta.mimeType,
      size_bytes: meta.sizeBytes,
      category: meta.category,
      uploaded_by: meta.uploadedBy,
      storage_path: storagePath,
      content_base64: null,
      created_at: now,
    })
    .select(META_COLUMNS)
    .single();
  if (error) throw error;
  return toMeta(data as AttachmentRow);
}

/** Direct upload for small files (<= 4 MB through serverless); prefers Storage, falls back to base64. */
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

  let storagePath: string | null = null;
  try {
    await ensureAttachmentsBucket(client);
    const candidatePath = buildStoragePath(
      tenantId,
      validated.projectId || validated.commandId || "general",
      id,
      validated.mimeType,
    );
    const { error: uploadErr } = await client.storage
      .from(ATTACHMENTS_BUCKET)
      .upload(candidatePath, input.buffer, {
        contentType: validated.mimeType,
        upsert: false,
      });
    if (!uploadErr) {
      storagePath = candidatePath;
    }
  } catch {
    storagePath = null;
  }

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
      storage_path: storagePath,
      content_base64: storagePath ? null : validated.contentBase64,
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

export async function getWorkAttachmentAccess(
  id: string,
  tenantId = getTenantId(),
  download = false,
): Promise<
  | { kind: "redirect"; signedUrl: string; meta: WorkAttachmentMeta }
  | { kind: "binary"; buffer: Buffer; meta: WorkAttachmentMeta }
  | null
> {
  const client = getSupabaseAdmin();
  if (!client) return null;
  const { data, error } = await client
    .from("work_attachments")
    .select(`${META_COLUMNS},storage_path,content_base64`)
    .eq("tenant_id", tenantId)
    .eq("id", id)
    .maybeSingle();
  if (error) {
    if (isMissingTableError(error)) return null;
    throw error;
  }
  if (!data) return null;
  const row = data as AttachmentRow;
  const meta = toMeta(row);

  if (row.storage_path) {
    const { data: signed, error: signErr } = await client.storage
      .from(ATTACHMENTS_BUCKET)
      .createSignedUrl(row.storage_path, 300, download ? { download: meta.filename } : undefined);
    if (signErr || !signed?.signedUrl) {
      throw new Error("تعذر توليد رابط معاينة المرفق.");
    }
    return { kind: "redirect", signedUrl: signed.signedUrl, meta };
  }

  const buffer = Buffer.from(row.content_base64 || "", "base64");
  return { kind: "binary", buffer, meta };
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
    .select("id,storage_path");
  if (error) throw error;
  const rows = (data || []) as Array<{ id: string; storage_path?: string | null }>;
  const paths = rows.map((r) => r.storage_path).filter((p): p is string => Boolean(p));
  if (paths.length > 0) {
    await client.storage.from(ATTACHMENTS_BUCKET).remove(paths).catch(() => undefined);
  }
  return rows.length > 0;
}
