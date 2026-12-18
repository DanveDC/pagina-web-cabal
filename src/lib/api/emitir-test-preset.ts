// Pure, client-safe helpers for the test-only autofill preset on /emitir.
// Strictly gated by `isTestAutofillAllowed(SC_AMBIENTE)` so it is NEVER
// rendered or executable when `SC_AMBIENTE === "produccion"`.

import type {
  CdMonedaPago,
  FrecuenciaPago,
  HogarFormState,
  PersonaFormState,
} from "@/types/seguros-caracas";

export const TEST_CEDULA_FILENAME = "cedula-prueba.png";
export const TEST_CEDULA_MIME = "image/png";

/**
 * Genuine 1x1 opaque RGB PNG (#3A1335) with valid signature, IHDR, zlib IDAT,
 * and IEND chunks + CRC32 checksums. Passes both client and server magic-byte
 * validation and renders cleanly in browser `<img>` previews.
 */
export const TEST_CEDULA_PNG_BYTES: readonly number[] = [
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, // PNG signature
  0x00, 0x00, 0x00, 0x0d, 0x49, 0x48, 0x44, 0x52, // IHDR length + type
  0x00, 0x00, 0x00, 0x01, 0x00, 0x00, 0x00, 0x01, // 1x1
  0x08, 0x02, 0x00, 0x00, 0x00, 0x90, 0x77, 0x53, 0xde, // 8-bit RGB + CRC
  0x00, 0x00, 0x00, 0x0c, 0x49, 0x44, 0x41, 0x54, // IDAT length + type
  0x78, 0x9c, 0x63, 0xb0, 0x12, 0x36, 0x05, 0x00, // zlib compressed scanline
  0x01, 0x0d, 0x00, 0x83, 0xa8, 0x76, 0x1c, 0x59, // adler32 + CRC
  0x00, 0x00, 0x00, 0x00, 0x49, 0x45, 0x4e, 0x44, // IEND length + type
  0xae, 0x42, 0x60, 0x82, // IEND CRC
];

/**
 * Fail-closed allowlist: returns true ONLY when the active Seguros Caracas
 * environment is explicitly `"pruebas"`. Strictly false in `"produccion"` and
 * for any empty or unrecognized value regardless of any other flag.
 */
export function isTestAutofillAllowed(ambiente: string): boolean {
  return typeof ambiente === "string" && ambiente.trim().toLowerCase() === "pruebas";
}

/**
 * Builds a fresh, valid 1x1 PNG `File` suitable for test emissions on
 * non-production environments.
 */
export function createTestCedulaFile(): File {
  const bytes = new Uint8Array(TEST_CEDULA_PNG_BYTES);
  return new File([bytes], TEST_CEDULA_FILENAME, { type: TEST_CEDULA_MIME });
}

/** Realistic Venezuelan test insured person passing validatePersona + suscribirBody. */
export const TEST_ASEGURADO_PRESET: PersonaFormState = {
  nacionalidad: "V",
  cedulaRif: "18456789",
  nombres: "CARLOS EDUARDO",
  apellidosRazonSocial: "PEREZ GOMEZ",
  edoCivil: "S",
  sexo: "M",
  feNacimiento: "15/05/1988",
  pais: "VENEZUELA",
  estado: "DISTRITO CAPITAL",
  ciudad: "CARACAS",
  email: "pruebas.hogar@cabalcorretaje.com",
  direccion: "AV. PRINCIPAL, EDIF. LOS PINOS, PISO 4, APTO 4-B",
  cdAreaTlf: "0212",
  nuTlf: "5551234",
  profesion: "INGENIERO",
};

/**
 * Realistic Venezuelan test property base passing validateInmueble + suscribirBody.
 * When used by the /emitir autofill button, the catalog codes/descriptions
 * (estado, ciudad, sector, indole, postal, x, y) are overridden with real
 * values loaded from Seguros Caracas.
 */
export const TEST_INMUEBLE_BASE: HogarFormState["inmueble"] = {
  cdEstado: "1",
  deEstado: "DISTRITO CAPITAL",
  cdCiudad: "1",
  deCiudad: "CARACAS",
  cdSector: "13351",
  deSector: "MONTAHUELA",
  cdPostal: "1040",
  x: "-66.927359",
  y: "10.451672",
  cdIndole: "1",
  deInmueble: "EDIF. LOS PINOS, PISO 4, APTO 4-B",
  deCalle: "AV. PRINCIPAL",
  deDireccion1: "",
  deDireccion2: "",
};

export const PREFERRED_ESTADO_PATTERNS: readonly (string | RegExp)[] = [
  "DISTRITO CAPITAL",
  "MIRANDA",
  "CARABOBO",
  "ZULIA",
];

export const PREFERRED_INDOLE_PATTERNS: readonly (string | RegExp)[] = [
  "APARTAMENTO",
  "CASA",
  "QUINTA",
  "RESIDENCIAL",
];

export const PREFERRED_CIUDAD_PATTERNS: readonly (string | RegExp)[] = [
  "CARACAS",
  "CHACAO",
  "BARUTA",
  "SUCRE",
  "VALENCIA",
  "MARACAIBO",
];

function normalizeForMatch(value: string): string {
  return value
    .normalize("NFD")
    .replace(/[\u0300-\u036f]/g, "")
    .trim()
    .toUpperCase();
}

/**
 * Picks the first catalog item whose `descripcion` matches any preferred
 * pattern (evaluated in priority order, case- and accent-insensitive for string
 * patterns). Falls back cleanly to `items[0]` (or `null` if empty).
 */
export function pickBestCatalogItem<T extends { descripcion: string }>(
  items: readonly T[],
  preferredPatterns: readonly (string | RegExp)[]
): T | null {
  if (items.length === 0) return null;

  for (const pattern of preferredPatterns) {
    if (typeof pattern === "string") {
      const needle = normalizeForMatch(pattern);
      if (!needle) continue;
      const match = items.find((item) => normalizeForMatch(item.descripcion).includes(needle));
      if (match) return match;
    } else {
      const match = items.find(
        (item) => pattern.test(item.descripcion) || pattern.test(normalizeForMatch(item.descripcion))
      );
      if (match) return match;
    }
  }

  return items[0] ?? null;
}

/** Default payment gateway currency derived from a plan's `cdMoneda`. */
export function defaultMonedaPagoForPlan(cdMoneda: string): CdMonedaPago {
  return cdMoneda.trim() === "01" ? "01" : "02";
}

/** Picks annual frequency ("A") when present, otherwise the first available frequency. */
export function pickPreferredFrecuencia(
  frecuencias: readonly FrecuenciaPago[]
): FrecuenciaPago | null {
  if (frecuencias.length === 0) return null;
  return (
    frecuencias.find((f) => f.cdFrPago.trim().toUpperCase() === "A") ??
    frecuencias[0] ??
    null
  );
}
