"use client";

import * as React from "react";
import type { Ejercicio } from "@/types/database.types";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Chip, ChipButton } from "@/components/ui/chip";
import {
  Dialog,
  DialogBody,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Field } from "@/components/ui/field";
import { AlertTriangle, ArrowRightLeft, Check, Lock } from "@/components/ui/icons";
import { Input } from "@/components/ui/input";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { StudioButton } from "@/components/coach/glass";
import { supabase } from "@/lib/supabase/client";
import { reportarErrorApp } from "@/lib/reportar-error-app";
import { useVolverFoco } from "./use-volver-foco";

export interface QuickSwapModalProps {
  isOpen: boolean;
  onClose: () => void;
  alumnoNombre: string;
  alumnoId: string;
  ejercicioActual: string;
  ejercicioActualId?: string;
  ejercicioEnRutinaId?: string;
  planId?: string;
  alertaId?: string;
  reporteDolorId?: string;
  dolorDetalle?: string;
  zona?: string;
  catalogoEjercicios: Ejercicio[];
  onSwapSuccess: (originalExercise: string, newExercise: string, motivo?: string) => void;
}

const MSG_SWAP_SIN_CATALOGO =
  "Este ejercicio no está en tu catálogo. Agregalo a la biblioteca o elegí otra alternativa.";
const MSG_SWAP_ERROR =
  "No pudimos guardar la sustitución. Revisá tu conexión e intentá de nuevo.";

export interface BiomechanicalAlternative {
  id?: string;
  nombre: string;
  musculos: string;
  patron_movimiento: string;
  equipamiento: string;
  nivel_exigencia: "Baja" | "Moderada" | "Alta" | string;
  restricciones_articulares: string[];
  ventaja: string;
  descripcion: string;
  explicacion_tecnica: string;
}

const PRESET_MOTIVOS = [
  "Molestia articular informada por atleta",
  "Compresión subacromial en hombro",
  "Cizalla patelofemoral en rodilla",
  "Sobrecarga lumbar en carga axial",
  "Molestia en tendón de tríceps/codo",
];

