import "server-only";

import { intakeSync, isProd, segurosCaracas } from "@/lib/security/env";
import {
  executeIntakeSync,
  type IntakeSyncPayload,
  type IntakeSyncResult,
} from "./intake-sync-core";

export type { IntakeSyncResult } from "./intake-sync-core";

/**
 * Post-emission sync to Cabal's internal review queue.
 * Disabled by default (`INTAKE_SYNC_ENABLED=false`) and gated on production
 * environment (`SC_AMBIENTE === "produccion"`, unless `INTAKE_SYNC_ALLOW_PRUEBAS=true`).
 */
export async function syncEmittedPolicyToIntake(
  payload: IntakeSyncPayload
): Promise<IntakeSyncResult> {
  return executeIntakeSync(
    {
      enabled: intakeSync.enabled,
      allowPruebas: intakeSync.allowPruebas,
      url: intakeSync.url,
      token: intakeSync.token,
      cfAccessClientId: intakeSync.cfAccessClientId,
      cfAccessClientSecret: intakeSync.cfAccessClientSecret,
      timeoutMs: intakeSync.timeoutMs,
      isProd,
      ambiente: segurosCaracas.ambiente,
    },
    payload
  );
}
