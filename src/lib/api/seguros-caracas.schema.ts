import { z } from "zod";

// ─── Request validation for the Seguros Caracas proxy ───────────────────────
// Everything the browser can influence is validated here before it reaches the
// upstream web service. Keep these in sync with src/types/seguros-caracas.ts.

// Codes from SC are short alphanumeric tokens (e.g. "01", "0101"). Reject
// anything with punctuation, control chars, spaces, or an unreasonable length.
const code = z
  .string()
  .trim()
  .min(1)
  .max(24)
  .regex(/^-?[A-Za-z0-9]+$/, "invalid code format"); // "-1" = SIN CIUDAD

const shortText = z.string().trim().max(120);
const requiredShortText = z.string().trim().min(1).max(120);
const address = z.string().trim().max(50);
const requiredAddress = z.string().trim().min(1).max(50);
const coord = z.string().trim().max(24).regex(/^-?\d+(?:\.\d+)?$/).or(z.literal(""));

export const catalogQuery = {
  listas: z.object({}).strict(),
  ciudades: z.object({ cdEstado: code }).strict(),
  sectores: z.object({ cdEstado: code, cdCiudad: code }).strict(),
  propuestas: z.object({}).strict(), // cdProductor / cdConvenio injected server-side
  cliente: z
    .object({
      nacionalidad: z.enum(["V", "E", "J", "G"]),
      cedulaRif: z.string().trim().regex(/^[0-9]{4,12}$/, "invalid id"),
    })
    .strict(),
} as const;

export type CatalogSegment = keyof typeof catalogQuery;

const persona = z
  .object({
    nacionalidad: z.enum(["V", "E", "J", "G"]),
    cedulaRif: z.number().int().min(1).max(9_999_999_999),
    nombres: shortText,
    apellidosRazonSocial: requiredShortText,
    edoCivil: z.string().trim().max(2),
    sexo: z.enum(["M", "F", "X"]),
    feNacimiento: z
      .string()
      .trim()
      .regex(/^(\d{2}\/\d{2}\/\d{4})?$/, "expected DD/MM/YYYY")
      .max(10),
    pais: shortText,
    estado: requiredShortText,
    ciudad: requiredShortText,
    email: z.string().trim().email().max(120),
    direccion: requiredShortText,
    cdAreaTlf: z.string().trim().min(2).max(5).regex(/^[0-9]+$/),
    nuTlf: z.string().trim().min(7).max(15).regex(/^[0-9]+$/),
    profesion: shortText,
  })
  .strict()
  .superRefine((val, ctx) => {
    const isJuridica = val.nacionalidad === "J" || val.nacionalidad === "G";
    if (isJuridica) {
      if (val.sexo !== "X") {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ["sexo"],
          message: "juridica must use sexo X",
        });
      }
      return;
    }
    if (!val.nombres) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["nombres"],
        message: "nombres is required for natural persons",
      });
    }
    if (val.sexo !== "M" && val.sexo !== "F") {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["sexo"],
        message: "natural person must use sexo M or F",
      });
    }
    if (!val.edoCivil) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["edoCivil"],
        message: "edoCivil is required for natural persons",
      });
    }
    if (!val.feNacimiento) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ["feNacimiento"],
        message: "feNacimiento is required for natural persons",
      });
    }
  });

const hogar = z
  .object({
    deEstado: shortText,
    cdEstado: code,
    deCiudad: shortText,
    cdCiudad: code,
    deSector: shortText,
    cdSector: code,
    cdPostal: z.string().trim().max(10),
    deInmueble: requiredShortText,
    deCalle: requiredShortText,
    x: coord,
    y: coord,
    deDireccion1: requiredAddress,
    deDireccion2: address,
    cdIndole: code,
  })
  .strict();

export const suscribirBody = z
  .object({
    pedido: z
      .object({
        cdOpcion: z.number().int().min(1),
        // Codes confirmed by Seguros Caracas: moneda 01 Bs. / 02 USD;
        // frecuencia A anual, S semestral, C cuatrimestral, T trimestral.
        cdMoneda: z.enum(["01", "02"]),
        cdMonedaPago: z.enum(["01", "02"]).optional(),
        frPago: z.enum(["A", "S", "C", "T"]),
        hogar,
        asegurado: persona,
        tomador: persona,
        // Document upload is not yet built; keep max(0) to prevent blind SSRF
        // via arbitrary upstream-fetched URLs until allowlisted storage exists.
        documentos: z
          .array(
            z
              .object({
                cdRamo: z.number().int(),
                cdDocumento: z.number().int(),
                cdRamoDocumento: z.number().int(),
                urlDocumento: z
                  .string()
                  .trim()
                  .max(500)
                  .url()
                  .refine((u) => {
                    try {
                      return new URL(u).protocol === "https:";
                    } catch {
                      return false;
                    }
                  }, "must be an https URL"),
              })
              .strict()
          )
          .max(0, "document uploads are not yet enabled"),
        domicilio: z
          .object({
            tpCuenta: z.string().trim().max(4),
            nuCuenta: z.string().trim().max(30).regex(/^[0-9]*$/),
            feVencimiento: z.string().trim().max(10),
            cdBanco: z.number().int(),
          })
          .strict(),
      })
      .strict(),
  })
  .strict();

export type SuscribirBody = z.infer<typeof suscribirBody>;
