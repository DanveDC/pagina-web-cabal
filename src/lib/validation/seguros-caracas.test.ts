// Run with:  npm test   (Node's built-in test runner, no deps)
import { test } from "node:test";
import assert from "node:assert/strict";
import {
  onlyDigits,
  cleanCode,
  cleanText,
  isValidDateDMY,
  checkCiudadesQuery,
  checkClienteQuery,
  validatePersona,
  validateInmueble,
  buildSuscribirPayload,
  sanitizePersonaField,
  rifCheckDigit,
  isValidRif,
  isValidAreaCode,
  ageFromDMY,
} from "./seguros-caracas";
import { PERSONA_EMPTY, type HogarFormState } from "@/types/seguros-caracas";

test("onlyDigits strips non-digits and caps length", () => {
  assert.equal(onlyDigits("V-12.345.678", 12), "12345678");
  assert.equal(onlyDigits("0412-555-1234", 4), "0412");
  assert.equal(onlyDigits("abc", 12), "");
});

test("cleanCode keeps alphanumerics only", () => {
  assert.equal(cleanCode(" AB01x "), "AB01x");
  assert.equal(cleanCode("AB_01-x"), "AB01x");
  assert.equal(cleanCode("../../etc"), "etc");
  assert.equal(cleanCode("a b;c"), "abc");
});

test("cleanText collapses whitespace and trims", () => {
  assert.equal(cleanText("  hola   mundo  "), "hola mundo");
  assert.equal(cleanText("x".repeat(200), 10), "xxxxxxxxxx");
});

test("isValidDateDMY accepts real dates, rejects junk", () => {
  assert.equal(isValidDateDMY("29/02/2024"), true); // leap year
  assert.equal(isValidDateDMY("29/02/2023"), false); // not a leap year
  assert.equal(isValidDateDMY("31/04/2020"), false); // April has 30
  assert.equal(isValidDateDMY("1/1/2020"), false); // needs DD/MM/YYYY
  assert.equal(isValidDateDMY("12/13/2020"), false); // month 13
  assert.equal(isValidDateDMY("15/06/1850"), false); // too old
});

test("checkCiudadesQuery sanitises then validates", () => {
  const ok = checkCiudadesQuery(" 01 ");
  assert.equal(ok.ok, true);
  assert.deepEqual(ok.ok && ok.params, { cdEstado: "01" });

  assert.equal(checkCiudadesQuery("").ok, false);
  assert.equal(checkCiudadesQuery("a".repeat(50)).ok, true); // clamped to 24 -> still valid code
  assert.equal(checkCiudadesQuery("no spaces here").ok, true); // spaces stripped -> "nospaceshere"
});

test("checkClienteQuery enforces nacionalidad enum + numeric id", () => {
  assert.equal(checkClienteQuery("v", "12.345.678").ok, true);
  assert.equal(checkClienteQuery("Z", "12345678").ok, false);
  assert.equal(checkClienteQuery("V", "abc").ok, false);
  assert.equal(checkClienteQuery("V", "123").ok, false); // < 4 digits
});

test("sanitizePersonaField strips per field", () => {
  assert.equal(sanitizePersonaField("cedulaRif", "V-12.345.678"), "12345678");
  assert.equal(sanitizePersonaField("nuTlf", "555 12 34"), "5551234");
  assert.equal(sanitizePersonaField("email", "  a@b.com  "), "a@b.com");
  assert.equal(sanitizePersonaField("feNacimiento", "01/01/1990abc"), "01/01/1990");
});

test("validatePersona flags a natural person's missing fields", () => {
  const e = validatePersona({ ...PERSONA_EMPTY }); // nacionalidad "" -> treated as natural
  assert.ok(e.nacionalidad, "nacionalidad required");
  assert.ok(e.cedulaRif, "cedula required");
  assert.ok(e.nombres, "nombres required for a natural person");
  assert.ok(e.apellidosRazonSocial, "apellidos required");
  assert.ok(e.email, "email required");
  assert.ok(e.sexo && e.edoCivil && e.feNacimiento && e.direccion && e.cdAreaTlf && e.nuTlf);
});

test("validatePersona passes a complete natural person", () => {
  const e = validatePersona({
    ...PERSONA_EMPTY,
    nacionalidad: "V",
    cedulaRif: "12345678",
    nombres: "Ana",
    apellidosRazonSocial: "Pérez",
    sexo: "F",
    edoCivil: "S",
    feNacimiento: "10/05/1990",
    email: "ana@example.com",
    estado: "MIRANDA",
    ciudad: "CARACAS",
    direccion: "Av. Principal, casa 4",
    cdAreaTlf: "212",
    nuTlf: "5551234",
  });
  assert.deepEqual(e, {});
});

