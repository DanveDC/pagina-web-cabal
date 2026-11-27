import { test } from "node:test";
import assert from "node:assert/strict";
import {
  buildIntakeMetadata,
  executeIntakeSync,
  isValidIntakeUrl,
  type IntakeSyncConfig,
  type IntakeSyncPayload,
} from "./intake-sync-core";
import { buildSuscribirPayload } from "@/lib/validation/seguros-caracas";
import { PERSONA_EMPTY, type HogarFormState } from "@/types/seguros-caracas";

function samplePayload(): IntakeSyncPayload {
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

  return {
    poliza: { cdRamo: 87, cdSucursal: 1, nuPoliza: 987654, nuRecibo: 3210 },
    pedido: built.payload.pedido as IntakeSyncPayload["pedido"],
    emitidoEn: "2026-11-27T14:00:00.000Z",
    documento: {
      extension: "jpeg",
      canonicalExt: "jpg",
      mimeType: "image/jpeg",
      sizeBytes: 8,
      sha256: "a".repeat(64),
      nombreOriginal: "foto-ana-12345678.jpeg",
      buffer: new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, 0x4a, 0x46]),
    },
  };
}

const BASE_CFG: IntakeSyncConfig = {
  enabled: true,
  allowPruebas: false,
  url: "https://internal.cabalasesores.com/api/intake/hogar",
  token: "super-secret-intake-token-32-chars-min",
  cfAccessClientId: "cf-client-id-secret",
  cfAccessClientSecret: "cf-client-secret-value",
  timeoutMs: 4_000,
  isProd: true,
  ambiente: "produccion",
};

test("intake-sync: disabled by default and skipped in pruebas unless allowPruebas=true", async () => {
  let called = false;
  const fetchImpl = (async () => {
    called = true;
    return new Response("{}");
  }) as unknown as typeof fetch;

  assert.deepEqual(
    await executeIntakeSync({ ...BASE_CFG, enabled: false }, samplePayload(), { fetchImpl }),
    { estado: "deshabilitado" }
  );
  assert.deepEqual(
    await executeIntakeSync({ ...BASE_CFG, enabled: true, ambiente: "pruebas", allowPruebas: false }, samplePayload(), { fetchImpl }),
    { estado: "deshabilitado" }
  );
  assert.equal(called, false);

  // Explicit opt-in in pruebas allows sync.
  const optedIn = await executeIntakeSync(
    { ...BASE_CFG, enabled: true, ambiente: "pruebas", allowPruebas: true },
    samplePayload(),
    {
      fetchImpl: (async () => new Response(JSON.stringify({ id: "rev-001" }), { status: 201 })) as unknown as typeof fetch,
    }
  );
  assert.deepEqual(optedIn, { estado: "enviado", id: "rev-001" });
});

test("isValidIntakeUrl enforces HTTPS, forbids credentials, and blocks loopback/link-local hosts in production", () => {
  assert.equal(isValidIntakeUrl("https://internal.cabalasesores.com/intake", true), true);
  assert.equal(isValidIntakeUrl("http://internal.cabalasesores.com/intake", true), false);
  assert.equal(isValidIntakeUrl("http://localhost:4000/intake", false), true);
  assert.equal(isValidIntakeUrl("https://user:pass@internal.cabalasesores.com/intake", true), false);
  assert.equal(isValidIntakeUrl("ftp://internal.cabalasesores.com/intake", false), false);
  assert.equal(isValidIntakeUrl("", true), false);

  // Loopback & link-local hosts rejected in production (SSRF defense-in-depth).
  for (const blocked of [
    "https://localhost/intake",
    "https://sub.localhost/intake",
    "https://127.0.0.1/intake",
    "https://0.0.0.0/intake",
    "https://[::1]/intake",
    "https://169.254.169.254/latest/meta-data",
  ]) {
    assert.equal(isValidIntakeUrl(blocked, true), false, blocked);
  }
});

