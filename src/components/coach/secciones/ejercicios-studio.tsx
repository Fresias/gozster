"use client";

import * as React from "react";
import dynamic from "next/dynamic";
import { PageHeader } from "@/components/ui/page-header";
import { useDatasetVivo } from "@/components/coach/studio-datos";
import { supabase } from "@/lib/supabase/client";
import { buscarEjerciciosBiblioteca, buscarEnCatalogo, type FiltrosBiblioteca } from "@/services/biblioteca-ejercicios-service";
import type { Ejercicio } from "@/types/database.types";
import { ConDatos, useDatos } from "./base";
import { useCatalogoBajoDemanda } from "@/lib/studio-hidratacion";

const EjerciciosLibraryTab = dynamic(() =>
  import("@/components/coach/ejercicios-library-tab").then((m) => m.EjerciciosLibraryTab),
);

const DESCRIPCION = "Filtrá por patrón y enfoque, mirá la ficha y creá o editá tus ejercicios propios.";
const porNombre = (a: Ejercicio, b: Ejercicio) => a.nombre.localeCompare(b.nombre);

/**
 * GOZS-1501: pestaña Ejercicios de Studio. La lista sale del servidor por páginas
 * (`buscar_ejercicios_biblioteca`); crear, editar y eliminar actualizan el catálogo compartido,
 * así el ejercicio nuevo aparece también en el constructor. Editar: solo lo propio (o un admin).
 */
function Ejercicios() {
  // ADR-007 T07 (GOZS-1545): el catálogo de ejercicios se pide al abrir esto, no en el arranque.
  useCatalogoBajoDemanda();
  const { dataset: inicial } = useDatos();
  const [dataset, setDataset] = useDatasetVivo(inicial);
  const userId = dataset.currentUserId ?? null;
  const esAdmin = (dataset.currentUserRol ?? "").toUpperCase() === "ADMIN";

  // OPT-11 (a): con el catálogo ya en memoria la página se arma acá (0 pedidos por tecla y funciona
  // sin red); la RPC queda de respaldo mientras el catálogo no llegó.
  const catalogo = dataset.ejercicios;
  const buscarPagina = React.useCallback(
    (filtros: FiltrosBiblioteca, offset: number) =>
      catalogo.length > 0
        ? Promise.resolve(buscarEnCatalogo(catalogo, filtros, offset))
        : buscarEjerciciosBiblioteca(supabase, filtros, offset),
    [catalogo],
  );
  const puedeEditar = React.useCallback(
    (ej: Ejercicio) => esAdmin || (userId !== null && ej.creado_por === userId),
    [esAdmin, userId],
  );

  return (
    <section className="space-y-4" data-testid="studio-ejercicios">
      <PageHeader
        title="Ejercicios"
        description={DESCRIPCION}
      />
      <EjerciciosLibraryTab
        ejercicios={dataset.ejercicios}
        ejerciciosEnRutina={dataset.ejerciciosEnRutina}
        currentUserId={userId}
        buscarPagina={buscarPagina}
        puedeEditar={puedeEditar}
        onEjercicioCreated={(nuevo) =>
          setDataset((prev) => ({ ...prev, ejercicios: [...prev.ejercicios, nuevo].sort(porNombre) }))
        }
        onEjercicioUpdated={(actualizado) =>
          setDataset((prev) => ({
            ...prev,
            ejercicios: prev.ejercicios.map((e) => (e.id === actualizado.id ? actualizado : e)),
          }))
        }
        onEjercicioDeleted={(id) =>
          setDataset((prev) => ({ ...prev, ejercicios: prev.ejercicios.filter((e) => e.id !== id) }))
        }
      />
    </section>
  );
}

export function EjerciciosStudio() {
  return (
    <ConDatos titulo="Ejercicios" descripcion={DESCRIPCION}>
      <Ejercicios />
    </ConDatos>
  );
}
