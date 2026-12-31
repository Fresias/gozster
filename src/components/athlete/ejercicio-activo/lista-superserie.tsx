// <ListaSuperserie> — partido de ejercicio-activo.tsx (GOZS-1128).
import * as React from "react";
import { Check, Video } from "@/components/athlete/icons";
import { obtenerRpeExplicitoParaSerie } from "@/components/athlete/use-live-workout";
import { formatearCarga, serieDeReferencia } from "@/lib/historial-ejercicio";
import {
  campoVacio,
  draftRepsInvalido,
  fmtAr,
  parsearPesoDecimal,
  parsearRepsEntero,
  RPE_OBLIGATORIO_ERROR_ID,
  RPE_TICKS,
  SS_CAMPOS_ERROR_ID,
} from "./helpers";
import type { EjercicioActivoVM } from "./use-ejercicio-activo";

export function ListaSuperserie({ vm }: { vm: EjercicioActivoVM }) {
  const {
    currentSession, updateSetField, isSimpleView, pasoPeso, ultimaVez, setVideoExercise,
    seriesTocadas, setRpeSheetSS, ssSplitByEx, setSsSplitByEx, ssIzqByEx, setSsIzqByEx,
    ssPesoDraft, setSsPesoDraft, ssRepsDraft, setSsRepsDraft, ssEjercicios, vueltaActivaSS,
    lastActiveSSId, rpeValidationError, rpeValidationExId,
  } = vm;
  // GOZS-1579: el aviso de RPE es de esta vuelta solo si lo disparó uno de sus ejercicios.
  const avisoEnEstaVuelta = ssEjercicios.some((item) => item.id === rpeValidationExId);
  return (
    <div className="a-ss-inline-list">
      {ssEjercicios.map((item) => {
        const itemIdx = currentSession.ejercicios.findIndex((e) => e.id === item.id) + 1;
        const itemSet = item.series.find((s) => s.numero_serie === vueltaActivaSS);
        const itemDone = item.series.length > 0 && item.series.every((s) => s.completada);
        const itemUni = Boolean(item.es_unilateral);
        const itemSplit = Boolean(ssSplitByEx[item.id]);
        const itemTiempo = item.tipo_medicion === "TIEMPO";
        const itemSinKg = itemTiempo || Boolean(item.sin_kilos); // GOZS-1700: Core/Movilidad sin peso
        const itemUltima = ultimaVez[item.ejercicio_id ?? item.id];
        const itemRef = itemUltima && itemSet ? serieDeReferencia(itemUltima, itemSet.numero_serie) : null;
        const itemRpeObj = itemSet && !itemTiempo ? obtenerRpeExplicitoParaSerie(item, itemSet.numero_serie) : null;
        const itemRpeReal = itemSet?.rpe_real && itemSet.rpe_real >= 6 && itemSet.rpe_real <= 10 ? itemSet.rpe_real : null;
        // GOZS-1579: RPE reg en Vista técnica siempre y en Vista normal si el coach lo exige.
        const itemMuestraReg = !itemTiempo && (!isSimpleView || Boolean(item.force_rpe_required));
        const itemAvisoRpe =
          itemMuestraReg && Boolean(item.force_rpe_required) && !itemRpeReal && Boolean(rpeValidationError) && avisoEnEstaVuelta;
        const izqVals = ssIzqByEx[item.id] ?? {
          kg: itemSet?.peso_kg ?? 0,
          reps: itemSet?.reps_hechas ?? 10,
        };

        const marcarSerieSSTocada = () => {
          if (itemSet) seriesTocadas.current.add(`${item.id}-${itemSet.numero_serie}`);
        };

        const updateIzq = (field: "kg" | "reps", nextVal: number) => {
          marcarSerieSSTocada();
          setSsIzqByEx((prev) => ({
            ...prev,
            [item.id]: {
              kg: field === "kg" ? Math.max(0, nextVal) : izqVals.kg,
              reps: field === "reps" ? Math.max(1, nextVal) : izqVals.reps,
            },
          }));
        };

        const claveSS = (lado: string) => `${item.id}-${itemSet?.numero_serie}-${lado}`;
        const isLastActiveSS = item.id === lastActiveSSId;
        const limpiarDraftSS = (lados: string) =>
          setSsPesoDraft((prev) => {
            const next = { ...prev };
            for (const lado of lados) delete next[claveSS(lado)];
            return next;
          });
        const limpiarDraftRepsSS = (lados: string) =>
          setSsRepsDraft((prev) => {
            const next = { ...prev };
            for (const lado of lados) delete next[claveSS(lado)];
            return next;
          });
        // GOZS-1096 C2 + GOZS-1105: input numérico editable con coma decimal ("82,5"), >= 16px, auto-selección y enterKeyHint.
        const campoPesoSS = (lado: string, valor: number, onCommit: (v: number) => void, ariaLabel: string) => {
          const clave = claveSS(lado);
          const draft = ssPesoDraft[clave];
          return (
            <input
              className="a-mini-input"
              type="text"
              inputMode="decimal"
              enterKeyHint="next"
              autoComplete="off"
              aria-label={ariaLabel}
              aria-invalid={campoVacio(draft) || undefined}
              aria-describedby={campoVacio(draft) ? SS_CAMPOS_ERROR_ID : undefined}
              data-testid={`ss-peso-input-${item.id}-${lado}`}
              value={draft ?? fmtAr.format(valor)}
              onFocus={(e) => {
                const el = e.currentTarget;
                setSsPesoDraft((prev) => ({ ...prev, [clave]: campoVacio(prev[clave]) ? "" : fmtAr.format(valor) }));
                el.select?.();
              }}
              onChange={(e) => {
                const next = e.target.value;
                marcarSerieSSTocada();
                setSsPesoDraft((prev) => ({ ...prev, [clave]: next }));
                if (!campoVacio(next)) onCommit(parsearPesoDecimal(next));
              }}
              onBlur={() =>
                setSsPesoDraft((prev) => {
                  if (campoVacio(prev[clave])) return prev;
                  const rest = { ...prev };
                  delete rest[clave];
                  return rest;
                })
              }
            />
          );
        };
        // GOZS-1105: reps/segundos editables en Superserie con inputMode="numeric", >= 16px y auto-selección.
        const campoRepsSS = (
          lado: string,
          valor: number,
          onCommit: (v: number) => void,
          ariaLabel: string,
          enterKeyHint: "next" | "done",
        ) => {
          const clave = claveSS(lado);
          const draft = ssRepsDraft[clave];
          const invalido = draftRepsInvalido(draft);
          return (
            <input
              className="a-mini-input"
              type="text"
              inputMode="numeric"
              enterKeyHint={enterKeyHint}
              autoComplete="off"
              aria-label={ariaLabel}
              aria-invalid={invalido || undefined}
              aria-describedby={invalido ? SS_CAMPOS_ERROR_ID : undefined}
              data-testid={`ss-reps-input-${item.id}-${lado}`}
              value={draft ?? String(valor)}
              onFocus={(e) => {
                const el = e.currentTarget;
                setSsRepsDraft((prev) => ({
                  ...prev,
                  [clave]: draftRepsInvalido(prev[clave]) ? (prev[clave] ?? "") : String(valor),
                }));
                el.select?.();
              }}
              onChange={(e) => {
                const next = e.target.value;
                marcarSerieSSTocada();
                setSsRepsDraft((prev) => ({ ...prev, [clave]: next }));
                const parsed = parsearRepsEntero(next);
                if (parsed !== null) onCommit(parsed);
              }}
              onBlur={() =>
                setSsRepsDraft((prev) => {
                  if (draftRepsInvalido(prev[clave])) return prev;
                  const rest = { ...prev };
                  delete rest[clave];
                  return rest;
                })
              }
            />
          );
        };

        return (
          <div key={item.id} className="a-ss-ex-block" data-testid={`ss-cycle-item-${item.id}`}>
            <span
              className={`a-num${itemDone ? " a-done" : " a-active"}`}
              aria-label={itemDone ? "Hecho" : undefined}
            >
              {itemDone ? <Check width={14} height={14} className="a-i" /> : itemIdx}
            </span>
            <div className="a-ss-ex-body">
              <div className="a-ss-ex-head">
                <div className="a-ss-ex-copy">
                  <b className="a-t-bs">{item.nombre}</b>
                  <small className="a-t-sec a-muted">
                    {item.repeticiones_objetivo}
                    {itemUni ? " por lado" : ""}
                    {itemRef ? ` · Última: ${formatearCarga(itemRef)}` : ""}
                  </small>
                </div>
                {Boolean(item.url_video?.trim()) && (
                  <button
                    type="button"
                    className="a-vid-btn"
                    onClick={() => setVideoExercise(item)}
                    aria-label={`Video de ${item.nombre}`}
                    data-testid={`demo-technique-btn-${item.id}`}
                  >
                    <Video width={18} height={18} className="a-i" />
                  </button>
                )}
              </div>

              {itemSet && !itemSet.completada && !itemTiempo && (itemRpeObj !== null || itemMuestraReg) && (
                <div
                  className={`a-tri${itemMuestraReg && itemRpeObj !== null ? "" : " a-tri-2"}`}
                  data-testid={`ss-tri-${item.id}`}
                >
                  <div className="a-tri-cell">
                    <span className="a-goal-lbl">◎ Objetivo</span>
                    <span className="a-goal-val">{item.repeticiones_objetivo}</span>
                  </div>
                  {itemRpeObj !== null && (
                    <div
                      className="a-tri-cell"
                      role="note"
                      aria-label={`RPE objetivo ${fmtAr.format(itemRpeObj)}, prescrito por tu coach`}
                      data-testid={`ss-rpe-obj-${item.id}`}
                    >
                      <span className="a-goal-lbl">RPE obj</span>
                      <div className="a-goal-rpe-row">
                        <span className="a-goal-rpe-num">{fmtAr.format(itemRpeObj)}</span>
                        <span className="a-goal-ticks" aria-hidden="true">
                          {RPE_TICKS.map((lvl) => (
                            <i
                              key={lvl}
                              className={
                                itemRpeObj >= lvl ? "a-on" : itemRpeObj >= lvl - 0.5 ? "a-half" : undefined
                              }
                            />
                          ))}
                        </span>
                      </div>
                    </div>
                  )}
                  {itemMuestraReg && (
                    <button
                      type="button"
                      className={`a-tri-cell a-tri-reg${itemRpeReal ? " a-set" : item.force_rpe_required ? " a-req" : ""}`}
                      aria-label={`RPE registrado de ${item.nombre}`}
                      aria-invalid={itemAvisoRpe || undefined}
                      aria-describedby={itemAvisoRpe ? RPE_OBLIGATORIO_ERROR_ID : undefined}
                      data-testid={`ss-rpe-reg-${item.id}`}
                      onClick={() =>
                        setRpeSheetSS({
                          exId: item.id,
                          nombre: item.nombre,
                          num: itemSet.numero_serie,
                          valor: itemRpeReal ?? itemRpeObj ?? 8,
                          objetivo: itemRpeObj,
                        })
                      }
                    >
                      <span className="a-goal-lbl">RPE reg</span>
                      <span className="a-goal-rpe-num">{itemRpeReal ? fmtAr.format(itemRpeReal) : "—"}</span>
                      <small className="a-goal-lbl">
                        {itemRpeReal ? "Editar" : item.force_rpe_required ? "Oblig." : "Opcional"}
                      </small>
                    </button>
                  )}
                </div>
              )}

              {!itemSet && itemDone && (
                <span className="a-ss-ex-done a-t-sec a-muted" data-testid={`ss-cycle-item-done-${item.id}`}>
                  Completado · {item.series.length}/{item.series.length} series
                </span>
              )}

              {itemSet && !itemSet.completada && (
                <div className="a-ss-ex-ctrl">
                  {itemUni && !itemSinKg && (
                    <div className="a-seg a-seg-compact" role="group" aria-label={`Carga por lado en ${item.nombre}`}>
                      <button
                        type="button"
                        aria-pressed={!itemSplit}
                        aria-label="Mismo peso en Derecha e Izquierda"
                        data-testid={`ss-uni-same-${item.id}`}
                        onClick={() => setSsSplitByEx((p) => ({ ...p, [item.id]: false }))}
                      >
                        = D/I
                      </button>
                      <button
                        type="button"
                        aria-pressed={itemSplit}
                        aria-label="Separar Derecha e Izquierda"
                        data-testid={`ss-uni-split-${item.id}`}
                        onClick={() => {
                          setSsIzqByEx((prev) => ({
                            ...prev,
                            [item.id]: prev[item.id] ?? { kg: itemSet.peso_kg, reps: itemSet.reps_hechas },
                          }));
                          setSsSplitByEx((p) => ({ ...p, [item.id]: true }));
                        }}
                      >
                        D/I
                      </button>
                    </div>
                  )}

                  {itemUni && itemSplit && !itemSinKg ? (
                    <div className="a-uni-split">
                      <div className="a-uni-side-card" data-testid={`ss-uni-side-D-${item.id}`}>
                        <span className="a-uni-side-pill">DER</span>
                        <div className="a-uni-grid">
                          <div className="a-mini-step">
                            <button
                              type="button"
                              disabled={itemSet.peso_kg <= 0}
                              aria-label={`Restar ${fmtAr.format(pasoPeso)} kg derecha`}
                              onClick={() => {
                                marcarSerieSSTocada();
                                limpiarDraftSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "peso_kg", Math.max(0, itemSet.peso_kg - pasoPeso));
                              }}
                            >
                              −
                            </button>
                            <span className="a-mini-val">
                              {campoPesoSS("D", itemSet.peso_kg, (v) => updateSetField(item.id, itemSet.numero_serie, "peso_kg", v), `Peso derecha en kilogramos de ${item.nombre}`)} <small>kg</small>
                            </span>
                            <button
                              type="button"
                              aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg derecha`}
                              onClick={() => {
                                marcarSerieSSTocada();
                                limpiarDraftSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "peso_kg", itemSet.peso_kg + pasoPeso);
                              }}
                            >
                              +
                            </button>
                          </div>
                          <div className="a-mini-step">
                            <button
                              type="button"
                              disabled={itemSet.reps_hechas <= 1}
                              aria-label="Restar 1 rep derecha"
                              onClick={() => {
                                marcarSerieSSTocada();
                                limpiarDraftRepsSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "reps_hechas", Math.max(1, itemSet.reps_hechas - 1));
                              }}
                            >
                              −
                            </button>
                            <span className="a-mini-val">
                              {campoRepsSS("D", itemSet.reps_hechas, (v) => updateSetField(item.id, itemSet.numero_serie, "reps_hechas", v), `Repeticiones derecha de ${item.nombre}`, "next")} <small>reps</small>
                            </span>
                            <button
                              type="button"
                              aria-label="Sumar 1 rep derecha"
                              onClick={() => {
                                marcarSerieSSTocada();
                                limpiarDraftRepsSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "reps_hechas", itemSet.reps_hechas + 1);
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>

                      <div className="a-uni-side-card" data-testid={`ss-uni-side-I-${item.id}`}>
                        <span className="a-uni-side-pill a-alt">IZQ</span>
                        <div className="a-uni-grid">
                          <div className="a-mini-step">
                            <button
                              type="button"
                              disabled={izqVals.kg <= 0}
                              aria-label={`Restar ${fmtAr.format(pasoPeso)} kg izquierda`}
                              onClick={() => {
                                limpiarDraftSS("I");
                                updateIzq("kg", izqVals.kg - pasoPeso);
                              }}
                            >
                              −
                            </button>
                            <span className="a-mini-val">
                              {campoPesoSS("I", izqVals.kg, (v) => updateIzq("kg", v), `Peso izquierda en kilogramos de ${item.nombre}`)} <small>kg</small>
                            </span>
                            <button
                              type="button"
                              aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg izquierda`}
                              onClick={() => {
                                limpiarDraftSS("I");
                                updateIzq("kg", izqVals.kg + pasoPeso);
                              }}
                            >
                              +
                            </button>
                          </div>
                          <div className="a-mini-step">
                            <button
                              type="button"
                              disabled={izqVals.reps <= 1}
                              aria-label="Restar 1 rep izquierda"
                              onClick={() => {
                                limpiarDraftRepsSS("I");
                                updateIzq("reps", izqVals.reps - 1);
                              }}
                            >
                              −
                            </button>
                            <span className="a-mini-val">
                              {campoRepsSS("I", izqVals.reps, (v) => updateIzq("reps", v), `Repeticiones izquierda de ${item.nombre}`, isLastActiveSS ? "done" : "next")} <small>reps</small>
                            </span>
                            <button
                              type="button"
                              aria-label="Sumar 1 rep izquierda"
                              onClick={() => {
                                limpiarDraftRepsSS("I");
                                updateIzq("reps", izqVals.reps + 1);
                              }}
                            >
                              +
                            </button>
                          </div>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="a-uni-grid">
                      {!itemSinKg && (
                        <div className="a-mini-step">
                          <button
                            type="button"
                            disabled={itemSet.peso_kg <= 0}
                            aria-label={`Restar ${fmtAr.format(pasoPeso)} kg en ${item.nombre}`}
                            onClick={() => {
                              marcarSerieSSTocada();
                              limpiarDraftSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "peso_kg", Math.max(0, itemSet.peso_kg - pasoPeso));
                            }}
                          >
                            −
                          </button>
                          <span className="a-mini-val">
                            {campoPesoSS("U", itemSet.peso_kg, (v) => updateSetField(item.id, itemSet.numero_serie, "peso_kg", v), `Peso en kilogramos de ${item.nombre}`)} <small>kg</small>
                          </span>
                          <button
                            type="button"
                            aria-label={`Sumar ${fmtAr.format(pasoPeso)} kg en ${item.nombre}`}
                            onClick={() => {
                              marcarSerieSSTocada();
                              limpiarDraftSS("DU");
                                updateSetField(item.id, itemSet.numero_serie, "peso_kg", itemSet.peso_kg + pasoPeso);
                            }}
                          >
                            +
                          </button>
                        </div>
                      )}
                      <div className="a-mini-step">
                        <button
                          type="button"
                          disabled={itemSet.reps_hechas <= 1}
                          aria-label={itemTiempo ? "Restar 5 segundos" : `Restar 1 rep en ${item.nombre}`}
                          onClick={() => {
                            marcarSerieSSTocada();
                            limpiarDraftRepsSS("DU");
                            updateSetField(
                              item.id,
                              itemSet.numero_serie,
                              "reps_hechas",
                              Math.max(1, itemSet.reps_hechas - (itemTiempo ? 5 : 1)),
                            );
                          }}
                        >
                          −
                        </button>
                        <span className="a-mini-val">
                          {campoRepsSS(
                            "U",
                            itemSet.reps_hechas,
                            (v) => updateSetField(item.id, itemSet.numero_serie, "reps_hechas", v),
                            itemTiempo ? `Segundos en ${item.nombre}` : `Repeticiones en ${item.nombre}`,
                            isLastActiveSS ? "done" : "next",
                          )}{" "}
                          <small>{itemTiempo ? "s" : "reps"}</small>
                        </span>
                        <button
                          type="button"
                          aria-label={itemTiempo ? "Sumar 5 segundos" : `Sumar 1 rep en ${item.nombre}`}
                          onClick={() => {
                            marcarSerieSSTocada();
                            limpiarDraftRepsSS("DU");
                            updateSetField(
                              item.id,
                              itemSet.numero_serie,
                              "reps_hechas",
                              itemSet.reps_hechas + (itemTiempo ? 5 : 1),
                            );
                          }}
                        >
                          +
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          </div>
        );
      })}
    </div>
  );
}
