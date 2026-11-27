// Pure, client + server reusable validation for uploaded cédula documents.
// Verifies binary magic bytes (never trusts MIME type alone), checks extension
// against detected file signature, enforces size limits, and sanitizes filenames
// for metadata storage only.

export const CEDULA_DEFAULT_MAX_BYTES = 10 * 1024 * 1024; // 10 MB
export const CEDULA_MIN_MAX_BYTES = 1 * 1024 * 1024; // 1 MB
export const CEDULA_MAX_MAX_BYTES = 25 * 1024 * 1024; // 25 MB
export const CEDULA_MULTIPART_OVERHEAD_BYTES = 256 * 1024; // 256 KB

export type CedulaExtension = "jpg" | "jpeg" | "png" | "pdf";
export type CedulaCanonicalExt = "jpg" | "png" | "pdf";
export type CedulaMimeType = "image/jpeg" | "image/png" | "application/pdf";

export type CedulaValidationErrorCode =
  | "empty_file"
  | "file_too_large"
  | "unsupported_extension"
  | "invalid_magic_bytes"
  | "extension_mismatch";

export interface DetectedDocumentFormat {
  format: "jpeg" | "png" | "pdf";
  canonicalExt: CedulaCanonicalExt;
  mimeType: CedulaMimeType;
}

export type CedulaValidationOk = {
  ok: true;
  extension: CedulaExtension;
  canonicalExt: CedulaCanonicalExt;
  mimeType: CedulaMimeType;
  sizeBytes: number;
  nombreOriginal: string;
};

export type CedulaValidationErr = {
  ok: false;
  code: CedulaValidationErrorCode;
  message: string;
};

export type CedulaValidationResult = CedulaValidationOk | CedulaValidationErr;

const PNG_MAGIC = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;
const PDF_MAGIC = [0x25, 0x50, 0x44, 0x46, 0x2d] as const; // %PDF-

const CONTROL_AND_BIDI_RE = /[\u0000-\u001f\u007f-\u009f\u200e\u200f\u202a-\u202e\u2066-\u2069]/g;
const UNSAFE_FILENAME_CHARS_RE = /[^\p{L}\p{N}._\- ()]/gu;
const WINDOWS_RESERVED_STEM_RE = /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function clampCedulaMaxBytes(value?: number): number {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return CEDULA_DEFAULT_MAX_BYTES;
  }
  return Math.min(CEDULA_MAX_MAX_BYTES, Math.max(CEDULA_MIN_MAX_BYTES, Math.floor(value)));
}

/** Formats a byte size in human-readable Spanish units. */
export function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes < 0) return "0 B";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

/** Detects JPEG, PNG, or PDF strictly from leading magic bytes. */
export function detectDocumentFormat(bytes: Uint8Array): DetectedDocumentFormat | null {
  if (bytes.byteLength >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return { format: "jpeg", canonicalExt: "jpg", mimeType: "image/jpeg" };
  }
  if (
    bytes.byteLength >= PNG_MAGIC.length &&
    PNG_MAGIC.every((expected, idx) => bytes[idx] === expected)
  ) {
    return { format: "png", canonicalExt: "png", mimeType: "image/png" };
  }
  if (
    bytes.byteLength >= PDF_MAGIC.length &&
    PDF_MAGIC.every((expected, idx) => bytes[idx] === expected)
  ) {
    return { format: "pdf", canonicalExt: "pdf", mimeType: "application/pdf" };
  }
  return null;
}

const EXTENSION_FORMAT_MAP: Record<CedulaExtension, "jpeg" | "png" | "pdf"> = {
  jpg: "jpeg",
  jpeg: "jpeg",
  png: "png",
  pdf: "pdf",
};

function extractExtension(filename: string): CedulaExtension | null {
  const base = filename.split(/[/\\]/).pop()?.trim() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return null;
  const ext = base.slice(dot + 1).toLowerCase();
  if (ext === "jpg" || ext === "jpeg" || ext === "png" || ext === "pdf") {
    return ext;
  }
  return null;
}

/**
 * Sanitizes a user-supplied filename for display/metadata ONLY.
 * Strips path separators (`/`, `\`), traversal sequences (`..`), ASCII control
 * characters, Unicode BiDi override/isolate controls, quotes/semicolons/angle
 * brackets, rejects Windows reserved device stems, caps length at 120 chars,
 * and falls back to `cedula.<ext>`. Never use the returned value in filesystem
 * paths.
 */
