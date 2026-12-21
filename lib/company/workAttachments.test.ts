import { describe, expect, it } from "vitest";
import {
  MAX_ATTACHMENT_BYTES,
  validateAttachmentInput,
  validateAttachmentMetadata,
  verifyMagicBytes,
} from "./workAttachments";

const VALID_PDF = Buffer.from("%PDF-1.4\n1 0 obj\n<<>>\nendobj\n%%EOF", "ascii");
const VALID_PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const VALID_JPEG = Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]);
const VALID_WEBP = Buffer.from("RIFF\x10\x00\x00\x00WEBP", "binary");

describe("workAttachments validation", () => {
  it("accepts valid PDF, PNG, JPEG, and WEBP magic bytes", () => {
    expect(verifyMagicBytes(VALID_PDF, "application/pdf")).toBe(true);
    expect(verifyMagicBytes(VALID_PNG, "image/png")).toBe(true);
    expect(verifyMagicBytes(VALID_JPEG, "image/jpeg")).toBe(true);
    expect(verifyMagicBytes(VALID_WEBP, "image/webp")).toBe(true);
  });

  it("rejects mismatched magic bytes and disallowed MIME types", () => {
    expect(() =>
      validateAttachmentInput({
        projectId: "proj-1",
        title: "Fake PDF",
        filename: "fake.pdf",
        mimeType: "application/pdf",
        buffer: Buffer.from("<html><script>alert(1)</script></html>"),
      }),
    ).toThrow(/MIME mismatch/);

    expect(() =>
      validateAttachmentInput({
        projectId: "proj-1",
        title: "SVG",
        filename: "evil.svg",
        mimeType: "image/svg+xml",
        buffer: Buffer.from("<svg></svg>"),
      }),
    ).toThrow(/غير مسموح/);
  });

  it("requires projectId or commandId and supports files up to 20 MB", () => {
    expect(() =>
      validateAttachmentInput({
        title: "Orphan PDF",
        filename: "a.pdf",
        mimeType: "application/pdf",
        buffer: VALID_PDF,
      }),
    ).toThrow(/projectId/);

    const largePdfMeta = validateAttachmentMetadata({
      projectId: "proj-samt",
      commandId: "cmd-1",
      title: "خطة براند سَمْت",
      filename: "samt-plan.pdf",
      mimeType: "application/pdf",
      sizeBytes: 9_650_000,
      category: "master_plan",
      uploadedBy: "sultan",
    });
    expect(largePdfMeta.sizeBytes).toBe(9_650_000);
    expect(largePdfMeta.category).toBe("master_plan");
    expect(MAX_ATTACHMENT_BYTES).toBe(20 * 1024 * 1024);

    expect(() =>
      validateAttachmentMetadata({
        projectId: "proj-samt",
        title: "Too large",
        filename: "huge.pdf",
        mimeType: "application/pdf",
        sizeBytes: 21 * 1024 * 1024,
      }),
    ).toThrow(/20 ميجابايت/);
  });
});
