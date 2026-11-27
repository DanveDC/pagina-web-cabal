import { test } from "node:test";
import assert from "node:assert/strict";
import { protectedKind, accessToken, safeEqual } from "./access-gate";

test("protectedKind covers the emission page and its protected APIs only", () => {
  assert.equal(protectedKind("/emitir"), "page");
  assert.equal(protectedKind("/emitir/x"), "page");
  assert.equal(protectedKind("/api/emitir/hogar"), "api");
  assert.equal(protectedKind("/api/consultar-cliente"), "api");
  // POST /api/emitir/acceso must stay reachable so users can submit the access key.
  assert.equal(protectedKind("/api/emitir/acceso"), null);
  assert.equal(protectedKind("/emitirx"), null);
  assert.equal(protectedKind("/"), null);
  assert.equal(protectedKind("/cotizar"), null);
});

test("accessToken is a stable HMAC that never contains the key", async () => {
  const a = await accessToken("clave-secreta");
  assert.equal(a, await accessToken("clave-secreta"));
  assert.notEqual(a, await accessToken("otra"));
  assert.match(a, /^[0-9a-f]{64}$/);
  assert.ok(!a.includes("clave"));
});

test("safeEqual compares SHA-256 digests in constant time", async () => {
  assert.equal(await safeEqual("abc", "abc"), true);
  assert.equal(await safeEqual("abc", "abd"), false);
  assert.equal(await safeEqual("abc", "abcd"), false);
  assert.equal(await safeEqual("", "a"), false);
  assert.equal(await safeEqual("", ""), true);
  assert.equal(await safeEqual("cláve-ñ-123", "cláve-ñ-123"), true);
  assert.equal(await safeEqual("cláve-ñ-123", "cláve-n-123"), false);
});