export function sanitizeOriginalFilename(
  raw: string,
  fallbackExt: CedulaExtension
): string {
  const base = raw
    .replace(CONTROL_AND_BIDI_RE, "")
    .split(/[/\\]/)
    .pop() ?? "";

  const cleaned = base
    .replace(UNSAFE_FILENAME_CHARS_RE, "")
    .replace(/\.{2,}/g, ".")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/^\.+/, "")
    .trim();

  const lastDot = cleaned.lastIndexOf(".");
  const stem = lastDot > 0 ? cleaned.slice(0, lastDot).trim() : "";

  if (
    !cleaned ||
    !stem ||
    cleaned.toLowerCase() === fallbackExt ||
    cleaned.toLowerCase() === `.${fallbackExt}` ||
    WINDOWS_RESERVED_STEM_RE.test(stem) ||
    !/[\p{L}\p{N}]/u.test(stem)
  ) {
    return `cedula.${fallbackExt}`;
  }

  if (cleaned.length <= 120) return cleaned;

  if (lastDot > 0 && cleaned.length - lastDot <= 6) {
    const ext = cleaned.slice(lastDot);
    const truncatedStem = cleaned.slice(0, 120 - ext.length).trimEnd();
    if (!truncatedStem || WINDOWS_RESERVED_STEM_RE.test(truncatedStem)) {
      return `cedula.${fallbackExt}`;
    }
    return `${truncatedStem}${ext}`;
  }
  return cleaned.slice(0, 120).trimEnd() || `cedula.${fallbackExt}`;
}

/**
 * Validates cédula bytes + filename against allowed formats (JPG, JPEG, PNG, PDF),
 * magic bytes, extension-vs-magic consistency, and size limits.
 */
export function validateCedulaBytes(
  input: { name: string; bytes: Uint8Array; size?: number },
  maxBytes: number = CEDULA_DEFAULT_MAX_BYTES
): CedulaValidationResult {
  const limit = clampCedulaMaxBytes(maxBytes);
  const sizeBytes =
    typeof input.size === "number" && Number.isFinite(input.size)
      ? input.size
      : input.bytes.byteLength;

  if (sizeBytes <= 0 || input.bytes.byteLength <= 0) {
    return {
      ok: false,
      code: "empty_file",
      message: "El archivo está vacío. Seleccione una imagen o PDF válido de la cédula.",
    };
  }

  if (sizeBytes > limit || input.bytes.byteLength > limit) {
    return {
      ok: false,
      code: "file_too_large",
      message: `El archivo excede el tamaño máximo permitido (${formatBytes(limit)}).`,
    };
  }

  const extension = extractExtension(input.name);
  if (!extension) {
    return {
      ok: false,
      code: "unsupported_extension",
      message: "Formato no permitido. Use un archivo JPG, JPEG, PNG o PDF.",
    };
  }

  const detected = detectDocumentFormat(input.bytes);
  if (!detected) {
    return {
      ok: false,
      code: "invalid_magic_bytes",
      message:
        "El contenido del archivo no corresponde a una imagen JPG/PNG ni a un PDF válido.",
    };
  }

  if (EXTENSION_FORMAT_MAP[extension] !== detected.format) {
    return {
      ok: false,
      code: "extension_mismatch",
      message:
        "La extensión del archivo no coincide con su contenido real. Verifique el documento e intente nuevamente.",
    };
  }

  return {
    ok: true,
    extension,
    canonicalExt: detected.canonicalExt,
    mimeType: detected.mimeType,
    sizeBytes,
    nombreOriginal: sanitizeOriginalFilename(input.name, extension),
  };
}

/**
 * Browser-safe validation: checks size first, then reads only the first 16 bytes
 * to verify magic bytes without loading the full file into memory.
 */
export async function validateCedulaFileClient(
  file: File,
  maxBytes: number = CEDULA_DEFAULT_MAX_BYTES
): Promise<CedulaValidationResult> {
  const limit = clampCedulaMaxBytes(maxBytes);
  if (file.size <= 0) {
    return {
      ok: false,
      code: "empty_file",
      message: "El archivo está vacío. Seleccione una imagen o PDF válido de la cédula.",
    };
  }
  if (file.size > limit) {
    return {
      ok: false,
      code: "file_too_large",
      message: `El archivo excede el tamaño máximo permitido (${formatBytes(limit)}).`,
    };
  }
  const header = new Uint8Array(await file.slice(0, 16).arrayBuffer());
  return validateCedulaBytes({ name: file.name, bytes: header, size: file.size }, limit);
}