test("validatePersona is lenient for persona jurídica (J)", () => {
  const e = validatePersona({
    ...PERSONA_EMPTY,
    nacionalidad: "J",
    cedulaRif: "405144750",
    apellidosRazonSocial: "ACME C.A.",
    email: "info@acme.com",
    estado: "DISTRITO CAPITAL",
    ciudad: "CARACAS",
    direccion: "Zona Industrial",
    cdAreaTlf: "212",
    nuTlf: "5551234",
  });
  assert.equal(e.sexo, undefined);
  assert.equal(e.feNacimiento, undefined);
  assert.equal(e.edoCivil, undefined);
  assert.deepEqual(e, {});
});

test("validateInmueble requires the key selects and address", () => {
  const e = validateInmueble({
    cdEstado: "", deEstado: "", cdCiudad: "", deCiudad: "",
    cdSector: "", deSector: "", cdPostal: "", x: "", y: "",
    cdIndole: "", deInmueble: "", deCalle: "", deDireccion1: "", deDireccion2: "",
  });
  assert.ok(e.cdEstado && e.cdCiudad && e.cdSector && e.cdIndole && e.deInmueble && e.deCalle);
});

const validForm = (): HogarFormState => ({
  inmueble: {
    cdEstado: "01", deEstado: "DISTRITO CAPITAL",
    cdCiudad: "0101", deCiudad: "CARACAS",
    cdSector: "010101", deSector: "EL ROSAL",
    cdPostal: "1060", x: "10.5", y: "-66.9",
    cdIndole: "1", deInmueble: "Torre B Apto 4C", deCalle: "Av. Principal",
    deDireccion1: "Av. Principal con calle 2", deDireccion2: "",
  },
  asegurado: {
    ...PERSONA_EMPTY, nacionalidad: "V", cedulaRif: "12345678",
    nombres: "Ana", apellidosRazonSocial: "Pérez", sexo: "F", edoCivil: "S",
    feNacimiento: "10/05/1990", email: "ana@example.com",
    estado: "MIRANDA", ciudad: "CARACAS",
    direccion: "Av. Principal casa 4", cdAreaTlf: "212", nuTlf: "5551234",
  },
  tomadorIgualAsegurado: true,
  tomador: { ...PERSONA_EMPTY },
});

test("buildSuscribirPayload returns a schema-valid payload for a good form", () => {
  const r = buildSuscribirPayload(validForm(), { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.payload.pedido.asegurado.cedulaRif, 12345678); // coerced to number
    assert.equal(typeof r.payload.pedido.hogar.cdEstado, "string");
    // broker ids must NOT be present (server injects them)
    assert.equal("cdProductor" in r.payload.pedido, false);
  }
});