export function QuickSwapModal({
  isOpen,
  onClose,
  alumnoNombre,
  alumnoId,
  ejercicioActual,
  ejercicioActualId,
  ejercicioEnRutinaId,
  planId: _planId,
  alertaId,
  reporteDolorId: _reporteDolorId,
  dolorDetalle,
  zona,
  catalogoEjercicios,
  onSwapSuccess,
}: QuickSwapModalProps) {
  const [searchQuery, setSearchQuery] = React.useState("");
  const [motivo, setMotivo] = React.useState("Molestia articular informada por atleta");
  const [selectedAlternative, setSelectedAlternative] = React.useState<BiomechanicalAlternative | null>(null);
  const [isSubmitting, setIsSubmitting] = React.useState(false);
  const [swapError, setSwapError] = React.useState<string | null>(null);

  React.useEffect(() => {
    setSwapError(null);
  }, [isOpen]);
  useVolverFoco(isOpen);

  // Determinar sugerencias biomecánicas clasificadas según ejercicio o zona articular
  const isLowerBody =
    /sentadilla|squat|pierna|cuadriceps|prensa|rodilla|patelar/i.test(ejercicioActual) ||
    /rodilla/i.test(zona || "") ||
    /rodilla/i.test(dolorDetalle || "");

  const isChestShoulder =
    /banca|press|pecho|hombro|militar|acromial/i.test(ejercicioActual) ||
    /hombro|codo/i.test(zona || "") ||
    /hombro|codo/i.test(dolorDetalle || "");

  let defaultAlternatives: BiomechanicalAlternative[] = [];

  if (isLowerBody) {
    defaultAlternatives = [
      {
        nombre: "Prensa de Piernas a 45°",
        musculos: "Cuádriceps, Glúteos",
        patron_movimiento: "Dominancia de Rodilla / Empuje Guiado",
        equipamiento: "Máquina de Prensa 45°",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Cizalla patelar", "Compresión vertebral"],
        ventaja: "Cero carga axial en columna y menor tensión de cizalla en rodillas",
        descripcion: "Soporte dorsal completo con recorrido controlado.",
        explicacion_tecnica:
          "El soporte dorsal fijo neutraliza la compresión del raquis lumbar y permite fijar topes de seguridad para no sobrepasar los 90° de flexión lesiva.",
      },
      {
        nombre: "Hip Thrust con Barra",
        musculos: "Glúteos, Isquiosurales",
        patron_movimiento: "Bisagra de Cadera / Extensión Pélvica",
        equipamiento: "Barra Olímpica y Banco",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Sobrecarga rotuliana", "Pinzamiento femoroacetabular"],
        ventaja: "Elimina totalmente el estrés sobre el tendón rotuliano",
        descripcion: "Patrón de bisagra horizontal sin flexión profunda de rodilla.",
        explicacion_tecnica:
          "Concentra la palanca de fuerza sobre el glúteo mayor manteniendo la tibia en posición vertical neutra, anulando el torque patelar.",
      },
      {
        nombre: "Goblet Squat con Mancuerna en Talones Elevados",
        musculos: "Cuádriceps",
        patron_movimiento: "Sentadilla Frontal con Carga Anterior",
        equipamiento: "Mancuerna o Kettlebell",
        nivel_exigencia: "Baja",
        restricciones_articulares: ["Dorsiflexión de tobillo limitada", "Flexión lumbar"],
        ventaja: "Torso vertical que minimiza la palanca articular lumbar",
        descripcion: "Permite trabajar fuerza con carga moderada y máxima estabilidad.",
        explicacion_tecnica:
          "El contrapeso anterior fuerza la activación del core y la cuña de talón compensa déficits articulares sin compensaciones espinales.",
      },
      {
        nombre: "Peso Muerto Rumano con Mancuernas",
        musculos: "Cadena Posterior",
        patron_movimiento: "Bisagra de Cadera Dominante",
        equipamiento: "Mancuernas",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Meniscos", "Ligamento cruzado anterior"],
        ventaja: "Rodilla semirrígida que protege meniscos y ligamentos",
        descripcion: "Enfoque en extensión de cadera y control excéntrico.",
        explicacion_tecnica:
          "Mantiene la articulación de la rodilla en ángulo constante de 15-20°, transfiriendo todo el trabajo a la articulación coxofemoral.",
      },
    ];
  } else if (isChestShoulder) {
    defaultAlternatives = [
      {
        nombre: "Press con Mancuernas en Banco Plano (Agarre Neutro)",
        musculos: "Pectoral Mayor, Tríceps",
        patron_movimiento: "Empuje Horizontal con Libertad Rotacional",
        equipamiento: "Mancuernas y Banco Plano",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Compresión subacromial", "Tendinopatía bicipital"],
        ventaja: "El agarre neutro abre el espacio subacromial y desinflama el tendón del supraespinoso",
        descripcion: "Libre rotación de muñecas y codos adaptada a la anatomía del alumno.",
        explicacion_tecnica:
          "La rotación neutra del húmero incrementa el túnel subacromial evitando el choque de la tuberosidad mayor contra el acromion.",
      },
      {
        nombre: "Floor Press con Mancuernas",
        musculos: "Pectoral, Tríceps",
        patron_movimiento: "Empuje Horizontal con Rango Limitado",
        equipamiento: "Mancuernas en Suelo",
        nivel_exigencia: "Baja",
        restricciones_articulares: ["Hiperextensión glenohumeral", "Laxitud capsular anterior"],
        ventaja: "El piso bloquea la hiperextensión articular del hombro",
        descripcion: "Seguridad máxima en la fase excéntrica limitando el estiramiento lesivo.",
        explicacion_tecnica:
          "El suelo actúa como tope mecánico impidiendo que el codo viaje por detrás de la línea del torso, eliminando la tensión sobre la cápsula anterior.",
      },
      {
        nombre: "Cruce de Poleas en Banco a 30°",
        musculos: "Pectoral",
        patron_movimiento: "Aducción Horizontal Continua",
        equipamiento: "Torre de Poleas",
        nivel_exigencia: "Baja",
        restricciones_articulares: ["Inestabilidad glenohumeral", "Compresión esternal"],
        ventaja: "Tensión constante con mínimo impacto en articulaciones glenohumerales",
        descripcion: "Trabajo continuo de hipertrofia sin puntos de máxima compresión articular.",
        explicacion_tecnica:
          "La resistencia por cable entrega una curva de fuerza convergente que respeta la dirección de las fibras esternocostales.",
      },
      {
        nombre: "Press Inclinado con Mancuernas (30°)",
        musculos: "Pectoral Superior",
        patron_movimiento: "Empuje Diagonal",
        equipamiento: "Mancuernas y Banco Inclinado",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Pinzamiento en plano sagital"],
        ventaja: "Ángulo articular más amable que el press plano tradicional",
        descripcion: "Menor roce en la porción anterior de la cápsula articular.",
        explicacion_tecnica:
          "La angulación de 30° ubica el brazo en el plano escapular natural (30-40° anterior al plano coronal).",
      },
    ];
  } else {
    defaultAlternatives = [
      {
        nombre: "Jalón al Pecho en Polea (Agarre Neutro Estrecho)",
        musculos: "Dorsal Ancho, Bíceps",
        patron_movimiento: "Tracción Vertical Guiada",
        equipamiento: "Polea Alta",
        nivel_exigencia: "Baja",
        restricciones_articulares: ["Epitrocleitis", "Pinzamiento acromial"],
        ventaja: "Trayectoria guiada que reduce el estrés en codos y muñecas",
        descripcion: "Permite modular el peso y aislar la musculatura dorsal.",
        explicacion_tecnica:
          "El agarre neutro estrecho alinea el antebrazo con la dirección del dorsal ancho reduciendo torsión en codo y flexores de muñeca.",
      },
      {
        nombre: "Remo con Mancuerna con Apoyo en Banco",
        musculos: "Espalda Media, Dorsal",
        patron_movimiento: "Tracción Horizontal Unilateral con Soporte",
        equipamiento: "Mancuerna y Banco Plano",
        nivel_exigencia: "Moderada",
        restricciones_articulares: ["Hernia discal lumbar", "Sobrecarga paravertebral"],
        ventaja: "El soporte del banco descarga la musculatura lumbar",
        descripcion: "Estabilidad unilateral sin compresión vertebral.",
        explicacion_tecnica:
          "Tres puntos de apoyo que cancelan el momento de flexión lumbar durante la tracción del dorsal.",
      },
      {
        nombre: "Remo en Polea Baja con Agarre V",
        musculos: "Dorsal, Trapecio",
        patron_movimiento: "Tracción Horizontal Guiada Sentada",
        equipamiento: "Polea Baja",
        nivel_exigencia: "Baja",
        restricciones_articulares: ["Carga axial en bipedestación"],
        ventaja: "Tensión constante en línea biomecánica natural",
        descripcion: "Movimiento suave sin tirones balísticos.",
        explicacion_tecnica:
          "Posición sentada con soporte de pies que amortigua las fuerzas de cizalla lumbosacras.",
      },
    ];
  }

  // Filtrar alternativas
  const filteredAlternatives = defaultAlternatives.filter((alt) => {
    const q = searchQuery.toLowerCase();
    return (
      alt.nombre.toLowerCase().includes(q) ||
      alt.patron_movimiento.toLowerCase().includes(q) ||
      alt.equipamiento.toLowerCase().includes(q) ||
      alt.musculos.toLowerCase().includes(q)
    );
  });

  // Catálogo general de ejercicios
  const catalogMatches =
    searchQuery.trim().length > 1
      ? catalogoEjercicios.filter(
          (e) =>
            e.nombre.toLowerCase().includes(searchQuery.toLowerCase()) &&
            e.nombre.toLowerCase() !== ejercicioActual.toLowerCase()
        )
      : [];

  const handleConfirmSwap = async (alt: BiomechanicalAlternative) => {
    setSwapError(null);
    setIsSubmitting(true);
    try {
      // Con rutina persistida, la sustitución solo se aplica si la RPC la confirma (G12).
      if (ejercicioEnRutinaId) {
        const matchedCatalog = catalogoEjercicios.find(
          (e) => e.nombre.toLowerCase() === alt.nombre.toLowerCase()
        );
        if (!matchedCatalog?.id) {
          setSwapError(MSG_SWAP_SIN_CATALOGO);
          return;
        }
        const { error } = await supabase.rpc("quick_swap_ejercicio", {
          p_ejercicio_en_rutina_id: ejercicioEnRutinaId,
          p_nuevo_ejercicio_id: matchedCatalog.id,
          p_alerta_id: alertaId || null,
          p_motivo: motivo.trim() || "Sustitución biomecánica por molestia",
        });
        if (error) throw error;
      }

      onSwapSuccess(ejercicioActual, alt.nombre, motivo.trim());
      onClose();
    } catch (e) {
      setSwapError(MSG_SWAP_ERROR);
      void reportarErrorApp({
        contexto: "coach.quick_swap",
        mensajeHumano: MSG_SWAP_ERROR,
        error: e,
        payloadResumen: { ejercicio_en_rutina_id: ejercicioEnRutinaId ?? null },
      });
    } finally {
      setIsSubmitting(false);
    }
  };

  return (
    <Dialog open={isOpen} onOpenChange={(o) => !o && onClose()}>
      <DialogContent
        layout="sections"
        size="lg"
        fullOnMobile
        aria-labelledby="quick-swap-title"
        data-testid="quick-swap-modal"
      >
        <DialogHeader>
          <DialogTitle id="quick-swap-title" className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="s-ic s-ic-24 s-c-error" aria-hidden="true" />
            <span>Sustituir Ejercicio por Molestia Articular (Exclusivo Coach)</span>
            <Chip variant="warning">Registro Inmutable</Chip>
          </DialogTitle>
          <DialogDescription>
            Atleta: <strong className="s-t-strong text-foreground">{alumnoNombre}</strong> · Reemplazo para{" "}
            <strong className="s-t-strong">toda la rutina vigente</strong>
          </DialogDescription>
        </DialogHeader>

        <DialogBody className="space-y-4">
          {swapError && (
            <Alert variant="destructive" data-testid="quick-swap-error">
              {swapError}
            </Alert>
          )}

          {/* Tarjeta del Ejercicio con Reporte de Dolor */}
          <div className="s-bloque space-y-1">
            <div className="flex items-center justify-between gap-2">
              <span className="s-t-label s-c-error">Movimiento Lesivo Reportado</span>
              {zona && <Chip variant="error">Zona: {zona}</Chip>}
            </div>
            <p className="s-t-strong text-foreground">{ejercicioActual}</p>
            {dolorDetalle && (
              <p className="s-t-sec text-muted-foreground">&ldquo;{dolorDetalle}&rdquo;</p>
            )}
          </div>

          {/* AVISO TÉCNICO BIOMECÁNICO OBLIGATORIO */}
          <Alert
            variant="warning"
            role="note"
            icon={<AlertTriangle className="s-ic s-ic-16" aria-hidden="true" />}
            data-testid="biomechanical-safety-notice"
          >
            <AlertTitle>Aviso de Seguridad Biomecánica para el Entrenador</AlertTitle>
            <AlertDescription>
              <p className="s-t-strong">
                La similitud biomecánica no garantiza seguridad automática ante una lesión.
              </p>
              <p>
                Evalúa la respuesta individual del atleta, historial de dolor y restricciones articulares
                antes de prescribir la alternativa.
              </p>
            </AlertDescription>
          </Alert>

          {/* Motivo de la Sustitución (Trazabilidad obligatoria) */}
          <div className="space-y-2">
            <Field label="Motivo de la Sustitución (Registro en Ficha Histórica):" htmlFor="swap-motive-input">
              <Input
                id="swap-motive-input"
                type="text"
                value={motivo}
                onChange={(e) => setMotivo(e.target.value)}
                placeholder="Describe el motivo clínico/biomecánico del reemplazo..."
                data-testid="swap-motive-input"
              />
            </Field>
            {/* Fichas de motivos comunes */}
            <div className="flex flex-wrap gap-1.5">
              {PRESET_MOTIVOS.map((chip) => (
                <ChipButton key={chip} pressed={motivo === chip} onClick={() => setMotivo(chip)}>
                  {chip}
                </ChipButton>
              ))}
            </div>
          </div>

          {/* Buscador de Alternativas */}
          <Field label="Biblioteca Biomecánica de Alternativas Clasificadas:" htmlFor="quick-swap-search">
            <SearchInput
              id="quick-swap-search"
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onClear={() => setSearchQuery("")}
              placeholder="Buscar por patrón, equipamiento, músculo o nombre..."
              data-testid="quick-swap-search-input"
            />
          </Field>

          {/* Lista de Alternativas Biomecánicas Clasificadas */}
          <div className="space-y-3" data-testid="alternatives-catalog-list">
            {filteredAlternatives.map((alt) => (
              <div
                key={alt.nombre}
                className="s-bloque s-cambia flex flex-col justify-between gap-3 md:flex-row md:items-center"
                data-testid={`alternative-card-${alt.nombre.toLowerCase().replace(/\s+/g, "-")}`}
              >
                <div className="min-w-0 space-y-2">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="s-t-bs text-foreground">{alt.nombre}</span>
                    <Chip variant="outline">{alt.patron_movimiento}</Chip>
                    <Chip>Equipamiento: {alt.equipamiento}</Chip>
                    <Chip>Exigencia: {alt.nivel_exigencia}</Chip>
                  </div>

                  <p className="s-t-strong s-c-ok">{alt.ventaja}</p>

                  {/* Explicación Técnica Visible */}
                  <p className="s-t-sec text-muted-foreground">
                    <strong className="text-foreground">Fundamento técnico:</strong>{" "}
                    {alt.explicacion_tecnica}
                  </p>

                  {/* Restricciones Articulares */}
                  {alt.restricciones_articulares.length > 0 && (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="s-t-label text-subtle-foreground">Protege ante:</span>
                      {alt.restricciones_articulares.map((res) => (
                        <Chip
                          key={res}
                          variant="success"
                          icon={<Check className="s-ic s-ic-16" aria-hidden="true" />}
                        >
                          {res}
                        </Chip>
                      ))}
                    </div>
                  )}
                </div>

                {/* Botón de Sustitución en 1-Toque (K1 lg: 40 px con mouse, 48 con dedo) */}
                <Button
                  size="lg"
                  loading={isSubmitting}
                  onClick={() => handleConfirmSwap(alt)}
                  className="w-full shrink-0 md:w-auto"
                  data-testid={`confirm-swap-btn-${alt.nombre.toLowerCase().replace(/\s+/g, "-")}`}
                >
                  {isSubmitting ? (
                    "Sustituyendo..."
                  ) : (
                    <>
                      <ArrowRightLeft className="s-ic s-ic-16" aria-hidden="true" />
                      Sustituir en 1-Toque
                    </>
                  )}
                </Button>
              </div>
            ))}

            {/* Resultados de búsqueda en catálogo general */}
            {catalogMatches.length > 0 && (
              <div className="space-y-2 border-t border-border pt-2">
                <span className="s-t-label block text-muted-foreground">
                  Resultados generales de la biblioteca ({catalogMatches.length})
                </span>
                {catalogMatches.slice(0, 4).map((cat) => (
                  <ListRow
                    key={cat.id}
                    as="div"
                    size="compact"
                    title={cat.nombre}
                    trailing={
                      <Button
                        variant="secondary"
                        size="sm"
                        disabled={isSubmitting}
                        onClick={() =>
                          handleConfirmSwap({
                            nombre: cat.nombre,
                            musculos: cat.musculos_principales.join(", "),
                            patron_movimiento: "Catálogo General",
                            equipamiento: "Gimnasio",
                            nivel_exigencia: "Moderada",
                            restricciones_articulares: [],
                            ventaja: "Alternativa seleccionada del catálogo",
                            descripcion: cat.comentario || "",
                            explicacion_tecnica: "Sustitución personalizada directa del catálogo.",
                          })
                        }
                      >
                        Elegir
                      </Button>
                    }
                  />
                ))}
              </div>
            )}
          </div>
        </DialogBody>

        {/* Pie con recordatorio de inmutabilidad */}
        <DialogFooter className="s-dialogo__pie--entre">
          <p className="s-t-sec inline-flex items-center gap-1.5 text-muted-foreground">
            <Lock className="s-ic s-ic-16 shrink-0" aria-hidden="true" />
            <span>
              <strong className="text-foreground">Inmutabilidad garantizada:</strong> Las sesiones y series finalizadas
              previamente no serán alteradas.
            </span>
          </p>
          <StudioButton variant="secondary" onClick={onClose}>
            Cancelar
          </StudioButton>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
