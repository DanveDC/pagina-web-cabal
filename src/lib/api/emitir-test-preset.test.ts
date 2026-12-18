import { test } from "node:test";
import assert from "node:assert/strict";
import {
  TEST_ASEGURADO_PRESET,
  TEST_CEDULA_FILENAME,
  TEST_CEDULA_MIME,
  TEST_INMUEBLE_BASE,
  PREFERRED_ESTADO_PATTERNS,
  PREFERRED_INDOLE_PATTERNS,
  createTestCedulaFile,
  defaultMonedaPagoForPlan,
  isTestAutofillAllowed,
  pickBestCatalogItem,
  pickPreferredFrecuencia,
} from "./emitir-test-preset";
import {
  validateCedulaBytes,
  validateCedulaFileClient,
} from "@/lib/security/document-validation";
import { validateCedulaFileServer } from "@/lib/security/document-validation-node";
import {
  buildSuscribirPayload,
  hasErrors,
  validateInmueble,
  validatePersona,
} from "@/lib/validation/seguros-caracas";
import { suscribirBody } from "@/lib/api/seguros-caracas.schema";
import { PERSONA_EMPTY } from "@/types/seguros-caracas";

test("isTestAutofillAllowed: fail-closed allowlist permits only pruebas", () => {
  assert.equal(isTestAutofillAllowed("pruebas"), true);
  assert.equal(isTestAutofillAllowed("PRUEBAS"), true);
  assert.equal(isTestAutofillAllowed("  pruebas  "), true);

  for (const denied of ["produccion", "PRODUCCION", "  produccion  ", "", "   ", "production", "prod", "staging"]) {
    assert.equal(isTestAutofillAllowed(denied), false, `expected false for ${JSON.stringify(denied)}`);
  }
});