test("intake-sync: sends valid multipart, headers, safe metadata (no broker secrets), and parses revisionId", async () => {
  const captured: {
    headers: Record<string, string>;
    redirect?: RequestRedirect;
    form?: FormData;
  } = { headers: {} };

  const fetchImpl = (async (_url: string | URL | Request, init?: RequestInit) => {
    captured.headers = (init?.headers ?? {}) as Record<string, string>;
    captured.redirect = init?.redirect;
    if (init?.body instanceof FormData) captured.form = init.body;
    return new Response(JSON.stringify({ revisionId: "REV-2026-42" }), {
      status: 200,
      headers: { "Content-Type": "application/json" },
    });
  }) as unknown as typeof fetch;

  const res = await executeIntakeSync(BASE_CFG, samplePayload(), { fetchImpl, retryDelayMs: 0 });
  assert.deepEqual(res, { estado: "enviado", id: "REV-2026-42" });

  assert.equal(captured.redirect, "error");
  assert.equal(captured.headers["X-Intake-Token"], BASE_CFG.token);
  assert.equal(captured.headers["Idempotency-Key"], "sc-87-1-987654-3210");
  assert.equal(captured.headers["CF-Access-Client-Id"], BASE_CFG.cfAccessClientId);
  assert.equal(captured.headers["CF-Access-Client-Secret"], BASE_CFG.cfAccessClientSecret);

  assert.ok(captured.form instanceof FormData);
  const metaRaw = captured.form.get("metadata");
  assert.equal(typeof metaRaw, "string");
  const meta = JSON.parse(metaRaw as string) as Record<string, unknown>;
  assert.equal(meta.schemaVersion, 1);
  assert.equal(meta.origen, "cabal-web");
  assert.equal(meta.ambiente, "produccion");

  const pedidoObj = meta.pedido as Record<string, unknown>;
  assert.equal("cdProductor" in pedidoObj, false);
  assert.equal("cdConvenio" in pedidoObj, false);
  assert.equal("cdUsuario" in pedidoObj, false);
  assert.equal("domicilio" in pedidoObj, false);
  assert.equal("documentos" in pedidoObj, false);

  const archivo = captured.form.get("archivo");
  assert.ok(archivo instanceof File);
  assert.equal((archivo as File).name, "cedula.jpg");
  assert.equal((archivo as File).type, "image/jpeg");
});

