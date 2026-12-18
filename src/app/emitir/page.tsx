"use client";

import { useState, useEffect, useCallback, useRef, type CSSProperties, type DragEvent } from "react";
import Link from "next/link";
import { segurosCaracasClient } from "@/lib/api/seguros-caracas";
import { segurosCaracasDemoClient, DEMO_CLIENTE_CEDULA } from "@/lib/api/seguros-caracas-demo";
import { buildUpstreamPreview } from "@/lib/api/suscribir-preview";
import {
  buildIntakeMetadata,
  type IntakeMetadata,
  type IntakeSyncResult,
} from "@/lib/api/intake-sync-core";
import {
  CEDULA_DEFAULT_MAX_BYTES,
  formatBytes,
  validateCedulaFileClient,
  type CedulaValidationOk,
} from "@/lib/security/document-validation";
import { EnvBanner } from "@/components/sc/env-banner";
import { DemoBanner } from "@/components/sc/demo-banner";
import { normalizeCliente } from "@/lib/api/sc-cliente";
import { Turnstile } from "@/components/sc/turnstile";
import { PendingActivation } from "@/components/sc/pending-activation";
import { SC_ENABLED, SC_AMBIENTE, SC_DEMO, TURNSTILE_SITE_KEY } from "@/lib/sc-ambiente";
import { formatPrima, monedaLabel, frecuenciaLabel, primaFrecuencia } from "@/lib/sc-moneda";
import {
  classifyEmitirResult,
  describeScError,
  scResultMessage,
  formatCaracasDateTime,
  formatPolizaText,
  type Poliza,
} from "@/lib/api/emitir-result";
import {
  isSafeScPaymentUrl,
  parseEmitirPagoResult,
  type EmitirPagoResult,
} from "@/lib/api/sc-pago";
import {
  TEST_ASEGURADO_PRESET,
  TEST_INMUEBLE_BASE,
  PREFERRED_ESTADO_PATTERNS,
  PREFERRED_INDOLE_PATTERNS,
  PREFERRED_CIUDAD_PATTERNS,
  createTestCedulaFile,
  defaultMonedaPagoForPlan,
  isTestAutofillAllowed,
  pickBestCatalogItem,
  pickPreferredFrecuencia,
} from "@/lib/api/emitir-test-preset";
import {
  composeDireccion,
  buildSuscribirPayload,
  validatePersona,
  validateInmueble,
  sanitizePersonaField,
  sanitizeInmuebleField,
  hasErrors,
  checkClienteQuery,
} from "@/lib/validation/seguros-caracas";
import {
  PERSONA_EMPTY,
  type PersonaFormState,
  type HogarFormState,
} from "@/types/seguros-caracas";
import type {
  CdMonedaPago,
  Ciudad,
  ListasInicialesOk,
  CiudadesOk,
  SectoresOk,
  PropuestasOk,
  Propuesta,
  FrecuenciaPago,
} from "@/types/seguros-caracas";

// Demo mode reads local sample data and never touches the network.
const scClient = SC_DEMO ? segurosCaracasDemoClient : segurosCaracasClient;

// ─── SVG Icons ───────────────────────────────────────────────────────────────

const CheckCircleIcon = () => (
  <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M22 11.08V12a10 10 0 1 1-5.93-9.14" /><polyline points="22 4 12 14.01 9 11.01" />
  </svg>
);
const HomeIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M3 9l9-7 9 7v11a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" /><polyline points="9 22 9 12 15 12 15 22" />
  </svg>
);
const UserIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2" /><circle cx="12" cy="7" r="4" />
  </svg>
);
const SearchIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round">
    <circle cx="11" cy="11" r="8" /><line x1="21" y1="21" x2="16.65" y2="16.65" />
  </svg>
);
const ArrowRightIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="5" y1="12" x2="19" y2="12" /><polyline points="12 5 19 12 12 19" />
  </svg>
);
const ArrowLeftIcon = () => (
  <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round">
    <line x1="19" y1="12" x2="5" y2="12" /><polyline points="12 19 5 12 12 5" />
  </svg>
);
const ShieldIcon = () => (
  <svg width="40" height="40" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round">
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10z" />
  </svg>
);
const DocumentIcon = () => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z" />
    <polyline points="14 2 14 8 20 8" />
    <line x1="16" y1="13" x2="8" y2="13" />
    <line x1="16" y1="17" x2="8" y2="17" />
  </svg>
);
const UploadIcon = () => (
  <svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.75" strokeLinecap="round" strokeLinejoin="round">
    <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
    <polyline points="17 8 12 3 7 8" />
    <line x1="12" y1="3" x2="12" y2="15" />
  </svg>
);
const ExternalLinkIcon = () => (
  <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.25" strokeLinecap="round" strokeLinejoin="round">
    <path d="M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6" />
    <polyline points="15 3 21 3 21 9" />
    <line x1="10" y1="14" x2="21" y2="3" />
  </svg>
);

// ─── Constants ───────────────────────────────────────────────────────────────

const STEPS = [
  { id: 1, label: "Plan" },
  { id: 2, label: "Inmueble" },
  { id: 3, label: "Asegurado" },
  { id: 4, label: "Tomador" },
  { id: 5, label: "Cédula" },
  { id: 6, label: "Confirmar" },
];

const INMUEBLE_EMPTY: HogarFormState["inmueble"] = {
  cdEstado: "", deEstado: "",
  cdCiudad: "", deCiudad: "",
  cdSector: "", deSector: "",
  cdPostal: "", x: "", y: "",
  cdIndole: "", deInmueble: "",
  deCalle: "", deDireccion1: "", deDireccion2: "",
};

// ─── Shared UI primitives ────────────────────────────────────────────────────

function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <label style={{ display: "block", fontSize: "11px", fontWeight: 600, letterSpacing: "0.08em", textTransform: "uppercase", color: "#7a6d74", marginBottom: "6px" }}>
      {children}{required && <span style={{ color: "#DC2626", marginLeft: 2 }}>*</span>}
    </label>
  );
}

function Field({ label, error, children, required }: { label: string; error?: string; children: React.ReactNode; required?: boolean }) {
  return (
    <div style={{ marginBottom: "20px" }}>
      <Label required={required}>{label}</Label>
      {children}
      {error && <p style={{ marginTop: "4px", fontSize: "12px", color: "#DC2626" }}>{error}</p>}
    </div>
  );
}

const inputStyle = {
  width: "100%", padding: "10px 0", background: "transparent",
  border: "none", borderBottom: "1.5px solid #d2c2cb",
  color: "#1f1a1d", fontSize: "14px", outline: "none",
  fontFamily: "var(--font-body, system-ui)",
  boxSizing: "border-box" as const,
  transition: "border-color 200ms ease",
};

const selectStyle = {
  ...inputStyle,
  cursor: "pointer",
  appearance: "none" as const,
  WebkitAppearance: "none" as const,
  backgroundImage: `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='10' height='6' viewBox='0 0 10 6'%3E%3Cpath d='M1 1l4 4 4-4' stroke='%2380747b' stroke-width='1.5' fill='none' stroke-linecap='round'/%3E%3C/svg%3E")`,
  backgroundRepeat: "no-repeat",
  backgroundPosition: "right 4px center",
  paddingRight: "20px",
};

function TextInput({ value, onChange, placeholder, type = "text", disabled }: {
  value: string; onChange: (v: string) => void; placeholder?: string; type?: string; disabled?: boolean;
}) {
  return (
    <input
      type={type} value={value} placeholder={placeholder} disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      style={{ ...inputStyle, opacity: disabled ? 0.5 : 1 }}
      onFocus={(e) => { e.target.style.borderBottomColor = "#3A1335"; e.target.style.borderBottomWidth = "2px"; }}
      onBlur={(e) => { e.target.style.borderBottomColor = "#d2c2cb"; e.target.style.borderBottomWidth = "1.5px"; }}
    />
  );
}

