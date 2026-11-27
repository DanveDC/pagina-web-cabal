import { test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import {
  readBoundedMultipartFormData,
  validateCedulaFileServer,
} from "./document-validation-node";

const JPEG_BYTES = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]);

test("readBoundedMultipartFormData rejects non-multipart Content-Type and invalid Content-Length", async () => {
  const wrongCt = new Request("http://localhost/api/emitir/hogar", {
    method: "POST",
    headers: { "content-type": "text/plain; note=multipart/form-data" },
    body: "hello",
  });
  assert.deepEqual(await readBoundedMultipartFormData(wrongCt, 1024), {
    ok: false,
    status: 400,
    code: "invalid_multipart",
  });

  const badCl = new Request("http://localhost/api/emitir/hogar", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=abc",
      "content-length": "-5",
    },
    body: "",
  });
  assert.deepEqual(await readBoundedMultipartFormData(badCl, 1024), {
    ok: false,
    status: 400,
    code: "invalid_multipart",
  });

  // Upfront Content-Length > maxBodyBytes cancels stream without pulling chunks.
  let pulled = 0;
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        pulled += 1;
        controller.enqueue(new Uint8Array(64));
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 }
  );
  const overCl = new Request("http://localhost/api/emitir/hogar", {
    method: "POST",
    headers: {
      "content-type": "multipart/form-data; boundary=abc",
      "content-length": "999999",
    },
    body: stream,
    // @ts-expect-error Node fetch Request supports duplex on ReadableStream bodies
    duplex: "half",
  });
  assert.deepEqual(await readBoundedMultipartFormData(overCl, 1024), {
    ok: false,
    status: 413,
    code: "payload_too_large",
  });
  assert.equal(pulled, 0);
  assert.equal(cancelled, true);
});

test("readBoundedMultipartFormData aborts chunked stream exceeding maxBodyBytes without Content-Length", async () => {
  let chunksPulled = 0;
  let cancelled = false;
  const hugeChunked = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new Uint8Array(100));
        if (chunksPulled >= 100) controller.close();
      },
      cancel() {
        cancelled = true;
      },
    },
    { highWaterMark: 0 }
  );

  const req = new Request("http://localhost/api/emitir/hogar", {
    method: "POST",
    headers: { "content-type": "multipart/form-data; boundary=abc" },
    body: hugeChunked,
    // @ts-expect-error Node fetch Request supports duplex on ReadableStream bodies
    duplex: "half",
  });

  const res = await readBoundedMultipartFormData(req, 250);
  assert.deepEqual(res, { ok: false, status: 413, code: "payload_too_large" });
  assert.equal(cancelled, true);
  assert.ok(chunksPulled <= 3, `expected early abort, pulled ${chunksPulled} chunks`);
});

test("readBoundedMultipartFormData parses valid bounded multipart payload + file", async () => {
  const fd = new FormData();
  fd.append("payload", JSON.stringify({ hello: "world" }));
  fd.append("cedula", new File([JPEG_BYTES], "cedula.jpg", { type: "image/jpeg" }));

  const req = new Request("http://localhost/api/emitir/hogar", {
    method: "POST",
    body: fd,
  });

  const res = await readBoundedMultipartFormData(req, 10_000);
  assert.equal(res.ok, true);
  if (res.ok) {
    assert.equal(res.formData.get("payload"), JSON.stringify({ hello: "world" }));
    const file = res.formData.get("cedula");
    assert.ok(file instanceof File);
    assert.equal(file.name, "cedula.jpg");
  }
});

test("validateCedulaFileServer computes SHA-256 hex and enforces actual arrayBuffer size", async () => {
  const valid = new File([JPEG_BYTES], "mi-cedula.jpg", { type: "application/octet-stream" });
  const r = await validateCedulaFileServer(valid, 2 * 1024 * 1024);
  assert.equal(r.ok, true);
  if (r.ok) {
    const expectedHash = createHash("sha256").update(JPEG_BYTES).digest("hex");
    assert.equal(r.sha256, expectedHash);
    assert.equal(r.sizeBytes, JPEG_BYTES.byteLength);
  }

  // Oversized file error uses formatBytes consistently ("1.00 MB").
  const tooBig = new File([new Uint8Array(1 * 1024 * 1024 + 10)], "big.jpg", {
    type: "image/jpeg",
  });
  const bigRes = await validateCedulaFileServer(tooBig, 1 * 1024 * 1024);
  assert.equal(bigRes.ok, false);
  if (!bigRes.ok) {
    assert.equal(bigRes.code, "file_too_large");
    assert.ok(bigRes.message.includes("1.00 MB"), bigRes.message);
  }

  // Spoofed File reporting small .size but returning larger arrayBuffer() is still rejected.
  const spoofedFile = new File([JPEG_BYTES], "spoof.jpg", { type: "image/jpeg" });
  const hugeBuf = new Uint8Array(1 * 1024 * 1024 + 50);
  hugeBuf.set(JPEG_BYTES, 0);
  spoofedFile.arrayBuffer = async () => hugeBuf.buffer;
  const spoofRes = await validateCedulaFileServer(spoofedFile, 1 * 1024 * 1024);
  assert.equal(spoofRes.ok, false);
  if (!spoofRes.ok) assert.equal(spoofRes.code, "file_too_large");
});
