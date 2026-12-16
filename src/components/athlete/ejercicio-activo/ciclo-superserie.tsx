// <CicloSuperserie> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { Check, TriangleAlert } from "@/components/athlete/icons";
import { faltaRpeObligatorio } from "@/store/use-athlete-store";
import { resolverDescansoRondaSuperserie, RPE_OBLIGATORIO_ERROR_ID, SS_CAMPOS_ERROR_ID } from "./helpers";
import { ListaSuperserie } from "./lista-superserie";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function CicloSuperserie({ vm }: { vm: EjercicioActivoVM }) {
  const {
    isOnline, atypicalPrompt, setAtypicalPrompt, ejercicioEstaBloqueado,
    handleRegistrarVueltaSuperserie, ssSplitByEx, ssIzqByEx, justLogged,
    ejecutarRegistroConFeedback, ej, ssGrupo, ssEjercicios, totalVueltasSS, vueltaActivaSS,
    ssCamposInvalidos, rpeValidationError, rpeValidationExId,
  } = vm;
  if (vueltaActivaSS === null) return null; // el padre solo lo monta con vueltaActivaSS !== null
  // GOZS-1579: el aviso solo se ve si lo disparó esta vuelta y mientras a algún ejercicio le falte el RPE obligatorio.
  const faltaRpeEnVuelta = ssEjercicios.some((item) => item.id === rpeValidationExId) && ssEjercicios.some((item) => {
    const st = item.series.find((s) => s.numero_serie === vueltaActivaSS);
    return Boolean(st && !st.completada && faltaRpeObligatorio(item, st));
  });
  return (
    <section
      className="a-setcard a-ss-cycle"
      aria-label={`Vuelta ${vueltaActivaSS} de ${totalVueltasSS}`}
      data-testid={`ss-cycle-card-${ssGrupo}-${vueltaActivaSS}`}
    >
      <ListaSuperserie vm={vm} />

      {atypicalPrompt && (
        <div
          className="a-kgwarn"
          role="alert"
          id="kgWarnSS"
          data-testid="atypical-confirmation-dialog"
          data-zona={atypicalPrompt.zona}
        >
          {atypicalPrompt.encabezado && (
            <b className="a-t-bs" style={{ display: "flex", gap: 6, alignItems: "center" }}>
              <TriangleAlert width={16} height={16} className="a-i" />{" "}
              {atypicalPrompt.exerciseName ? `${atypicalPrompt.exerciseName}: ` : ""}
              {atypicalPrompt.encabezado}
            </b>
          )}
          <span
            className={atypicalPrompt.encabezado ? "a-t-sec" : "a-t-bs"}
            style={!atypicalPrompt.encabezado ? { display: "flex", gap: 6, alignItems: "center" } : undefined}
          >
            {!atypicalPrompt.encabezado && <TriangleAlert width={16} height={16} className="a-i" />}
            {!atypicalPrompt.encabezado && atypicalPrompt.exerciseName ? `${atypicalPrompt.exerciseName}: ` : ""}
            {atypicalPrompt.mensaje}
          </span>
          <div className="a-two">
            <button
              type="button"
              className="a-mini a-ghost"
              onClick={() => setAtypicalPrompt(null)}
              data-testid="atypical-corregir-btn"
            >
              Corregir
            </button>
            <button
              type="button"
              className="a-mini"
              data-testid="atypical-confirmar-btn"
              onClick={() => {
                const entradas: Record<
                  string,
                  { pesoKg: number; reps: number; parUni?: { D: { kg: number; reps: number }; I: { kg: number; reps: number } } }
                > = {};
                for (const item of ssEjercicios) {
                  const st = item.series.find((s) => s.numero_serie === vueltaActivaSS);
                  if (!st || st.completada) continue;
                  const itemUni = Boolean(item.es_unilateral);
                  const itemSplit = Boolean(ssSplitByEx[item.id]);
                  const izq = ssIzqByEx[item.id] ?? { kg: st.peso_kg, reps: st.reps_hechas };
                  if (itemUni) {
                    const par = itemSplit
                      ? { D: { kg: st.peso_kg, reps: st.reps_hechas }, I: izq }
                      : { D: { kg: st.peso_kg, reps: st.reps_hechas }, I: { kg: st.peso_kg, reps: st.reps_hechas } };
                    entradas[item.id] = {
                      pesoKg: Math.max(par.D.kg, par.I.kg),
                      reps: Math.max(par.D.reps, par.I.reps),
                      parUni: par,
                    };
                  } else {
                    entradas[item.id] = { pesoKg: st.peso_kg, reps: st.reps_hechas };
                  }
                }
                ejecutarRegistroConFeedback(() => {
                  setAtypicalPrompt(null);
                  handleRegistrarVueltaSuperserie(ssEjercicios, vueltaActivaSS, entradas, true);
                });
              }}
            >
              Sí, es correcto
            </button>
          </div>
        </div>
      )}

      <div className="a-ss-sticky-cta" data-testid="ss-sticky-cta">
        {/* GOZS-1382 (C3): explica por qué el CTA está deshabilitado; los campos inválidos lo referencian. */}
        {ssCamposInvalidos && (
          <p id={SS_CAMPOS_ERROR_ID} className="a-ferr a-t-sec mb-2" role="status" data-testid="ss-campos-error">
            Completá peso y reps (1 o más) en cada ejercicio para registrar la vuelta.
          </p>
        )}
        {rpeValidationError && faltaRpeEnVuelta && (
          <p id={RPE_OBLIGATORIO_ERROR_ID} className="a-ferr a-t-sec mb-2" role="alert" data-testid="rpe-obligatorio-error">
            {rpeValidationError}
          </p>
        )}
        <button
          type="button"
          className="a-btn a-gym a-pill"
          disabled={ejercicioEstaBloqueado || ssCamposInvalidos}
          aria-describedby={ssCamposInvalidos ? SS_CAMPOS_ERROR_ID : undefined}
          data-testid="registrar-serie-btn"
          data-just-logged={justLogged ? "true" : undefined}
          aria-busy={justLogged || undefined}
          onClick={() => {
            if (ssCamposInvalidos || justLogged) return;
            const entradas: Record<
              string,
              { pesoKg: number; reps: number; parUni?: { D: { kg: number; reps: number }; I: { kg: number; reps: number } } }
            > = {};
            for (const item of ssEjercicios) {
              const st = item.series.find((s) => s.numero_serie === vueltaActivaSS);
              if (!st || st.completada) continue;
              const itemUni = Boolean(item.es_unilateral);
              const itemSplit = Boolean(ssSplitByEx[item.id]);
              const izq = ssIzqByEx[item.id] ?? { kg: st.peso_kg, reps: st.reps_hechas };
              if (itemUni) {
                const par = itemSplit
                  ? { D: { kg: st.peso_kg, reps: st.reps_hechas }, I: izq }
                  : { D: { kg: st.peso_kg, reps: st.reps_hechas }, I: { kg: st.peso_kg, reps: st.reps_hechas } };
                entradas[item.id] = {
                  pesoKg: Math.max(par.D.kg, par.I.kg),
                  reps: Math.max(par.D.reps, par.I.reps),
                  parUni: par,
                };
              } else {
                entradas[item.id] = { pesoKg: st.peso_kg, reps: st.reps_hechas };
              }
            }
            ejecutarRegistroConFeedback(() => handleRegistrarVueltaSuperserie(ssEjercicios, vueltaActivaSS, entradas, false));
          }}
        >
          {justLogged ? (
            isOnline ? "✓ Serie guardada" : "✓ Guardada local"
          ) : (
            <>
              <Check width={18} height={18} className="a-i" />{" "}
              {`Registrar vuelta ${vueltaActivaSS} · ${resolverDescansoRondaSuperserie(ssEjercicios, ej.descanso_segundos)} s`}
            </>
          )}
        </button>
      </div>
    </section>
  );
}