function SelectInput({ value, onChange, options, placeholder, disabled }: {
  value: string; onChange: (v: string) => void;
  options: { value: string; label: string }[];
  placeholder?: string; disabled?: boolean;
}) {
  return (
    <select
      value={value} disabled={disabled}
      onChange={(e) => onChange(e.target.value)}
      style={{ ...selectStyle, opacity: disabled ? 0.5 : 1, color: value ? "#1f1a1d" : "#80747b" }}
    >
      {placeholder && <option value="">{placeholder}</option>}
      {options.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
    </select>
  );
}

// ─── Stepper ─────────────────────────────────────────────────────────────────

function Stepper({
  current,
  canNavigateTo,
  onSelectStep,
}: {
  current: number;
  canNavigateTo: (stepId: number) => boolean;
  onSelectStep: (stepId: number) => void;
}) {
  return (
    <div style={{ display: "flex", alignItems: "center", gap: "0", marginBottom: "40px" }}>
      {STEPS.map((s, i) => {
        const done = s.id < current;
        const active = s.id === current;
        const clickable = !active && canNavigateTo(s.id);
        return (
          <div key={s.id} style={{ display: "flex", alignItems: "center", flex: i < STEPS.length - 1 ? 1 : "none" }}>
            <button
              type="button"
              disabled={!clickable}
              aria-current={active ? "step" : undefined}
              onClick={() => { if (clickable) onSelectStep(s.id); }}
              style={{
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                gap: "4px",
                background: "transparent",
                border: "none",
                padding: 0,
                cursor: clickable ? "pointer" : "default",
              }}
            >
              <div style={{
                width: "32px", height: "32px", borderRadius: "50%",
                backgroundColor: done || active ? "#3A1335" : "#f5ebef",
                border: `2px solid ${done || active ? "#3A1335" : "#d2c2cb"}`,
                display: "flex", alignItems: "center", justifyContent: "center",
                color: done || active ? "#fff" : "#7a6d74",
                fontSize: "12px", fontWeight: 700,
                transition: "all 200ms ease",
              }}>
                {done ? <CheckCircleIcon /> : s.id}
              </div>
              <span style={{ fontSize: "10px", fontWeight: active ? 700 : 500, color: active ? "#3A1335" : "#7a6d74", whiteSpace: "nowrap" }}>{s.label}</span>
            </button>
            {i < STEPS.length - 1 && (
              <div style={{ flex: 1, height: "2px", backgroundColor: done ? "#3A1335" : "#d2c2cb", margin: "0 4px", marginBottom: "16px", transition: "background-color 200ms ease" }} />
            )}
          </div>
        );
      })}
    </div>
  );
}

// ─── Step 1: Selección de Plan ───────────────────────────────────────────────

function StepPlan({
  propuestas,
  loading,
  error,
  onRetry,
  initialPlan,
  initialFreq,
  onNext,
}: {
  propuestas: Propuesta[];
  loading: boolean;
  error: string;
  onRetry: () => void;
  initialPlan: Propuesta | null;
  initialFreq: FrecuenciaPago | null;
  onNext: (plan: Propuesta, freq: FrecuenciaPago) => void;
}) {
  const [selected, setSelected] = useState<{ plan: Propuesta; freq: FrecuenciaPago } | null>(
    initialPlan && initialFreq ? { plan: initialPlan, freq: initialFreq } : null
  );

  if (loading) return (
    <div style={{ textAlign: "center", padding: "60px 0", color: "#7a6d74" }}>
      <div style={{ fontSize: "14px" }}>Cargando planes disponibles…</div>
    </div>
  );

  if (error) return (
    <div style={{ padding: "24px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: "8px", color: "#DC2626", fontSize: "14px" }}>
      <div>{error}</div>
      <button
        onClick={onRetry}
        style={{ marginTop: "14px", padding: "8px 18px", borderRadius: "4px", fontSize: "13px", fontWeight: 600, backgroundColor: "#3A1335", color: "#fff", border: "none", cursor: "pointer" }}
      >
        Reintentar
      </button>
    </div>
  );

  return (
    <div>
      <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335", marginBottom: "8px" }}>
        Seleccione un plan
      </h2>
      <p style={{ fontSize: "14px", color: "#7a6d74", marginBottom: "28px" }}>
        Planes HOGAR disponibles para el convenio activo.
      </p>

      <div style={{ display: "flex", flexDirection: "column", gap: "16px", marginBottom: "32px" }}>
        {propuestas.map((p) => {
          const isSelected = selected?.plan.cdOpcion === p.cdOpcion;
          return (
            <div key={p.cdOpcion} style={{
              border: `2px solid ${isSelected ? "#3A1335" : "#d2c2cb"}`,
              borderRadius: "8px", padding: "20px",
              backgroundColor: isSelected ? "#f5ebef" : "#fff",
              cursor: "pointer",
              transition: "all 140ms cubic-bezier(0.23,1,0.32,1)",
            }} onClick={() => { if (!isSelected) setSelected(null); }}>
              <div style={{ display: "flex", justifyContent: "space-between", alignItems: "flex-start", marginBottom: "12px" }}>
                <div>
                  <div style={{ fontWeight: 700, color: "#1f1a1d", fontSize: "15px" }}>{p.nmPropuesta}</div>
                  <div style={{ fontSize: "12px", color: "#7a6d74", marginTop: "2px" }}>Convenio {p.cdConvenio} · {monedaLabel(p.cdMoneda)}</div>
                  {typeof p.condicionado === "string" && /^https:\/\//.test(p.condicionado) && (
                    <a href={p.condicionado} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()}
                      style={{ fontSize: "12px", color: "#3A1335", fontWeight: 600, display: "inline-block", marginTop: "4px" }}>
                      Ver condicionado (PDF)
                    </a>
                  )}
                </div>
                <div style={{ textAlign: "right" }}>
                  <div style={{ fontSize: "18px", fontWeight: 700, color: "#3A1335" }}>
                    {formatPrima(p.cdMoneda, primaFrecuencia(p.frecuencias.find((f) => f.cdFrPago === "A") ?? {}, p.cdMoneda) ?? p.mtPrima)}
                  </div>
                  <div style={{ fontSize: "11px", color: "#7a6d74" }}>prima anual</div>
                  {typeof p.frecuencias.find((f) => f.cdFrPago === "A")?.mtPrimaBs === "number" && p.cdMoneda === "02" && (
                    <div style={{ fontSize: "11px", color: "#7a6d74" }}>
                      {formatPrima("01", p.frecuencias.find((f) => f.cdFrPago === "A")!.mtPrimaBs)}
                    </div>
                  )}
                </div>
              </div>

              <div style={{ borderTop: "1px solid #d2c2cb", paddingTop: "12px" }}>
                <div style={{ fontSize: "11px", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "#7a6d74", marginBottom: "8px" }}>Frecuencia de pago</div>
                <div style={{ display: "flex", gap: "8px", flexWrap: "wrap" }}>
                  {p.frecuencias.map((f) => {
                    const freqSel = selected?.plan.cdOpcion === p.cdOpcion && selected?.freq.cdFrPago === f.cdFrPago;
                    return (
                      <button
                        key={f.cdFrPago}
                        onClick={(e) => { e.stopPropagation(); setSelected({ plan: p, freq: f }); }}
                        style={{
                          padding: "6px 14px", borderRadius: "4px", fontSize: "13px",
                          fontWeight: freqSel ? 700 : 500,
                          border: `1.5px solid ${freqSel ? "#3A1335" : "#d2c2cb"}`,
                          backgroundColor: freqSel ? "#3A1335" : "transparent",
                          color: freqSel ? "#fff" : "#4e444b",
                          cursor: "pointer",
                          transition: "all 140ms ease",
                        }}>
                        {frecuenciaLabel(f.cdFrPago, f.deFrPago)} · {formatPrima(p.cdMoneda, primaFrecuencia(f, p.cdMoneda))}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          );
        })}
      </div>

      <div style={{ display: "flex", justifyContent: "flex-end" }}>
        <button
          disabled={!selected}
          onClick={() => selected && onNext(selected.plan, selected.freq)}
          style={{
            display: "inline-flex", alignItems: "center", gap: "8px",
            padding: "11px 24px", borderRadius: "4px", fontSize: "14px", fontWeight: 600,
            backgroundColor: selected ? "#3A1335" : "#d2c2cb",
            color: "#fff", border: "none", cursor: selected ? "pointer" : "not-allowed",
            transition: "background-color 140ms ease",
          }}>
          Continuar <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}

// ─── Step 2: Datos del Inmueble ──────────────────────────────────────────────

function StepInmueble({
  listas,
  loadingListas,
  listasError,
  onRetryListas,
  initialInmueble,
  initialCiudades,
  initialSectores,
  onNext,
  onBack,
}: {
  listas: ListasInicialesOk | null;
  loadingListas: boolean;
  listasError: string;
  onRetryListas: () => void;
  initialInmueble: HogarFormState["inmueble"] | null;
  initialCiudades: CiudadesOk["ciudades"];
  initialSectores: SectoresOk["sectores"];
  onNext: (
    inmueble: HogarFormState["inmueble"],
    ciudades: CiudadesOk["ciudades"],
    sectores: SectoresOk["sectores"]
  ) => void;
  onBack: () => void;
}) {
  const [ciudades, setCiudades] = useState<CiudadesOk["ciudades"]>(initialCiudades);
  const [sectores, setSectores] = useState<SectoresOk["sectores"]>(initialSectores);
  const [loadingCiudades, setLoadingCiudades] = useState(false);
  const [loadingSectores, setLoadingSectores] = useState(false);
  const [form, setForm] = useState<HogarFormState["inmueble"]>(
    initialInmueble ? { ...initialInmueble } : INMUEBLE_EMPTY
  );
  const [errors, setErrors] = useState<Partial<Record<string, string>>>({});
  const [submitted, setSubmitted] = useState(false);
  const [catalogError, setCatalogError] = useState("");
  const [retry, setRetry] = useState<null | (() => void)>(null);

  const handleEstado = useCallback(async (cdEstado: string) => {
    const found = listas?.estados.find((e) => e.codigo === cdEstado);
    setForm((f) => ({ ...f, cdEstado, deEstado: found?.descripcion ?? "", cdCiudad: "", deCiudad: "", cdSector: "", deSector: "", cdPostal: "", x: "", y: "" }));
    setCiudades([]); setSectores([]);
    if (!cdEstado) return;
    setLoadingCiudades(true);
    setCatalogError("");
    const r = await scClient.getCiudades(cdEstado);
    if (r.ok && "ciudades" in r.data) {
      const list = (r.data as CiudadesOk).ciudades;
      setCiudades(
        list.length > 0
          ? list
          : [{ codigo: "-1", descripcion: "SIN CIUDAD", x: "0", y: "0" }]
      );
    } else {
      setCatalogError("No se pudieron cargar las ciudades. " + scResultMessage(r));
      setRetry(() => () => { void handleEstado(cdEstado); });
    }
    setLoadingCiudades(false);
  }, [listas]);

  const handleCiudad = useCallback(async (cdCiudad: string) => {
    const found = ciudades.find((c) => c.codigo === cdCiudad);
    setForm((f) => ({ ...f, cdCiudad, deCiudad: found?.descripcion ?? "", cdSector: "", deSector: "", cdPostal: found?.cdPostal ?? "", x: found?.x ?? "", y: found?.y ?? "" }));
    setSectores([]);
    if (!cdCiudad || !form.cdEstado) return;
    setLoadingSectores(true);
    setCatalogError("");
    const r = await scClient.getSectores(form.cdEstado, cdCiudad);
    if (r.ok && "sectores" in r.data) {
      setSectores((r.data as SectoresOk).sectores);
    } else {
      setCatalogError("No se pudieron cargar los sectores. " + scResultMessage(r));
      setRetry(() => () => { void handleCiudad(cdCiudad); });
    }
    setLoadingSectores(false);
  }, [ciudades, form.cdEstado]);

  const handleSector = (cdSector: string) => {
    const found = sectores.find((s) => s.codigo === cdSector);
    setForm((f) => ({ ...f, cdSector, deSector: found?.descripcion ?? "", x: found?.x ?? f.x, y: found?.y ?? f.y }));
  };

  const set = (k: keyof HogarFormState["inmueble"], v: string) => {
    const clean = sanitizeInmuebleField(k, v);
    setForm((f) => ({ ...f, [k]: clean }));
    if (submitted) setErrors((e) => ({ ...e, [k]: undefined }));
  };

  const handleNext = () => {
    setSubmitted(true);
    const errs = validateInmueble(form);
    if (hasErrors(errs)) { setErrors(errs); return; }
    onNext(form, ciudades, sectores);
  };

  const estadoOpts = (listas?.estados ?? []).map((e) => ({ value: e.codigo, label: e.descripcion }));
  const indoleOpts = (listas?.indoles ?? []).map((e) => ({ value: e.codigo, label: e.descripcion }));
  const ciudadOpts = ciudades.map((c) => ({ value: c.codigo, label: c.descripcion }));
  const sectorOpts = sectores.map((s) => ({ value: s.codigo, label: s.descripcion }));
  const activeCatalogError = catalogError || listasError;
  const activeRetry = catalogError ? retry : listasError ? onRetryListas : null;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
        <HomeIcon />
        <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335" }}>Datos del inmueble</h2>
      </div>
      <p style={{ fontSize: "14px", color: "#7a6d74", marginBottom: "28px" }}>Ubicación y características del bien a asegurar.</p>

      {loadingListas && (
        <p style={{ fontSize: "13px", color: "#7a6d74", marginBottom: "16px" }}>Cargando listados de Seguros Caracas…</p>
      )}
      {activeCatalogError && (
        <div role="alert" style={{ padding: "14px 18px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px", color: "#DC2626", fontSize: "14px", marginBottom: "20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
          <span>{activeCatalogError.startsWith("No se pudieron") ? activeCatalogError : "No se pudieron cargar los listados. " + activeCatalogError}</span>
          {activeRetry && (
            <button onClick={() => activeRetry()} style={{ padding: "6px 14px", borderRadius: "4px", fontSize: "13px", fontWeight: 600, backgroundColor: "transparent", color: "#DC2626", border: "1.5px solid #DC2626", cursor: "pointer" }}>
              Reintentar
            </button>
          )}
        </div>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 24px" }}>
        <Field label="Estado" error={errors.cdEstado} required>
          <SelectInput value={form.cdEstado} onChange={handleEstado} options={estadoOpts} placeholder="— Seleccione —" disabled={!listas} />
        </Field>

        <Field label={loadingCiudades ? "Ciudad (cargando…)" : "Ciudad"} error={errors.cdCiudad} required>
          <SelectInput value={form.cdCiudad} onChange={handleCiudad} options={ciudadOpts} placeholder="— Seleccione —" disabled={!form.cdEstado || loadingCiudades} />
        </Field>

        <Field label={loadingSectores ? "Sector (cargando…)" : "Sector"} error={errors.cdSector} required>
          <SelectInput value={form.cdSector} onChange={handleSector} options={sectorOpts} placeholder="— Seleccione —" disabled={!form.cdCiudad || loadingSectores} />
        </Field>

        <Field label="Índole del inmueble" error={errors.cdIndole} required>
          <SelectInput value={form.cdIndole} onChange={(v) => setForm((f) => ({ ...f, cdIndole: v }))} options={indoleOpts} placeholder="— Seleccione —" disabled={!listas} />
        </Field>

        <Field label="Calle / Avenida" error={errors.deCalle} required>
          <TextInput value={form.deCalle} onChange={(v) => set("deCalle", v)} placeholder="Av. Principal" />
        </Field>

        <Field label="Código postal">
          <TextInput value={form.cdPostal} onChange={(v) => set("cdPostal", v)} placeholder="1010" />
        </Field>
      </div>

      <Field label="Inmueble (edificio o casa, piso, apartamento)" error={errors.deInmueble} required>
        <TextInput value={form.deInmueble} onChange={(v) => set("deInmueble", v)} placeholder="Edif. Los Pinos, Piso 4, Apto 4-B" />
      </Field>

      {(() => {
        const d = composeDireccion(form);
        return d.full ? (
          <div style={{ fontSize: "12px", color: "#4e444b", backgroundColor: "#f5ebef", borderRadius: "4px", padding: "10px 12px", marginBottom: "16px", lineHeight: 1.5 }}>
            <strong>Dirección que se enviará:</strong> {d.full}
            <div style={{ color: d.truncated ? "#B45309" : "#80747b", marginTop: "2px" }}>
              {d.truncated
                ? `Se enviarán los primeros 100 caracteres (dos líneas de 50). Estado, ciudad y sector también se envían por separado.`
                : `${d.full.length}/100 caracteres (se envía en dos líneas de 50)`}
            </div>
          </div>
        ) : null;
      })()}

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "8px" }}>
        <button onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Atrás
        </button>
        <button onClick={handleNext} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "11px 24px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "#3A1335", color: "#fff", border: "none", cursor: "pointer" }}>
          Continuar <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}

// ─── PersonaForm (shared for Asegurado + Tomador) ────────────────────────────

function PersonaForm({
  title, data, onChange, errors,
}: {
  title: string;
  data: PersonaFormState;
  onChange: (k: keyof PersonaFormState, v: string) => void;
  errors: Partial<Record<keyof PersonaFormState, string>>;
}) {
  const [lookingUp, setLookingUp] = useState(false);
  const [lookupError, setLookupError] = useState("");
  const [lookupToken, setLookupToken] = useState("");
  const [lookupReset, setLookupReset] = useState(0);
  const lookupCaptchaRequired = Boolean(TURNSTILE_SITE_KEY) && SC_ENABLED && !SC_DEMO;

  const lookup = async () => {
    setLookupError("");
    const check = checkClienteQuery(data.nacionalidad, data.cedulaRif);
    if (!check.ok) { setLookupError(check.reason); return; }
    if (lookupCaptchaRequired && !lookupToken) {
      setLookupError("Complete la verificación de seguridad (antibots) antes de buscar el cliente.");
      return;
    }
    const tokenToSend = lookupToken;
    if (lookupCaptchaRequired) setLookupToken("");
    setLookingUp(true);
    try {
      const r = await scClient.getCliente(data.nacionalidad, data.cedulaRif, {
        ...(tokenToSend ? { turnstileToken: tokenToSend } : {}),
      });
      if (r.ok && "cliente" in r.data && (r.data as { cliente?: unknown }).cliente) {
        // Real sasweb-test shape differs from the spec; normalizeCliente accepts both.
        const found = normalizeCliente((r.data as { cliente: unknown }).cliente);
        for (const [k, v] of Object.entries(found) as [keyof PersonaFormState, string][]) {
          onChange(k, sanitizePersonaField(k, v));
        }
      } else {
        // Not found vs. service error: show SC's own message when it sends one.
        const de = r.ok ? (r.data as { deError?: string }).deError : r.deError;
        setLookupError(de || !r.ok ? scResultMessage(r) : "No se encontró el cliente en Seguros Caracas.");
      }
    } catch {
      setLookupError("Error al consultar el cliente.");
    } finally {
      if (lookupCaptchaRequired) setLookupReset((n) => n + 1);
      setLookingUp(false);
    }
  };

  const set = (k: keyof PersonaFormState, v: string) => onChange(k, sanitizePersonaField(k, v));

  const jurídica = data.nacionalidad === "J" || data.nacionalidad === "G";
  const lookupDisabled = lookingUp || (lookupCaptchaRequired && !lookupToken);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px" }}>
        <UserIcon />
        <h3 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "18px", fontWeight: 700, color: "#3A1335" }}>{title}</h3>
      </div>

      {/* Cédula lookup */}
      <div style={{ display: "grid", gridTemplateColumns: "120px 1fr auto", gap: "0 12px", alignItems: "flex-end", marginBottom: "20px" }}>
        <Field label="Nac." required>
          <SelectInput value={data.nacionalidad} onChange={(v) => onChange("nacionalidad", v)} options={[
            { value: "V", label: "V - Venezolano" },
            { value: "E", label: "E - Extranjero" },
            { value: "J", label: "J - Jurídico" },
            { value: "G", label: "G - Gubernamental" },
          ]} placeholder="—" />
        </Field>
        <Field label="Cédula / RIF" error={errors.cedulaRif} required>
          <TextInput value={data.cedulaRif} onChange={(v) => set("cedulaRif", v)} placeholder="12345678" />
        </Field>
        <div style={{ marginBottom: "20px" }}>
          <button onClick={lookup} disabled={lookupDisabled} style={{
            display: "inline-flex", alignItems: "center", gap: "6px",
            padding: "10px 16px", borderRadius: "4px", fontSize: "13px", fontWeight: 600,
            backgroundColor: lookupDisabled ? "#7a6d74" : "#C2A378", color: "#fff", border: "none",
            cursor: lookingUp ? "wait" : lookupDisabled ? "not-allowed" : "pointer",
            whiteSpace: "nowrap",
          }}>
            <SearchIcon /> {lookingUp ? "Buscando…" : "Buscar cliente"}
          </button>
        </div>
      </div>
      {lookupCaptchaRequired && (
        <div style={{ marginTop: "-8px", marginBottom: "16px" }}>
          <Label>Verificación de seguridad para consulta</Label>
          <Turnstile
            siteKey={TURNSTILE_SITE_KEY}
            action="consultar_cliente"
            onToken={setLookupToken}
            resetSignal={lookupReset}
          />
        </div>
      )}
      {lookupError && <p style={{ fontSize: "12px", color: "#DC2626", marginTop: "-12px", marginBottom: "16px" }}>{lookupError}</p>}
      {SC_DEMO && (
        <p style={{ fontSize: "12px", color: "#1E3A8A", marginTop: lookupError ? "0" : "-12px", marginBottom: "16px" }}>
          Demostración: pruebe la búsqueda con {DEMO_CLIENTE_CEDULA.nacionalidad}-{DEMO_CLIENTE_CEDULA.cedulaRif} (cliente de ejemplo de la especificación).
        </p>
      )}

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 24px" }}>
        {!jurídica && (
          <Field label="Nombres" error={errors.nombres} required>
            <TextInput value={data.nombres} onChange={(v) => set("nombres", v)} placeholder="Juan Carlos" />
          </Field>
        )}
        <Field label={jurídica ? "Razón social" : "Apellidos"} error={errors.apellidosRazonSocial} required>
          <TextInput value={data.apellidosRazonSocial} onChange={(v) => set("apellidosRazonSocial", v)} placeholder={jurídica ? "Empresa, C.A." : "Pérez García"} />
        </Field>

        {!jurídica && (
          <>
            <Field label="Sexo" error={errors.sexo} required>
              <SelectInput value={data.sexo} onChange={(v) => onChange("sexo", v)} options={[{ value: "M", label: "Masculino" }, { value: "F", label: "Femenino" }]} placeholder="—" />
            </Field>
            <Field label="Estado civil" error={errors.edoCivil} required>
              <SelectInput value={data.edoCivil} onChange={(v) => onChange("edoCivil", v)} options={[
                { value: "S", label: "Soltero/a" }, { value: "C", label: "Casado/a" },
                { value: "D", label: "Divorciado/a" }, { value: "V", label: "Viudo/a" },
              ]} placeholder="—" />
            </Field>
            <Field label="Fecha de nacimiento (DD/MM/YYYY)" error={errors.feNacimiento} required>
              <TextInput value={data.feNacimiento} onChange={(v) => set("feNacimiento", v)} placeholder="15/03/1985" />
            </Field>
          </>
        )}

        <Field label="Correo electrónico" error={errors.email} required>
          <TextInput value={data.email} onChange={(v) => set("email", v)} type="email" placeholder="correo@empresa.com" />
        </Field>

        <Field label="Cód. área" error={errors.cdAreaTlf} required>
          <TextInput value={data.cdAreaTlf} onChange={(v) => set("cdAreaTlf", v)} placeholder="0212" />
        </Field>
        <Field label="Teléfono" error={errors.nuTlf} required>
          <TextInput value={data.nuTlf} onChange={(v) => set("nuTlf", v)} placeholder="7458878" />
        </Field>
      </div>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "0 24px" }}>
        <Field label="Estado de residencia" error={errors.estado} required>
          <TextInput value={data.estado} onChange={(v) => set("estado", v)} placeholder="MIRANDA" />
        </Field>
        <Field label="Ciudad de residencia" error={errors.ciudad} required>
          <TextInput value={data.ciudad} onChange={(v) => set("ciudad", v)} placeholder="CARACAS" />
        </Field>
      </div>

      <Field label="Dirección de residencia" error={errors.direccion} required>
        <TextInput value={data.direccion} onChange={(v) => set("direccion", v)} placeholder="Av. Principal, Edificio..." />
      </Field>
      <Field label="Profesión / Actividad económica">
        <TextInput value={data.profesion} onChange={(v) => set("profesion", v)} placeholder="Ingeniero, Médico, Comerciante..." />
      </Field>
    </div>
  );
}

// ─── Step 3: Asegurado ───────────────────────────────────────────────────────

function StepAsegurado({
  initialAsegurado,
  onNext,
  onBack,
}: {
  initialAsegurado: PersonaFormState | null;
  onNext: (a: PersonaFormState) => void;
  onBack: () => void;
}) {
  const [form, setForm] = useState<PersonaFormState>(
    initialAsegurado ? { ...initialAsegurado } : { ...PERSONA_EMPTY }
  );
  const [errors, setErrors] = useState<Partial<Record<keyof PersonaFormState, string>>>({});

  const handleNext = () => {
    const errs = validatePersona(form);
    if (hasErrors(errs)) { setErrors(errs); return; }
    onNext(form);
  };

  const onChange = (k: keyof PersonaFormState, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  return (
    <div>
      <PersonaForm title="Datos del asegurado" data={form} onChange={onChange} errors={errors} />
      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "24px" }}>
        <button onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Atrás
        </button>
        <button onClick={handleNext} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "11px 24px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "#3A1335", color: "#fff", border: "none", cursor: "pointer" }}>
          Continuar <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}

// ─── Step 4: Tomador ─────────────────────────────────────────────────────────

function StepTomador({
  asegurado,
  initialTomador,
  initialIgual,
  onNext,
  onBack,
}: {
  asegurado: PersonaFormState;
  initialTomador: PersonaFormState | null;
  initialIgual: boolean;
  onNext: (t: PersonaFormState, igual: boolean) => void;
  onBack: () => void;
}) {
  const [igual, setIgual] = useState(initialIgual);
  const [form, setForm] = useState<PersonaFormState>(
    !initialIgual && initialTomador ? { ...initialTomador } : { ...PERSONA_EMPTY }
  );
  const [errors, setErrors] = useState<Partial<Record<keyof PersonaFormState, string>>>({});

  const handleNext = () => {
    if (igual) { onNext(asegurado, true); return; }
    const errs = validatePersona(form);
    if (hasErrors(errs)) { setErrors(errs); return; }
    onNext(form, false);
  };

  const onChange = (k: keyof PersonaFormState, v: string) => {
    setForm((f) => ({ ...f, [k]: v }));
    setErrors((e) => ({ ...e, [k]: undefined }));
  };

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "16px" }}>
        <UserIcon />
        <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335" }}>Tomador de la póliza</h2>
      </div>

      <label style={{ display: "flex", alignItems: "center", gap: "10px", cursor: "pointer", padding: "16px", border: `2px solid ${igual ? "#3A1335" : "#d2c2cb"}`, borderRadius: "8px", marginBottom: "24px", backgroundColor: igual ? "#f5ebef" : "#fff", transition: "all 140ms ease" }}>
        <input type="checkbox" checked={igual} onChange={(e) => setIgual(e.target.checked)} style={{ width: "18px", height: "18px", accentColor: "#3A1335" }} />
        <span style={{ fontSize: "14px", fontWeight: 600, color: "#1f1a1d" }}>El tomador es el mismo que el asegurado</span>
      </label>

      {!igual && <PersonaForm title="Datos del tomador" data={form} onChange={onChange} errors={errors} />}

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "24px" }}>
        <button onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Atrás
        </button>
        <button onClick={handleNext} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "11px 24px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "#3A1335", color: "#fff", border: "none", cursor: "pointer" }}>
          Continuar <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}

