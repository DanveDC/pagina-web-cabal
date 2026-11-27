import { test } from "node:test";
import assert from "node:assert/strict";
import {
  CEDULA_DEFAULT_MAX_BYTES,
  CEDULA_MAX_MAX_BYTES,
  CEDULA_MIN_MAX_BYTES,
  clampCedulaMaxBytes,
  detectDocumentFormat,
  formatBytes,
  sanitizeOriginalFilename,
  validateCedulaBytes,
  validateCedulaFileClient,
} from "./document-validation";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);
const PNG_BYTES = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0x00, 0x00]);
const PDF_BYTES = new TextEncoder().encode("%PDF-1.7\n1 0 obj\n<<>>\nendobj\n");
const HTML_BYTES = new TextEncoder().encode("<html><script>alert(1)</script></html>");

test("detectDocumentFormat identifies JPEG, PNG, and PDF strictly by magic bytes", () => {
  assert.deepEqual(detectDocumentFormat(JPEG_BYTES), {
    format: "jpeg",
    canonicalExt: "jpg",
    mimeType: "image/jpeg",
  });
  assert.deepEqual(detectDocumentFormat(PNG_BYTES), {
    format: "png",
    canonicalExt: "png",
    mimeType: "image/png",
  });
  assert.deepEqual(detectDocumentFormat(PDF_BYTES), {
    format: "pdf",
    canonicalExt: "pdf",
    mimeType: "application/pdf",
  });
  assert.equal(detectDocumentFormat(HTML_BYTES), null);
  assert.equal(detectDocumentFormat(new Uint8Array([0xff, 0xd8])), null);
});

test("validateCedulaBytes accepts valid JPG, JPEG, PNG, and PDF", () => {
  const jpg = validateCedulaBytes({ name: "mi-cedula.JPG", bytes: JPEG_BYTES });
  assert.equal(jpg.ok, true);
  if (jpg.ok) {
    assert.equal(jpg.extension, "jpg");
    assert.equal(jpg.canonicalExt, "jpg");
    assert.equal(jpg.mimeType, "image/jpeg");
    assert.equal(jpg.nombreOriginal, "mi-cedula.JPG");
  }

  const jpeg = validateCedulaBytes({ name: "foto.jpeg", bytes: JPEG_BYTES });
  assert.equal(jpeg.ok, true);
  if (jpeg.ok) {
    assert.equal(jpeg.extension, "jpeg");
    assert.equal(jpeg.canonicalExt, "jpg");
    assert.equal(jpeg.mimeType, "image/jpeg");
  }

  const png = validateCedulaBytes({ name: "cedula.png", bytes: PNG_BYTES });
  assert.equal(png.ok, true);
  if (png.ok) {
    assert.equal(png.extension, "png");
    assert.equal(png.mimeType, "image/png");
  }

  const pdf = validateCedulaBytes({ name: "documento.pdf", bytes: PDF_BYTES });
  assert.equal(pdf.ok, true);
  if (pdf.ok) {
    assert.equal(pdf.extension, "pdf");
    assert.equal(pdf.mimeType, "application/pdf");
  }
});

test("validateCedulaBytes rejects spoofed HTML/JS and extension-vs-magic mismatches", () => {
  const htmlAsJpg = validateCedulaBytes({ name: "cedula.jpg", bytes: HTML_BYTES });
  assert.equal(htmlAsJpg.ok, false);
  if (!htmlAsJpg.ok) assert.equal(htmlAsJpg.code, "invalid_magic_bytes");

  const pngAsJpg = validateCedulaBytes({ name: "cedula.jpg", bytes: PNG_BYTES });
  assert.equal(pngAsJpg.ok, false);
  if (!pngAsJpg.ok) assert.equal(pngAsJpg.code, "extension_mismatch");

  const jpgAsPdf = validateCedulaBytes({ name: "cedula.pdf", bytes: JPEG_BYTES });
  assert.equal(jpgAsPdf.ok, false);
  if (!jpgAsPdf.ok) assert.equal(jpgAsPdf.code, "extension_mismatch");

  const pdfAsPng = validateCedulaBytes({ name: "cedula.png", bytes: PDF_BYTES });
  assert.equal(pdfAsPng.ok, false);
  if (!pdfAsPng.ok) assert.equal(pdfAsPng.code, "extension_mismatch");
});

