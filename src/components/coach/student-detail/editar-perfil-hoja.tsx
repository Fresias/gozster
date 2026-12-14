"use client";

import * as React from "react";
import { Sheet, SheetContent } from "@/components/ui/sheet";
import { Field } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { Select } from "@/components/ui/select";
import { OptionCard } from "@/components/ui/option-card";
import { ChipButton } from "@/components/ui/chip";
import { StudioButton } from "@/components/coach/glass";
import { Check, Dumbbell, Flame, Loader2, Lock, Smartphone } from "@/components/ui/icons";
import type { AlumnoActividad, Perfil } from "@/types/database.types";
import { cupoMensualPorFrecuencia, detalleFrecuenciaActividad } from "@/lib/alumno-actividades";
import type { CambiosPerfilAlumno, ResultadoMutacionAlumno } from "@/store/use-coach-studio";

type ActividadTipo = "FUNCIONAL" | "BOXEO" | "RUTINAS";
type ConfigActividad = { habilitada: boolean; veces_por_semana: number; pase_libre: boolean; sin_dias_fijos: boolean };

/** Mismas actividades y defaults que el Alta (`invite-student-modal.tsx`). */
const ACTIVIDADES = [
  { tipo: "FUNCIONAL", nombre: "Funcional", Icono: Dumbbell, maxVeces: 6, defecto: 3 },
  { tipo: "BOXEO", nombre: "Boxeo", Icono: Flame, maxVeces: 5, defecto: 2 },
  { tipo: "RUTINAS", nombre: "Rutinas Online", Icono: Smartphone, maxVeces: 7, defecto: 3 },
] as const;

const MENSAJE_ERROR: Record<Exclude<ResultadoMutacionAlumno, { ok: true }>["error"], string> = {
  red: "No pudimos guardar los cambios. Revisá tu conexión e intentá de nuevo.",
  permiso: "No tenés permiso para editar a este alumno.",
  offline: "Sin conexión. Los cambios no se guardaron.",
};

export interface EditarPerfilHojaProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  alumno: Perfil;
  actividades: (Pick<AlumnoActividad, "actividad" | "veces_por_semana" | "pase_libre"> &
    Partial<Pick<AlumnoActividad, "sin_dias_fijos">>)[];
  /** El arancel solo existe en el DOM con permiso financiero y una contratación a la que aplicarlo. */
  puedeVerFinanzas: boolean;
  contratacionArancel: { id: string; precio_pactado: number | null } | null;
  onGuardar: (cambios: CambiosPerfilAlumno) => Promise<ResultadoMutacionAlumno>;
}

interface Formulario {
  nombre: string;
  nombrePreferido: string;
  telefono: string;
  sexo: string;
  peso: string;
  arancel: string;
  actividades: Record<ActividadTipo, ConfigActividad>;
}

function formularioInicial(p: EditarPerfilHojaProps): Formulario {
  const actividades = Object.fromEntries(
    ACTIVIDADES.map((def) => {
      const actual = p.actividades.find((a) => a.actividad === def.tipo);
      return [
        def.tipo,
        {
          habilitada: Boolean(actual),
          veces_por_semana: actual?.veces_por_semana ?? def.defecto,
          pase_libre: actual?.pase_libre ?? false,
          sin_dias_fijos: actual?.sin_dias_fijos ?? false,
        },
      ];
    }),
  ) as Record<ActividadTipo, ConfigActividad>;
  return {
    nombre: p.alumno.nombre_completo ?? "",
    nombrePreferido: p.alumno.nombre_preferido ?? "",
    telefono: p.alumno.telefono ?? "",
    sexo: p.alumno.sexo ?? "",
    peso: p.alumno.peso_corporal_kg != null ? String(p.alumno.peso_corporal_kg) : "",
    arancel: p.contratacionArancel?.precio_pactado != null ? String(p.contratacionArancel.precio_pactado) : "",
    actividades,
  };
}

/** Texto → número o null. Vacío es «sin dato», nunca 0. Acepta coma decimal. */
function aNumero(valor: string): number | null {
  const limpio = valor.trim().replace(",", ".");
  if (limpio === "") return null;
  const n = Number(limpio);
  return Number.isFinite(n) ? n : NaN;
}

const vacioANull = (v: string) => (v.trim() === "" ? null : v.trim());