// ─── StrictMode-safe local image preview (no URL leaks, no setState in effect) ─

function FileImagePreview({
  file,
  alt,
  style,
}: {
  file: File;
  alt: string;
  style: CSSProperties;
}) {
  const imgRef = useRef<HTMLImageElement>(null);

  useEffect(() => {
    const el = imgRef.current;
    if (!el) return;
    const url = URL.createObjectURL(file);
    el.src = url;
    return () => {
      el.removeAttribute("src");
      URL.revokeObjectURL(url);
    };
  }, [file]);

  /* eslint-disable-next-line @next/next/no-img-element -- local blob: File preview cannot use next/image optimization */
  return <img ref={imgRef} alt={alt} style={style} />;
}

// ─── Step 5: Documento de Identidad (Cédula — obligatorio) ──────────────────

function StepCedula({
  initialFile,
  initialMeta,
  onNext,
  onBack,
}: {
  initialFile: File | null;
  initialMeta: CedulaValidationOk | null;
  onNext: (file: File, meta: CedulaValidationOk) => void;
  onBack: () => void;
}) {
  const inputRef = useRef<HTMLInputElement>(null);
  const [file, setFile] = useState<File | null>(initialFile);
  const [meta, setMeta] = useState<CedulaValidationOk | null>(initialMeta);
  const [error, setError] = useState("");
  const [checking, setChecking] = useState(false);
  const [dragging, setDragging] = useState(false);

  const processFile = async (candidate: File | null | undefined) => {
    if (!candidate) return;
    setError("");
    setChecking(true);
    try {
      const check = await validateCedulaFileClient(candidate, CEDULA_DEFAULT_MAX_BYTES);
      if (!check.ok) {
        setFile(null);
        setMeta(null);
        setError(check.message);
        return;
      }
      setFile(candidate);
      setMeta(check);
    } catch {
      setFile(null);
      setMeta(null);
      setError("No se pudo leer el archivo seleccionado. Intente nuevamente.");
    } finally {
      setChecking(false);
      if (inputRef.current) inputRef.current.value = "";
    }
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setDragging(false);
    void processFile(e.dataTransfer.files?.[0]);
  };

  const clearFile = () => {
    setFile(null);
    setMeta(null);
    setError("");
    if (inputRef.current) inputRef.current.value = "";
  };

  const handleNext = () => {
    if (!file || !meta) {
      setError("Debe adjuntar una imagen o PDF válido de la cédula de identidad para continuar.");
      return;
    }
    onNext(file, meta);
  };

  const canContinue = Boolean(file && meta) && !checking;

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", color: "#3A1335" }}>
        <DocumentIcon />
        <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335" }}>
          Cédula de identidad del asegurado
        </h2>
      </div>
      <p style={{ fontSize: "14px", color: "#7a6d74", lineHeight: 1.6, marginBottom: "24px" }}>
        Adjunte una foto nítida y legible (o archivo PDF) de la cédula de identidad del asegurado.
        Formatos permitidos: <strong>JPG, PNG o PDF</strong> (máximo 10 MB). Este documento es
        obligatorio y será verificado por un asesor de Cabal tras la emisión de la póliza.
      </p>

      <input
        ref={inputRef}
        type="file"
        accept="image/jpeg,image/png,application/pdf,.jpg,.jpeg,.png,.pdf"
        onChange={(e) => {
          void processFile(e.target.files?.[0]);
        }}
        style={{ display: "none" }}
      />

      {!file || !meta ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Seleccionar o arrastrar archivo de cédula"
          onClick={() => inputRef.current?.click()}
          onKeyDown={(e) => {
            if (e.key === "Enter" || e.key === " ") {
              e.preventDefault();
              inputRef.current?.click();
            }
          }}
          onDragOver={(e) => {
            e.preventDefault();
            setDragging(true);
          }}
          onDragLeave={() => setDragging(false)}
          onDrop={handleDrop}
          style={{
            border: `2px dashed ${dragging ? "#3A1335" : "#d2c2cb"}`,
            borderRadius: "8px",
            padding: "36px 24px",
            textAlign: "center",
            backgroundColor: dragging ? "#f5ebef" : "#fff7f9",
            cursor: checking ? "wait" : "pointer",
            transition: "all 150ms ease",
            marginBottom: "20px",
          }}
        >
          <div style={{ display: "inline-flex", alignItems: "center", justifyContent: "center", width: "56px", height: "56px", borderRadius: "50%", backgroundColor: "#f5ebef", color: "#3A1335", marginBottom: "12px" }}>
            <UploadIcon />
          </div>
          <div style={{ fontSize: "15px", fontWeight: 600, color: "#3A1335", marginBottom: "6px" }}>
            {checking ? "Validando documento…" : "Haga clic para subir o arrastre su cédula aquí"}
          </div>
          <div style={{ fontSize: "12.5px", color: "#7a6d74" }}>
            En móvil puede tomar una foto directamente o elegir desde su galería · JPG, PNG o PDF · máx. 10 MB
          </div>
        </div>
      ) : (
        <div style={{ border: "1.5px solid #d2c2cb", borderRadius: "8px", padding: "20px", backgroundColor: "#f5ebef", marginBottom: "20px" }}>
          <div style={{ display: "flex", gap: "18px", alignItems: "center", flexWrap: "wrap" }}>
            {meta.mimeType !== "application/pdf" ? (
              <FileImagePreview
                file={file}
                alt="Vista previa de la cédula adjunta"
                style={{
                  width: "140px",
                  height: "96px",
                  objectFit: "cover",
                  borderRadius: "6px",
                  border: "1px solid #d2c2cb",
                  backgroundColor: "#fff",
                }}
              />
            ) : (
              <div style={{
                width: "96px",
                height: "96px",
                borderRadius: "6px",
                border: "1px solid #d2c2cb",
                backgroundColor: "#fff",
                display: "flex",
                flexDirection: "column",
                alignItems: "center",
                justifyContent: "center",
                gap: "6px",
                color: "#3A1335",
              }}>
                <DocumentIcon />
                <span style={{ fontSize: "11px", fontWeight: 700, letterSpacing: "0.08em" }}>PDF</span>
              </div>
            )}

            <div style={{ flex: 1, minWidth: "200px" }}>
              <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#059669", marginBottom: "4px" }}>
                Documento validado
              </div>
              <div style={{ fontSize: "14px", fontWeight: 600, color: "#1f1a1d", wordBreak: "break-word" }}>
                {meta.nombreOriginal}
              </div>
              <div style={{ fontSize: "12.5px", color: "#7a6d74", marginTop: "2px" }}>
                {meta.extension.toUpperCase()} · {formatBytes(meta.sizeBytes)}
              </div>
              <div style={{ display: "flex", gap: "10px", marginTop: "12px", flexWrap: "wrap" }}>
                <button
                  type="button"
                  onClick={() => inputRef.current?.click()}
                  style={{
                    padding: "7px 14px",
                    borderRadius: "4px",
                    fontSize: "13px",
                    fontWeight: 600,
                    backgroundColor: "#fff",
                    color: "#3A1335",
                    border: "1.5px solid #3A1335",
                    cursor: "pointer",
                  }}
                >
                  Cambiar archivo
                </button>
                <button
                  type="button"
                  onClick={clearFile}
                  style={{
                    padding: "7px 14px",
                    borderRadius: "4px",
                    fontSize: "13px",
                    fontWeight: 600,
                    backgroundColor: "transparent",
                    color: "#DC2626",
                    border: "1.5px solid #fecaca",
                    cursor: "pointer",
                  }}
                >
                  Quitar
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {error && (
        <div role="alert" style={{ padding: "12px 16px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px", color: "#DC2626", fontSize: "13.5px", marginBottom: "20px" }}>
          {error}
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between", marginTop: "8px" }}>
        <button onClick={onBack} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Atrás
        </button>
        <button
          onClick={handleNext}
          disabled={!canContinue}
          style={{
            display: "inline-flex",
            alignItems: "center",
            gap: "8px",
            padding: "11px 24px",
            borderRadius: "4px",
            fontSize: "14px",
            fontWeight: 600,
            backgroundColor: canContinue ? "#3A1335" : "#d2c2cb",
            color: "#fff",
            border: "none",
            cursor: canContinue ? "pointer" : "not-allowed",
            transition: "background-color 140ms ease",
          }}
        >
          Continuar a Confirmar <ArrowRightIcon />
        </button>
      </div>
    </div>
  );
}

// ─── Step 6: Confirmación y Emisión ─────────────────────────────────────────

function parseRevisionStatus(data: unknown): IntakeSyncResult | null {
  if (!data || typeof data !== "object" || !("revision" in data)) return null;
  const rev = (data as { revision?: unknown }).revision;
  if (!rev || typeof rev !== "object") return null;
  const estado = (rev as { estado?: unknown }).estado;
  if (estado === "enviado") {
    const id = (rev as { id?: unknown }).id;
    return typeof id === "string" && id.trim() ? { estado: "enviado", id: id.trim() } : { estado: "enviado" };
  }
  if (estado === "pendiente_reintento") return { estado: "pendiente_reintento" };
  if (estado === "deshabilitado") return { estado: "deshabilitado" };
  return null;
}

function SummaryRow({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ display: "flex", justifyContent: "space-between", padding: "8px 0", borderBottom: "1px solid #f5ebef" }}>
      <span style={{ fontSize: "13px", color: "#7a6d74" }}>{label}</span>
      <span style={{ fontSize: "13px", fontWeight: 600, color: "#1f1a1d" }}>{value}</span>
    </div>
  );
}