test("createTestCedulaFile: produces a valid 1x1 PNG passing bytes, client, and server validation", async () => {
  const file = createTestCedulaFile();

  assert.equal(file.name, TEST_CEDULA_FILENAME);
  assert.equal(file.type, TEST_CEDULA_MIME);
  assert.ok(file.size > 0);

  const bytes = new Uint8Array(await file.arrayBuffer());
  // Verify PNG signature + IHDR + IDAT + IEND markers.
  assert.deepEqual(Array.from(bytes.slice(0, 8)), [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ascii = Buffer.from(bytes).toString("latin1");
  assert.ok(ascii.includes("IHDR"), "expected IHDR chunk");
  assert.ok(ascii.includes("IDAT"), "expected IDAT chunk");
  assert.ok(ascii.includes("IEND"), "expected IEND chunk");

  const bytesCheck = validateCedulaBytes({ name: file.name, bytes, size: file.size });
  assert.equal(bytesCheck.ok, true);
  if (bytesCheck.ok) {
    assert.equal(bytesCheck.extension, "png");
    assert.equal(bytesCheck.canonicalExt, "png");
    assert.equal(bytesCheck.mimeType, "image/png");
    assert.equal(bytesCheck.nombreOriginal, "cedula-prueba.png");
  }

  const clientCheck = await validateCedulaFileClient(file);
  assert.equal(clientCheck.ok, true);

  const serverCheck = await validateCedulaFileServer(file);
  assert.equal(serverCheck.ok, true);
  if (serverCheck.ok) {
    assert.equal(serverCheck.mimeType, "image/png");
    assert.equal(serverCheck.buffer.byteLength, file.size);
    assert.match(serverCheck.sha256, /^[0-9a-f]{64}$/);
  }
});

test("TEST_ASEGURADO_PRESET and TEST_INMUEBLE_BASE pass form validation and suscribirBody for cdMonedaPago 01 and 02", () => {
  assert.equal(hasErrors(validatePersona(TEST_ASEGURADO_PRESET)), false);
  assert.equal(hasErrors(validateInmueble(TEST_INMUEBLE_BASE)), false);

  for (const cdMonedaPago of ["01", "02"] as const) {
    const built = buildSuscribirPayload(
      {
        inmueble: TEST_INMUEBLE_BASE,
        asegurado: TEST_ASEGURADO_PRESET,
        tomadorIgualAsegurado: true,
        tomador: PERSONA_EMPTY,
      },
      {
        cdOpcion: 1,
        cdMoneda: "02",
        frPago: "A",
        cdMonedaPago,
      }
    );

    assert.equal(built.ok, true, `expected buildSuscribirPayload ok for cdMonedaPago=${cdMonedaPago}`);
    if (built.ok) {
      assert.equal(built.payload.pedido.cdMonedaPago, cdMonedaPago);
      const parsed = suscribirBody.safeParse(built.payload);
      assert.equal(parsed.success, true, `expected suscribirBody.safeParse ok for cdMonedaPago=${cdMonedaPago}`);
    }
  }
});

test("pickBestCatalogItem: prefers matching patterns in order and falls back cleanly to index 0", () => {
  const estados = [
    { codigo: "2", descripcion: "AMAZONAS" },
    { codigo: "13", descripcion: "MIRANDA" },
    { codigo: "1", descripcion: "DISTRITO CAPITAL" },
  ];
  assert.deepEqual(
    pickBestCatalogItem(estados, PREFERRED_ESTADO_PATTERNS),
    { codigo: "1", descripcion: "DISTRITO CAPITAL" }
  );

  const onlyMiranda = [
    { codigo: "2", descripcion: "AMAZONAS" },
    { codigo: "13", descripcion: "Miranda" },
  ];
  assert.deepEqual(
    pickBestCatalogItem(onlyMiranda, PREFERRED_ESTADO_PATTERNS),
    { codigo: "13", descripcion: "Miranda" }
  );

  const indoles = [
    { codigo: "9", descripcion: "LOCAL COMERCIAL" },
    { codigo: "3", descripcion: "CASA QUINTA" },
    { codigo: "1", descripcion: "APARTAMENTO RESIDENCIAL" },
  ];
  assert.deepEqual(
    pickBestCatalogItem(indoles, PREFERRED_INDOLE_PATTERNS),
    { codigo: "1", descripcion: "APARTAMENTO RESIDENCIAL" }
  );

  // RegExp pattern + diacritic-insensitive matching
  const accented = [
    { codigo: "10", descripcion: "OTRO" },
    { codigo: "11", descripcion: "BOLÍVAR" },
  ];
  assert.deepEqual(pickBestCatalogItem(accented, ["BOLIVAR"]), { codigo: "11", descripcion: "BOLÍVAR" });
  assert.deepEqual(pickBestCatalogItem(accented, [/BOLIVAR/i]), { codigo: "11", descripcion: "BOLÍVAR" });

  // Fallback to index 0 when nothing matches
  const fallbackList = [
    { codigo: "99", descripcion: "DELTA AMACURO" },
    { codigo: "98", descripcion: "APURE" },
  ];
  assert.deepEqual(pickBestCatalogItem(fallbackList, PREFERRED_ESTADO_PATTERNS), fallbackList[0]);

  // Empty array returns null
  assert.equal(pickBestCatalogItem([], PREFERRED_ESTADO_PATTERNS), null);
});

test("defaultMonedaPagoForPlan and pickPreferredFrecuencia: choose sensible defaults", () => {
  assert.equal(defaultMonedaPagoForPlan("01"), "01");
  assert.equal(defaultMonedaPagoForPlan("02"), "02");
  assert.equal(defaultMonedaPagoForPlan(""), "02");

  const freqs = [
    { cdFrPago: "T", deFrPago: "Trimestral", mtPrimaUsd: 20 },
    { cdFrPago: "A", deFrPago: "Anual", mtPrimaUsd: 70 },
  ];
  assert.equal(pickPreferredFrecuencia(freqs)?.cdFrPago, "A");
  assert.equal(pickPreferredFrecuencia([freqs[0]!])?.cdFrPago, "T");
  assert.equal(pickPreferredFrecuencia([]), null);
});