export function EditarPerfilHoja(props: EditarPerfilHojaProps) {
  const { open, onOpenChange, alumno, puedeVerFinanzas, contratacionArancel, onGuardar } = props;
  const [inicial, setInicial] = React.useState(() => formularioInicial(props));
  const [form, setForm] = React.useState(inicial);
  const [errores, setErrores] = React.useState<{ nombre?: string; peso?: string; arancel?: string }>({});
  const [errorGuardado, setErrorGuardado] = React.useState<string | null>(null);
  const [isSaving, setIsSaving] = React.useState(false);
  const [confirmarDescarte, setConfirmarDescarte] = React.useState(false);
  const guardandoRef = React.useRef(false);
  const camposRef = React.useRef<Partial<Record<"nombre" | "peso" | "arancel", HTMLInputElement | null>>>({});

  // Cada apertura parte de los datos vigentes del alumno.
  React.useEffect(() => {
    if (!open) return;
    const base = formularioInicial(props);
    setInicial(base);
    setForm(base);
    setErrores({});
    setErrorGuardado(null);
    setConfirmarDescarte(false);
  }, [open, alumno.id]);

  const mostrarArancel = puedeVerFinanzas && contratacionArancel !== null;
  const dirty = JSON.stringify(form) !== JSON.stringify(inicial);

  const set = <K extends keyof Formulario>(k: K, v: Formulario[K]) => {
    setForm((f) => ({ ...f, [k]: v }));
    setConfirmarDescarte(false);
  };
  const setActividad = (tipo: ActividadTipo, cambio: Partial<ConfigActividad>) =>
    set("actividades", { ...form.actividades, [tipo]: { ...form.actividades[tipo], ...cambio } });

  const pedirCierre = (abrir: boolean) => {
    if (abrir) return onOpenChange(true);
    if (isSaving) return;
    if (dirty) {
      setConfirmarDescarte(true);
      return;
    }
    onOpenChange(false);
  };

  const validar = () => {
    const e: typeof errores = {};
    if (form.nombre.trim() === "") e.nombre = "Poné un nombre para identificarlo";
    const peso = aNumero(form.peso);
    if (peso !== null && (Number.isNaN(peso) || peso < 20 || peso > 300)) {
      e.peso = "Ingresá un peso entre 20 y 300 kg";
    }
    if (mostrarArancel) {
      const arancel = aNumero(form.arancel);
      if (arancel === null || Number.isNaN(arancel) || arancel < 0) {
        e.arancel = "Ingresá el arancel en pesos (0 si no paga)";
      }
    }
    return e;
  };

  const armarCambios = (): CambiosPerfilAlumno => {
    const cambios: CambiosPerfilAlumno = {};
    const perfil: NonNullable<CambiosPerfilAlumno["perfil"]> = {};
    if (form.nombre !== inicial.nombre) perfil.nombre_completo = form.nombre.trim();
    if (form.nombrePreferido !== inicial.nombrePreferido) perfil.nombre_preferido = vacioANull(form.nombrePreferido);
    if (form.telefono !== inicial.telefono) perfil.telefono = vacioANull(form.telefono);
    if (form.sexo !== inicial.sexo) perfil.sexo = form.sexo === "F" || form.sexo === "M" ? form.sexo : null;
    if (form.peso !== inicial.peso) perfil.peso_corporal_kg = aNumero(form.peso);
    if (Object.keys(perfil).length > 0) cambios.perfil = perfil;
    if (JSON.stringify(form.actividades) !== JSON.stringify(inicial.actividades)) {
      cambios.actividades = ACTIVIDADES.filter((d) => form.actividades[d.tipo].habilitada).map((d) => {
        const cfg = form.actividades[d.tipo];
        // Rutinas online: precio fijo mensual, sin cantidad de días (GOZS-1494).
        if (d.tipo === "RUTINAS") {
          return { actividad: d.tipo, veces_por_semana: null, pase_libre: false, sin_dias_fijos: false };
        }
        return {
          actividad: d.tipo,
          veces_por_semana: cfg.pase_libre ? null : cfg.veces_por_semana,
          pase_libre: cfg.pase_libre,
          sin_dias_fijos: !cfg.pase_libre && cfg.sin_dias_fijos,
        };
      });
    }
    if (mostrarArancel && form.arancel !== inicial.arancel) {
      cambios.arancel = { contratacionId: contratacionArancel!.id, precio: aNumero(form.arancel)! };
    }
    return cambios;
  };

  const handleSubmit = async (ev: React.FormEvent<HTMLFormElement>) => {
    ev.preventDefault();
    if (guardandoRef.current || !dirty) return;
    const e = validar();
    setErrores(e);
    const primero = (["nombre", "peso", "arancel"] as const).find((k) => e[k]);
    if (primero) {
      camposRef.current[primero]?.focus();
      return;
    }
    guardandoRef.current = true;
    setIsSaving(true);
    setErrorGuardado(null);
    try {
      const r = await onGuardar(armarCambios());
      if (r.ok) {
        onOpenChange(false);
      } else {
        setErrorGuardado(MENSAJE_ERROR[r.error]);
      }
    } finally {
      guardandoRef.current = false;
      setIsSaving(false);
    }
  };

  return (
    <Sheet open={open} onOpenChange={pedirCierre}>
      <SheetContent
        side="right"
        layout="sections"
        aria-labelledby="editar-perfil-titulo"
        closeLabel="Cerrar edición de perfil"
        closeTestId="editar-perfil-cerrar"
        data-testid="editar-perfil-hoja"
      >
        <form onSubmit={handleSubmit} noValidate className="flex h-full min-h-0 flex-col">
          <div className="shrink-0 border-b border-border px-5 py-4 pr-12">
            <h2 id="editar-perfil-titulo" className="text-lg font-bold text-foreground">
              Editar perfil
            </h2>
            <p className="text-sm text-muted-foreground">{alumno.nombre_completo}</p>
          </div>

          <fieldset
            disabled={isSaving}
            className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-5 py-4"
          >
            {errorGuardado && (
              <div
                role="alert"
                data-testid="editar-perfil-error"
                className="rounded-xl border border-danger-soft-border bg-danger-soft px-3 py-2 text-sm text-danger-soft-foreground"
              >
                {errorGuardado}
              </div>
            )}

            <div className="grid gap-1.5">
              <label htmlFor="editar-email" className="block text-xs font-semibold text-foreground">
                Email
              </label>
              <div className="relative">
                <Lock
                  className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-muted-foreground"
                  aria-hidden="true"
                />
                <Input
                  id="editar-email"
                  data-testid="editar-email"
                  readOnly
                  aria-readonly="true"
                  aria-describedby="editar-email-ayuda"
                  value={alumno.email ?? ""}
                  className="truncate bg-muted pl-10"
                />
              </div>
              <p id="editar-email-ayuda" className="text-xs text-muted-foreground">
                El alumno lo cambia desde su cuenta
              </p>
            </div>

            <Field label="Nombre completo" htmlFor="editar-nombre" required error={errores.nombre}>
              <Input
                id="editar-nombre"
                ref={(el) => {
                  camposRef.current.nombre = el;
                }}
                data-testid="editar-nombre"
                value={form.nombre}
                onChange={(e) => set("nombre", e.target.value)}
              />
            </Field>

            <Field label="Nombre preferido" htmlFor="editar-nombre-preferido" optional>
              <Input
                id="editar-nombre-preferido"
                data-testid="editar-nombre-preferido"
                value={form.nombrePreferido}
                onChange={(e) => set("nombrePreferido", e.target.value)}
              />
            </Field>

            <Field label="Teléfono" htmlFor="editar-telefono" optional optionalLabel="(opcional, WhatsApp)">
              <Input
                id="editar-telefono"
                data-testid="editar-telefono"
                type="tel"
                inputMode="tel"
                value={form.telefono}
                onChange={(e) => set("telefono", e.target.value)}
                placeholder="+54 9 11 ..."
              />
            </Field>

            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Sexo biológico" htmlFor="editar-sexo">
                <Select
                  id="editar-sexo"
                  data-testid="editar-sexo"
                  value={form.sexo}
                  onChange={(e) => set("sexo", e.target.value)}
                >
                  <option value="">Sin dato</option>
                  <option value="F">Femenino</option>
                  <option value="M">Masculino</option>
                </Select>
              </Field>
              <Field label="Peso corporal (kg)" htmlFor="editar-peso" error={errores.peso}>
                <Input
                  id="editar-peso"
                  ref={(el) => {
                    camposRef.current.peso = el;
                  }}
                  data-testid="editar-peso"
                  inputMode="decimal"
                  value={form.peso}
                  onChange={(e) => set("peso", e.target.value)}
                  placeholder="Ej. 65"
                />
              </Field>
            </div>

            <div className="grid gap-2" role="group" aria-labelledby="editar-actividades-titulo">
              <p id="editar-actividades-titulo" className="text-xs font-semibold text-foreground">
                Actividades
              </p>
              {ACTIVIDADES.map((def) => {
                const cfg = form.actividades[def.tipo];
                return (
                  <div key={def.tipo} className="s-opciones">
                    <OptionCard
                      type="checkbox"
                      checked={cfg.habilitada}
                      onChange={() => setActividad(def.tipo, { habilitada: !cfg.habilitada })}
                      data-testid={`editar-actividad-${def.tipo}`}
                      title={
                        <span className="inline-flex items-center gap-2">
                          <def.Icono className="s-ic s-ic-16" aria-hidden="true" />
                          {def.nombre}
                        </span>
                      }
                      description={
                        cfg.habilitada ? detalleFrecuenciaActividad({ actividad: def.tipo, ...cfg }, "x/semana") : undefined
                      }
                    >
                      {def.tipo === "RUTINAS" ? null : (
                      <div className="grid gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        <ChipButton
                          pressed={cfg.pase_libre}
                          icon={cfg.pase_libre ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined}
                          onClick={() => setActividad(def.tipo, { pase_libre: !cfg.pase_libre })}
                        >
                          Pase libre
                        </ChipButton>
                        <span className="s-t-sec text-muted-foreground">o</span>
                        {Array.from({ length: def.maxVeces }, (_, i) => i + 1).map((veces) => (
                          <ChipButton
                            key={veces}
                            pressed={!cfg.pase_libre && cfg.veces_por_semana === veces}
                            onClick={() => setActividad(def.tipo, { veces_por_semana: veces, pase_libre: false })}
                          >
                            {veces}x
                          </ChipButton>
                        ))}
                      </div>
                      {!cfg.pase_libre && (
                        <div className="flex flex-wrap items-center gap-2">
                          <ChipButton
                            pressed={cfg.sin_dias_fijos}
                            icon={cfg.sin_dias_fijos ? <Check className="s-ic s-ic-16" aria-hidden="true" /> : undefined}
                            onClick={() => setActividad(def.tipo, { sin_dias_fijos: !cfg.sin_dias_fijos })}
                            data-testid={`editar-sin-dias-fijos-${def.tipo}`}
                          >
                            Sin días fijos
                          </ChipButton>
                          {cfg.sin_dias_fijos && (
                            <span className="s-t-sec text-muted-foreground">
                              {cupoMensualPorFrecuencia(cfg.veces_por_semana)} clases por mes, se descuentan con cada asistencia
                            </span>
                          )}
                        </div>
                      )}
                      </div>
                      )}
                    </OptionCard>
                  </div>
                );
              })}
            </div>

            {mostrarArancel && (
              <Field label="Arancel mensual ($)" htmlFor="editar-arancel" error={errores.arancel}>
                <Input
                  id="editar-arancel"
                  ref={(el) => {
                    camposRef.current.arancel = el;
                  }}
                  data-testid="editar-arancel"
                  inputMode="numeric"
                  value={form.arancel}
                  onChange={(e) => set("arancel", e.target.value)}
                />
              </Field>
            )}
          </fieldset>

          <div className="flex shrink-0 flex-wrap items-center justify-end gap-2 border-t border-border bg-background px-5 py-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            {confirmarDescarte ? (
              <>
                <span className="mr-auto text-sm text-foreground" role="status">
                  ¿Descartar los cambios?
                </span>
                <StudioButton type="button" variant="outline" size="sm" onClick={() => setConfirmarDescarte(false)}>
                  Seguir editando
                </StudioButton>
                <StudioButton
                  type="button"
                  variant="destructive"
                  size="sm"
                  data-testid="editar-perfil-descartar"
                  onClick={() => onOpenChange(false)}
                >
                  Descartar
                </StudioButton>
              </>
            ) : (
              <>
                <StudioButton
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={isSaving}
                  onClick={() => pedirCierre(false)}
                  data-testid="editar-perfil-cancelar"
                >
                  Cancelar
                </StudioButton>
                <StudioButton
                  type="submit"
                  size="sm"
                  disabled={isSaving || !dirty}
                  data-testid="editar-perfil-guardar"
                >
                  {isSaving ? (
                    <>
                      <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                      Guardando…
                    </>
                  ) : (
                    "Guardar"
                  )}
                </StudioButton>
              </>
            )}
          </div>
        </form>
      </SheetContent>
    </Sheet>
  );
}