test("intake-sync: omits CF-Access headers when unset, retries once on 5xx/network, never retries 4xx, redacts logs", async () => {
  // 1. Retries once on 503 and succeeds on 2nd attempt.
  let attempts5xx = 0;
  let seenHeadersNoCf: Record<string, string> = {};
  const retryOk = await executeIntakeSync(
    { ...BASE_CFG, cfAccessClientId: "", cfAccessClientSecret: "" },
    samplePayload(),
    {
      retryDelayMs: 0,
      fetchImpl: (async (_u: string | URL | Request, init?: RequestInit) => {
        attempts5xx += 1;
        seenHeadersNoCf = (init?.headers ?? {}) as Record<string, string>;
        if (attempts5xx === 1) return new Response("busy", { status: 503 });
        return new Response(null, { status: 204 });
      }) as unknown as typeof fetch,
    }
  );
  assert.equal(attempts5xx, 2);
  assert.deepEqual(retryOk, { estado: "enviado" });
  assert.equal("CF-Access-Client-Id" in seenHeadersNoCf, false);

  // 2. Does NOT retry on 4xx (e.g. 401).
  let attempts4xx = 0;
  const logs4xx: string[] = [];
  const res4xx = await executeIntakeSync(BASE_CFG, samplePayload(), {
    retryDelayMs: 0,
    logError: (m) => logs4xx.push(m),
    fetchImpl: (async () => {
      attempts4xx += 1;
      return new Response("unauthorized", { status: 401 });
    }) as unknown as typeof fetch,
  });
  assert.equal(attempts4xx, 1);
  assert.deepEqual(res4xx, { estado: "pendiente_reintento" });
  assert.deepEqual(logs4xx, ["[intake-sync] status=401 poliza=987654"]);

  // 3. Network failure retries once, never throws, and logs zero PII/tokens/filenames.
  let attemptsNet = 0;
  const logsNet: string[] = [];
  const resNet = await executeIntakeSync(BASE_CFG, samplePayload(), {
    retryDelayMs: 0,
    logError: (m) => logsNet.push(m),
    fetchImpl: (async () => {
      attemptsNet += 1;
      throw new TypeError(`connect failed token=${BASE_CFG.token} ana@example.com 12345678`);
    }) as unknown as typeof fetch,
  });
  assert.equal(attemptsNet, 2);
  assert.deepEqual(resNet, { estado: "pendiente_reintento" });
  assert.deepEqual(logsNet, ["[intake-sync] status=TypeError poliza=987654"]);
  assert.ok(!logsNet[0]!.includes(BASE_CFG.token));
  assert.ok(!logsNet[0]!.includes("ana@example.com"));
  assert.ok(!logsNet[0]!.includes("12345678"));
  assert.ok(!logsNet[0]!.includes("foto-ana"));

  // 4. Non-HTTPS URL in prod fails gracefully to pendiente_reintento without throwing.
  const logsMis: string[] = [];
  const resMis = await executeIntakeSync(
    { ...BASE_CFG, url: "http://internal.cabalasesores.com/intake" },
    samplePayload(),
    { logError: (m) => logsMis.push(m) }
  );
  assert.deepEqual(resMis, { estado: "pendiente_reintento" });
  assert.deepEqual(logsMis, ["[intake-sync] status=misconfigured poliza=987654"]);
});

test("buildIntakeMetadata preserves expected schemaVersion 1 contract", () => {
  const p = samplePayload();
  const meta = buildIntakeMetadata({
    ambiente: "produccion",
    emitidoEn: p.emitidoEn,
    poliza: p.poliza,
    pedido: p.pedido,
    documento: p.documento,
  });
  assert.equal(meta.schemaVersion, 1);
  assert.equal(meta.documento.base, "nacional");
  assert.equal(meta.documento.categoria, "cedula");
  assert.equal(meta.documento.sha256, "a".repeat(64));
});

test("intake-sync: cancels non-2xx response streams and bounds 2xx body reading to 8 KB", async () => {
  // 1. Non-2xx response body is cancelled.
  let non2xxCancelled = false;
  const errStream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        controller.enqueue(new TextEncoder().encode("error detail"));
      },
      cancel() {
        non2xxCancelled = true;
      },
    },
    { highWaterMark: 0 }
  );
  const rErr = await executeIntakeSync(BASE_CFG, samplePayload(), {
    retryDelayMs: 0,
    logError: () => {},
    fetchImpl: (async () => new Response(errStream, { status: 400 })) as unknown as typeof fetch,
  });
  assert.deepEqual(rErr, { estado: "pendiente_reintento" });
  assert.equal(non2xxCancelled, true);

  // 2. Huge 2xx response stream is capped at 8 KB and cancelled early.
  let chunksPulled = 0;
  let okCancelled = false;
  const hugeOkStream = new ReadableStream<Uint8Array>(
    {
      pull(controller) {
        chunksPulled += 1;
        controller.enqueue(new TextEncoder().encode("x".repeat(4_096)));
        if (chunksPulled >= 50) controller.close();
      },
      cancel() {
        okCancelled = true;
      },
    },
    { highWaterMark: 0 }
  );
  const rOk = await executeIntakeSync(BASE_CFG, samplePayload(), {
    retryDelayMs: 0,
    fetchImpl: (async () => new Response(hugeOkStream, { status: 200 })) as unknown as typeof fetch,
  });
  assert.deepEqual(rOk, { estado: "enviado" });
  assert.equal(okCancelled, true);
  assert.ok(chunksPulled <= 3, `expected early cap at 8KB, pulled ${chunksPulled} chunks`);
});