test("buildSuscribirPayload rejects an incomplete form with field errors", () => {
  const bad = validForm();
  bad.asegurado.cedulaRif = "12"; // too short
  bad.inmueble.cdSector = "";
  const r = buildSuscribirPayload(bad, { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(r.ok, false);
  if (!r.ok) {
    assert.ok(r.errors.asegurado.cedulaRif);
    assert.ok(r.errors.inmueble.cdSector);
  }
});

test("buildSuscribirPayload sanitises dirty input before building", () => {
  const dirty = validForm();
  dirty.asegurado.cedulaRif = "V-12.345.678";
  dirty.asegurado.nombres = "  Ana   María  ";
  dirty.inmueble.deDireccion1 = "x".repeat(80);
  const r = buildSuscribirPayload(dirty, { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(r.ok, true);
  if (r.ok) {
    assert.equal(r.payload.pedido.asegurado.cedulaRif, 12345678);
    assert.equal(r.payload.pedido.asegurado.nombres, "Ana María");
    assert.equal(r.payload.pedido.hogar.deDireccion1.length, 50);
  }
});

test("rifCheckDigit matches known RIFs (SENIAT modulo 11)", () => {
  assert.equal(rifCheckDigit("J", "40514475"), 0); // Cabal Corretaje J-40514475-0
  assert.equal(rifCheckDigit("J", "31234567"), 5);
  assert.ok(isValidRif("J", "405144750"));
  assert.ok(!isValidRif("J", "405144751"));
  assert.ok(!isValidRif("J", "40514475")); // missing check digit
});

test("validatePersona rejects a RIF with a wrong check digit", () => {
  const e = validatePersona({
    ...PERSONA_EMPTY, nacionalidad: "J", cedulaRif: "405144751",
    apellidosRazonSocial: "ACME C.A.", email: "info@acme.com",
    estado: "MIRANDA", ciudad: "CARACAS", direccion: "Zona Industrial",
    cdAreaTlf: "212", nuTlf: "5551234",
  });
  assert.match(e.cedulaRif ?? "", /verificador/);
});

test("validatePersona enforces adult age, VE area codes, 7-digit numbers and residence", () => {
  const base = {
    ...PERSONA_EMPTY, nacionalidad: "V", cedulaRif: "12345678",
    nombres: "Ana", apellidosRazonSocial: "Pérez", sexo: "F", edoCivil: "S",
    email: "ana@example.com", direccion: "Av. Principal",
  };
  const minor = new Date(); minor.setFullYear(minor.getFullYear() - 10);
  const dmy = (d: Date) => `${String(d.getDate()).padStart(2, "0")}/${String(d.getMonth() + 1).padStart(2, "0")}/${d.getFullYear()}`;
  const e = validatePersona({ ...base, feNacimiento: dmy(minor), cdAreaTlf: "999", nuTlf: "12345" });
  assert.match(e.feNacimiento ?? "", /mayor de edad/);
  assert.ok(e.cdAreaTlf);
  assert.ok(e.nuTlf);
  assert.ok(e.estado && e.ciudad);
});

test("isValidAreaCode and ageFromDMY", () => {
  for (const ok of ["212", "0212", "414", "0414", "0424", "0261"]) assert.ok(isValidAreaCode(ok), ok);
  for (const bad of ["", "12", "0999", "0415", "5551"]) assert.ok(!isValidAreaCode(bad), bad);
  assert.equal(ageFromDMY("15/06/2000", new Date(2026, 5, 14)), 25);
  assert.equal(ageFromDMY("15/06/2000", new Date(2026, 5, 15)), 26);
});

test("suscribir only accepts the moneda/frecuencia codes defined by SC", () => {
  for (const [cdMoneda, frPago] of [["03", "A"], ["02", "M"], ["USD", "A"]] as const) {
    const r = buildSuscribirPayload(validForm(), { cdOpcion: 1, cdMoneda, frPago });
    assert.equal(r.ok, false, `${cdMoneda}/${frPago}`);
  }
  for (const frPago of ["A", "S", "C", "T"]) {
    assert.ok(buildSuscribirPayload(validForm(), { cdOpcion: 1, cdMoneda: "01", frPago }).ok, frPago);
  }
});

test("SIN CIUDAD code -1 survives sanitising and the wire schema", async () => {
  const { cleanCode } = await import("./seguros-caracas");
  assert.equal(cleanCode("-1"), "-1");
  assert.equal(cleanCode(" 13351 "), "13351");
  assert.equal(cleanCode("1-2"), "12");
  const f = validForm();
  f.inmueble.cdCiudad = "-1"; f.inmueble.deCiudad = "SIN CIUDAD";
  const r = buildSuscribirPayload(f, { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.payload.pedido.hogar.cdCiudad, "-1");
    assert.ok(!r.payload.pedido.hogar.deDireccion1.includes("SIN CIUDAD"));
  }
});

test("direccion is composed and split at 50 like the spec example", async () => {
  const { composeDireccion } = await import("./seguros-caracas");
  const d = composeDireccion({ deCalle: "CALLE", deInmueble: "INMUEBLE", deSector: "MONTAHUELA", deCiudad: "CARACAS", deEstado: "DISTRITO CAPITAL" });
  assert.equal(d.deDireccion1, "CALLE, INMUEBLE, MONTAHUELA, CARACAS, DISTRITO CAP");
  assert.equal(d.deDireccion2, "ITAL");
});

test("payload: cdMonedaPago = cdMoneda and area code without leading 0", () => {
  const r = buildSuscribirPayload(validForm(), { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.ok(r.ok);
  if (r.ok) {
    assert.equal(r.payload.pedido.cdMonedaPago, "02");
    assert.match(r.payload.pedido.asegurado.cdAreaTlf, /^[1-9]\d{2}$/);
  }
});

test("suscribirBody schema rejects invalid enums, zero cedula, empty mandatory fields, and non-empty documentos (L-1)", async () => {
  const { suscribirBody } = await import("@/lib/api/seguros-caracas.schema");

  // Valid natural person passes.
  const naturalRes = buildSuscribirPayload(validForm(), { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(naturalRes.ok, true);
  if (!naturalRes.ok) return;
  const basePayload = naturalRes.payload;
  assert.equal(suscribirBody.safeParse(basePayload).success, true);

  // Valid persona jurídica (J) with sexo "X" and empty nombres/edoCivil/feNacimiento passes.
  const juridicaForm = validForm();
  juridicaForm.asegurado = {
    ...PERSONA_EMPTY,
    nacionalidad: "J",
    cedulaRif: "405144750",
    apellidosRazonSocial: "ACME C.A.",
    email: "info@acme.com",
    estado: "DISTRITO CAPITAL",
    ciudad: "CARACAS",
    direccion: "Zona Industrial",
    cdAreaTlf: "212",
    nuTlf: "5551234",
  };
  const jurRes = buildSuscribirPayload(juridicaForm, { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(jurRes.ok, true);
  if (jurRes.ok) {
    assert.equal(jurRes.payload.pedido.asegurado.sexo, "X");
    assert.equal(suscribirBody.safeParse(jurRes.payload).success, true);
  }

  // Invalid nacionalidad / sexo must NOT be silently coerced to "".
  assert.equal(
    suscribirBody.safeParse({
      pedido: { ...basePayload.pedido, asegurado: { ...basePayload.pedido.asegurado, nacionalidad: "Z" } },
    }).success,
    false
  );
  assert.equal(
    suscribirBody.safeParse({
      pedido: { ...basePayload.pedido, asegurado: { ...basePayload.pedido.asegurado, sexo: "INVALID" } },
    }).success,
    false
  );
  assert.equal(
    suscribirBody.safeParse({
      pedido: { ...basePayload.pedido, asegurado: { ...basePayload.pedido.asegurado, sexo: "" } },
    }).success,
    false
  );

  // cedulaRif must be >= 1 and within upper bound.
  assert.equal(
    suscribirBody.safeParse({
      pedido: { ...basePayload.pedido, asegurado: { ...basePayload.pedido.asegurado, cedulaRif: 0 } },
    }).success,
    false
  );
  assert.equal(
    suscribirBody.safeParse({
      pedido: {
        ...basePayload.pedido,
        asegurado: { ...basePayload.pedido.asegurado, cedulaRif: 10_000_000_000 },
      },
    }).success,
    false
  );

  // coord rejects bare "-", ".", "-." while allowing "" and valid signed decimals.
  for (const badCoord of ["-", ".", "-.", "1.2.3", "abc"]) {
    assert.equal(
      suscribirBody.safeParse({
        pedido: { ...basePayload.pedido, hogar: { ...basePayload.pedido.hogar, x: badCoord } },
      }).success,
      false,
      `coord ${badCoord} should fail`
    );
  }
  for (const goodCoord of ["", "0", "-66.8792", "10.4806"]) {
    assert.equal(
      suscribirBody.safeParse({
        pedido: { ...basePayload.pedido, hogar: { ...basePayload.pedido.hogar, x: goodCoord } },
      }).success,
      true,
      `coord ${goodCoord} should pass`
    );
  }

  // Mandatory persona & hogar fields cannot be empty.
  for (const field of ["apellidosRazonSocial", "email", "estado", "ciudad", "direccion", "cdAreaTlf", "nuTlf"] as const) {
    assert.equal(
      suscribirBody.safeParse({
        pedido: { ...basePayload.pedido, asegurado: { ...basePayload.pedido.asegurado, [field]: "" } },
      }).success,
      false,
      `empty asegurado.${field} should fail`
    );
  }
  for (const field of ["deInmueble", "deCalle", "deDireccion1"] as const) {
    assert.equal(
      suscribirBody.safeParse({
        pedido: { ...basePayload.pedido, hogar: { ...basePayload.pedido.hogar, [field]: "" } },
      }).success,
      false,
      `empty hogar.${field} should fail`
    );
  }

  // documentos must be empty (max(0)) to prevent blind SSRF until upload is implemented.
  assert.equal(
    suscribirBody.safeParse({
      pedido: {
        ...basePayload.pedido,
        documentos: [
          {
            cdRamo: 87,
            cdDocumento: 1,
            cdRamoDocumento: 1,
            urlDocumento: "https://example.com/doc.pdf",
          },
        ],
      },
    }).success,
    false
  );
});
