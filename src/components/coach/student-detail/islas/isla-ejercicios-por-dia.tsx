import * as React from "react";
import { IslaCardShell, type IslaCardShellProps } from "./isla-card-shell";
import { partesDelDia } from "./isla-routine-workbench";
import { ErrorSeccion } from "@/components/coach/error-seccion";
import { StudioButton } from "@/components/coach/glass";
import { MiniGraficoEjercicio } from "@/components/coach/student-detail/mini-grafico-ejercicio";
import { ChipButton } from "@/components/ui/chip";
import { EmptyState } from "@/components/ui/empty-state";
import { Star } from "@/components/ui/icons";
import { Segmented } from "@/components/ui/segmented";
import { Skeleton } from "@/components/ui/skeleton";
import { toast } from "@/components/ui/toast";
import {
  DIA_LARGO_DESDE,
  ESCALAS_MINIS,
  MAX_SESIONES_POR_EJERCICIO,
  MINIS_A_LA_VISTA,
  NOTA_ESCALA,
  NOTA_REGLA_PROGRESO,
  ORDENES_MINIS,
  cargasDesdeHistorial,
  minisDelDia,
  ordenarMinis,
  rangoCompartido,
  resumenDelDia,
  type CargasPorEjercicio,
  type EjercicioDelDia,
  type EscalaMinis,
  type OrdenMinis,
} from "@/lib/cargas-por-ejercicio";
import { ejercicioSinKilos } from "@/lib/ejercicio-sin-kilos";
import type { DiaRutina, Ejercicio, EjercicioEnRutina, PlanEntrenamiento } from "@/types/database.types";
import type { HistoricalLoadEntry } from "@/types/historial";

/** Lo que toda isla recibe del lienzo (`canvas.propsIsla`): plegado, arrastre y movimiento. */
type PropsDelLienzo = Omit<
  IslaCardShellProps,
  "id" | "title" | "meta" | "icon" | "badge" | "accion" | "compactSummary" | "children" | "className" | "dataTestId" | "onMenuClick"
>;

export interface IslaEjerciciosPorDiaProps extends PropsDelLienzo {
  /** Hay base en vivo: los datos salen del bloque `cargas_por_ejercicio` de `ficha_alumno`. */
  enVivo: boolean;
  /** Estado de `ficha_alumno`. Sin base en vivo no se usa. */
  estado?: "cargando" | "listo" | "error";
  onReintentar?: () => void;
  /** El bloque del servidor. Sin base en vivo se arma lo mismo con `historialCargas`. */
  cargasServidor?: CargasPorEjercicio;
  rutinaActiva: PlanEntrenamiento | null;
  dias: DiaRutina[];
  ejerciciosEnRutina: EjercicioEnRutina[];
  ejerciciosCatalogo: Ejercicio[];
  historialCargas: HistoricalLoadEntry[];
  /** Guarda el destacado y devuelve `false` si no se pudo. Sin ella, lo destacado vive solo en esta vista. */
  onDestacar?: (ejercicioId: string, destacado: boolean) => Promise<boolean>;
  sinConexion?: boolean;
}

function Esqueleto() {
  return (
    <div className="s-minis" aria-busy="true" data-testid="ejercicios-dia-cargando">
      <span className="sr-only">Cargando las cargas por ejercicio…</span>
      {["w-2/3", "w-1/2", "w-3/5"].map((ancho) => (
        <div key={ancho} className="s-mini">
          <Skeleton shape="text" className={ancho} />
          <Skeleton className="h-14 w-full" />
          <Skeleton shape="text" className="w-1/3" />
        </div>
      ))}
    </div>
  );
}

/**
 * Panel «Ejercicios por día» de la ficha: se elige un día de la rutina activa y cada ejercicio de ese día
 * muestra su mejor carga por sesión en las últimas 8 sesiones en que se hizo. Convive con «Cargas y 1RM» y
 * usa su misma regla de progreso (`src/lib/progresion.ts`); no tiene una propia.
 *
 * Quien mira puede destacar ejercicios (por `ejercicio_id`, guardado por coach y alumno) y quedarse solo
 * con esos. El día, el orden, la escala y el filtro son de esta vista y no se guardan.
 */
