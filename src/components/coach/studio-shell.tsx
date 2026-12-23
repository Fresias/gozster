"use client";

import * as React from "react";
import { ViewTransition } from "react";
import { createPortal } from "react-dom";
import dynamic from "next/dynamic";
import Link, { useLinkStatus } from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { desactivarTransicionesSinSoporte } from "@/lib/transicion-soporte";
import { abrirFichaEnUrl, anotarOrigenFicha, cerrarFichaEnUrl, PARAM_ALUMNO, rutaFichaAlumno, TIPO_FICHA_ENTRA } from "@/lib/ficha-en-url";
import { ThemeToggle } from "@/components/ui/theme-toggle";
import { obtenerClienteNavegador } from "@/lib/supabase/perezoso";
import { useTambienEntrenaPropio } from "@/components/coach/use-tambien-entrena-propio";
import {
  cancelarIntencionPendiente,
  pedirEnLaIntencion,
  programarIntencionHover,
} from "@/lib/intencion-studio";
import { emailDeLaSesion } from "@/lib/email-sesion";
import { cerrarSesion } from "@/lib/session-scope";
import { ID_PREPINTADO_STUDIO } from "@/lib/studio-prepintado";
import { tituloPestanaStudio, tituloSeccionStudio } from "@/lib/titulos-studio";
import { usePrepintadoStudio } from "@/components/coach/use-prepintado-studio";
import {
  destinoEnCliente,
  esRutaSeccionCliente,
  navegarDesdeClic,
  navegarEnCliente,
  precargarSeccionesCliente,
} from "@/lib/navegacion-studio";
import { useRutaStudio } from "@/components/coach/secciones/use-ruta-studio";
import {
  StudioIconButton,
  StudioRail,
  StudioSearch,
  StudioThemeToggle,
  StudioToaster,
  useVidrio,
  type StudioRailGrupo,
  type StudioSearchItem,
  type StudioSearchLayer,
} from "@/components/coach/glass";
import { useCoachStudioStore } from "@/store/use-coach-studio";
import { useOfflineQueueStore } from "@/store/use-offline-queue";
import { contarCuotasVencidas, useCobrosStore } from "@/store/use-cobros-store";
import { claveDia } from "@/lib/hora-gimnasio";
import {
  Tooltip,
  TooltipContent,
  TooltipTrigger,
} from "@/components/ui/tooltip";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { BottomNavButton } from "@/components/ui/bottom-nav-button";
import { Button } from "@/components/ui/button";
import { IconButton } from "@/components/ui/icon-button";
import { ListRow } from "@/components/ui/list-row";
import { SearchInput } from "@/components/ui/search-input";
import { Toast } from "@/components/ui/toast";
import {
  Home,
  Users,
  Calendar,
  Trophy,
  CreditCard,
  BarChart3,
  Dumbbell,
  MessageSquare,
  Menu,
  LogOut,
  Search,
  Smartphone,
  ChevronUp,
  ChevronRight,
  ChevronsLeft,
  ChevronsRight,
  CloudOff,
  CornerDownLeft,
  FileText,
  History,
  BookOpen,
} from "@/components/ui/icons-iniciales";
import { cn } from "@/lib/utils";
import { limpiarTransicionesVistaSiReduce } from "@/lib/transicion-vista-reducida";
import type { Perfil } from "@/types/database.types";
import { elegirConversacionChat } from "@/store/chat-store-registro";

const ChatFab = dynamic(() =>
  import("@/components/coach/chat-fab").then((m) => m.ChatFab),
);
const TambienEntrenaDialog = dynamic(
  () => import("@/components/coach/tambien-entrena-dialog").then((m) => m.TambienEntrenaDialog),
  { ssr: false },
);

// GOZS-1449 (T-25): la hoja «Más» no viaja en el JS inicial; se pide al señalar o tocar «Más». Se carga a
// mano y no con next/dynamic: `React.lazy` guarda el rechazo del chunk y, sin red, el error subía hasta
// la raíz y la hoja no volvía a abrir sin recargar. Así el armazón muestra un aviso y reintentar vuelve a
// pedir el chunk.
const cargarHojaMas = () => import("@/components/coach/studio-shell-mas");
type HojaMasComponente = Awaited<ReturnType<typeof cargarHojaMas>>["HojaMasStudio"];
let hojaMasCargada: HojaMasComponente | null = null;

// Buscador del celular: mismo trato que la hoja «Más» (fuera del JS inicial, carga a mano y reintento).
const cargarHojaBuscar = () => import("@/components/coach/studio-shell-buscar");
type HojaBuscarComponente = Awaited<ReturnType<typeof cargarHojaBuscar>>["HojaBuscarStudio"];
let hojaBuscarCargada: HojaBuscarComponente | null = null;

// ADR-007 T07 (GOZS-1545): badge, sync y Realtime del chat (con su store) bajan después de hidratar.
// Carga a mano (como la hoja «Más»): un chunk que no baja sin señal no rompe el armazón.
const cargarChatSincronizacion = () => import("@/components/coach/chat-sincronizacion");
type ModuloChatSincronizacion = Awaited<ReturnType<typeof cargarChatSincronizacion>>;
// GOZS-1699: el ícono de novedades (con su pop-up y el changelog) baja después de hidratar, fuera del
// presupuesto de JS inicial (ADR-007 T03). Hasta entonces el encabezado guarda su lugar con un hueco.
const cargarNovedades = () => import("@/components/coach/novedades-studio");
type NovedadesComponente = Awaited<ReturnType<typeof cargarNovedades>>["NovedadesStudio"];
const huecoNovedades = <span className="s-cab__hueco" aria-hidden="true" />;
/** Olvida la conversación elegida al abrir el chat general. */
const olvidarConversacionChat = () => elegirConversacionChat(null);

/** Ícono de un destino de navegación. Mientras el destino carga, un anillo de espera ocupa su lugar (M22). */
export function StudioNavLinkIcon({
  icon: Icon,
  className,
}: {
  icon: React.ComponentType<React.SVGProps<SVGSVGElement>>;
  className: string;
}) {
  const { pending } = useLinkStatus();
  return (
    <span
      data-link-status=""
      data-pending={pending ? "true" : undefined}
      aria-busy={pending ? "true" : undefined}
      className={cn(
        "inline-flex shrink-0 items-center justify-center s-ic-20",
        pending && "text-foreground",
      )}
    >
      {pending ? (
        <span
          className="s-nav__espera"
          data-testid="studio-nav-pending-spinner"
          aria-hidden="true"
        />
      ) : (
        <Icon className={className} aria-hidden="true" />
      )}
    </span>
  );
}

/** K62 · Estado de conexión: nunca solo color (con conexión `Check` implícito en el texto, sin conexión `CloudOff`). */
function EstadoConexion({ isOnline }: { isOnline: boolean }) {
  return (
    <span className="s-conexion s-t-sec text-muted-foreground" data-online={isOnline ? "true" : "false"}>
      {!isOnline && <CloudOff className="s-ic s-ic-16" aria-hidden="true" />}
      <span className="truncate">{isOnline ? "Sincronizado" : "Sin conexión · reintentando"}</span>
    </span>
  );
}

