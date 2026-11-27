"use client";

import { useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";

export function AccessKeyForm() {
  const router = useRouter();
  const [clave, setClave] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState("");

  const onSubmit = async (e: FormEvent) => {
    e.preventDefault();
    const trimmed = clave.trim();
    if (!trimmed) {
      setError("Ingrese la clave de acceso.");
      return;
    }
    setSubmitting(true);
    setError("");
    try {
      const res = await fetch("/api/emitir/acceso", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        credentials: "same-origin",
        body: JSON.stringify({ clave: trimmed }),
      });
      if (res.ok) {
        router.push("/emitir");
        router.refresh();
        return;
      }
      if (res.status === 429) {
        setError("Demasiados intentos fallidos. Por favor espere unos minutos e intente nuevamente.");
      } else if (res.status === 401) {
        setError("Clave de acceso incorrecta.");
      } else {
        setError("No se pudo validar el acceso. Intente nuevamente.");
      }
    } catch {
      setError("Error de conexión al validar el acceso.");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <form onSubmit={onSubmit} style={{ marginTop: 24, textAlign: "left" }}>
      <label
        htmlFor="emitir-access-key"
        style={{
          display: "block",
          fontSize: 11,
          fontWeight: 600,
          letterSpacing: "0.08em",
          textTransform: "uppercase",
          color: "#7a6d74",
          marginBottom: 6,
        }}
      >
        Clave de acceso
      </label>
      <div style={{ display: "flex", gap: 8 }}>
        <input
          id="emitir-access-key"
          type="password"
          autoComplete="off"
          value={clave}
          disabled={submitting}
          onChange={(e) => {
            setClave(e.target.value);
            if (error) setError("");
          }}
          placeholder="Ingrese la clave privada"
          style={{
            flex: 1,
            padding: "10px 12px",
            borderRadius: 4,
            border: "1.5px solid #d2c2cb",
            fontSize: 14,
            color: "#1f1a1d",
            backgroundColor: "#fff",
            outline: "none",
          }}
        />
        <button
          type="submit"
          disabled={submitting}
          style={{
            padding: "10px 20px",
            borderRadius: 4,
            backgroundColor: submitting ? "#7a6d74" : "#3A1335",
            color: "#fff",
            fontSize: 14,
            fontWeight: 600,
            border: "none",
            cursor: submitting ? "wait" : "pointer",
            whiteSpace: "nowrap",
          }}
        >
          {submitting ? "Verificando…" : "Ingresar"}
        </button>
      </div>
      {error && (
        <p role="alert" style={{ marginTop: 8, fontSize: 13, color: "#DC2626" }}>
          {error}
        </p>
      )}
    </form>
  );
}