export function IslaEjerciciosPorDia({
  enVivo,
  estado,
  onReintentar,
  cargasServidor,
  rutinaActiva,
  dias,
  ejerciciosEnRutina,
  ejerciciosCatalogo,
  historialCargas,
  onDestacar,
  sinConexion = false,
  ...lienzo
}: IslaEjerciciosPorDiaProps) {
  const [diaElegidoId, setDiaElegidoId] = React.useState<string | null>(null);
  const [orden, setOrden] = React.useState<OrdenMinis>("cambio");
  const [escala, setEscala] = React.useState<EscalaMinis>("misma");
  const [soloDestacados, setSoloDestacados] = React.useState(false);
  const [verTodos, setVerTodos] = React.useState(false);
  const [sesionLeida, setSesionLeida] = React.useState<string | null>(null);
  const [guardando, setGuardando] = React.useState<readonly string[]>([]);
  // Sin base en vivo no hay dónde guardar: lo destacado dura lo que dura la vista.
  const [destacadosLocales, setDestacadosLocales] = React.useState<readonly string[]>([]);

  // La rutina sobre la que el servidor armó el bloque manda; sin base en vivo, la que muestra la ficha.
  const planId = enVivo ? (cargasServidor?.plan_id ?? null) : (rutinaActiva?.id ?? null);
  const diasDelPlan = React.useMemo(
    () => (planId ? dias.filter((d) => d.plan_id === planId).sort((a, b) => a.orden - b.orden) : []),
    [dias, planId],
  );
  const diaElegido = diasDelPlan.find((d) => d.id === diaElegidoId) ?? diasDelPlan[0] ?? null;

  const cargas = React.useMemo<CargasPorEjercicio | null>(() => {
    if (enVivo) return cargasServidor ?? null;
    const idsDias = new Set(diasDelPlan.map((d) => d.id));
    const ids = ejerciciosEnRutina.filter((er) => idsDias.has(er.dia_id)).map((er) => er.ejercicio_id);
    return { plan_id: planId, ejercicios: cargasDesdeHistorial(historialCargas, ids), destacados: [...destacadosLocales] };
  }, [enVivo, cargasServidor, diasDelPlan, ejerciciosEnRutina, historialCargas, planId, destacadosLocales]);

  const minis = React.useMemo(() => {
    if (!diaElegido || !cargas) return [];
    const catalogo = new Map(ejerciciosCatalogo.map((e) => [e.id, e]));
    const delBloque = new Map(cargas.ejercicios.map((e) => [e.ejercicio_id, e]));
    const delDia: EjercicioDelDia[] = ejerciciosEnRutina
      .filter((er) => er.dia_id === diaElegido.id)
      .sort((a, b) => a.orden - b.orden)
      .map((er) => {
        const maestro = catalogo.get(er.ejercicio_id) ?? delBloque.get(er.ejercicio_id) ?? null;
        return {
          ejercicioId: er.ejercicio_id,
          nombre: maestro?.nombre || "Ejercicio",
          porTiempo: er.tipo_medicion === "TIEMPO",
          sinKilos: ejercicioSinKilos(maestro),
        };
      });
    return minisDelDia(delDia, cargas);
  }, [diaElegido, cargas, ejerciciosCatalogo, ejerciciosEnRutina]);

  const resumen = resumenDelDia(minis);
  const conSesiones = minis.filter((m) => m.puntos.length > 0);
  const cuantosDestacados = minis.filter((m) => m.destacado).length;
  const filtrados = ordenarMinis(soloDestacados ? minis.filter((m) => m.destacado) : minis, orden);
  const recorta = filtrados.length >= DIA_LARGO_DESDE && !verTodos;
  const aLaVista = recorta ? filtrados.slice(0, MINIS_A_LA_VISTA) : filtrados;
  const rango = escala === "misma" ? rangoCompartido(aLaVista) : null;

  const elegirDia = (id: string) => {
    setDiaElegidoId(id);
    setSesionLeida(null);
    setVerTodos(false);
  };

  const destacar = (ejercicioId: string, destacado: boolean) => {
    if (!enVivo || !onDestacar) {
      setDestacadosLocales((ids) => (destacado ? [...ids.filter((id) => id !== ejercicioId), ejercicioId] : ids.filter((id) => id !== ejercicioId)));
      return;
    }
    if (guardando.includes(ejercicioId)) return;
    setGuardando((ids) => [...ids, ejercicioId]);
    void onDestacar(ejercicioId, destacado)
      .then((guardado) => {
        if (!guardado) toast.error("No pudimos guardar el ejercicio destacado. Intentá de nuevo.");
      })
      .finally(() => setGuardando((ids) => ids.filter((id) => id !== ejercicioId)));
  };

  const esperando = enVivo && !cargasServidor;
  // `listo` sin bloque: la base respondió sin `cargas_por_ejercicio` (migración sin aplicar). Es un error, no una espera.
  const fallo = esperando && (estado === "error" || estado === "listo");
  const rotuloDia = diaElegido ? partesDelDia(diaElegido.nombre, diasDelPlan.indexOf(diaElegido)).rotulo : "";

  let cuerpo: React.ReactNode;
  if (fallo) {
    cuerpo = (
      <ErrorSeccion
        titulo="No pudimos cargar las cargas por ejercicio."
        onReintentar={onReintentar}
        data-testid="ejercicios-dia-error"
        testIdReintentar="ejercicios-dia-reintentar"
      />
    );
  } else if (esperando) {
    cuerpo = <Esqueleto />;
  } else if (!planId || diasDelPlan.length === 0) {
    cuerpo = (
      <EmptyState
        size="compact"
        bordered={false}
        title={planId ? "La rutina todavía no tiene días." : "Este alumno todavía no tiene una rutina."}
        description="Cuando tenga una rutina con ejercicios, acá vas a ver la carga de cada uno, día por día."
        data-testid="ejercicios-dia-sin-rutina"
      />
    );
  } else {
    cuerpo = (
      <>
        <div role="tablist" aria-label="Días de la rutina activa" className="s-dias-rutina" data-testid="ejercicios-dia-dias">
          {diasDelPlan.map((dia, indice) => {
            const partes = partesDelDia(dia.nombre, indice);
            return (
              <ChipButton
                key={dia.id}
                role="tab"
                aria-selected={dia.id === diaElegido?.id}
                aria-label={dia.nombre}
                title={dia.nombre}
                className="s-dia-rutina"
                onClick={() => elegirDia(dia.id)}
                data-testid="ejercicios-dia-chip"
              >
                <span className="s-dia-rutina__n">{partes.rotulo}</span>
                <span className="s-dia-rutina__txt empty:hidden">{partes.texto}</span>
              </ChipButton>
            );
          })}
        </div>

        {minis.length === 0 ? (
          <EmptyState size="compact" bordered={false} title="Este día no tiene ejercicios." data-testid="ejercicios-dia-sin-ejercicios" />
        ) : conSesiones.length === 0 ? (
          <EmptyState
            size="compact"
            bordered={false}
            title="Todavía no hay sesiones de este día."
            description="Cuando el alumno registre su primera sesión, acá vas a ver la carga de cada ejercicio."
            data-testid="ejercicios-dia-sin-sesiones"
          />
        ) : (
          <>
            <div className="s-minis-barra">
              <div className="s-minis-titular">
                {resumen.conVeredicto > 0 ? (
                  <p data-testid="ejercicios-dia-titular">
                    <span className="s-t-metric">{resumen.enProgresion}</span>{" "}
                    <span className="s-t-body text-muted-foreground">de {resumen.conVeredicto} en progresión</span>
                  </p>
                ) : null}
                <p className="s-t-body" aria-live="polite" data-testid="ejercicios-dia-frase">
                  {resumen.frase}
                </p>
              </div>
              <div className="s-minis-ctl">
                <Segmented
                  aria-label="Orden"
                  size="sm"
                  value={orden}
                  onChange={setOrden}
                  options={[...ORDENES_MINIS]}
                  data-testid="ejercicios-dia-orden"
                />
                <Segmented
                  aria-label="Escala"
                  size="sm"
                  value={escala}
                  onChange={setEscala}
                  options={[...ESCALAS_MINIS]}
                  data-testid="ejercicios-dia-escala"
                />
              </div>
            </div>

            {filtrados.length === 0 ? (
              <EmptyState
                size="compact"
                bordered={false}
                title="No destacaste ningún ejercicio de este día."
                description="Destacá los que quieras tener a mano con la estrella de cada ejercicio."
                action={
                  <StudioButton type="button" variant="outline" size="sm" onClick={() => setSoloDestacados(false)} data-testid="ejercicios-dia-ver-todos">
                    Ver todos los ejercicios
                  </StudioButton>
                }
                data-testid="ejercicios-dia-sin-destacados"
              />
            ) : (
              <>
                {/* `role="list"`: sin viñetas, Safari deja de anunciarla como lista. */}
                <ul role="list" className="s-minis" aria-label={`Ejercicios del ${rotuloDia}`} data-escala={escala} data-testid="ejercicios-dia-lista">
                  {aLaVista.map((mini) => (
                    <MiniGraficoEjercicio
                      key={mini.ejercicioId}
                      mini={mini}
                      rango={rango}
                      sesionLeida={sesionLeida}
                      onLeerSesion={setSesionLeida}
                      onDestacar={destacar}
                      guardando={guardando.includes(mini.ejercicioId)}
                      sinConexion={enVivo && sinConexion}
                    />
                  ))}
                </ul>
                {filtrados.length >= DIA_LARGO_DESDE ? (
                  <div>
                    <StudioButton
                      type="button"
                      variant="ghost"
                      size="sm"
                      aria-expanded={verTodos}
                      onClick={() => setVerTodos((v) => !v)}
                      data-testid="ejercicios-dia-ver-mas"
                    >
                      {verTodos ? "Ver menos" : `Ver los ${filtrados.length} ejercicios`}
                    </StudioButton>
                  </div>
                ) : null}
                <p className="s-t-sec s-minis-nota" data-testid="ejercicios-dia-nota">
                  {NOTA_ESCALA[escala]} {resumen.conVeredicto > 0 ? NOTA_REGLA_PROGRESO : ""}
                </p>
              </>
            )}
          </>
        )}
      </>
    );
  }

  return (
    <IslaCardShell
      {...lienzo}
      id="ejercicios_por_dia"
      dataTestId="isla-ejercicios-por-dia"
      title="Ejercicios por día"
      meta={`mejor carga por sesión · últimas ${MAX_SESIONES_POR_EJERCICIO}`}
      accion={
        conSesiones.length > 0 ? (
          <ChipButton
            pressed={soloDestacados}
            count={cuantosDestacados}
            icon={<Star className="s-ic s-ic-16" aria-hidden="true" />}
            onClick={() => {
              setSoloDestacados((v) => !v);
              setVerTodos(false);
            }}
            data-testid="ejercicios-dia-solo-destacados"
          >
            Solo destacados
          </ChipButton>
        ) : null
      }
      compactSummary={
        <span>
          {esperando
            ? fallo
              ? "No pudimos cargar las cargas por ejercicio."
              : "Cargando…"
            : resumen.conVeredicto > 0
              ? `${resumen.enProgresion} de ${resumen.conVeredicto} en progresión`
              : minis.length > 0
                ? `${rotuloDia} · ${minis.length} ${minis.length === 1 ? "ejercicio" : "ejercicios"}`
                : "Sin ejercicios para mostrar"}
        </span>
      }
    >
      <div className="s-isla-cuerpo s-minis-cuerpo" aria-busy={(enVivo && estado === "cargando") || undefined}>
        {cuerpo}
      </div>
    </IslaCardShell>
  );
}
