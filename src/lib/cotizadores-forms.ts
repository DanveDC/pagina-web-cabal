export type CotizadorFormId = "auto" | "personas" | "viajes";

export type CotizadorFieldType =
  | "email"
  | "text"
  | "textarea"
  | "checkbox"
  | "radio";

export interface CotizadorField {
  name: string;
  label: string;
  type: CotizadorFieldType;
  required: boolean;
  description?: string;
  placeholder?: string;
  options?: readonly string[];
}

export interface CotizadorFormSchema {
  id: CotizadorFormId;
  tabLabel: string;
  title: string;
  description: string;
  emailNotice: string;
  fields: readonly CotizadorField[];
}

export const COTIZADORES_FORMS: readonly CotizadorFormSchema[] = [
  {
    id: "auto",
    tabLabel: "Auto",
    title: "Cotización de Auto",
    description:
      "Indique los datos requeridos para ofrecer cotizaciones de auto en las compañías aliadas",
    emailNotice:
      "Se enviará una copia de tus respuestas por correo electrónico a la dirección que has proporcionado.",
    fields: [
      {
        name: "correo",
        label: "Correo",
        type: "email",
        required: true,
        placeholder: "Tu dirección de correo electrónico",
      },
      {
        name: "nombres_apellidos",
        label: "Nombres y Apellidos",
        type: "text",
        required: true,
      },
      {
        name: "empresas",
        label: "Empresas a Cotizar",
        type: "checkbox",
        required: true,
        options: ["Océanica", "Estar Seguros", "Mercantil", "Caracas"],
      },
      {
        name: "marca",
        label: "Marca del vehículo",
        type: "text",
        required: true,
      },
      {
        name: "modelo",
        label: "Modelo del vehículo",
        type: "text",
        required: true,
      },
      {
        name: "version",
        label: "Versión del vehículo",
        type: "text",
        required: true,
      },
      {
        name: "anio",
        label: "Año del vehículo",
        type: "text",
        required: true,
      },
      {
        name: "blindaje",
        label: "¿Posee blindaje?",
        type: "radio",
        required: true,
        options: ["Sí", "No"],
      },
      {
        name: "coberturas",
        label: "Coberturas solicitadas",
        type: "checkbox",
        required: false,
        options: ["Perdida Total", "Cobertura Amplia", "RCV + Grúa"],
      },
      {
        name: "correo_cliente",
        label: "Correo electrónico del Cliente",
        type: "email",
        required: true,
      },
      {
        name: "telefono_cliente",
        label: "Número de teléfono del cliente",
        type: "text",
        required: true,
      },
      {
        name: "agente_referidor",
        label: "Agente/Referidor",
        type: "text",
        required: true,
      },
      {
        name: "comentarios",
        label: "Comentarios",
        type: "textarea",
        required: false,
      },
    ],
  },
  {
    id: "personas",
    tabLabel: "Salud / Personas",
    title: "Cotización de PERSONAS",
    description:
      "Indique los datos requeridos para ofrecer cotizaciones de PERSONAS en Salud (HCM), Emergencias, AP, Vida y Funerario",
    emailNotice:
      "Se enviará una copia de tus respuestas por correo electrónico a la dirección que has proporcionado.",
    fields: [
      {
        name: "correo",
        label: "Correo",
        type: "email",
        required: true,
        placeholder: "Tu dirección de correo electrónico",
      },
      {
        name: "nombre_titular",
        label: "Nombre Completo del Titular",
        type: "text",
        required: true,
      },
      {
        name: "fecha_nacimiento_titular",
        label: "Fecha de Nacimiento del titular",
        type: "text",
        required: true,
      },
      {
        name: "numero_beneficiarios",
        label: "Número de Beneficiarios",
        type: "text",
        required: true,
      },
      {
        name: "nombre_beneficiario_1",
        label: "Nombre del Beneficiario N° 1",
        description: "En caso de incluir en la póliza a cónyuge o hijos",
        type: "text",
        required: false,
      },
      {
        name: "fecha_nacimiento_beneficiario_1",
        label: "Fecha de nacimiento de beneficiario N° 1",
        type: "text",
        required: false,
      },
      {
        name: "nombre_beneficiario_2",
        label: "Nombre de Beneficiario N°2",
        description: "En caso de tener más de un beneficiario",
        type: "text",
        required: false,
      },
      {
        name: "fecha_nacimiento_beneficiario_2",
        label: "Fecha de nacimiento de beneficiario N° 2",
        type: "text",
        required: false,
      },
      {
        name: "nombre_beneficiario_3",
        label: "Nombre de Beneficiario N°3",
        description: "En caso de tener más de un beneficiario",
        type: "text",
        required: false,
      },
      {
        name: "fecha_nacimiento_beneficiario_3",
        label: "Fecha de nacimiento de beneficiario N° 3",
        type: "text",
        required: false,
      },
      {
        name: "ramo",
        label: "Ramo a Cotizar",
        type: "checkbox",
        required: true,
        options: ["Salud", "Emergencias", "AP", "Funerario", "Vida"],
      },
      {
        name: "empresas",
        label: "Empresas a Cotizar",
        type: "checkbox",
        required: true,
        options: [
          "Estar Seguros",
          "Mercantil",
          "Mercantil Panamá",
          "Seguros Caracas",
          "La Internacional",
          "Oceánica de Seguros",
          "Real seguros",
          "Seguros Venezuela",
        ],
      },
      {
        name: "sumas_aseguradas",
        label: "Sumas Aseguradas",
        type: "text",
        required: true,
      },
      {
        name: "correo_cliente",
        label: "Correo electrónico del Cliente",
        type: "email",
        required: true,
      },
      {
        name: "telefono_cliente",
        label: "Número de teléfono del cliente",
        description:
          "Coloca el número con el siguiente formato +5841x xxx xx xx",
        type: "text",
        required: true,
      },
      {
        name: "agente_referidor",
        label: "Agente / Referidor",
        type: "text",
        required: true,
      },
      {
        name: "comentarios",
        label: "Comentarios",
        type: "textarea",
        required: false,
      },
    ],
  },
  {
    id: "viajes",
    tabLabel: "Viajes",
    title: "Cotización de Viajes",
    description:
      "Indique los datos requeridos para ofrecer cotizaciones de viaje en las compañías aliadas",
    emailNotice:
      "Se enviará una copia de tus respuestas por correo electrónico a la dirección que has proporcionado.",
    fields: [
      {
        name: "correo",
        label: "Correo",
        type: "email",
        required: true,
        placeholder: "Tu dirección de correo electrónico",
      },
      {
        name: "nombres_titular",
        label: "Nombres y apellidos del titular",
        type: "text",
        required: true,
      },
      {
        name: "empresas",
        label: "Empresas a Cotizar",
        type: "checkbox",
        required: true,
        options: [
          "BAC ASSIST",
          "ORANGE TRAVEL ASSIST",
          "CONTINENTAL ASSIST",
          "SIMPLY ASSISTANCE",
        ],
      },
      {
        name: "fechas_viaje",
        label: "Fechas del viaje",
        type: "text",
        required: true,
      },
      {
        name: "edad_persona",
        label: "Edad de la persona",
        type: "text",
        required: true,
      },
      {
        name: "destino_viaje",
        label: "Destino del viaje",
        type: "text",
        required: true,
      },
      {
        name: "planes_cobertura",
        label: "Planes de cobertura",
        type: "text",
        required: false,
      },
      {
        name: "correo_cliente",
        label: "Correo electrónico del Cliente",
        type: "email",
        required: true,
      },
      {
        name: "telefono_cliente",
        label: "Número de teléfono del cliente",
        description:
          "Coloca el número con el siguiente formato +5841x xxx xx xx",
        type: "text",
        required: true,
      },
      {
        name: "agente_referidor",
        label: "Agente/Referidor",
        type: "text",
        required: true,
      },
      {
        name: "comentarios",
        label: "Comentarios",
        type: "textarea",
        required: false,
      },
    ],
  },
];

export type FormValues = Record<string, string | string[]>;

export function createInitialFormValues(form: CotizadorFormSchema): FormValues {
  const values: FormValues = {};
  for (const field of form.fields) {
    values[field.name] = field.type === "checkbox" ? [] : "";
  }
  return values;
}

export function createAllInitialValues(): Record<CotizadorFormId, FormValues> {
  return {
    auto: createInitialFormValues(COTIZADORES_FORMS[0]),
    personas: createInitialFormValues(COTIZADORES_FORMS[1]),
    viajes: createInitialFormValues(COTIZADORES_FORMS[2]),
  };
}
