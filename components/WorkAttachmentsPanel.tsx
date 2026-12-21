"use client";

import { useState } from "react";
import { Download, ExternalLink, FileText, Image as ImageIcon, X } from "lucide-react";
import type { WorkAttachmentMeta } from "@/lib/company/workAttachments";

const CATEGORY_LABELS: Record<string, string> = {
  master_plan: "الخطة الرئيسية",
  design: "تصميم بصري",
  deliverable: "مخرج معتمد",
  reference: "مرجع",
};

function formatSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function WorkAttachmentsPanel({
  attachments,
  compact = false,
}: {
  attachments: WorkAttachmentMeta[];
  compact?: boolean;
}) {
  const [lightbox, setLightbox] = useState<WorkAttachmentMeta | null>(null);

  if (!attachments || attachments.length === 0) return null;

  const images = attachments.filter((att) => att.mimeType.startsWith("image/"));
  const docs = attachments.filter((att) => att.mimeType === "application/pdf");

  return (
    <section
      className="task-group"
      aria-label="المرفقات والملفات"
      style={{
        marginTop: compact ? 12 : 0,
        padding: compact ? 12 : 14,
        borderRadius: "var(--radius-md, 12px)",
        background: "var(--panel-2, rgba(255,255,255,0.04))",
        border: "1px solid var(--line, rgba(16,92,84,0.14))",
      }}
    >
      <h3
        className="task-group__title"
        style={{ display: "flex", alignItems: "center", gap: 6, marginBottom: 10 }}
      >
        <FileText size={15} aria-hidden />
        <span>المرفقات والملفات ({attachments.length.toLocaleString("ar-SA-u-nu-latn")})</span>
      </h3>

      {docs.length > 0 && (
        <div style={{ display: "grid", gap: 8, marginBottom: images.length > 0 ? 12 : 0 }}>
          {docs.map((doc) => (
            <div
              key={doc.id}
              style={{
                display: "flex",
                flexWrap: "wrap",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 10,
                padding: "10px 12px",
                borderRadius: "var(--radius-sm, 8px)",
                background: "var(--panel, #fff)",
                border: "1px solid var(--line, rgba(16,92,84,0.14))",
              }}
            >
              <div style={{ display: "flex", alignItems: "center", gap: 10, minWidth: 0, flex: 1 }}>
                <span
                  aria-hidden
                  style={{
                    width: 34,
                    height: 34,
                    borderRadius: 8,
                    display: "inline-flex",
                    alignItems: "center",
                    justifyContent: "center",
                    background: "rgba(208, 87, 79, 0.12)",
                    color: "var(--red, #d0574f)",
                    flexShrink: 0,
                  }}
                >
                  <FileText size={18} />
                </span>
                <div style={{ minWidth: 0 }}>
                  <div style={{ fontWeight: 700, fontSize: 14, color: "var(--text-strong)", wordBreak: "break-word" }}>
                    {doc.title}
                  </div>
                  <div style={{ fontSize: 12, color: "var(--muted)", display: "flex", flexWrap: "wrap", gap: 8, marginTop: 2 }}>
                    <span>PDF · {formatSize(doc.sizeBytes)}</span>
                    <span>· {CATEGORY_LABELS[doc.category] || doc.category}</span>
                  </div>
                </div>
              </div>
              <div style={{ display: "flex", alignItems: "center", gap: 8, flexShrink: 0 }}>
                <a
                  href={doc.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ov-btn"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, padding: "6px 10px" }}
                >
                  <ExternalLink size={13} aria-hidden />
                  <span>معاينة</span>
                </a>
                <a
                  href={doc.downloadUrl}
                  download={doc.filename}
                  className="ov-btn is-primary"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, padding: "6px 10px" }}
                >
                  <Download size={13} aria-hidden />
                  <span>تحميل</span>
                </a>
              </div>
            </div>
          ))}
        </div>
      )}

      {images.length > 0 && (
        <div
          style={{
            display: "grid",
            gridTemplateColumns: compact
              ? "repeat(auto-fill, minmax(120px, 1fr))"
              : "repeat(auto-fill, minmax(155px, 1fr))",
            gap: 10,
          }}
        >
          {images.map((img) => (
            <div
              key={img.id}
              style={{
                borderRadius: "var(--radius-sm, 8px)",
                overflow: "hidden",
                background: "var(--panel, #fff)",
                border: "1px solid var(--line, rgba(16,92,84,0.14))",
                display: "flex",
                flexDirection: "column",
              }}
            >
              <button
                type="button"
                onClick={() => setLightbox(img)}
                aria-label={`معاينة ${img.title}`}
                style={{
                  border: 0,
                  padding: 0,
                  background: "transparent",
                  cursor: "pointer",
                  display: "block",
                  width: "100%",
                  aspectRatio: "4 / 3",
                  overflow: "hidden",
                }}
              >
                {/* eslint-disable-next-line @next/next/no-img-element */}
                <img
                  src={img.url}
                  alt={img.title}
                  loading="lazy"
                  style={{ width: "100%", height: "100%", objectFit: "cover", display: "block" }}
                />
              </button>
              <div style={{ padding: "8px 10px", display: "grid", gap: 6 }}>
                <div style={{ fontSize: 12, fontWeight: 600, color: "var(--text-strong)", lineHeight: 1.35 }}>
                  {img.title}
                </div>
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: 6, fontSize: 11, color: "var(--muted)" }}>
                  <span style={{ display: "inline-flex", alignItems: "center", gap: 4 }}>
                    <ImageIcon size={12} aria-hidden />
                    {formatSize(img.sizeBytes)}
                  </span>
                  <a
                    href={img.downloadUrl}
                    download={img.filename}
                    style={{ color: "var(--primary)", fontWeight: 600, display: "inline-flex", alignItems: "center", gap: 3 }}
                  >
                    <Download size={12} aria-hidden />
                    تحميل
                  </a>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {lightbox && (
        <div
          role="dialog"
          aria-modal="true"
          aria-label={lightbox.title}
          onClick={() => setLightbox(null)}
          style={{
            position: "fixed",
            inset: 0,
            zIndex: 90,
            background: "rgba(5, 16, 15, 0.8)",
            backdropFilter: "blur(8px)",
            display: "flex",
            alignItems: "center",
            justifyContent: "center",
            padding: 20,
          }}
        >
          <div
            onClick={(event) => event.stopPropagation()}
            style={{
              maxWidth: "min(960px, 95vw)",
              maxHeight: "90vh",
              background: "var(--panel, #fff)",
              borderRadius: "var(--radius-lg, 16px)",
              border: "1px solid var(--line)",
              overflow: "hidden",
              display: "flex",
              flexDirection: "column",
            }}
          >
            <div
              style={{
                display: "flex",
                alignItems: "center",
                justifyContent: "space-between",
                gap: 12,
                padding: "12px 16px",
                borderBottom: "1px solid var(--line)",
              }}
            >
              <strong style={{ fontSize: 14, color: "var(--text-strong)" }}>{lightbox.title}</strong>
              <div style={{ display: "flex", alignItems: "center", gap: 8 }}>
                <a
                  href={lightbox.url}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="ov-btn"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, padding: "5px 10px" }}
                >
                  <ExternalLink size={13} aria-hidden />
                  فتح مستقل
                </a>
                <a
                  href={lightbox.downloadUrl}
                  download={lightbox.filename}
                  className="ov-btn is-primary"
                  style={{ display: "inline-flex", alignItems: "center", gap: 5, fontSize: 12, padding: "5px 10px" }}
                >
                  <Download size={13} aria-hidden />
                  تحميل
                </a>
                <button
                  type="button"
                  onClick={() => setLightbox(null)}
                  aria-label="إغلاق المعاينة"
                  className="ov-btn is-quiet"
                  style={{ padding: "5px 8px" }}
                >
                  <X size={16} />
                </button>
              </div>
            </div>
            <div style={{ overflow: "auto", padding: 12, textAlign: "center" }}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img
                src={lightbox.url}
                alt={lightbox.title}
                style={{ maxWidth: "100%", maxHeight: "74vh", borderRadius: 8, objectFit: "contain" }}
              />
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