function LeerFichaUrl({ children }: { children: (idAlumnoUrl: string | null) => React.ReactNode }) {
  return <>{children(useSearchParams().get(PARAM_ALUMNO))}</>;
}

/**
 * GOZS-1297 · Lo que depende de la ficha abierta (`?alumno=`) se renderiza con esto. Solo `/studio` (ruta
 * dinámica) lee la URL; en las demás secciones no se llama a useSearchParams, así su prerender estático
 * no cae a render en cliente.
 */
function ConFichaUrl({
  enStudio,
  children,
}: {
  enStudio: boolean;
  children: (idAlumnoUrl: string | null) => React.ReactNode;
}) {
  if (!enStudio) return <>{children(null)}</>;
  return (
    <React.Suspense fallback={children(null)}>
      <LeerFichaUrl>{children}</LeerFichaUrl>
    </React.Suspense>
  );
}

function AnotarFichaUrl({ id, alCambiar }: { id: string | null; alCambiar: (id: string | null) => void }) {
  React.useLayoutEffect(() => alCambiar(id), [id, alCambiar]);
  return null;
}

/**
 * `ConFichaUrl` para el riel de vidrio, que tiene que quedar siempre montado: bajo el Suspense de
 * `ConFichaUrl`, React tiraba el riel del HTML al hidratar y lo volvía a montar en cada cambio entre Inicio
 * y otra sección (se perdían los clics tempranos y el foco del teclado). Acá solo la lectura va bajo Suspense.
 */
function ConFichaUrlMontado({
  enStudio,
  children,
}: {
  enStudio: boolean;
  children: (idAlumnoUrl: string | null) => React.ReactNode;
}) {
  const [idAlumnoUrl, setIdAlumnoUrl] = React.useState<string | null>(null);
  return (
    <>
      <ConFichaUrl enStudio={enStudio}>{(id) => <AnotarFichaUrl id={id} alCambiar={setIdAlumnoUrl} />}</ConFichaUrl>
      {children(idAlumnoUrl)}
    </>
  );
}

/** Ancho de escritorio (≥ 1 024 px): entre 768 y 1 023 la barra es riel aunque el estado diga «expandida». */
// GOZS-1581: una sola `MediaQueryList`. El armazón se renderiza en cada cambio de pestaña y crear una en cada
// lectura del snapshot salía en el perfil del clic.
let anchoEscritorio: MediaQueryList | null = null;
const consultaAncho = () => (anchoEscritorio ??= window.matchMedia("(min-width: 1024px)"));
function suscribirAncho(cambio: () => void) {
  const mq = consultaAncho();
  mq.addEventListener("change", cambio);
  return () => mq.removeEventListener("change", cambio);
}
function useEsEscritorioAncho() {
  return React.useSyncExternalStore(
    suscribirAncho,
    () => consultaAncho().matches,
    () => true,
  );
}