test("validateCedulaBytes rejects unsupported extensions, empty files, and oversized files", () => {
  for (const name of ["cedula.svg", "cedula.html", "cedula.exe", "sinextension", "cedula.pdf.html"]) {
    const r = validateCedulaBytes({ name, bytes: JPEG_BYTES });
    assert.equal(r.ok, false, name);
    if (!r.ok) assert.equal(r.code, "unsupported_extension");
  }

  const empty = validateCedulaBytes({ name: "cedula.jpg", bytes: new Uint8Array(0), size: 0 });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.code, "empty_file");

  const big = validateCedulaBytes(
    { name: "cedula.jpg", bytes: JPEG_BYTES, size: CEDULA_DEFAULT_MAX_BYTES + 1 },
    CEDULA_DEFAULT_MAX_BYTES
  );
  assert.equal(big.ok, false);
  if (!big.ok) assert.equal(big.code, "file_too_large");
});

test("sanitizeOriginalFilename strips path traversal, BiDi controls, unsafe punctuation, Windows reserved stems, and caps length", () => {
  assert.equal(sanitizeOriginalFilename("../../etc/passwd.jpg", "jpg"), "passwd.jpg");
  assert.equal(sanitizeOriginalFilename("C:\\Users\\test\\mi..cedula.png", "png"), "mi.cedula.png");
  assert.equal(sanitizeOriginalFilename("ced\u0000ula\n\t.pdf", "pdf"), "cedula.pdf");
  assert.equal(sanitizeOriginalFilename("....jpg", "jpg"), "cedula.jpg");
  assert.equal(sanitizeOriginalFilename("///", "png"), "cedula.png");

  // Unicode BiDi override/isolate controls + quotes/semicolons/angle brackets
  assert.equal(
    sanitizeOriginalFilename("ced\u202eula\"<script>;.jpg", "jpg"),
    "cedulascript.jpg"
  );
  // Leading dots followed by whitespace
  assert.equal(sanitizeOriginalFilename("...   foto (1).png", "png"), "foto (1).png");
  // Windows reserved device stems fall back to cedula.<ext>
  for (const reserved of ["CON.jpg", "prn.png", "AUX.pdf", "nul.jpeg", "COM1.jpg", "lpt9.png"]) {
    const ext = reserved.split(".")[1]!.toLowerCase() as "jpg" | "jpeg" | "png" | "pdf";
    assert.equal(sanitizeOriginalFilename(reserved, ext), `cedula.${ext}`, reserved);
  }

  // Non-finite input.size falls back to actual bytes length
  const nanSize = validateCedulaBytes({ name: "ok.jpg", bytes: JPEG_BYTES, size: Number.NaN });
  assert.equal(nanSize.ok, true);

  const veryLong = `${"a".repeat(200)}.jpeg`;
  const sanitized = sanitizeOriginalFilename(veryLong, "jpeg");
  assert.ok(sanitized.length <= 120);
  assert.ok(sanitized.endsWith(".jpeg"));
});

test("clampCedulaMaxBytes clamps between 1 MB and 25 MB, and validateCedulaFileClient reads header bytes", async () => {
  assert.equal(clampCedulaMaxBytes(undefined), CEDULA_DEFAULT_MAX_BYTES);
  assert.equal(clampCedulaMaxBytes(100), CEDULA_MIN_MAX_BYTES);
  assert.equal(clampCedulaMaxBytes(999_999_999), CEDULA_MAX_MAX_BYTES);
  assert.equal(formatBytes(512), "512 B");
  assert.equal(formatBytes(2048), "2.0 KB");
  assert.equal(formatBytes(2 * 1024 * 1024), "2.00 MB");

  const validFile = new File([JPEG_BYTES], "cedula-frente.jpg", { type: "application/octet-stream" });
  const r = await validateCedulaFileClient(validFile);
  assert.equal(r.ok, true);
  if (r.ok) assert.equal(r.mimeType, "image/jpeg");

  const spoofedFile = new File([HTML_BYTES], "cedula.jpg", { type: "image/jpeg" });
  const bad = await validateCedulaFileClient(spoofedFile);
  assert.equal(bad.ok, false);
  if (!bad.ok) assert.equal(bad.code, "invalid_magic_bytes");
});
