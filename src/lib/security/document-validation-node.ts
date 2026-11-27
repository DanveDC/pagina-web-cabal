// Pure Node.js helpers for server-side multipart reading (hard byte-capped)
// and cédula validation + SHA-256 hashing. Kept free of `server-only` so
// node:test can import it directly; route handlers import via
// `document-validation-server.ts` which adds the `server-only` guard.

import { createHash } from "node:crypto";
import {
  CEDULA_DEFAULT_MAX_BYTES,
  clampCedulaMaxBytes,
  formatBytes,
  validateCedulaBytes,
  type CedulaValidationErr,
  type CedulaValidationOk,
} from "./document-validation";

export type ValidatedCedulaServerFile = CedulaValidationOk & {
  buffer: Buffer;
  sha256: string;
};

export type ServerCedulaValidationResult = ValidatedCedulaServerFile | CedulaValidationErr;

export type BoundedMultipartResult =
  | { ok: true; formData: FormData }
  | { ok: false; status: 400 | 413; code: "invalid_multipart" | "payload_too_large" };

/**
 * Reads a `multipart/form-data` Request body through a hard byte-counting
 * stream reader capped at `maxBodyBytes`. Prevents chunked-transfer OOM DoS
 * even when `Content-Length` is omitted or spoofed.
 */
export async function readBoundedMultipartFormData(
  req: Request,
  maxBodyBytes: number
): Promise<BoundedMultipartResult> {
  const contentType = req.headers.get("content-type") ?? "";
  const mediaType = contentType.toLowerCase().split(";")[0]?.trim() ?? "";
  if (mediaType !== "multipart/form-data") {
    return { ok: false, status: 400, code: "invalid_multipart" };
  }

  const contentLengthHeader = req.headers.get("content-length");
  if (contentLengthHeader !== null) {
    const trimmed = contentLengthHeader.trim();
    if (!/^\d+$/.test(trimmed)) {
      await req.body?.cancel().catch(() => {});
      return { ok: false, status: 400, code: "invalid_multipart" };
    }
    const declared = Number(trimmed);
    if (!Number.isSafeInteger(declared) || declared > maxBodyBytes) {
      await req.body?.cancel().catch(() => {});
      return { ok: false, status: 413, code: "payload_too_large" };
    }
  }

  let boundedBytes: Uint8Array;
  try {
    if (req.body) {
      const reader = req.body.getReader();
      const chunks: Uint8Array[] = [];
      let total = 0;
      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (value) {
            total += value.byteLength;
            if (total > maxBodyBytes) {
              await reader.cancel().catch(() => {});
              return { ok: false, status: 413, code: "payload_too_large" };
            }
            chunks.push(value);
          }
        }
      } finally {
        reader.releaseLock();
      }
      boundedBytes = Buffer.concat(chunks, total);
    } else {
      const buf = await req.arrayBuffer();
      if (buf.byteLength > maxBodyBytes) {
        return { ok: false, status: 413, code: "payload_too_large" };
      }
      boundedBytes = new Uint8Array(buf);
    }
  } catch {
    return { ok: false, status: 400, code: "invalid_multipart" };
  }

  try {
    const copy = new Uint8Array(boundedBytes.byteLength);
    copy.set(boundedBytes);
    const formData = await new Response(copy, {
      headers: { "content-type": contentType },
    }).formData();
    return { ok: true, formData };
  } catch {
    return { ok: false, status: 400, code: "invalid_multipart" };
  }
}

/**
 * Server-side validation of an uploaded cédula File: checks size cap before
 * buffering, re-checks actual `arrayBuffer()` length, verifies magic bytes +
 * extension match, and computes SHA-256 hex.
 */
export async function validateCedulaFileServer(
  file: File,
  maxBytes: number = CEDULA_DEFAULT_MAX_BYTES
): Promise<ServerCedulaValidationResult> {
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

  const buffer = Buffer.from(await file.arrayBuffer());
  const check = validateCedulaBytes(
    { name: file.name, bytes: buffer, size: buffer.byteLength },
    limit
  );
  if (!check.ok) return check;

  const sha256 = createHash("sha256").update(buffer).digest("hex");
  return {
    ...check,
    buffer,
    sha256,
  };
}
