import { test } from "node:test";
import assert from "node:assert/strict";
import { parseMcpEnvelope, validateMcpAction } from "./mcp-validation";
import { buildSuscribirPayload } from "@/lib/validation/seguros-caracas";
import { PERSONA_EMPTY, type HogarFormState } from "@/types/seguros-caracas";

function validPedido() {
  const form: HogarFormState = {
    inmueble: {
      cdEstado: "01",
      deEstado: "DISTRITO CAPITAL",
      cdCiudad: "0101",
      deCiudad: "CARACAS",
      cdSector: "010101",
      deSector: "EL ROSAL",
      cdPostal: "1060",
      x: "10.5",
      y: "-66.9",
      cdIndole: "1",
      deInmueble: "Torre B Apto 4C",
      deCalle: "Av. Principal",
      deDireccion1: "Av. Principal",
      deDireccion2: "",
    },
    asegurado: {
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
      direccion: "Av. Principal casa 4",
      cdAreaTlf: "212",
      nuTlf: "5551234",
    },
    tomadorIgualAsegurado: true,
    tomador: { ...PERSONA_EMPTY },
  };
  const built = buildSuscribirPayload(form, { cdOpcion: 1, cdMoneda: "02", frPago: "A" });
  assert.equal(built.ok, true);
  if (!built.ok) throw new Error("unreachable");
  return built.payload.pedido;
}

test("mcp-validation: validates catalog and cliente queries strictly", () => {
  assert.equal(validateMcpAction("listas", {}).ok, true);
  assert.equal(validateMcpAction("listas", { extra: "1" }).ok, false);

  const ciudades = validateMcpAction("ciudades", { cdEstado: "01" });
  assert.equal(ciudades.ok, true);
  assert.equal(validateMcpAction("ciudades", { cdEstado: "../etc" }).ok, false);
  assert.equal(validateMcpAction("ciudades", {}).ok, false);

  assert.equal(validateMcpAction("sectores", { cdEstado: "01", cdCiudad: "0101" }).ok, true);
  assert.equal(validateMcpAction("sectores", { cdEstado: "01" }).ok, false);

  assert.equal(validateMcpAction("propuestas", {}).ok, true);
  assert.equal(validateMcpAction("propuestas", { cdProductor: "override" }).ok, false);

  const cli = validateMcpAction("consultar_cliente", { nacionalidad: "v", cedulaRif: "12345678" });
  assert.equal(cli.ok, true);
  if (cli.ok && cli.kind === "cliente") {
    assert.equal(cli.params.nacionalidad, "V");
    assert.equal(cli.params.cedulaRif, "12345678");
  }
  assert.equal(validateMcpAction("consultar_cliente", { nacionalidad: "Z", cedulaRif: "12345678" }).ok, false);
  assert.equal(validateMcpAction("consultar_cliente", { nacionalidad: "V", cedulaRif: "abc" }).ok, false);
});

test("mcp-validation: suscribir requires valid suscribirBody and rejects injected broker fields", () => {
  const pedido = validPedido();
  const ok = validateMcpAction("suscribir", { pedido });
  assert.equal(ok.ok, true);

  // Attempting to smuggle cdProductor / cdConvenio / cdUsuario or unknown keys fails strict schema.
  const injected = validateMcpAction("suscribir", {
    pedido: { ...pedido, cdProductor: "HACK" },
  });
  assert.equal(injected.ok, false);
  if (!injected.ok) assert.equal(injected.status, 400);

  // Empty pedido fails validation.
  const empty = validateMcpAction("suscribir", { pedido: {} });
  assert.equal(empty.ok, false);
  if (!empty.ok) assert.equal(empty.status, 400);
});

test("mcp-validation: 501 responses never leak infrastructure details", () => {
  const res = validateMcpAction("buscar_polizas", {});
  assert.equal(res.ok, false);
  if (!res.ok) {
    assert.equal(res.status, 501);
    const serialized = JSON.stringify(res.body);
    assert.ok(!/DigitalOcean|\$15|DATABASE_URL|DATABASE\.md|PostgreSQL/i.test(serialized));
  }

  const unknown = validateMcpAction("does_not_exist", {});
  assert.equal(unknown.ok, false);
  if (!unknown.ok) assert.equal(unknown.status, 400);
});

test("parseMcpEnvelope rejects null/array/primitive bodies and non-plain-object params", () => {
  for (const badBody of [null, [], "str", 123, true]) {
    const r = parseMcpEnvelope(badBody);
    assert.deepEqual(r, { ok: false, status: 400, body: { error: "invalid_json" } });
  }
  for (const badParams of [null, [], "str", 42, false]) {
    const r = parseMcpEnvelope({ action: "listas", params: badParams });
    assert.deepEqual(r, { ok: false, status: 400, body: { error: "invalid_parameters" } });
  }
  assert.deepEqual(parseMcpEnvelope({ action: "listas" }), {
    ok: true,
    action: "listas",
    params: {},
  });
  assert.deepEqual(parseMcpEnvelope({ action: "ciudades", params: { cdEstado: "01" } }), {
    ok: true,
    action: "ciudades",
    params: { cdEstado: "01" },
  });
});