export function StudioShell({
  children,
  isLiveMode = false,
}: {
  children: React.ReactNode;
  isLiveMode?: boolean;
}) {
  // GOZS-1567 (ADR-007 T10d): entre secciones cliente, la ruta del clic (urgente); si no, la de Next.
  const pathname = useRutaStudio();
  const router = useRouter();
  // GOZS-1560 (T10b): pintura del Inicio antes de hidratar (`#gozs-prepintado`) y su retiro.
  const mainRef = React.useRef<HTMLElement | null>(null);
  usePrepintadoStudio(mainRef, pathname);
  // GOZS-1581: marca de Studio en <html> para las reglas de la raíz (13-transiciones-vista.css), en lugar de
  // `:root:has(.theme-studio[data-v3])`, que cada inserción en el documento invalidaba.
  React.useLayoutEffect(() => {
    const raiz = document.documentElement;
    raiz.setAttribute("data-studio-v3", "");
    return () => raiz.removeAttribute("data-studio-v3");
  }, []);

  // `/studio/metricas` es la misma pantalla que `/studio/dashboard`.
  const isDashboardActive = pathname === "/studio/dashboard" || pathname === "/studio/metricas";
  const isStudioActive = pathname === "/studio";
  const isRutinasActive = pathname === "/studio/rutinas";
  const isEjerciciosActive = pathname === "/studio/ejercicios";
  // GOZS-1502: «Alumnos» es la Gestión de alumnos (listado con filtros), no el directorio de Inicio.
  const isAlumnosActive = pathname === "/studio/alumnos";
  const isAgendaActive = pathname === "/studio/agenda";
  const isRankingActive = pathname === "/studio/ranking-funcional";
  const isCobrosActive = pathname === "/studio/cobros";
  const isDocumentacionActive = pathname === "/studio/documentacion";
  const isAuditoriaActive = pathname === "/studio/auditoria";
  const isAthleteActive = pathname?.startsWith("/athlete");

  const store = useCoachStudioStore();
  const { isOnline, setOnlineStatus } = useOfflineQueueStore();
  // GOZS-1297: la ficha abierta sale de la URL (`/studio?alumno=<id>`). Se lee con <ConFichaUrl> solo en
  // /studio; al hacer clic, de window.location.
  const fichaAbierta = () => isStudioActive && new URLSearchParams(window.location.search).has(PARAM_ALUMNO);
  const setChatOpen = store.setChatOpen;
  const isChatOpen = store.isChatOpen;
  const chatAlumnoId = store.chatAlumnoId;

  const [unreadMessagesCount, setUnreadMessagesCount] = React.useState(0);
  const [chatSincronizacion, setChatSincronizacion] = React.useState<ModuloChatSincronizacion | null>(null);
  const [Novedades, setNovedades] = React.useState<NovedadesComponente | null>(null);
  React.useEffect(() => {
    let vigente = true;
    void cargarChatSincronizacion().then(
      (m) => {
        if (vigente) setChatSincronizacion(m);
      },
      () => {},
    );
    void cargarNovedades().then(
      (m) => vigente && setNovedades(() => m.NovedadesStudio),
      () => {},
    );
    return () => {
      vigente = false;
    };
  }, []);

  // GOZS-1380: con «reducir movimiento», las transiciones de vista no dejan animaciones residuales en <html>.
  React.useEffect(() => limpiarTransicionesVistaSiReduce(document, window), []);

  React.useEffect(() => {
    setOnlineStatus(navigator.onLine);
    const handleOnline = () => setOnlineStatus(true);
    const handleOffline = () => setOnlineStatus(false);

    window.addEventListener("online", handleOnline);
    window.addEventListener("offline", handleOffline);
    return () => {
      window.removeEventListener("online", handleOnline);
      window.removeEventListener("offline", handleOffline);
    };
  }, [setOnlineStatus]);


  const [userEmail, setUserEmail] = React.useState<string | null>(null);
  // GOZS-1530: con «También entrena», el acceso a la Athlete App es «Mi entrenamiento».
  const { sesionStaff, tambienEntrena, setTambienEntrena } = useTambienEntrenaPropio();
  const [tambienEntrenaOpen, setTambienEntrenaOpen] = React.useState(false);
  // GOZS-1592: ya habilitado como alumno, «También entreno…» no se ofrece más (revertir es vía SQL).
  const ofrecerTambienEntreno = Boolean(sesionStaff) && !tambienEntrena;
  const [isSidebarCollapsed, setIsSidebarCollapsed] = React.useState(false);
  // Vidrio (fase 2): el riel de íconos reemplaza a la barra lateral; «fijo» deja los nombres a la vista.
  const vidrio = useVidrio();
  const [rielFijo, setRielFijo] = React.useState(false);
  const [isAccountMenuOpen, setIsAccountMenuOpen] = React.useState(false);
  const [isMobileMenuOpen, setIsMobileMenuOpen] = React.useState(false);
  // GOZS-1449: la hoja «Más» se monta cuando su chunk bajó y queda montada (cierra con su animación).
  const [HojaMas, setHojaMas] = React.useState<HojaMasComponente | null>(() => hojaMasCargada);
  const [masSinCargar, setMasSinCargar] = React.useState(false);
  const abrirMas = () => {
    setMasSinCargar(false);
    setIsMobileMenuOpen(true);
    if (HojaMas) return;
    cargarHojaMas().then(
      (m) => {
        hojaMasCargada = m.HojaMasStudio;
        setHojaMas(() => m.HojaMasStudio);
      },
      () => {
        setIsMobileMenuOpen(false);
        setMasSinCargar(true);
      },
    );
  };

  const [isMobileSearchOpen, setIsMobileSearchOpen] = React.useState(false);
  const [HojaBuscar, setHojaBuscar] = React.useState<HojaBuscarComponente | null>(() => hojaBuscarCargada);
  const [buscarSinCargar, setBuscarSinCargar] = React.useState(false);
  const abrirBuscar = () => {
    setBuscarSinCargar(false);
    setIsMobileSearchOpen(true);
    if (HojaBuscar) return;
    cargarHojaBuscar().then(
      (m) => {
        hojaBuscarCargada = m.HojaBuscarStudio;
        setHojaBuscar(() => m.HojaBuscarStudio);
      },
      () => {
        setIsMobileSearchOpen(false);
        setBuscarSinCargar(true);
      },
    );
  };

  // Quick search ⌘K state
  const [searchQuery, setSearchQuery] = React.useState("");
  const [isSearchOpen, setIsSearchOpen] = React.useState(false);
  const searchInputRef = React.useRef<HTMLInputElement | null>(null);
  const accountTriggerRef = React.useRef<HTMLButtonElement | null>(null);

  // K0 i · contenedor de capas: lo que se dibuja fuera del flujo (menú de cuenta, tooltips del riel)
  // va ahí, así no lo recorta el `overflow` de la barra lateral.
  const [capas, setCapas] = React.useState<HTMLElement | null>(null);
  React.useEffect(() => {
    setCapas(document.getElementById("s-capas"));
    // GOZS-1384: sin clases o tipos de transición, o en WebKit, mejor cambiar sin animar que mezclar las dos páginas.
    desactivarTransicionesSinSoporte(document, CSS, navigator.userAgent);
  }, []);

  // Riel: plegada por el usuario (≥ 1 024) o siempre entre 768 y 1 023.
  const esEscritorioAncho = useEsEscritorioAncho();
  const esRiel = isSidebarCollapsed || !esEscritorioAncho;

  // M16 · el encabezado toma elevación cuando el contenido pasa por debajo.
  const [conScroll, setConScroll] = React.useState(false);
  React.useEffect(() => {
    const medir = () => setConScroll(window.scrollY > 0);
    medir();
    window.addEventListener("scroll", medir, { passive: true });
    return () => window.removeEventListener("scroll", medir);
  }, []);

  // Menú de cuenta en la capa: arriba del disparador con la barra abierta, a la derecha en el riel (P05).
  const [posCuenta, setPosCuenta] = React.useState<{ left: number; top: number; width: number } | null>(null);
  React.useLayoutEffect(() => {
    if (!isAccountMenuOpen) return;
    const ubicar = () => {
      const r = accountTriggerRef.current?.getBoundingClientRect();
      if (!r) return;
      setPosCuenta(
        esRiel
          ? { left: r.right + 8, top: r.bottom, width: 256 }
          : { left: r.left, top: r.top - 8, width: r.width },
      );
    };
    ubicar();
    window.addEventListener("resize", ubicar);
    return () => window.removeEventListener("resize", ubicar);
  }, [isAccountMenuOpen, esRiel]);

  React.useEffect(() => {
    if (typeof window !== "undefined" && window.localStorage) {
      try {
        const saved = localStorage.getItem("gozster_coach_sidebar_collapsed");
        if (saved !== null) {
          setIsSidebarCollapsed(saved === "true");
        }
        setRielFijo(localStorage.getItem("gozster_coach_riel_fijo") === "true");
      } catch {}
    }
  }, []);

  const toggleSidebar = () => {
    setIsSidebarCollapsed((prev) => {
      const next = !prev;
      if (typeof window !== "undefined" && window.localStorage) {
        try {
          localStorage.setItem("gozster_coach_sidebar_collapsed", String(next));
        } catch {}
      }
      return next;
    });
  };

  const fijarRiel = (fijo: boolean) => {
    setRielFijo(fijo);
    try {
      localStorage.setItem("gozster_coach_riel_fijo", String(fijo));
    } catch {}
  };

  React.useEffect(() => {
    let active = true;
    // El email es solo un rótulo del menú de cuenta: sale de la sesión local, sin viaje a Auth.
    void obtenerClienteNavegador()
      .then((cliente) => emailDeLaSesion(cliente.auth))
      .then((email) => {
        if (active && email) setUserEmail(email);
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, []);

  const etiquetaAthlete = tambienEntrena ? "Mi entrenamiento" : "Vista del alumno";
  const iconoAthlete = tambienEntrena ? Dumbbell : Smartphone;

  // Alumnos para buscador rápido
  // Badge de Cobros: cuotas vencidas del mismo store que usa la vista Cobros (sin números fijos).
  // GOZS-1423: solo con cuotas del servidor de esta carga; nunca con las de otra visita guardadas en el navegador.
  const cuotasVencidasCount = useCobrosStore((s) =>
    s.cuotasFrescas ? contarCuotasVencidas(s.cobros, claveDia(new Date())) : 0,
  );

  const alumnosList = React.useMemo(() => {
    return store.alumnos ?? [];
  }, [store.alumnos]);

  const searchResults = React.useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return alumnosList
      .filter(
        (a) =>
          a.nombre_completo.toLowerCase().includes(q) ||
          (a.email && a.email.toLowerCase().includes(q)),
      )
      .slice(0, 8);
  }, [searchQuery, alumnosList]);

  // Manejo de atajo ⌘K / Ctrl+K
  React.useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInputRef.current?.focus();
        searchInputRef.current?.select();
        // Con el vidrio prendido el campo es el del buscador en capas, que no expone una referencia.
        if (!searchInputRef.current) {
          const campo = document.querySelector<HTMLInputElement>(".s-cab--vidrio .s-cab__busca input");
          campo?.focus();
          campo?.select();
        }
        setIsSearchOpen(true);
      }
      if (e.key === "Escape") {
        setIsSearchOpen(false);
        setIsAccountMenuOpen(false);
      }
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, []);

  const handleSelectAlumno = (alumno: Perfil) => {
    // En /studio la ficha se abre sin ir al servidor; desde otra sección se navega con el tipo de transición.
    if (isStudioActive) {
      abrirFichaEnUrl(alumno.id);
    } else {
      anotarOrigenFicha();
      router.push(rutaFichaAlumno(alumno.id), { transitionTypes: [TIPO_FICHA_ENTRA] });
    }
    setSearchQuery("");
    setIsSearchOpen(false);
    setIsMobileSearchOpen(false);
    searchInputRef.current?.blur();
  };

  /** Inicio: con la ficha abierta en /studio se cierra en el lugar (sin ir al servidor y con la transición de salida). */
  const irAInicio = (e: Pick<React.MouseEvent, "preventDefault">) => {
    if (fichaAbierta()) {
      e.preventDefault();
      cerrarFichaEnUrl();
    }
  };

  const handleOpenAltaAlumno = () => {
    store.setInviteModalOpen(true);
    if (pathname !== "/studio") {
      router.push("/studio");
    }
  };

  // La barra y la pestaña del navegador dicen lo mismo. `metadata` cubre la carga y las navegaciones de
  // Next; los cambios de sección en el cliente no pasan por el servidor y se escriben acá.
  const sectionTitle = tituloSeccionStudio(pathname);
  React.useEffect(() => {
    document.title = tituloPestanaStudio(pathname);
  }, [pathname]);

  const userName = userEmail ? userEmail.split("@")[0] : "Entrenador";
  const userInitials = (userName || "GO").slice(0, 2).toUpperCase();
  const activeChatAlumno = React.useMemo(
    () => alumnosList.find((a) => a.id === chatAlumnoId) || null,
    [alumnosList, chatAlumnoId]
  );

  /** Clases de un destino de la barra lateral: pastilla de tinta en el activo (M7), ícono centrado en el riel. */
  const navClase = isSidebarCollapsed ? "s-nav justify-center px-0" : "s-nav justify-center lg:justify-start";
  /** Tooltip de destino: solo en el riel, donde el texto no está a la vista (P04). */
  const conTooltip = esRiel;

  /**
   * Clic simple en un destino del riel de vidrio que `navegarDesdeEnlace` no resolvió antes: navega desde
   * acá para que el riel muestre la espera. `alClic` es el mismo manejador del enlace de siempre:
   * si resuelve el clic en el lugar (cerrar la ficha, ir al directorio), no se navega.
   */
  const irDesdeRiel = (href: string, alClic?: (e: Pick<React.MouseEvent, "preventDefault">) => void) => () => {
    let resuelto = false;
    alClic?.({
      preventDefault: () => {
        resuelto = true;
      },
    });
    if (resuelto) return;
    const enCliente = destinoEnCliente(href, pathname);
    if (enCliente) navegarEnCliente(enCliente);
    else router.push(href);
  };

  /**
   * GOZS-1559 (ADR-007 T10a): un clic en un enlace a otra sección cliente (Inicio, Agenda, Rutinas,
   * Cobros, Auditoría) desde una de ellas cambia la URL acá, sin navegación RSC: el `onClick` del
   * enlace (cerrar la hoja «Más», etc.) corre igual y `next/link` ve el `preventDefault`.
   */
  const navegarDesdeEnlace = (e: React.MouseEvent) => {
    if (navegarDesdeClic(e, pathname)) cancelarIntencionPendiente();
  };

  /**
   * Pedir en la intención: al señalar, enfocar o presionar un destino se precarga su ruta y, en
   * Agenda, arranca la lectura de la grilla (`pedirEnLaIntencion` decide qué destinos lo admiten).
   * En hover sobre Agenda se aplica un micro-delay (~80 ms) cancelable en `pointerleave`/`pointerout`;
   * en `focus` y `pointerdown` se dispara a 0 ms.
   * Los enlaces se atienden desde la raíz del armazón; los del riel de vidrio, además, uno por uno.
   */
  React.useEffect(() => () => cancelarIntencionPendiente(), []);
  // GOZS-1559: en vez del precalentado `_rsc` de Rutinas (GOZS-1421), con el navegador ocioso quedan
  // listos los módulos de las secciones cliente; el cambio de pestaña no pide nada al servidor.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  React.useEffect(() => precargarSeccionesCliente(), []);
  const adelantar = (href: string) => (e?: React.SyntheticEvent) => {
    if (e?.type === "pointerenter" || e?.type === "pointerover" || e?.type === "mouseenter") {
      programarIntencionHover(href, pathname, router);
      return;
    }
    cancelarIntencionPendiente(href);
    pedirEnLaIntencion(href, pathname, router);
  };
  const adelantarDesdeEnlace = (e: React.SyntheticEvent) => {
    const objetivo = e.target instanceof Element ? e.target : null;
    const enlace = objetivo ? objetivo.closest("a[href]") : null;
    if (!enlace) {
      if (
        (e.type === "pointerover" || e.type === "pointerenter") &&
        !objetivo?.closest("[data-intencion-propia]")
      ) {
        cancelarIntencionPendiente();
      }
      return;
    }
    const href = enlace.getAttribute("href");
    if (e.type === "pointerover" || e.type === "pointerenter") {
      programarIntencionHover(href, pathname, router);
      return;
    }
    cancelarIntencionPendiente(href);
    pedirEnLaIntencion(href, pathname, router);
  };
  const cancelarIntencionDesdeEnlace = (e: React.PointerEvent) => {
    const enlace = e.target instanceof Element ? e.target.closest("a[href]") : null;
    if (!enlace) return;
    if (e.relatedTarget instanceof Node && enlace.contains(e.relatedTarget)) return;
    cancelarIntencionPendiente(enlace.getAttribute("href"));
  };

  /** Buscador en capas (vidrio): alumnos por nombre o correo, y rutinas por nombre. */
  const capasBusqueda: StudioSearchLayer[] = [
    {
      value: "alumnos",
      label: "Alumnos",
      icon: <Users aria-hidden="true" />,
      items: alumnosList.map((a) => ({
        value: a.id,
        label: a.nombre_completo,
        description: a.email || "Alumno",
        keywords: a.email ? [a.email] : undefined,
      })),
    },
    {
      value: "rutinas",
      label: "Rutinas",
      icon: <Dumbbell aria-hidden="true" />,
      items: Array.from(new Map((store.planes ?? []).map((plan) => [plan.nombre, plan])).values()).map((plan) => ({
        value: plan.id,
        label: plan.nombre,
        description: "Rutina",
      })),
    },
  ];
  const alElegirResultado = (item: StudioSearchItem, capa: StudioSearchLayer) => {
    if (capa.value === "rutinas") {
      router.push("/studio/rutinas");
      return;
    }
    const alumno = alumnosList.find((a) => a.id === item.value);
    if (alumno) handleSelectAlumno(alumno);
  };

  const gruposRiel = (idAlumnoUrl: string | null): StudioRailGrupo[] => [
    {
      rotulo: "Alumnos",
      destinos: [
        {
          id: "inicio",
          etiqueta: "Inicio",
          icono: <Home aria-hidden="true" />,
          activo: isStudioActive && !idAlumnoUrl,
          href: "/studio",
          onSelect: irDesdeRiel("/studio", irAInicio),
          onIntencion: adelantar("/studio"),
        },
        {
          id: "alumnos",
          etiqueta: "Alumnos",
          icono: <Users aria-hidden="true" />,
          activo: isAlumnosActive || (isStudioActive && Boolean(idAlumnoUrl)),
          cuenta: alumnosList.length,
          "aria-label": alumnosList.length > 0 ? `Alumnos, ${alumnosList.length}` : undefined,
          href: "/studio/alumnos",
          onSelect: irDesdeRiel("/studio/alumnos"),
          onIntencion: adelantar("/studio/alumnos"),
        },
        {
          id: "rutinas",
          etiqueta: "Rutinas",
          icono: <Dumbbell aria-hidden="true" />,
          activo: isRutinasActive,
          href: "/studio/rutinas",
          onSelect: irDesdeRiel("/studio/rutinas"),
          onIntencion: adelantar("/studio/rutinas"),
          "data-testid": "sidebar-routine-builder-btn",
        },
        {
          id: "ejercicios",
          etiqueta: "Ejercicios",
          icono: <BookOpen aria-hidden="true" />,
          activo: isEjerciciosActive,
          href: "/studio/ejercicios",
          onSelect: irDesdeRiel("/studio/ejercicios"),
          onIntencion: adelantar("/studio/ejercicios"),
          "data-testid": "sidebar-ejercicios-link",
        },
      ],
    },
    {
      rotulo: "Operación",
      destinos: [
        {
          id: "agenda",
          etiqueta: "Agenda",
          icono: <Calendar aria-hidden="true" />,
          activo: isAgendaActive,
          href: "/studio/agenda",
          onSelect: irDesdeRiel("/studio/agenda"),
          onIntencion: adelantar("/studio/agenda"),
          onCancelarIntencion: () => cancelarIntencionPendiente("/studio/agenda"),
        },
        {
          id: "ranking",
          etiqueta: "Ranking",
          icono: <Trophy aria-hidden="true" />,
          activo: isRankingActive,
          href: "/studio/ranking-funcional",
          onSelect: irDesdeRiel("/studio/ranking-funcional"),
          "data-testid": "sidebar-ranking-link",
        },
      ],
    },
    {
      rotulo: "Negocio",
      destinos: [
        {
          id: "cobros",
          etiqueta: "Cobros",
          icono: <CreditCard aria-hidden="true" />,
          activo: isCobrosActive,
          cuenta: cuotasVencidasCount,
          alerta: true,
          "aria-label": cuotasVencidasCount > 0 ? `Cobros, ${cuotasVencidasCount} cuotas vencidas` : undefined,
          href: "/studio/cobros",
          onSelect: irDesdeRiel("/studio/cobros"),
          onIntencion: adelantar("/studio/cobros"),
          "data-testid": "sidebar-cobros-link",
        },
        {
          id: "metricas",
          etiqueta: "Métricas",
          icono: <BarChart3 aria-hidden="true" />,
          activo: isDashboardActive,
          href: "/studio/dashboard",
          onSelect: irDesdeRiel("/studio/dashboard"),
          "data-testid": "sidebar-metricas-link",
        },
        {
          id: "documentacion",
          etiqueta: "Documentación",
          icono: <FileText aria-hidden="true" />,
          activo: isDocumentacionActive,
          href: "/studio/documentacion",
          onSelect: irDesdeRiel("/studio/documentacion"),
          "data-testid": "sidebar-documentacion-link",
        },
        {
          id: "auditoria",
          etiqueta: "Historial de cambios",
          icono: <History aria-hidden="true" />,
          activo: isAuditoriaActive,
          href: "/studio/auditoria",
          onSelect: irDesdeRiel("/studio/auditoria"),
          onIntencion: adelantar("/studio/auditoria"),
          "data-testid": "sidebar-auditoria-link",
        },
      ],
    },
  ];

  const menuCuenta = (
    <DropdownMenuContent
      forceMount
      align="start"
      sideOffset={0}
      aria-label="Opciones de cuenta"
      style={
        {
          top: "auto",
          bottom: 0,
          width: posCuenta?.width ?? 256,
          "--s-origen": esRiel ? "bottom left" : "bottom center",
        } as React.CSSProperties
      }
    >
      <div className="s-cuenta__id">
        <p className="s-t-strong truncate">{userName}</p>
        <p className="s-t-sec text-muted-foreground truncate">{userEmail || "coach@gozster.ar"}</p>
        <EstadoConexion isOnline={isOnline} />
      </div>
      <DropdownMenuSeparator />
      <div className="s-cuenta__tema">
        <span className="s-t-body">Tema</span>
        <ThemeToggle />
      </div>
      <DropdownMenuSeparator />
      {ofrecerTambienEntreno && (
        <DropdownMenuItem onClick={() => setTambienEntrenaOpen(true)} data-testid="menu-tambien-entrena">
          <Dumbbell className="s-ic s-ic-16" aria-hidden="true" />
          <span>También entreno…</span>
        </DropdownMenuItem>
      )}
      <DropdownMenuItem
        variant="destructive"
        onClick={() => void cerrarSesion()}
        aria-label="Cerrar sesión"
      >
        <LogOut className="s-ic s-ic-16" aria-hidden="true" />
        <span>Cerrar Sesión</span>
      </DropdownMenuItem>
    </DropdownMenuContent>
  );

  return (
    <div
      className={cn(
        "s-app grid min-h-dvh grid-cols-1 md:grid-cols-[56px_1fr] bg-background text-foreground",
        isSidebarCollapsed ? "lg:grid-cols-[56px_1fr]" : "lg:grid-cols-[240px_1fr]"
      )}
      data-plegada={isSidebarCollapsed ? "true" : "false"}
      onPointerOver={adelantarDesdeEnlace}
      onPointerOut={cancelarIntencionDesdeEnlace}
      onFocus={adelantarDesdeEnlace}
      onPointerDown={adelantarDesdeEnlace}
      onClickCapture={navegarDesdeEnlace}
      data-riel={vidrio ? "vidrio" : undefined}
      data-fijo={vidrio ? String(rielFijo && esEscritorioAncho) : undefined}
    >
      {/* Vidrio prendido: riel de íconos. Apagado: la barra lateral de siempre, que va como hijo. */}
      <ConFichaUrlMontado enStudio={vidrio && isStudioActive}>
        {(idAlumnoUrl) => (
      <StudioRail
        grupos={vidrio ? gruposRiel(idAlumnoUrl) : []}
        pie={[
          {
            id: "alumno",
            etiqueta: etiquetaAthlete,
            icono: tambienEntrena ? <Dumbbell aria-hidden="true" /> : <Smartphone aria-hidden="true" />,
            activo: Boolean(isAthleteActive),
            href: "/athlete",
            onSelect: irDesdeRiel("/athlete"),
            "data-testid": tambienEntrena ? "studio-mi-entrenamiento" : undefined,
          },
        ]}
        cuenta={{
          iniciales: userInitials,
          nombre: userName ?? "Entrenador",
          detalle: userEmail || "coach@gozster.ar",
          estado: isOnline ? "Sincronizado" : "Sin conexión · reintentando",
          onCerrarSesion: () => void cerrarSesion(),
          onTambienEntrena: ofrecerTambienEntreno ? () => setTambienEntrenaOpen(true) : undefined,
        }}
        fijo={rielFijo}
        onFijoChange={fijarRiel}
        puedeFijar={esEscritorioAncho}
      >
      {/* K59 · Barra lateral (240 px desde 1 024, plegable a 56) y riel (56 px entre 768 y 1 023) */}
      <aside className="s-lado hidden md:flex flex-col">
        <div className="s-lado__marca">
          <Link
            href="/"
            prefetch={false}
            className="flex items-center gap-3 min-w-0"
            title="GOZSter Coach Studio"
          >
            <span className="s-lado__logo">G</span>
            {!isSidebarCollapsed && (
              <span className="s-lado__nombre">
                <b>GOZSter</b>
                <span>Coach Studio</span>
              </span>
            )}
          </Link>

          {/* Plegar / desplegar: solo desde 1 024 px */}
          <span className="hidden lg:contents">
            <IconButton
              size="sm"
              onClick={toggleSidebar}
              data-testid="sidebar-toggle-btn"
              className="ml-auto"
              title={
                isSidebarCollapsed
                  ? "Expandir menú de navegación"
                  : "Colapsar menú a la izquierda"
              }
              aria-label={
                isSidebarCollapsed
                  ? "Expandir menú de navegación"
                  : "Colapsar menú a la izquierda"
              }
            >
              {isSidebarCollapsed ? (
                <ChevronsRight className="s-ic s-ic-20" aria-hidden="true" />
              ) : (
                <ChevronsLeft className="s-ic s-ic-20" aria-hidden="true" />
              )}
            </IconButton>
          </span>
        </div>

        {/* Navegación agrupada por secciones */}
        <nav
          aria-label="Navegación Coach Studio"
          className="flex-1 overflow-y-auto w-full"
        >
          {/* SECCIÓN 1: Alumnos */}
          <div className="s-lado__grupo">
            {!isSidebarCollapsed && (
              <p className="hidden lg:block s-lado__rotulo">
                Alumnos
              </p>
            )}

            {/* 1.1 Inicio */}
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) => (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio"
                  prefetch={false}
                  onClick={irAInicio}
                  aria-label="Inicio"
                  aria-current={isStudioActive && !idAlumnoUrl ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={Home} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Inicio</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Inicio
                </TooltipContent>
              )}
            </Tooltip>
              )}
            </ConFichaUrl>

            {/* 1.2 Alumnos */}
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) => (
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/alumnos"
                  prefetch={false}
                  aria-label="Alumnos"
                  aria-current={isAlumnosActive || (isStudioActive && idAlumnoUrl) ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={Users} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Alumnos</span>}
                  {!isSidebarCollapsed && alumnosList.length > 0 && (
                    <span className="hidden lg:inline ml-auto s-nav__n tabular-nums">
                      {alumnosList.length}
                    </span>
                  )}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Alumnos
                </TooltipContent>
              )}
            </Tooltip>
              )}
            </ConFichaUrl>

            {/* 1.3 Rutinas */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/rutinas"
                  prefetch={false}
                  data-testid="sidebar-routine-builder-btn"
                  aria-label="Rutinas"
                  aria-current={isRutinasActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={Dumbbell} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Rutinas</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Rutinas
                </TooltipContent>
              )}
            </Tooltip>

            {/* 1.4 Ejercicios (GOZS-1501) */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/ejercicios"
                  prefetch={false}
                  data-testid="sidebar-ejercicios-link"
                  aria-label="Ejercicios"
                  aria-current={isEjerciciosActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={BookOpen} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Ejercicios</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Ejercicios
                </TooltipContent>
              )}
            </Tooltip>
          </div>

          {/* SECCIÓN 2: Operación */}
          <div className="s-lado__grupo">
            {!isSidebarCollapsed && (
              <p className="hidden lg:block s-lado__rotulo">
                Operación
              </p>
            )}

            {/* 2.1 Agenda */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/agenda"
                  prefetch={false}
                  onPointerLeave={() => cancelarIntencionPendiente("/studio/agenda")}
                  aria-label="Agenda"
                  aria-current={isAgendaActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={Calendar} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Agenda</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Agenda
                </TooltipContent>
              )}
            </Tooltip>

            {/* 2.2 Ranking */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/ranking-funcional"
                  prefetch={false}
                  data-testid="sidebar-ranking-link"
                  aria-label="Ranking"
                  aria-current={isRankingActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={Trophy} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Ranking</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Ranking
                </TooltipContent>
              )}
            </Tooltip>
          </div>

          {/* SECCIÓN 3: Negocio */}
          <div className="s-lado__grupo">
            {!isSidebarCollapsed && (
              <p className="hidden lg:block s-lado__rotulo">
                Negocio
              </p>
            )}

            {/* 3.1 Cobros */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/cobros"
                  prefetch={false}
                  data-testid="sidebar-cobros-link"
                  aria-label="Cobros"
                  aria-current={isCobrosActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={CreditCard} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Cobros</span>}
                  {!isSidebarCollapsed && cuotasVencidasCount > 0 && (
                    <span className="hidden lg:inline-flex ml-auto">
                      <Badge variant="destructive" aria-label={`${cuotasVencidasCount} cuotas vencidas`}>
                        <span className="tabular-nums">{cuotasVencidasCount}</span>
                      </Badge>
                    </span>
                  )}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Cobros
                </TooltipContent>
              )}
            </Tooltip>

            {/* 3.2 Métricas */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/dashboard"
                  prefetch={false}
                  data-testid="sidebar-metricas-link"
                  aria-label="Métricas"
                  aria-current={isDashboardActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={BarChart3} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Métricas</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Métricas
                </TooltipContent>
              )}
            </Tooltip>

            {/* 3.3 Documentación */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/documentacion"
                  prefetch={false}
                  data-testid="sidebar-documentacion-link"
                  aria-label="Documentación"
                  aria-current={isDocumentacionActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={FileText} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Documentación</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Documentación
                </TooltipContent>
              )}
            </Tooltip>

            {/* 3.4 Historial de cambios (auditoría, solo lectura) */}
            <Tooltip>
              <TooltipTrigger asChild>
                <Link
                  href="/studio/auditoria"
                  prefetch={false}
                  data-testid="sidebar-auditoria-link"
                  aria-label="Historial de cambios"
                  aria-current={isAuditoriaActive ? "page" : undefined}
                  className={navClase}
                >
                  <StudioNavLinkIcon icon={History} className="s-ic s-ic-20" />
                  {!isSidebarCollapsed && <span className="hidden lg:inline">Historial de cambios</span>}
                </Link>
              </TooltipTrigger>
              {conTooltip && (
                <TooltipContent side="right" align="center">
                  Historial de cambios
                </TooltipContent>
              )}
            </Tooltip>
          </div>
        </nav>

        {/* Pie: Vista del alumno + menú de cuenta */}
        <div className="s-lado__pie">
          <Tooltip>
            <TooltipTrigger asChild>
              <Link
                href="/athlete"
                prefetch={false}
                aria-label={etiquetaAthlete}
                aria-current={isAthleteActive ? "page" : undefined}
                className={navClase}
                data-testid={tambienEntrena ? "studio-mi-entrenamiento" : undefined}
              >
                <StudioNavLinkIcon icon={iconoAthlete} className="s-ic s-ic-20" />
                {!isSidebarCollapsed && <span className="hidden lg:inline">{etiquetaAthlete}</span>}
              </Link>
            </TooltipTrigger>
            {conTooltip && (
              <TooltipContent side="right" align="center">
                {etiquetaAthlete}
              </TooltipContent>
            )}
          </Tooltip>

          {/* MENÚ DE CUENTA CON UN ÚNICO CONTROL ACCESIBLE 'Cerrar sesión' (K11, montado aunque esté cerrado) */}
          <div
            data-testid="studio-account-menu"
            aria-label="Menú de cuenta"
            className="s-lado__cuenta relative w-full"
          >
            <DropdownMenu open={isAccountMenuOpen} onOpenChange={setIsAccountMenuOpen}>
              <DropdownMenuTrigger
                ref={accountTriggerRef}
                aria-label="Menú de cuenta"
                // El cierre por clic afuera lo resuelve el menú; el disparador no cuenta como «afuera».
                onMouseDown={(e) => e.stopPropagation()}
                className={cn(
                  "s-nav s-nav--cuenta",
                  isSidebarCollapsed ? "justify-center px-0" : "justify-center lg:justify-start"
                )}
              >
                <Avatar size="md" className="shrink-0">
                  <AvatarFallback>{userInitials}</AvatarFallback>
                </Avatar>
                {!isSidebarCollapsed && (
                  <span className="hidden lg:grid min-w-0 flex-1 text-left">
                    <span className="s-t-strong text-foreground truncate" title={userName}>
                      {userName}
                    </span>
                    <EstadoConexion isOnline={isOnline} />
                  </span>
                )}
                {!isSidebarCollapsed && (
                  <ChevronUp className="hidden lg:block s-ic s-ic-16" aria-hidden="true" />
                )}
              </DropdownMenuTrigger>

              {capas
                ? createPortal(
                    <div className="s-capa" style={{ left: posCuenta?.left ?? 0, top: posCuenta?.top ?? 0 }}>
                      {menuCuenta}
                    </div>,
                    capas,
                  )
                : menuCuenta}
            </DropdownMenu>
          </div>
        </div>
      </aside>
      </StudioRail>
        )}
      </ConFichaUrlMontado>

      {/* Columna de contenido: encabezado + página */}
      <div className="s-main flex flex-col min-w-0">
        {/* Encabezado de escritorio (≥ 768): nombre de sección o migas (no es h1) · ⌘K · Mensajes · Tema */}
        <header
          className={cn(
            "s-cab s-cab--escritorio sticky top-0 z-30 hidden md:flex h-14 items-center justify-between",
            vidrio && "s-cab--vidrio",
          )}
          data-scroll={conScroll ? "true" : undefined}
        >
          <div className="s-cab__titulo">
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) => {
                const selectedAlumno = idAlumnoUrl ? alumnosList.find((a) => a.id === idAlumnoUrl) ?? null : null;
                return selectedAlumno ? (
              <nav aria-label="Breadcrumb" className="s-migas">
                <Button variant="link" size="sm" onClick={cerrarFichaEnUrl}>
                  Alumnos
                </Button>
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
                        <Avatar size="sm" className="shrink-0">
                          <AvatarFallback>{alumno.nombre_completo.slice(0, 2).toUpperCase()}</AvatarFallback>
                        </Avatar>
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

        {/* Encabezado de celular (< 768) */}
        <header
          className="s-cab s-cab--movil sticky top-0 z-30 md:hidden flex h-14 items-center justify-between"
          data-scroll={conScroll ? "true" : undefined}
        >
          <div className="s-cab__titulo">
            <span className="s-lado__logo">G</span>
            <ConFichaUrl enStudio={isStudioActive}>
              {(idAlumnoUrl) => <span className="s-t-strong">{idAlumnoUrl ? "Alumnos" : sectionTitle}</span>}
            </ConFichaUrl>
          </div>

          <div className="s-cab__fin">
            {Novedades ? <Novedades testIdPrefijo="mobile-novedades" /> : huecoNovedades}

            {/* Buscador rápido móvil: abre su hoja */}
            <IconButton
              variant="outline"
              onClick={abrirBuscar}
              onPointerDown={() => void cargarHojaBuscar().catch(() => {})}
              onFocus={() => void cargarHojaBuscar().catch(() => {})}
              data-testid="mobile-search-btn"
              aria-label="Buscar alumno"
            >
              <Search className="s-ic s-ic-20" aria-hidden="true" />
            </IconButton>

            {/* Iniciales: abre la hoja «Más» */}
            <IconButton
              shape="round"
              onClick={abrirMas}
              aria-label="Menú de navegación y cuenta"
              className="s-t-strong"
            >
              {userInitials}
            </IconButton>
          </div>
        </header>

        {/* M5 · cambio de página: `key` remonta el contenido y sus bloques entran con `s-sube` en cascada (M6) */}
        {/* GOZS-1567: entre secciones cliente la `key` no cambia: `SeccionCliente` las mantiene montadas
            (`<Activity>`) y el cambio de pestaña es solo de visibilidad, sin remontar `<main>`. */}
        <ViewTransition
          key={esRutaSeccionCliente(pathname) ? "secciones-cliente" : pathname}
          enter="s-vt-pagina"
          exit="s-vt-pagina"
          // Solo anima el cambio de sección (enter/exit). Dentro de una misma sección el límite de afuera no
          // anima: la ficha, `revela` (GOZS-1375), `filtro`/`visor` (GOZS-1377) y `alta-ok` (GOZS-1379) los
          // animan sus propios límites. GOZS-1444: con cacheComponents la respuesta RSC de la sección llega
          // después de la transición y vuelve a renderizarla; un `update` acá era un segundo fundido. El
          // esqueleto → contenido de la primera carga lo anima `ConDatosStudio`.
          default="none"
        >
          <main ref={mainRef} className="s-pagina flex-1 w-full max-w-[1280px] overflow-x-hidden">
            {/* GOZS-1560: lo llena el script inline del layout antes de hidratar; React no toca su
                contenido (innerHTML vacío en servidor y cliente) y `usePrepintadoStudio` lo vacía. */}
            <div
              id={ID_PREPINTADO_STUDIO}
              className="s-prepintado"
              aria-hidden="true"
              inert
              suppressHydrationWarning
              dangerouslySetInnerHTML={{ __html: "" }}
            />
            {children}
          </main>
        </ViewTransition>
      </div>

      {chatSincronizacion ? (
        <chatSincronizacion.ChatSincronizacion
          isChatOpen={isChatOpen}
          isOnline={isOnline}
          onNoLeidos={setUnreadMessagesCount}
        />
      ) : null}
      {/* Sheet de Mensajes en rutas secundarias donde CoachStudioView/CoachDashboardView no montan ChatFab */}
      {!isStudioActive && !isDashboardActive && isChatOpen && (
        <ChatFab
          alumno={activeChatAlumno}
          isLiveMode={isLiveMode || store.isLiveDatabase}
          isOpen={isChatOpen}
          onToggle={() => {
            if (isChatOpen) {
              store.setChatAlumnoId(null);
              olvidarConversacionChat();
            }
            setChatOpen(!isChatOpen);
          }}
        />
      )}

      {/* BARRA INFERIOR (< 768): 5 destinos, pastilla de tinta de 56 × 32 en el activo (M7) */}
      <nav
        aria-label="Navegación inferior móvil"
        data-testid="studio-mobile-bottom-nav"
        className="s-abajo md:hidden"
      >
        <div className="grid h-16 grid-cols-5">
          {/* 1. Inicio */}
          <ConFichaUrl enStudio={isStudioActive}>
            {(idAlumnoUrl) => (
          <Link
            href="/studio"
            prefetch={false}
            aria-current={isStudioActive && !idAlumnoUrl ? "page" : undefined}
            onClick={irAInicio}
            className="s-abajo__item relative flex h-full flex-col items-center justify-center touch-manipulation"
            aria-label="Inicio"
          >
            <span className="s-abajo__pastilla">
              <StudioNavLinkIcon icon={Home} className="size-5 s-ic s-ic-20" />
            </span>
            <span>Inicio</span>
          </Link>
            )}
          </ConFichaUrl>

          {/* 2. Alumnos */}
          <ConFichaUrl enStudio={isStudioActive}>
            {(idAlumnoUrl) => (
          <Link
            href="/studio/alumnos"
            prefetch={false}
            aria-current={isAlumnosActive || (isStudioActive && idAlumnoUrl) ? "page" : undefined}
            className="s-abajo__item relative flex h-full flex-col items-center justify-center touch-manipulation"
            aria-label="Alumnos"
          >
            <span className="s-abajo__pastilla">
              <StudioNavLinkIcon icon={Users} className="size-5 s-ic s-ic-20" />
            </span>
            <span>Alumnos</span>
          </Link>
            )}
          </ConFichaUrl>

          {/* 3. Agenda */}
          <Link
            href="/studio/agenda"
            prefetch={false}
            onPointerLeave={() => cancelarIntencionPendiente("/studio/agenda")}
            aria-current={isAgendaActive ? "page" : undefined}
            className="s-abajo__item relative flex h-full flex-col items-center justify-center touch-manipulation"
            aria-label="Agenda"
          >
            <span className="s-abajo__pastilla">
              <StudioNavLinkIcon icon={Calendar} className="size-5 s-ic s-ic-20" />
            </span>
            <span>Agenda</span>
          </Link>

          {/* 4. Mensajes */}
          <BottomNavButton
            onClick={() => setChatOpen(true)}
            aria-current={isChatOpen ? "page" : undefined}
            className="relative flex h-full flex-col items-center justify-center touch-manipulation"
            aria-label="Mensajes"
          >
            <span className="s-abajo__pastilla">
              <MessageSquare className="size-5 s-ic s-ic-20" aria-hidden="true" />
            </span>
            <span>Mensajes</span>
          </BottomNavButton>

          {/* 5. Más */}
          <BottomNavButton
            onClick={abrirMas}
            onPointerDown={() => void cargarHojaMas().catch(() => {})}
            onFocus={() => void cargarHojaMas().catch(() => {})}
            aria-current={isMobileMenuOpen ? "page" : undefined}
            className="relative flex h-full flex-col items-center justify-center touch-manipulation"
            aria-label="Más"
          >
            <span className="s-abajo__pastilla">
              <Menu className="size-5 s-ic s-ic-20" aria-hidden="true" />
            </span>
            <span>Más</span>
          </BottomNavButton>
        </div>
      </nav>

      {/* Hoja «Más» (K10: hoja inferior bajo 768). GOZS-1449: diferida; mientras baja, un estado de carga. */}
      {HojaMas ? (
        <HojaMas
          open={isMobileMenuOpen}
          onOpenChange={setIsMobileMenuOpen}
          pathname={pathname}
          onAltaAlumno={handleOpenAltaAlumno}
          tambienEntrena={tambienEntrena}
          onTambienEntrena={ofrecerTambienEntreno ? () => setTambienEntrenaOpen(true) : undefined}
        />
      ) : isMobileMenuOpen ? (
        <span role="status" aria-busy="true" className="sr-only" data-testid="studio-mas-cargando">
          Cargando menú
        </span>
      ) : null}
      {/* GOZS-1449: sin red y sin el chunk de «Más», el armazón queda y avisa; «Reintentar» lo vuelve a pedir. */}
      {masSinCargar && (
        <div className="s-toasts" role="region" aria-label="Avisos del menú">
          <Toast
            variant="error"
            data-testid="studio-mas-error"
            action={{ label: "Reintentar", onClick: abrirMas, "data-testid": "studio-mas-reintentar" }}
            onClose={() => setMasSinCargar(false)}
            closeLabel="Cerrar aviso"
          >
            Sin conexión: no se pudo abrir el menú.
          </Toast>
        </div>
      )}

      {HojaBuscar ? (
        <HojaBuscar
          open={isMobileSearchOpen}
          onOpenChange={(abierta) => {
            setIsMobileSearchOpen(abierta);
            if (!abierta) setSearchQuery("");
          }}
          consulta={searchQuery}
          onConsulta={setSearchQuery}
          resultados={searchResults}
          onElegir={handleSelectAlumno}
        />
      ) : null}
      {buscarSinCargar && (
        <div className="s-toasts" role="region" aria-label="Avisos del buscador">
          <Toast
            variant="error"
            data-testid="studio-buscar-error"
            action={{ label: "Reintentar", onClick: abrirBuscar }}
            onClose={() => setBuscarSinCargar(false)}
            closeLabel="Cerrar aviso"
          >
            Sin conexión: no pudimos abrir el buscador.
          </Toast>
        </div>
      )}

      {/* Avisos de vidrio (abajo a la derecha). Con el vidrio apagado no se monta nada: cada pantalla dibuja el suyo. */}
      {vidrio ? <StudioToaster titulo="Avisos" data-testid="studio-avisos" /> : null}

      {sesionStaff && tambienEntrenaOpen ? (
        <TambienEntrenaDialog
          open={tambienEntrenaOpen}
          onOpenChange={setTambienEntrenaOpen}
          currentUserId={sesionStaff.id}
          esAdmin={sesionStaff.esAdmin}
          onGuardadoPropio={setTambienEntrena}
          onGuardado={() => {
            void import("@/components/coach/tambien-entrena-dialog").then((m) => m.refrescarStoresTambienEntrena());
          }}
        />
      ) : null}

      {/* K0 i · Contenedor de capas con el ámbito, al final del armazón */}
      <div id="s-capas" className="theme-studio s-capas" data-v3="" data-motion="base" />
    </div>
  );
}
