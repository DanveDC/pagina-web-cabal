"use client";

import { useState, type ReactNode } from "react";
import { Car, HeartPulse, Plane } from "lucide-react";
import {
  COTIZADORES_FORMS,
  createAllInitialValues,
  createInitialFormValues,
  type CotizadorField,
  type CotizadorFormId,
  type FormValues,
} from "@/lib/cotizadores-forms";

const TAB_ICONS: Record<CotizadorFormId, ReactNode> = {
  auto: <Car className="h-4 w-4 shrink-0" aria-hidden="true" />,
  personas: <HeartPulse className="h-4 w-4 shrink-0" aria-hidden="true" />,
  viajes: <Plane className="h-4 w-4 shrink-0" aria-hidden="true" />,
};

export function CotizadoresSection() {
  const [activeTab, setActiveTab] = useState<CotizadorFormId>("auto");
  const [valuesByForm, setValuesByForm] = useState<
    Record<CotizadorFormId, FormValues>
  >(createAllInitialValues);

  const activeForm =
    COTIZADORES_FORMS.find((form) => form.id === activeTab) ??
    COTIZADORES_FORMS[0];
  const activeValues = valuesByForm[activeForm.id];

  const handleTextChange = (fieldName: string, value: string) => {
    setValuesByForm((prev) => ({
      ...prev,
      [activeForm.id]: {
        ...prev[activeForm.id],
        [fieldName]: value,
      },
    }));
  };

  const handleCheckboxToggle = (fieldName: string, option: string) => {
    setValuesByForm((prev) => {
      const current = prev[activeForm.id][fieldName];
      const list = Array.isArray(current) ? current : [];
      const next = list.includes(option)
        ? list.filter((item) => item !== option)
        : [...list, option];

      return {
        ...prev,
        [activeForm.id]: {
          ...prev[activeForm.id],
          [fieldName]: next,
        },
      };
    });
  };

  const handleClearForm = () => {
    setValuesByForm((prev) => ({
      ...prev,
      [activeForm.id]: createInitialFormValues(activeForm),
    }));
  };

  const renderField = (field: CotizadorField) => {
    const fieldId = `cotizador-${activeForm.id}-${field.name}`;
    const rawValue = activeValues[field.name];

    if (field.type === "checkbox" && field.options) {
      const selected = Array.isArray(rawValue) ? rawValue : [];
      const useTwoCols = field.options.length > 3;

      return (
        <fieldset
          key={field.name}
          className="rounded-lg border border-[#d2c2cb]/70 bg-[#fff7f9]/40 p-5"
        >
          <legend className="px-1 text-sm font-semibold text-[#1f1a1d]">
            {field.label}
            {field.required && (
              <span className="ml-1 text-[#DC2626]" aria-hidden="true">
                *
              </span>
            )}
          </legend>
          {field.description && (
            <p className="mt-1 text-xs leading-relaxed text-[#4e444b]">
              {field.description}
            </p>
          )}
          <div
            className={`mt-3 grid gap-2.5 ${
              useTwoCols ? "grid-cols-1 sm:grid-cols-2" : "grid-cols-1"
            }`}
          >
            {field.options.map((option, idx) => {
              const optionId = `${fieldId}-${idx}`;
              const checked = selected.includes(option);

              return (
                <label
                  key={option}
                  htmlFor={optionId}
                  className={`flex cursor-pointer items-center gap-3 rounded-md border px-3.5 py-2.5 text-sm transition-colors ${
                    checked
                      ? "border-[#3A1335] bg-[#fbf1f5] font-medium text-[#3A1335]"
                      : "border-[#d2c2cb] bg-white text-[#1f1a1d] hover:border-[#3A1335]/50"
                  }`}
                >
                  <input
                    id={optionId}
                    type="checkbox"
                    name={`${activeForm.id}-${field.name}`}
                    value={option}
                    checked={checked}
                    onChange={() => handleCheckboxToggle(field.name, option)}
                    className="h-4 w-4 shrink-0 cursor-pointer rounded border-[#d2c2cb] accent-[#3A1335]"
                  />
                  <span className="leading-snug">{option}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    }

    if (field.type === "radio" && field.options) {
      const selected = typeof rawValue === "string" ? rawValue : "";

      return (
        <fieldset
          key={field.name}
          className="rounded-lg border border-[#d2c2cb]/70 bg-[#fff7f9]/40 p-5"
        >
          <legend className="px-1 text-sm font-semibold text-[#1f1a1d]">
            {field.label}
            {field.required && (
              <span className="ml-1 text-[#DC2626]" aria-hidden="true">
                *
              </span>
            )}
          </legend>
          {field.description && (
            <p className="mt-1 text-xs leading-relaxed text-[#4e444b]">
              {field.description}
            </p>
          )}
          <div className="mt-3 flex flex-wrap gap-3">
            {field.options.map((option, idx) => {
              const optionId = `${fieldId}-${idx}`;
              const checked = selected === option;

              return (
                <label
                  key={option}
                  htmlFor={optionId}
                  className={`flex min-w-[120px] cursor-pointer items-center gap-3 rounded-md border px-4 py-2.5 text-sm transition-colors ${
                    checked
                      ? "border-[#3A1335] bg-[#fbf1f5] font-medium text-[#3A1335]"
                      : "border-[#d2c2cb] bg-white text-[#1f1a1d] hover:border-[#3A1335]/50"
                  }`}
                >
                  <input
                    id={optionId}
                    type="radio"
                    name={`${activeForm.id}-${field.name}`}
                    value={option}
                    checked={checked}
                    onChange={() => handleTextChange(field.name, option)}
                    className="h-4 w-4 shrink-0 cursor-pointer accent-[#3A1335]"
                  />
                  <span>{option}</span>
                </label>
              );
            })}
          </div>
        </fieldset>
      );
    }

    const stringValue = typeof rawValue === "string" ? rawValue : "";

    if (field.type === "textarea") {
      return (
        <div
          key={field.name}
          className="rounded-lg border border-[#d2c2cb]/70 bg-white p-5"
        >
          <label
            htmlFor={fieldId}
            className="block text-sm font-semibold text-[#1f1a1d]"
          >
            {field.label}
            {field.required && (
              <span className="ml-1 text-[#DC2626]" aria-hidden="true">
                *
              </span>
            )}
          </label>
          {field.description && (
            <p className="mt-1 text-xs leading-relaxed text-[#4e444b]">
              {field.description}
            </p>
          )}
          <textarea
            id={fieldId}
            name={field.name}
            rows={4}
            required={field.required}
            value={stringValue}
            placeholder={field.placeholder ?? "Tu respuesta"}
            onChange={(e) => handleTextChange(field.name, e.target.value)}
            className="mt-3 w-full resize-y rounded-md border border-[#d2c2cb] bg-[#fff7f9]/30 px-3.5 py-2.5 text-sm text-[#1f1a1d] placeholder:text-[#80747b] transition-colors focus:border-[#3A1335] focus:bg-white focus:outline-none"
          />
        </div>
      );
    }

    return (
      <div
        key={field.name}
        className="rounded-lg border border-[#d2c2cb]/70 bg-white p-5"
      >
        <label
          htmlFor={fieldId}
          className="block text-sm font-semibold text-[#1f1a1d]"
        >
          {field.label}
          {field.required && (
            <span className="ml-1 text-[#DC2626]" aria-hidden="true">
              *
            </span>
          )}
        </label>
        {field.description && (
          <p className="mt-1 text-xs leading-relaxed text-[#4e444b]">
            {field.description}
          </p>
        )}
        <input
          id={fieldId}
          name={field.name}
          type={field.type}
          required={field.required}
          value={stringValue}
          placeholder={field.placeholder ?? "Tu respuesta"}
          onChange={(e) => handleTextChange(field.name, e.target.value)}
          className="mt-3 w-full border-0 border-b border-[#d2c2cb] bg-transparent pb-2 text-sm text-[#1f1a1d] placeholder:text-[#80747b] transition-colors focus:border-b-2 focus:border-[#3A1335] focus:outline-none"
        />
        {field.name === "correo" && (
          <p className="mt-2.5 text-xs leading-relaxed text-[#4e444b]">
            {activeForm.emailNotice}
          </p>
        )}
      </div>
    );
  };

  return (
    <section
      id="cotizadores"
      className="bg-[#fff7f9] px-4 py-20 sm:px-8 sm:py-24"
    >
      <div className="mx-auto max-w-[860px]">
        {/* Section header */}
        <div className="mb-10 text-center sm:mb-12">
          <span className="mb-3 inline-block text-[11px] font-semibold tracking-[0.15em] text-[#C2A378] uppercase">
            Cotizadores
          </span>
          <h2
            className="text-[clamp(28px,4vw,40px)] font-bold leading-tight tracking-[-0.02em] text-[#3A1335]"
            style={{ fontFamily: "var(--font-playfair, Georgia, serif)" }}
          >
            Solicite su Cotización
          </h2>
          <p className="mx-auto mt-3 max-w-[560px] text-base leading-relaxed text-[#4e444b]">
            Seleccione el ramo que desea cotizar y complete los datos
            solicitados para recibir opciones en nuestras compañías aliadas.
          </p>
        </div>

        {/* Tab bar */}
        <div
          role="tablist"
          aria-label="Formularios de cotización"
          className="mb-8 grid grid-cols-1 gap-2 rounded-xl border border-[#d2c2cb] bg-[#fbf1f5] p-1.5 sm:grid-cols-3"
        >
          {COTIZADORES_FORMS.map((form) => {
            const isActive = form.id === activeForm.id;
            return (
              <button
                key={form.id}
                type="button"
                role="tab"
                id={`tab-${form.id}`}
                aria-selected={isActive}
                aria-controls={`panel-${form.id}`}
                onClick={() => setActiveTab(form.id)}
                className={`flex cursor-pointer items-center justify-center gap-2.5 rounded-lg px-4 py-3 text-xs font-bold tracking-[0.08em] uppercase transition-all ${
                  isActive
                    ? "bg-[#3A1335] text-white shadow-sm"
                    : "bg-transparent text-[#4e444b] hover:bg-white/70 hover:text-[#3A1335]"
                }`}
              >
                {TAB_ICONS[form.id]}
                <span>{form.tabLabel}</span>
              </button>
            );
          })}
        </div>

        {/* Active form card */}
        <div
          role="tabpanel"
          id={`panel-${activeForm.id}`}
          aria-labelledby={`tab-${activeForm.id}`}
          className="overflow-hidden rounded-2xl border border-[#d2c2cb] bg-white shadow-[0_10px_40px_rgba(58,19,53,0.06)]"
        >
          {/* Top accent bar */}
          <div className="h-2 w-full bg-[#3A1335]" aria-hidden="true" />

          {/* Form header */}
          <div className="border-b border-[#d2c2cb]/70 px-6 py-7 sm:px-10 sm:py-8">
            <h3
              className="text-2xl font-bold text-[#3A1335] sm:text-[28px]"
              style={{ fontFamily: "var(--font-playfair, Georgia, serif)" }}
            >
              {activeForm.title}
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[#4e444b]">
              {activeForm.description}
            </p>
            <p className="mt-4 text-xs font-medium text-[#DC2626]">
              * Indica que la pregunta es obligatoria
            </p>
          </div>

          {/* Form body */}
          <form
            noValidate
            onSubmit={(e) => {
              e.preventDefault();
            }}
            className="px-6 py-7 sm:px-10 sm:py-8"
          >
            <div className="flex flex-col gap-5">
              {activeForm.fields.map((field) => renderField(field))}
            </div>

            {/* Footer actions */}
            <div className="mt-8 flex flex-col-reverse items-stretch justify-between gap-3 border-t border-[#d2c2cb]/70 pt-6 sm:flex-row sm:items-center">
              <button
                type="button"
                onClick={handleClearForm}
                className="cursor-pointer rounded-md border border-[#d2c2cb] bg-transparent px-5 py-3 text-xs font-semibold tracking-[0.08em] text-[#4e444b] uppercase transition-colors hover:border-[#3A1335] hover:text-[#3A1335]"
              >
                Borrar formulario
              </button>

              <button
                type="submit"
                className="cursor-pointer rounded-md bg-[#3A1335] px-8 py-3.5 text-xs font-bold tracking-[0.14em] text-white uppercase transition-colors hover:bg-[#5A1D4F]"
              >
                Enviar
              </button>
            </div>
          </form>
        </div>
      </div>
    </section>
  );
}
