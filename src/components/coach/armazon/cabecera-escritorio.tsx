"use client";

import * as React from "react";
import { irAAlumnosDesdeFicha } from "@/lib/ficha-en-url";
import {
  StudioButton,
  StudioSearch,
  StudioIconButton,
  StudioThemeToggle,
  type StudioSearchLayer,
  type StudioSearchItem,
} from "@/components/coach/glass";
import type { CoachStudioState } from "@/store/use-coach-studio";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { ChevronRight, CornerDownLeft, MessageSquare } from "@/components/ui/icons-iniciales";
import type { useRouter } from "next/navigation";
import { cn } from "@/lib/utils";
import type { Perfil } from "@/types/database.types";
import { PersonaAvatar } from "@/components/coach/persona-fila";
import { ConFichaUrl } from "./ficha-url";
import { olvidarConversacionChat, huecoNovedades, type NovedadesComponente } from "./cargas-diferidas";

interface PropsCabeceraEscritorio {
  vidrio: boolean;
  conScroll: boolean;
  isStudioActive: boolean;
  alumnosList: Perfil[];
  router: ReturnType<typeof useRouter>;
  sectionTitle: string;
  capasBusqueda: StudioSearchLayer[];
  alElegirResultado: (item: StudioSearchItem, capa: StudioSearchLayer) => void;
  searchInputRef: React.RefObject<HTMLInputElement | null>;
  searchQuery: string;
  setSearchQuery: React.Dispatch<React.SetStateAction<string>>;
  setIsSearchOpen: React.Dispatch<React.SetStateAction<boolean>>;
  searchResults: Perfil[];
  handleSelectAlumno: (alumno: Perfil) => void;
  isSearchOpen: boolean;
  isChatOpen: boolean;
  store: CoachStudioState;
  setChatOpen: (open: boolean) => void;
  unreadMessagesCount: number;
  Novedades: NovedadesComponente | null;
}

/** Cabecera desde 768 px: título, buscador y accesos. */
export function CabeceraEscritorio({
  vidrio,
  conScroll,
  isStudioActive,
  alumnosList,
  router,
  sectionTitle,
  capasBusqueda,
  alElegirResultado,
  searchInputRef,
  searchQuery,
  setSearchQuery,
  setIsSearchOpen,
  searchResults,
  handleSelectAlumno,
  isSearchOpen,
  isChatOpen,
  store,
  setChatOpen,
  unreadMessagesCount,
  Novedades,
}: PropsCabeceraEscritorio) {
  "use no memo"; // Igual que el armazón antes de partirlo: sin React Compiler.
  return (
    <header
      className={cn(
        "s-cab s-cab--escritorio sticky top-0 hidden md:flex h-14 items-center justify-between",
        vidrio && "s-cab--vidrio",
      )}
      data-scroll={conScroll ? "true" : undefined}
    >
      <div className="s-cab__titulo">
        <ConFichaUrl enStudio={isStudioActive}>
          {(idAlumnoUrl) => {
            const selectedAlumno = idAlumnoUrl ? alumnosList.find((a) => a.id === idAlumnoUrl) ?? null : null;
            return selectedAlumno ? (
          <nav aria-label="Ruta de navegación" className="s-migas">
            <StudioButton variant="link" size="sm" onClick={() => irAAlumnosDesdeFicha(router.push)}>
              Alumnos
            </StudioButton>
            <ChevronRight className="s-ic s-ic-16 s-c-3" aria-hidden="true" />
            <span aria-current="page" className="truncate">
              {selectedAlumno.nombre_completo}
            </span>
          </nav>
        ) : (
          <p className="s-t-strong">{idAlumnoUrl ? "Alumnos" : sectionTitle}</p>
        );
          }}
        </ConFichaUrl>
      </div>

      <div className="s-cab__fin">
        {/* Buscador ⌘K (K3 SearchInput + lista en línea de K28). Con vidrio: buscador en capas. */}
        <StudioSearch
          label="Buscar alumno o rutina"
          placeholder="Buscar alumno o rutina…"
          className="s-cab__busca"
          empty="Sin resultados"
          layers={vidrio ? capasBusqueda : []}
          onAction={alElegirResultado}
        >
        <div className="s-cab__busca relative">
          <SearchInput
            ref={searchInputRef}
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              setIsSearchOpen(true);
            }}
            onFocus={() => setIsSearchOpen(true)}
            onKeyDown={(e) => {
              if (e.key === "Enter") {
                e.preventDefault();
                if (searchResults.length > 0) {
                  handleSelectAlumno(searchResults[0]!);
                }
              } else if (e.key === "Escape") {
                setIsSearchOpen(false);
                searchInputRef.current?.blur();
              }
            }}
            placeholder="Buscar alumno o rutina…"
            data-testid="studio-quick-search-input"
            aria-label="Buscar alumno"
            role="combobox"
            aria-expanded={isSearchOpen && searchResults.length > 0}
            shortcut="⌘K"
          />

          {/* Resultados de búsqueda */}
          {isSearchOpen && searchResults.length > 0 && (
            <div
              role="listbox"
              className="s-menu absolute left-0 top-full mt-1 w-80 max-h-72 overflow-y-auto"
            >
              <div className="s-menu__rotulo">Alumnos encontrados</div>
              {searchResults.map((alumno, i) => (
                <ListRow
                  key={alumno.id}
                  role="option"
                  aria-selected={false}
                  onClick={() => handleSelectAlumno(alumno)}
                  data-testid={`search-result-${alumno.id}`}
                  leading={
                    <PersonaAvatar nombre={alumno.nombre_completo} size="sm" />
                  }
                  title={alumno.nombre_completo}
                  detail={alumno.email || "Alumno"}
                  meta={
                    i === 0 ? (
                      <span className="s-conexion">
                        Ficha
                        <CornerDownLeft className="s-ic s-ic-16" aria-hidden="true" />
                      </span>
                    ) : undefined
                  }
                />
              ))}
            </div>
          )}
        </div>
        </StudioSearch>

        {/* Mensajes (K2 contorno) */}
        <StudioIconButton
          variant="outline"
          onClick={() => {
            if (!isChatOpen) {
              store.setChatAlumnoId(null);
              olvidarConversacionChat();
            }
            setChatOpen(!isChatOpen);
          }}
          data-testid="topbar-mensajes-btn"
          aria-label={
            unreadMessagesCount > 0
              ? `Mensajes, ${unreadMessagesCount} sin leer`
              : "Mensajes"
          }
          title="Mensajes"
          className="relative"
        >
          <MessageSquare className="s-ic s-ic-20" aria-hidden="true" />
          {unreadMessagesCount > 0 && (
            <span
              data-testid="topbar-mensajes-unread-dot"
              className="absolute top-1.5 right-1.5 size-2 rounded-full bg-destructive"
              aria-hidden="true"
            />
          )}
        </StudioIconButton>

        {/* Novedades de Studio (GOZS-1699) */}
        {Novedades ? <Novedades /> : huecoNovedades}

        <StudioThemeToggle />
      </div>
    </header>
  );
}