type DemoPreviewBundle = {
  suscribir: ReturnType<typeof buildUpstreamPreview>;
  revision: IntakeMetadata;
};

function StepConfirmar({
  plan,
  freq,
  cdMonedaPago,
  onChangeMonedaPago,
  inmueble,
  asegurado,
  tomador,
  tomadorIgual,
  cedulaFile,
  cedulaMeta,
  polizaEmitted,
  onEditCedula,
  onBack,
  onPolizaEmitted,
  onSubmittingChange,
}: {
  plan: Propuesta;
  freq: FrecuenciaPago;
  cdMonedaPago: CdMonedaPago;
  onChangeMonedaPago: (moneda: CdMonedaPago) => void;
  inmueble: HogarFormState["inmueble"];
  asegurado: PersonaFormState;
  tomador: PersonaFormState;
  tomadorIgual: boolean;
  cedulaFile: File | null;
  cedulaMeta: CedulaValidationOk | null;
  polizaEmitted: boolean;
  onEditCedula: () => void;
  onBack: () => void;
  onPolizaEmitted: () => void;
  onSubmittingChange: (submitting: boolean) => void;
}) {
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");
  const [poliza, setPoliza] = useState<Poliza | null>(null);
  const [revision, setRevision] = useState<IntakeSyncResult | null>(null);
  const [pago, setPago] = useState<EmitirPagoResult | null>(null);
  const [emittedAt, setEmittedAt] = useState<Date | null>(null);
  const [copyState, setCopyState] = useState<"idle" | "copied" | "failed">("idle");
  const [manualCopyText, setManualCopyText] = useState("");
  const [captchaToken, setCaptchaToken] = useState("");
  const [captchaReset, setCaptchaReset] = useState(0);
  const [preview, setPreview] = useState<DemoPreviewBundle | null>(null);
  const captchaRequired = Boolean(TURNSTILE_SITE_KEY) && SC_ENABLED && !SC_DEMO;

  useEffect(() => {
    return () => {
      onSubmittingChange(false);
    };
  }, [onSubmittingChange]);

  const emitir = async () => {
    if (submitting || poliza || polizaEmitted) return;
    setError("");
    setPago(null);
    setRevision(null);
    if (!cedulaFile || !cedulaMeta) {
      setError("Debe adjuntar una imagen o PDF válido de la cédula antes de emitir.");
      return;
    }
    const result = buildSuscribirPayload(
      { inmueble, asegurado, tomadorIgualAsegurado: tomadorIgual, tomador },
      { cdOpcion: plan.cdOpcion, cdMoneda: plan.cdMoneda, frPago: freq.cdFrPago, cdMonedaPago }
    );
    if (!result.ok) {
      setError("Hay errores de validación. Por favor regrese y corrija los datos.");
      return;
    }
    if (captchaRequired && !captchaToken) {
      setError("Complete la verificación de seguridad (antibots) antes de continuar.");
      return;
    }
    if (SC_DEMO) {
      // Demo: show the exact body for SC plus the revision metadata that would
      // go to Cabal's internal review queue once live in production.
      const suscribirPreview = buildUpstreamPreview(result.payload);
      const pedido = result.payload.pedido;
      const revisionPreview = buildIntakeMetadata({
        ambiente: SC_AMBIENTE,
        emitidoEn: new Date().toISOString(),
        poliza: { cdRamo: 87, cdSucursal: 1, nuPoliza: 0, nuRecibo: 0 },
        pedido: {
          cdOpcion: pedido.cdOpcion,
          cdMoneda: pedido.cdMoneda as "01" | "02",
          ...(pedido.cdMonedaPago ? { cdMonedaPago: pedido.cdMonedaPago as "01" | "02" } : {}),
          frPago: pedido.frPago as "A" | "S" | "C" | "T",
          hogar: pedido.hogar,
          asegurado: pedido.asegurado as IntakeMetadata["pedido"]["asegurado"],
          tomador: pedido.tomador as IntakeMetadata["pedido"]["tomador"],
        },
        documento: {
          extension: cedulaMeta.extension,
          mimeType: cedulaMeta.mimeType,
          sizeBytes: cedulaMeta.sizeBytes,
          sha256: "<calculado en el servidor al emitir>",
          nombreOriginal: cedulaMeta.nombreOriginal,
        },
      });
      setPreview({ suscribir: suscribirPreview, revision: revisionPreview });
      setCopyState("idle");
      setManualCopyText("");
      return;
    }
    const tokenToSend = captchaToken;
    if (captchaRequired) setCaptchaToken("");
    setSubmitting(true);
    onSubmittingChange(true);
    try {
      const formData = new FormData();
      formData.append("payload", JSON.stringify(result.payload));
      formData.append("cedula", cedulaFile);
      const res = await fetch("/api/emitir/hogar", {
        method: "POST",
        credentials: "same-origin",
        headers: tokenToSend ? { "x-turnstile-token": tokenToSend } : undefined,
        body: formData,
      });
      let data: unknown;
      try {
        data = JSON.parse(await res.text());
      } catch {
        data = undefined;
      }
      // Success only when the response is OK AND the classifier confirms it.
      const outcome = classifyEmitirResult(res.status, data);
      if (res.ok && outcome.ok) {
        setEmittedAt(new Date());
        setPoliza(outcome.poliza);
        setRevision(parseRevisionStatus(data));
        setPago(parseEmitirPagoResult(data));
        onPolizaEmitted();
      } else if (!outcome.ok) {
        // A 5xx body may be replaced by DigitalOcean: the code also travels in X-SC-Error.
        const hdr = data === undefined ? res.headers.get("x-sc-error") : null;
        const serverMsg =
          data && typeof data === "object" && typeof (data as { message?: unknown }).message === "string"
            ? (data as { message: string }).message
            : "";
        setError(outcome.deError || serverMsg || describeScError(hdr ?? outcome.code));
      } else {
        setError(describeScError("invalid_response"));
      }
    } catch {
      setError("Error de conexión al emitir la póliza.");
    } finally {
      // Turnstile tokens are single-use: always ask for a fresh one.
      setCaptchaReset((n) => n + 1);
      setSubmitting(false);
      onSubmittingChange(false);
    }
  };

  const copiar = async () => {
    const text = preview
      ? JSON.stringify(preview.suscribir, null, 2)
      : poliza && emittedAt
        ? formatPolizaText(poliza, emittedAt, SC_AMBIENTE)
        : "";
    if (!text) return;
    setManualCopyText("");
    try {
      if (navigator.clipboard && window.isSecureContext) {
        await navigator.clipboard.writeText(text);
        setCopyState("copied");
        return;
      }
      throw new Error("clipboard_unavailable");
    } catch {
      try {
        const ta = document.createElement("textarea");
        ta.value = text;
        ta.setAttribute("readonly", "");
        ta.style.position = "fixed";
        ta.style.opacity = "0";
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand("copy");
        document.body.removeChild(ta);
        if (ok) { setCopyState("copied"); return; }
      } catch { /* fall through to manual copy */ }
      setManualCopyText(text);
      setCopyState("failed");
    }
  };

  if (preview) return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", color: "#1E3A8A" }}>
        <CheckCircleIcon />
        <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335" }}>
          Solicitud validada (demostración)
        </h2>
      </div>
      <p style={{ fontSize: "14px", color: "#4e444b", lineHeight: 1.6, marginBottom: "8px" }}>
        Todos los datos y la cédula adjunta pasaron las validaciones. Este es el JSON exacto que el servidor de Cabal enviaría por POST al servicio{" "}
        <code style={{ fontSize: "13px", backgroundColor: "#f5ebef", padding: "1px 6px", borderRadius: "4px" }}>/hogarswservicios/hogarsw/suscribir</code>{" "}
        de Seguros Caracas.
      </p>
      <p style={{ fontSize: "13px", color: "#7a6d74", lineHeight: 1.6, marginBottom: "20px" }}>
        <strong>cdProductor</strong>, <strong>cdConvenio</strong> y <strong>cdUsuario</strong> los agrega el servidor y nunca pasan por el navegador. Se completarán cuando Seguros Caracas los asigne. No se envió ninguna información ni se emitió ninguna póliza.
      </p>

      <pre
        aria-label="JSON de la solicitud suscribir"
        style={{ backgroundColor: "#1f1a1d", color: "#f5ebef", fontSize: "12.5px", lineHeight: 1.55, padding: "20px", borderRadius: "8px", overflowX: "auto", maxHeight: "420px", marginBottom: "20px", whiteSpace: "pre" }}
      >
        {JSON.stringify(preview.suscribir, null, 2)}
      </pre>

      <div style={{ marginBottom: "20px" }}>
        <div style={{ fontSize: "12px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#3A1335", marginBottom: "6px" }}>
          Metadatos de revisión interna (oficina Cabal — deshabilitado en pruebas/demo)
        </div>
        <p style={{ fontSize: "12.5px", color: "#7a6d74", lineHeight: 1.5, marginBottom: "10px" }}>
          En producción con sincronización activa, tras la confirmación de Seguros Caracas se enviará este sobre JSON junto al archivo binario de la cédula a la cola de revisión interna.
        </p>
        <pre
          aria-label="JSON de metadatos para revisión interna"
          style={{ backgroundColor: "#2b2328", color: "#f5ebef", fontSize: "12px", lineHeight: 1.5, padding: "16px", borderRadius: "8px", overflowX: "auto", maxHeight: "300px", whiteSpace: "pre" }}
        >
          {JSON.stringify(preview.revision, null, 2)}
        </pre>
      </div>

      <div style={{ marginBottom: "24px" }}>
        <button onClick={copiar} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "10px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          Copiar JSON
        </button>
        <div role="status" aria-live="polite" style={{ fontSize: "13px", marginTop: "8px", color: copyState === "failed" ? "#DC2626" : "#059669" }}>
          {copyState === "copied" && "JSON copiado al portapapeles."}
          {copyState === "failed" && "No se pudo copiar automáticamente. Seleccione y copie el texto manualmente."}
        </div>
        {manualCopyText && (
          <textarea readOnly value={manualCopyText} rows={10} onFocus={(e) => e.currentTarget.select()}
            style={{ width: "100%", marginTop: "8px", fontSize: "12px", padding: "10px", border: "1px solid #d2c2cb", borderRadius: "6px", fontFamily: "monospace" }} />
        )}
      </div>

      <div style={{ display: "flex", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
        <button onClick={() => { setPreview(null); setCaptchaReset((n) => n + 1); }} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Volver al resumen
        </button>
        <button onClick={() => window.location.reload()} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "11px 24px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "#3A1335", color: "#fff", border: "none", cursor: "pointer" }}>
          Nueva demostración
        </button>
      </div>
    </div>
  );

  if (poliza) return (
    <div style={{ textAlign: "center", padding: "40px 0" }}>
      <div style={{ width: "72px", height: "72px", borderRadius: "50%", backgroundColor: "#f0fdf4", border: "2px solid #059669", display: "flex", alignItems: "center", justifyContent: "center", margin: "0 auto 20px", color: "#059669" }}>
        <CheckCircleIcon />
      </div>
      <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "26px", fontWeight: 700, color: "#3A1335", marginBottom: "8px" }}>¡Póliza emitida exitosamente!</h2>
      <p style={{ fontSize: "14px", color: "#7a6d74", marginBottom: "24px" }}>La póliza HOGAR ha sido generada en Seguros Caracas.</p>

      {revision?.estado === "enviado" && (
        <div style={{ display: "inline-block", padding: "8px 16px", borderRadius: "999px", backgroundColor: "#ecfdf5", border: "1px solid #a7f3d0", color: "#065f46", fontSize: "13px", fontWeight: 600, marginBottom: "24px" }}>
          Cédula enviada a revisión interna{revision.id ? ` (Ref. ${revision.id})` : ""}
        </div>
      )}
      {revision?.estado === "pendiente_reintento" && (
        <div style={{ display: "inline-block", padding: "8px 16px", borderRadius: "999px", backgroundColor: "#fffbeb", border: "1px solid #fde68a", color: "#92400e", fontSize: "13px", fontWeight: 600, marginBottom: "24px" }}>
          Póliza emitida — documento en espera de sincronización con oficina
        </div>
      )}

      <div>
        <div style={{ display: "inline-grid", gridTemplateColumns: "1fr 1fr", gap: "16px", textAlign: "left", backgroundColor: "#f5ebef", borderRadius: "8px", padding: "24px", marginBottom: "32px" }}>
          {[
            ["Ramo", String(poliza.cdRamo)],
            ["Sucursal", String(poliza.cdSucursal)],
            ["N° de Póliza", String(poliza.nuPoliza)],
            ["N° de Recibo", String(poliza.nuRecibo)],
          ].map(([k, v]) => (
            <div key={k}>
              <div style={{ fontSize: "11px", fontWeight: 600, textTransform: "uppercase", letterSpacing: "0.08em", color: "#7a6d74" }}>{k}</div>
              <div style={{ fontSize: "20px", fontWeight: 700, color: "#3A1335" }}>{v}</div>
            </div>
          ))}
        </div>
      </div>

      {emittedAt && (() => {
        const { date, time } = formatCaracasDateTime(emittedAt);
        return (
          <p style={{ fontSize: "13px", color: "#7a6d74", marginBottom: "24px" }}>
            Fecha y hora de registro: {date} {time} (hora de Caracas)
          </p>
        );
      })()}

      {pago?.ok && isSafeScPaymentUrl(pago.url) && (
        <div
          style={{
            maxWidth: "460px",
            margin: "0 auto 28px",
            padding: "20px 24px",
            borderRadius: "8px",
            backgroundColor: "#fff7f9",
            border: "1.5px solid #d2c2cb",
          }}
        >
          <a
            href={pago.url}
            target="_blank"
            rel="noopener noreferrer"
            style={{
              display: "inline-flex",
              alignItems: "center",
              justifyContent: "center",
              gap: "8px",
              padding: "12px 24px",
              borderRadius: "4px",
              fontSize: "14px",
              fontWeight: 700,
              backgroundColor: "#3A1335",
              color: "#fff",
              textDecoration: "none",
            }}
          >
            Ir a pagar en Seguros Caracas <ExternalLinkIcon />
          </a>
          <p style={{ fontSize: "12.5px", color: "#4e444b", lineHeight: 1.55, marginTop: "12px", marginBottom: 0 }}>
            Moneda de pago:{" "}
            <strong>{pago.cdMonedaPago === "01" ? "Bolívares (Bs.)" : "USD"}</strong>. El pago se
            completa de forma segura en el portal oficial de Seguros Caracas.
          </p>
        </div>
      )}

      {pago && !pago.ok && (
        <div
          role="status"
          style={{
            maxWidth: "460px",
            margin: "0 auto 28px",
            padding: "16px 20px",
            borderRadius: "8px",
            backgroundColor: "#f5ebef",
            border: "1px solid #d2c2cb",
            color: "#4e444b",
            fontSize: "13px",
            lineHeight: 1.55,
            textAlign: "left",
          }}
        >
          <div style={{ fontWeight: 700, color: "#3A1335", marginBottom: "4px" }}>
            Enlace de pago no disponible en este momento
          </div>
          <div>
            Su póliza ya fue emitida correctamente, pero el portal de Seguros Caracas no pudo
            generar el enlace de pago en línea en este instante (por ejemplo, fuera de su horario de
            atención). Un asesor de Cabal podrá facilitarle el enlace con su número de póliza y
            recibo.
          </div>
        </div>
      )}

      <div style={{ marginBottom: "24px" }}>
        <button onClick={copiar} style={{ display: "inline-flex", alignItems: "center", gap: "8px", padding: "10px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          Copiar datos de la póliza
        </button>
        <div role="status" aria-live="polite" style={{ fontSize: "13px", marginTop: "8px", color: copyState === "failed" ? "#DC2626" : "#059669" }}>
          {copyState === "copied" && "Datos copiados al portapapeles."}
          {copyState === "failed" && "No se pudo copiar automáticamente. Seleccione y copie el texto manualmente."}
        </div>
        {manualCopyText && (
          <textarea
            readOnly
            value={manualCopyText}
            rows={8}
            onFocus={(e) => e.currentTarget.select()}
            style={{ width: "100%", maxWidth: "420px", marginTop: "8px", fontSize: "13px", padding: "10px", border: "1px solid #d2c2cb", borderRadius: "6px" }}
          />
        )}
      </div>

      <button
        onClick={() => window.location.reload()}
        style={{
          display: "inline-flex",
          alignItems: "center",
          gap: "8px",
          padding: "11px 24px",
          borderRadius: "4px",
          fontSize: "14px",
          fontWeight: 600,
          backgroundColor: pago?.ok ? "transparent" : "#3A1335",
          color: pago?.ok ? "#3A1335" : "#fff",
          border: pago?.ok ? "1.5px solid #d2c2cb" : "none",
          cursor: "pointer",
        }}
      >
        Emitir otra póliza
      </button>
    </div>
  );

  const submitDisabled =
    submitting || polizaEmitted || !cedulaFile || !cedulaMeta || (captchaRequired && !captchaToken);

  return (
    <div>
      <div style={{ display: "flex", alignItems: "center", gap: "10px", marginBottom: "8px", color: "#3A1335" }}>
        <ShieldIcon />
        <h2 style={{ fontFamily: "var(--font-display, Georgia, serif)", fontSize: "22px", fontWeight: 700, color: "#3A1335" }}>Confirme y emita</h2>
      </div>
      <p style={{ fontSize: "14px", color: "#7a6d74", marginBottom: "28px" }}>
        {SC_DEMO
          ? "Modo demostración: no se emitirá ninguna póliza. Al continuar se validan todos los datos y se muestra el JSON exacto que se enviaría al servicio suscribir de Seguros Caracas."
          : SC_AMBIENTE === "pruebas"
            ? "Se emitirá una póliza en el ambiente de PRUEBAS de Seguros Caracas."
            : "Revise los datos antes de emitir. Esta acción generará una póliza real en Seguros Caracas."}
      </p>

      <div style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "24px", marginBottom: "28px" }}>
        {/* Plan */}
        <div style={{ backgroundColor: "#f5ebef", borderRadius: "8px", padding: "20px" }}>
          <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#C2A378", marginBottom: "12px" }}>Plan seleccionado</div>
          <SummaryRow label="Plan" value={plan.nmPropuesta} />
          <SummaryRow label="Frecuencia" value={frecuenciaLabel(freq.cdFrPago, freq.deFrPago)} />
          <SummaryRow label="Prima" value={formatPrima(plan.cdMoneda, primaFrecuencia(freq, plan.cdMoneda))} />
          <SummaryRow label="Moneda de pago" value={cdMonedaPago === "01" ? "Bolívares (Bs.)" : "Dólares (USD)"} />
        </div>

        {/* Inmueble */}
        <div style={{ backgroundColor: "#f5ebef", borderRadius: "8px", padding: "20px" }}>
          <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#C2A378", marginBottom: "12px" }}>Inmueble</div>
          <SummaryRow label="Estado" value={inmueble.deEstado} />
          <SummaryRow label="Ciudad" value={inmueble.deCiudad} />
          <SummaryRow label="Sector" value={inmueble.deSector} />
          <SummaryRow label="Dirección" value={composeDireccion(inmueble).full} />
        </div>

        {/* Asegurado */}
        <div style={{ backgroundColor: "#f5ebef", borderRadius: "8px", padding: "20px" }}>
          <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#C2A378", marginBottom: "12px" }}>Asegurado</div>
          <SummaryRow label="Nombre" value={`${asegurado.nombres} ${asegurado.apellidosRazonSocial}`} />
          <SummaryRow label="Cédula" value={`${asegurado.nacionalidad}-${asegurado.cedulaRif}`} />
          <SummaryRow label="Correo" value={asegurado.email} />
          <SummaryRow label="Teléfono" value={`${asegurado.cdAreaTlf}-${asegurado.nuTlf}`} />
        </div>

        {/* Tomador */}
        <div style={{ backgroundColor: "#f5ebef", borderRadius: "8px", padding: "20px" }}>
          <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#C2A378", marginBottom: "12px" }}>Tomador</div>
          {tomadorIgual
            ? <div style={{ fontSize: "13px", color: "#7a6d74", fontStyle: "italic" }}>Mismo que el asegurado</div>
            : <>
                <SummaryRow label="Nombre" value={`${tomador.nombres} ${tomador.apellidosRazonSocial}`} />
                <SummaryRow label="Cédula" value={`${tomador.nacionalidad}-${tomador.cedulaRif}`} />
              </>
          }
        </div>

        {/* Cédula adjunta */}
        <div style={{ gridColumn: "1 / -1", backgroundColor: "#f5ebef", borderRadius: "8px", padding: "20px", display: "flex", alignItems: "center", justifyContent: "space-between", gap: "16px", flexWrap: "wrap" }}>
          <div style={{ display: "flex", alignItems: "center", gap: "14px" }}>
            {cedulaFile && cedulaMeta && cedulaMeta.mimeType !== "application/pdf" ? (
              <FileImagePreview
                file={cedulaFile}
                alt="Miniatura de la cédula adjunta"
                style={{ width: "64px", height: "44px", objectFit: "cover", borderRadius: "4px", border: "1px solid #d2c2cb", backgroundColor: "#fff" }}
              />
            ) : cedulaMeta?.mimeType === "application/pdf" ? (
              <div style={{ width: "48px", height: "44px", borderRadius: "4px", border: "1px solid #d2c2cb", backgroundColor: "#fff", display: "flex", alignItems: "center", justifyContent: "center", color: "#3A1335", fontSize: "11px", fontWeight: 700 }}>
                PDF
              </div>
            ) : null}
            <div>
              <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#C2A378", marginBottom: "2px" }}>
                Cédula de identidad adjunta
              </div>
              {cedulaMeta ? (
                <div style={{ fontSize: "13px", fontWeight: 600, color: "#1f1a1d" }}>
                  {cedulaMeta.nombreOriginal}{" "}
                  <span style={{ fontWeight: 400, color: "#7a6d74" }}>
                    ({cedulaMeta.extension.toUpperCase()} · {formatBytes(cedulaMeta.sizeBytes)})
                  </span>
                </div>
              ) : (
                <div style={{ fontSize: "13px", color: "#DC2626" }}>Sin documento adjunto</div>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={onEditCedula}
            disabled={submitting}
            style={{
              padding: "7px 14px",
              borderRadius: "4px",
              fontSize: "13px",
              fontWeight: 600,
              backgroundColor: "#fff",
              color: "#3A1335",
              border: "1.5px solid #3A1335",
              cursor: submitting ? "not-allowed" : "pointer",
            }}
          >
            Cambiar
          </button>
        </div>
      </div>

      {/* Moneda de pago (pasarela Seguros Caracas) */}
      <div style={{ marginBottom: "28px" }}>
        <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#3A1335", marginBottom: "6px" }}>
          Moneda de pago (pasarela Seguros Caracas)
        </div>
        <p style={{ fontSize: "13px", color: "#7a6d74", marginTop: 0, marginBottom: "12px" }}>
          Elija la moneda en la que desea realizar el pago al ingresar a la pasarela de Seguros Caracas.
        </p>
        <div
          role="radiogroup"
          aria-label="Moneda de pago (pasarela Seguros Caracas)"
          style={{ display: "grid", gridTemplateColumns: "1fr 1fr", gap: "12px" }}
        >
          {(
            [
              {
                code: "01" as const,
                title: "Bolívares (Bs.)",
                subtitle: "Pago en moneda nacional",
                amount:
                  typeof freq.mtPrimaBs === "number" && Number.isFinite(freq.mtPrimaBs)
                    ? formatPrima("01", freq.mtPrimaBs)
                    : null,
              },
              {
                code: "02" as const,
                title: "Dólares (USD)",
                subtitle: "Pago en divisas",
                amount:
                  typeof freq.mtPrimaUsd === "number" && Number.isFinite(freq.mtPrimaUsd)
                    ? formatPrima("02", freq.mtPrimaUsd)
                    : null,
              },
            ] as const
          ).map((opt) => {
            const active = cdMonedaPago === opt.code;
            return (
              <button
                key={opt.code}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={submitting}
                onClick={() => onChangeMonedaPago(opt.code)}
                style={{
                  textAlign: "left",
                  padding: "16px 18px",
                  borderRadius: "8px",
                  border: `2px solid ${active ? "#3A1335" : "#d2c2cb"}`,
                  backgroundColor: active ? "#f5ebef" : "#fff",
                  cursor: submitting ? "not-allowed" : "pointer",
                  opacity: submitting ? 0.65 : 1,
                  transition: "all 140ms ease",
                  display: "flex",
                  flexDirection: "column",
                  gap: "4px",
                }}
              >
                <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "8px" }}>
                  <span style={{ fontSize: "15px", fontWeight: 700, color: active ? "#3A1335" : "#1f1a1d" }}>
                    {opt.title}
                  </span>
                  <span
                    aria-hidden="true"
                    style={{
                      width: "18px",
                      height: "18px",
                      borderRadius: "50%",
                      border: `2px solid ${active ? "#3A1335" : "#d2c2cb"}`,
                      backgroundColor: active ? "#3A1335" : "transparent",
                      boxShadow: active ? "inset 0 0 0 3px #f5ebef" : "none",
                      flexShrink: 0,
                    }}
                  />
                </div>
                <span style={{ fontSize: "12px", color: "#7a6d74" }}>{opt.subtitle}</span>
                {opt.amount && (
                  <span style={{ fontSize: "16px", fontWeight: 700, color: "#3A1335", marginTop: "6px" }}>
                    {opt.amount}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      </div>

      {error && (
        <div style={{ padding: "14px 18px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: "6px", color: "#DC2626", fontSize: "14px", marginBottom: "20px" }}>
          {error}
        </div>
      )}

      {captchaRequired && (
        <div style={{ marginBottom: "20px" }}>
          <Label>Verificación de seguridad</Label>
          <Turnstile
            siteKey={TURNSTILE_SITE_KEY}
            action="emitir_hogar"
            onToken={setCaptchaToken}
            resetSignal={captchaReset}
          />
        </div>
      )}

      {SC_AMBIENTE !== "pruebas" && !SC_DEMO && (
        <div style={{ padding: "14px 18px", backgroundColor: "#fffbeb", border: "1px solid #fde68a", borderRadius: "6px", fontSize: "13px", color: "#92400e", marginBottom: "24px" }}>
          ⚠ Al confirmar se emitirá una <strong>póliza real</strong> en Seguros Caracas. Esta acción no se puede deshacer.
        </div>
      )}

      <div style={{ display: "flex", justifyContent: "space-between" }}>
        <button onClick={onBack} disabled={submitting} style={{ display: "inline-flex", alignItems: "center", gap: "6px", padding: "11px 20px", borderRadius: "4px", fontSize: "14px", fontWeight: 600, backgroundColor: "transparent", color: "#3A1335", border: "1.5px solid #3A1335", cursor: "pointer" }}>
          <ArrowLeftIcon /> Atrás
        </button>
        <button onClick={emitir} disabled={submitDisabled} style={{
          display: "inline-flex", alignItems: "center", gap: "8px",
          padding: "11px 28px", borderRadius: "4px", fontSize: "14px", fontWeight: 700,
          backgroundColor: submitDisabled ? "#7a6d74" : "#C2A378",
          color: "#fff", border: "none", cursor: submitting ? "wait" : submitDisabled ? "not-allowed" : "pointer",
          transition: "background-color 140ms ease",
        }}>
          {submitting ? "Emitiendo póliza…" : SC_DEMO ? "Validar y ver JSON" : "Emitir póliza"} {!submitting && <ArrowRightIcon />}
        </button>
      </div>
    </div>
  );
}

// ─── Page ────────────────────────────────────────────────────────────────────

export default function EmitirPage() {
  const [step, setStep] = useState(1);
  const [plan, setPlan] = useState<Propuesta | null>(null);
  const [freq, setFreq] = useState<FrecuenciaPago | null>(null);
  const [cdMonedaPago, setCdMonedaPago] = useState<CdMonedaPago>("02");
  const [inmueble, setInmueble] = useState<HogarFormState["inmueble"] | null>(null);
  const [asegurado, setAsegurado] = useState<PersonaFormState | null>(null);
  const [tomador, setTomador] = useState<PersonaFormState | null>(null);
  const [tomadorIgual, setTomadorIgual] = useState(true);
  const [cedulaFile, setCedulaFile] = useState<File | null>(null);
  const [cedulaMeta, setCedulaMeta] = useState<CedulaValidationOk | null>(null);
  const [polizaEmitted, setPolizaEmitted] = useState(false);
  const [submittingEmision, setSubmittingEmision] = useState(false);

  // Shared SC catalogs cached across steps (also used by test-only autofill).
  const [propuestas, setPropuestas] = useState<Propuesta[]>([]);
  const [propuestasLoading, setPropuestasLoading] = useState(SC_ENABLED || SC_DEMO);
  const [propuestasError, setPropuestasError] = useState("");
  const [propuestasAttempt, setPropuestasAttempt] = useState(0);

  const [listas, setListas] = useState<ListasInicialesOk | null>(null);
  const [listasLoading, setListasLoading] = useState(SC_ENABLED || SC_DEMO);
  const [listasError, setListasError] = useState("");
  const [listasAttempt, setListasAttempt] = useState(0);

  const [cachedCiudades, setCachedCiudades] = useState<CiudadesOk["ciudades"]>([]);
  const [cachedSectores, setCachedSectores] = useState<SectoresOk["sectores"]>([]);

  const [autofilling, setAutofilling] = useState(false);
  const [autofillError, setAutofillError] = useState("");

  useEffect(() => {
    if (!SC_ENABLED && !SC_DEMO) return;
    let cancelled = false;
    scClient.getPropuestas()
      .then((r) => {
        if (cancelled) return;
        const list =
          r.ok && r.data && typeof r.data === "object" && "propuestas" in r.data
            ? (r.data as { propuestas?: unknown }).propuestas
            : null;
        if (Array.isArray(list)) {
          setPropuestas(list as PropuestasOk["propuestas"]);
          setPropuestasError("");
        } else {
          setPropuestasError("No se pudieron cargar los planes. " + scResultMessage(r));
        }
      })
      .catch(() => {
        if (!cancelled) setPropuestasError("Error al conectar con Seguros Caracas.");
      })
      .finally(() => {
        if (!cancelled) setPropuestasLoading(false);
      });
    return () => { cancelled = true; };
  }, [propuestasAttempt]);

  useEffect(() => {
    if (!SC_ENABLED && !SC_DEMO) return;
    let cancelled = false;
    scClient.getListasIniciales()
      .then((r) => {
        if (cancelled) return;
        const data = r.ok && r.data && typeof r.data === "object" ? (r.data as Partial<ListasInicialesOk>) : null;
        if (data && Array.isArray(data.estados) && Array.isArray(data.indoles)) {
          setListas({
            cdError: 0,
            estados: data.estados,
            indoles: data.indoles,
            paises: Array.isArray(data.paises) ? data.paises : [],
          });
          setListasError("");
        } else {
          setListasError("No se pudieron cargar los catálogos. " + scResultMessage(r));
        }
      })
      .catch(() => {
        if (!cancelled) setListasError("No se pudieron cargar los catálogos de Seguros Caracas.");
      })
      .finally(() => {
        if (!cancelled) setListasLoading(false);
      });
    return () => { cancelled = true; };
  }, [listasAttempt]);

  const retryPropuestas = () => {
    setPropuestasError("");
    setPropuestasLoading(true);
    setPropuestasAttempt((n) => n + 1);
  };

  const retryListas = () => {
    setListasError("");
    setListasLoading(true);
    setListasAttempt((n) => n + 1);
  };

  const canNavigateTo = (stepId: number): boolean => {
    if (polizaEmitted || submittingEmision) return false;
    switch (stepId) {
      case 1: return true;
      case 2: return Boolean(plan && freq);
      case 3: return Boolean(plan && freq && inmueble);
      case 4: return Boolean(plan && freq && inmueble && asegurado);
      case 5: return Boolean(plan && freq && inmueble && asegurado && tomador);
      case 6: return Boolean(plan && freq && inmueble && asegurado && tomador && cedulaFile && cedulaMeta);
      default: return false;
    }
  };

  const handleTestAutofill = async () => {
    if (!isTestAutofillAllowed(SC_AMBIENTE) || polizaEmitted || submittingEmision || autofilling) return;
    setAutofillError("");

    setAutofilling(true);
    try {
      if (propuestasLoading || listasLoading) {
        setAutofillError("Los planes y catálogos aún están cargando. Espere un momento y vuelva a intentar.");
        return;
      }
      if (propuestasError || !Array.isArray(propuestas) || propuestas.length === 0) {
        setAutofillError("No se pudieron cargar los planes de Seguros Caracas. Reintente antes de autocompletar.");
        return;
      }
      if (
        listasError ||
        !listas ||
        !Array.isArray(listas.estados) ||
        listas.estados.length === 0 ||
        !Array.isArray(listas.indoles) ||
        listas.indoles.length === 0
      ) {
        setAutofillError("No se pudieron cargar los catálogos iniciales de Seguros Caracas. Reintente antes de autocompletar.");
        return;
      }

      const propuesta = propuestas[0];
      if (!propuesta || !Array.isArray(propuesta.frecuencias)) {
        setAutofillError("El plan disponible no tiene frecuencias de pago configuradas.");
        return;
      }
      const frecuencia = pickPreferredFrecuencia(propuesta.frecuencias);
      if (!frecuencia) {
        setAutofillError("El plan disponible no tiene frecuencias de pago configuradas.");
        return;
      }

      const estado = pickBestCatalogItem(listas.estados, PREFERRED_ESTADO_PATTERNS);
      const indole = pickBestCatalogItem(listas.indoles, PREFERRED_INDOLE_PATTERNS);
      if (!estado || !indole) {
        setAutofillError("Los catálogos iniciales no contienen estados o índoles válidos.");
        return;
      }

      const ciudadesRes = await scClient.getCiudades(estado.codigo);
      const rawCiudadesCandidate =
        ciudadesRes.ok && ciudadesRes.data && typeof ciudadesRes.data === "object" && "ciudades" in ciudadesRes.data
          ? (ciudadesRes.data as { ciudades?: unknown }).ciudades
          : null;
      if (!Array.isArray(rawCiudadesCandidate)) {
        setAutofillError("No se pudieron cargar las ciudades de Seguros Caracas. " + scResultMessage(ciudadesRes));
        return;
      }

      const rawCiudades = rawCiudadesCandidate as CiudadesOk["ciudades"];
      const fallbackCiudad: Ciudad = { codigo: "-1", descripcion: "SIN CIUDAD", x: "0", y: "0" };
      const resolvedCiudades = rawCiudades.length > 0 ? rawCiudades : [fallbackCiudad];
      const ciudad = pickBestCatalogItem(resolvedCiudades, PREFERRED_CIUDAD_PATTERNS) ?? resolvedCiudades[0]!;

      const sectoresRes = await scClient.getSectores(estado.codigo, ciudad.codigo);
      const rawSectoresCandidate =
        sectoresRes.ok && sectoresRes.data && typeof sectoresRes.data === "object" && "sectores" in sectoresRes.data
          ? (sectoresRes.data as { sectores?: unknown }).sectores
          : null;
      if (!Array.isArray(rawSectoresCandidate)) {
        setAutofillError("No se pudieron cargar los sectores de Seguros Caracas. " + scResultMessage(sectoresRes));
        return;
      }

      const resolvedSectores = rawSectoresCandidate as SectoresOk["sectores"];
      if (resolvedSectores.length === 0) {
        setAutofillError("No se encontraron sectores disponibles para el estado y ciudad seleccionados.");
        return;
      }
      const sector = resolvedSectores[0]!;

      const nextInmueble: HogarFormState["inmueble"] = {
        ...TEST_INMUEBLE_BASE,
        cdEstado: estado.codigo,
        deEstado: estado.descripcion,
        cdCiudad: ciudad.codigo,
        deCiudad: ciudad.descripcion,
        cdSector: sector.codigo,
        deSector: sector.descripcion,
        cdPostal: ciudad.cdPostal || TEST_INMUEBLE_BASE.cdPostal,
        x: sector.x || ciudad.x || "",
        y: sector.y || ciudad.y || "",
        cdIndole: indole.codigo,
      };

      const nextAsegurado: PersonaFormState = {
        ...TEST_ASEGURADO_PRESET,
        estado: estado.descripcion || TEST_ASEGURADO_PRESET.estado,
        ciudad:
          ciudad.descripcion && ciudad.descripcion.toUpperCase() !== "SIN CIUDAD"
            ? ciudad.descripcion
            : estado.descripcion || TEST_ASEGURADO_PRESET.ciudad,
      };

      const testFile = createTestCedulaFile();
      const testMeta = await validateCedulaFileClient(testFile, CEDULA_DEFAULT_MAX_BYTES);
      if (!testMeta.ok) {
        setAutofillError("No se pudo validar la cédula de prueba: " + testMeta.message);
        return;
      }

      setPlan(propuesta);
      setFreq(frecuencia);
      setCdMonedaPago(defaultMonedaPagoForPlan(propuesta.cdMoneda));
      setCachedCiudades(resolvedCiudades);
      setCachedSectores(resolvedSectores);
      setInmueble(nextInmueble);
      setAsegurado(nextAsegurado);
      setTomadorIgual(true);
      setTomador({ ...PERSONA_EMPTY });
      setCedulaFile(testFile);
      setCedulaMeta(testMeta);
      setStep(6);
    } catch {
      setAutofillError("Error de conexión al cargar los catálogos de prueba.");
    } finally {
      setAutofilling(false);
    }
  };

  if (!SC_ENABLED && !SC_DEMO) return (
    <div style={{ minHeight: "100dvh", backgroundColor: "#fff7f9" }}>
      <EnvBanner />
      <PendingActivation
        title="Módulo de emisión HOGAR — pendiente de activación"
        description="Este módulo consume el servicio web Convenios HOGAR de Seguros Caracas. Se activará en cuanto se reciban el código de productor (cdProductor), el código de convenio (cdConvenio) y la autorización de las IP de egreso de Cabal."
        flow={[
          "Plan (consultarPropuestas)",
          "Inmueble (consultarListasIniciales / consultarCiudades / consultarSectores)",
          "Asegurado (consultarCliente)",
          "Tomador",
          "Cédula (documento de identidad)",
          "Confirmar (suscribir)",
        ]}
      />
    </div>
  );

  const showTestAutofill = isTestAutofillAllowed(SC_AMBIENTE) && !polizaEmitted;

  return (
    <div style={{ minHeight: "100dvh", backgroundColor: "#fff7f9" }}>
      <EnvBanner />
      <DemoBanner />
      {/* Nav */}
      <nav style={{ backgroundColor: "#3A1335", padding: "14px 32px", display: "flex", alignItems: "center", justifyContent: "space-between" }}>
        <Link href="/" style={{ textDecoration: "none", color: "#fff", fontWeight: 700, fontSize: "16px", fontFamily: "var(--font-display, Georgia, serif)" }}>
          Cabal Corretaje
        </Link>
        <span style={{ fontSize: "12px", color: "rgba(255,255,255,0.6)", fontWeight: 500, letterSpacing: "0.08em", textTransform: "uppercase" }}>
          Emisión · HOGAR · Seguros Caracas
        </span>
      </nav>

      <main style={{ maxWidth: "780px", margin: "0 auto", padding: "48px 24px" }}>
        <Stepper
          current={step}
          canNavigateTo={canNavigateTo}
          onSelectStep={(stepId) => setStep(stepId)}
        />

        {showTestAutofill && (
          <div
            style={{
              marginBottom: "20px",
              padding: "14px 18px",
              borderRadius: "8px",
              backgroundColor: "#fffbeb",
              border: "1.5px dashed #d97706",
              display: "flex",
              flexDirection: "column",
              gap: "8px",
            }}
          >
            <div style={{ display: "flex", alignItems: "center", justifyContent: "space-between", gap: "12px", flexWrap: "wrap" }}>
              <div>
                <div style={{ fontSize: "11px", fontWeight: 700, textTransform: "uppercase", letterSpacing: "0.08em", color: "#92400e" }}>
                  Solo ambiente de pruebas
                </div>
                <div style={{ fontSize: "13px", color: "#78350f" }}>
                  Llena todos los pasos con códigos reales de Seguros Caracas y una cédula PNG de prueba.
                </div>
              </div>
              <button
                type="button"
                disabled={autofilling || submittingEmision}
                onClick={() => { void handleTestAutofill(); }}
                style={{
                  padding: "9px 16px",
                  borderRadius: "4px",
                  fontSize: "13px",
                  fontWeight: 700,
                  backgroundColor: autofilling ? "#b45309" : submittingEmision ? "#d2c2cb" : "#d97706",
                  color: "#fff",
                  border: "none",
                  cursor: autofilling ? "wait" : submittingEmision ? "not-allowed" : "pointer",
                  whiteSpace: "nowrap",
                }}
              >
                {autofilling ? "Cargando catálogos..." : "Autocompletar datos de prueba"}
              </button>
            </div>
            {autofillError && (
              <div role="alert" style={{ fontSize: "12.5px", color: "#DC2626", fontWeight: 500 }}>
                {autofillError}
              </div>
            )}
          </div>
        )}

        <div style={{ backgroundColor: "#fff", borderRadius: "12px", padding: "36px", border: "1px solid #d2c2cb", boxShadow: "0 2px 8px rgba(58,19,53,0.06)" }}>
          {step === 1 && (
            <StepPlan
              propuestas={propuestas}
              loading={propuestasLoading}
              error={propuestasError}
              onRetry={retryPropuestas}
              initialPlan={plan}
              initialFreq={freq}
              onNext={(p, f) => {
                const isNewPlan = !plan || plan.cdOpcion !== p.cdOpcion || plan.cdMoneda !== p.cdMoneda;
                setPlan(p);
                setFreq(f);
                if (isNewPlan) {
                  setCdMonedaPago(defaultMonedaPagoForPlan(p.cdMoneda));
                }
                setStep(2);
              }}
            />
          )}
          {step === 2 && (
            <StepInmueble
              listas={listas}
              loadingListas={listasLoading}
              listasError={listasError}
              onRetryListas={retryListas}
              initialInmueble={inmueble}
              initialCiudades={cachedCiudades}
              initialSectores={cachedSectores}
              onNext={(i, nextCiudades, nextSectores) => {
                setInmueble(i);
                setCachedCiudades(nextCiudades);
                setCachedSectores(nextSectores);
                setStep(3);
              }}
              onBack={() => setStep(1)}
            />
          )}
          {step === 3 && (
            <StepAsegurado
              initialAsegurado={asegurado}
              onNext={(a) => { setAsegurado(a); setStep(4); }}
              onBack={() => setStep(2)}
            />
          )}
          {step === 4 && asegurado && (
            <StepTomador
              asegurado={asegurado}
              initialTomador={tomador}
              initialIgual={tomadorIgual}
              onNext={(t, igual) => { setTomador(t); setTomadorIgual(igual); setStep(5); }}
              onBack={() => setStep(3)}
            />
          )}
          {step === 5 && (
            <StepCedula
              initialFile={cedulaFile}
              initialMeta={cedulaMeta}
              onNext={(f, m) => { setCedulaFile(f); setCedulaMeta(m); setStep(6); }}
              onBack={() => setStep(4)}
            />
          )}
          {step === 6 && plan && freq && inmueble && asegurado && tomador && cedulaFile && cedulaMeta && (
            <StepConfirmar
              plan={plan}
              freq={freq}
              cdMonedaPago={cdMonedaPago}
              onChangeMonedaPago={setCdMonedaPago}
              inmueble={inmueble}
              asegurado={asegurado}
              tomador={tomador}
              tomadorIgual={tomadorIgual}
              cedulaFile={cedulaFile}
              cedulaMeta={cedulaMeta}
              polizaEmitted={polizaEmitted}
              onEditCedula={() => setStep(5)}
              onBack={() => setStep(5)}
              onPolizaEmitted={() => setPolizaEmitted(true)}
              onSubmittingChange={setSubmittingEmision}
            />
          )}
        </div>
      </main>

      <style>{`
        select option { color: #1f1a1d; }
        * { box-sizing: border-box; }
      `}</style>
    </div>
  );
}
