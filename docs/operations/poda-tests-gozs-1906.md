# Poda de tests de src/__tests__ (GOZS-1906)

Categorías: **A** comportamiento externo · **B** acoplado a la implementación · **BINV** B que protege un invariante (RLS, seguridad de migraciones, ADR-005, datos demo o personales) · **C** auditoría de un solo uso con el invariante cubierto en otro lado · **MIX** mezcla A y B en el mismo archivo.

Solo se borran archivos B o C enteros, y los BINV cuyo invariante ya cubre un spec PGlite. Los MIX se conservan intactos: sacarles bloques sería tocar specs que se quedan (punto 3 del issue).

| Archivo | Cat. | Acción | Motivo | Cobertura / it A/B |
|---|---|---|---|---|
| `acciones-coach-persisten-gozs-700.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `activar-rutina-atomica.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `actualizar-perfil-alumno-atomico.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `actualizar-perfil-alumno-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `adherencia-componente.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `adherencia.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `advisors-definer-sin-bypassrls-gozs-1765.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `advisors-security-definer-gozs-1369.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `agenda-cancelar-defaults-gozs-251.spec.ts` | MIX | Se conserva | Un test real del store (cancelar clase, avisos por chat y defaults); dos leen el texto de ClassAgenda con fuenteAgenda. | 1/2 |
| `agenda-clase-cancelada-tachada-gozs-1703.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-clases-coach-studio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-cobros-coach.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `agenda-feriados-loop-gozs-1247.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-hueco-navegacion-gozs-1589.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-mes-liviana-gozs-1670.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-online-reactivar-recurrencia.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `agenda-online-ux-unificado-gozs-638.spec.tsx` | MIX | Se conserva | Casi todo renderiza la agenda online y mira testid y texto; unos pocos tests buscan literales en el código de la agenda. | 10/3 |
| `agenda-rango-dinamico-gozs-385.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-rango-sin-detalle-gozs-1670.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `agenda-rango-visible-gozs-1256.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-realtime-invalida-rango.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `agenda-tokens-cabecera-grilla.spec.ts` | B | Borrado | Busca tokens en globals.css, tailwind.config y ClassAgenda como texto; COLOR_ACTIVIDAD solo se compara por nombres de clase. | - |
| `agenda-vista-dia-linea-tiempo-gozs-1748.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `aislamiento-storage-usuario-gozs-284.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alerta-dolor-agudo-dashboard.spec.ts` | B | Borrado | Busca con toContain en el texto de dos migraciones SQL (trigger de dolor AGUDO); no ejecuta SQL ni protege un invariante de la lista. | - |
| `alerta-dolor-fallback-org-gozs-1777.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alertas-dolor-sin-override-por-nombre.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alertas-historial-dolor-quick-swap.spec.ts` | BINV | Borrado | Casi todo es texto de la migración (RLS sin USING true, quick_swap SECURITY DEFINER), tipos dummy, lógica simulada en el test y una llamada a Supabase real. | RLS ya cubierto en multi-org-fundacion-gozs-1763.db.spec.ts; DEFINER de quick_swap_ejercicio en multi-org-definer-gozs-1765.db.spec.ts |
| `alertas-orden-prioridad.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-alumno-actividades-clases-fijas.spec.ts` | MIX | Se conserva | El mensaje de WhatsApp y el store de clases fijas se prueban de verdad; la estructura del formulario sale del texto del modal. | 5/6 |
| `alta-alumno-aviso-gozs-1781.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-alumno-directa.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alta-alumno-frontend.spec.ts` | MIX | Se conserva | Casi todo busca literales en invite-student-modal, force-password-change y login; solo los dos tests del middleware (forceChange) son de comportamiento. | 2/12 |
| `alta-alumno-opt08-viajes.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-clases-fijas-agenda-gozs-1585.spec.tsx` | MIX | Se conserva | Renderiza InviteStudentModal y prueba horariosDesdeAgenda; un test recorre src buscando HORARIOS_PREDETERMINADOS como texto. | 7/1 |
| `alta-cobro-sin-acceso-financiero-gozs-1575.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-cobro-solo-head-coach-gozs-1768.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-entrenador-auxiliar-gozs-1412.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alta-fecha-pago-ui-gozs-1493.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alta-fecha-pago-vencimiento-gozs-1493.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alta-multiactividad-sin-plan-gozs1094.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alta-pagada-vigencia-auditoria-gozs-1423.spec.ts` | A | Se conserva | Aplica la migración en PGlite y verifica vencimiento, mora, auditoría y RLS de auditoria_cambios ejecutando SQL. | - |
| `alta-proximos-pasos-reglas.spec.tsx` | MIX | Se conserva | Regla pura, renderToStaticMarkup del resumen, Stepper y handler; varios tests leen la hoja 20 CSS, el fuente del resumen y gestion-alumnos. | 21/6 |
| `alta-proximos-pasos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alumno-dias-entreno.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `alumno-nuevo.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `alumnos-directory-collapsible.spec.ts` | B | Borrado | Todos los tests buscan con toContain y regex en el texto de la vista de Inicio (fuenteInicio). | - |
| `api-coach-entrenadores-security.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `aplicar-precios-vigentes.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `aproximacion-pr.spec.ts` | MIX | Se conserva | Fórmulas y reglas de aproximación importadas y probadas; el bloque Gherkin lee WarmupModal y EjercicioActivo como texto. | 13/5 |
| `arbol-rutina-version-por-plan.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `arranque-inicio-snapshot-adr007.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `arranque-un-viaje-adr007.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `asignar-clases-fijas-lote.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `asignar-rutina-copia-rls-gozs-1497.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `asignar-rutina-filtro-etiqueta-gozs-1524.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `asignar-rutina-todas-plantillas-gozs-1497.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `assign-routine-preview.spec.ts` | MIX | Se conserva | Plantillas, store con RPC y modal renderizado son de comportamiento; el test de cableado busca literales en fuenteInicio. | 8/1 |
| `athlete-alumno-id-y-sync-en-curso-gozs-1108.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-autofinish-last-set.spec.ts` | MIX | Se conserva | El store cubre el cierre automático y el timer de descanso; dos tests buscan regex en el código de EjercicioActivo y useLiveWorkout. | 3/2 |
| `athlete-c1-c4-dogfood-gozs-1110.spec.tsx` | MIX | Se conserva | Renderiza PainReportModal, LoginPage e InicioMisDias y prueba la hidratación offline; un test busca regex en athlete-v7.css. | 10/1 |
| `athlete-carga-tanda2-gozs-1403.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-celebracion-cierre-dia.spec.ts` | MIX | Se conserva | CierreDiaModal renderizado y volverAlInicio del store; dos tests buscan literales y orden de líneas en el código fuente. | 9/2 |
| `athlete-cerrar-con-atras.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-chat-sin-respuestas-rapidas-gozs-1702.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-cierre-automatico-y-serie-invalida-gozs-1076.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-corregir-serie-sesion.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-dias-entreno.spec.tsx` | MIX | Se conserva | Hojas y entradas montadas con createRoot, cola offline y ICS son de comportamiento; nueve tests leen la hoja 20-dias-calendario.css y fuentes TSX. | 29/9 |
| `athlete-dias-semana.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-dogfood-v72-gozs-1382.spec.tsx` | MIX | Se conserva | Renderiza RutinaDelDia, EjercicioActivo y PainReportModal con interacción; un test busca regex en athlete-v7.css (sticky sin señal). | 6/1 |
| `athlete-exercise-notes-button.spec.ts` | MIX | Se conserva | ExerciseNotesModal renderizado y notas en el store; cinco tests buscan literales en el código de ejercicio-activo. | 7/5 |
| `athlete-exercise-selector-column.spec.ts` | MIX | Se conserva | Cuatro tests buscan literales en rutina-del-dia.tsx; dos cargan la sesión en el store y cuentan los ejercicios. | 2/4 |
| `athlete-f2a-fix-pliegues-cierre.spec.tsx` | MIX | Se conserva | Los details y el Cierre se verifican renderizados; tres tests buscan regex sobre reglas de athlete-v7.css. | 2/3 |
| `athlete-fixes-pr-sync-etiquetas.spec.ts` | MIX | Se conserva | cargarUltimaVez, upsert en lote y etiquetas se prueban de verdad; dos tests buscan literales en use-live-workout y el overlay. | 5/2 |
| `athlete-fondo-liso.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-fondo.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-historial-pestanas-gozs-1701.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-historial-sesiones.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-identidad-local-primero.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-identidad-revalidacion-gozs-1254.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-indicaciones.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-inicio-mis-dias.spec.ts` | MIX | Se conserva | Tres tests prueban el store (te toca hoy, cambio de día); cinco buscan literales en page, InicioMisDias y sus testid. | 3/5 |
| `athlete-live-workout.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-load-errors-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-logica-pura-f1.spec.ts` | MIX | Se conserva | estimarDuracion, cumplimiento del mes y formatearObjetivoSerie son de comportamiento; tres tests leen el texto de ejercicio-activo y use-live-workout. | 9/3 |
| `athlete-m3-rutina-ciclo-ss.spec.tsx` | MIX | Se conserva | Renderiza RutinaDelDia y EjercicioActivo y prueba el hook de superserie; un test busca regex en athlete-v7.css. | 3/1 |
| `athlete-mobile-native-gozs-1105.spec.tsx` | MIX | Se conserva | Viewport, RestTimer, superserie y candado se prueban renderizados; seis tests buscan regex en globals.css y athlete-v7.css. | 18/6 |
| `athlete-molestias-herencia.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-molestias-persistencia.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `athlete-molestias-primer-login-gozs-1421.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-motion-profiles-gozs-1210.spec.ts` | B | Borrado | Todos los tests buscan regex en los CSS de v7, layout.tsx y use-presencia.ts leídos como texto. | - |
| `athlete-motivo-cambio-dia.spec.ts` | MIX | Se conserva | Chips, store, sync diferido y formatCambioDia son de comportamiento; cuatro tests buscan literales en InicioMisDias, el drawer y el store. | 12/4 |
| `athlete-nombre.spec.ts` | MIX | Se conserva | nombreParaSaludo y guardarNombrePreferido se prueban online y offline; un test busca la llamada en el texto de AthleteShell. | 9/1 |
| `athlete-offline-silent-sync.spec.ts` | MIX | Se conserva | Dos tests ejercitan la cola offline y el aviso de error; cinco buscan literales en ejercicio-activo y athlete-shell. | 2/5 |
| `athlete-perfil-incompleto-error-boundaries.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-plan-real.spec.ts` | MIX | Se conserva | fetchPlanAlumno y loadStudentSession van contra un PostgREST falso; un test busca datos demo y el dataset legado en el fuente. | 4/1 |
| `athlete-plausibility-guards.spec.tsx` | MIX | Se conserva | Renderiza LiveWorkout y CorregirSerieSheet y prueba la marca atípica en el store; un test busca la UI kgwarn en el texto de EjercicioActivo. | 6/1 |
| `athlete-preview-longpress-video-ss.spec.tsx` | MIX | Se conserva | Long-press, tarjeta de preview y videos se prueban renderizados; siete tests buscan literales en rutina-del-dia, EjercicioActivo y regex en el CSS. | 19/7 |
| `athlete-profe-feedback-fixes.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-progreso-deeplink.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-pwa-config-logout-gozs-1593.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-realtime-plan-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `athlete-realtime-plan-inicio.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-realtime-plan.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-registro-serie-gozs-1096.spec.tsx` | MIX | Se conserva | Campos vacíos, candado, RPE y coma decimal se prueban renderizados; cuatro tests buscan regex en el bloque pointer coarse del CSS. | 9/4 |
| `athlete-reloj-sesion-caducidad-gozs-1065.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-reparar-sesiones.spec.ts` | MIX | Se conserva | repararSesionesNoUuid y el destrabe de la cola se prueban de verdad; un test busca el orden de llamadas en el texto de AthleteShell. | 4/1 |
| `athlete-responsive-rest-timer.spec.tsx` | MIX | Se conserva | RestTimer y AthleteShell renderizados, más existencia de los logos; tres tests buscan hex y clases en el fuente y el CSS. | 8/3 |
| `athlete-resume-usa-barra-studio-loading.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-rpe-objetivo-banda-unificada.spec.tsx` | MIX | Se conserva | Cinco tests renderizan la banda de objetivos de EjercicioActivo; uno busca selectores en athlete-v7.css. | 5/1 |
| `athlete-rpe-reg-serie-individual-gozs-1579.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-semana-prefijo-dia.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-sesion-uuid.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-set-type-taxonomy-popover.spec.ts` | MIX | Se conserva | Cuatro tests buscan literales en ejercicio-activo e icons.tsx; uno prueba updateSetType del store sin afectar el timer. | 1/4 |
| `athlete-sheet.spec.tsx` | MIX | Se conserva | AthleteSheet renderizado y siguienteElementoFoco son de comportamiento; un test lee el fuente para el manejo de Escape y foco. | 4/1 |
| `athlete-sin-kilos-gozs-1700.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-single-set-workout.spec.ts` | MIX | Se conserva | Cuatro tests del store (precarga, edición, timer); siete buscan literales en ejercicio-activo, rutina-del-dia, use-live-workout y primitivas. | 4/7 |
| `athlete-ss-mini-banda-tribanda-gozs-1114.spec.tsx` | MIX | Se conserva | La tribanda de superserie se prueba renderizada e interactuando; un test busca regex en athlete-v7.css. | 10/1 |
| `athlete-ss-plausibility-and-loading.spec.tsx` | MIX | Se conserva | El hook de superserie, el par unilateral y loading.tsx se prueban de verdad; un test mezcla render con literales del fuente de EjercicioActivo. | 8/1 |
| `athlete-sw-shell.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-sync-duracion-acotada-gozs-1065.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-sync-por-version.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-touch-48px-ss-historial-gozs-1103.spec.tsx` | MIX | Se conserva | Tooltip1RM, el descanso de ronda e Historial se prueban renderizados; tres tests buscan regex en el bloque pointer coarse del CSS. | 6/3 |
| `athlete-uuid.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-v10-rpe-racha-terminar-gozs-1846.spec.tsx` | MIX | Se conserva | Hoja RPE, racha, BotonMantener y Terminar se prueban renderizados; tres tests leen la hoja CSS v10 como texto. | 20/3 |
| `athlete-v7-base.spec.ts` | B | Borrado | Todos los tests buscan literales y regex en layout.tsx, athlete-v7.css, globals.css y tailwind.config leídos como texto. | - |
| `athlete-v7-contraste.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-v7-css-particion.spec.ts` | B | Borrado | Lee athlete-v7.css como texto: solo comprueba @import ordenados y un tope de 600 líneas por parte. Estructura de archivos, no comportamiento. | - |
| `athlete-v7-ejercicio.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-v7-inicio.spec.tsx` | MIX | Se conserva | Casi todo renderiza InicioMisDias y stores. Un solo it (cooldown) hace toContain sobre la fuente de inicio-mis-dias.tsx. | 19/1 |
| `athlete-v7-onboarding-cierre.spec.tsx` | MIX | Se conserva | Renders y stores reales de onboarding y cierre. Tres it afirman sobre la fuente de onboarding y del hook. | 22/3 |
| `athlete-v7-rutina.spec.tsx` | MIX | Se conserva | CP2 y CP3/CP5 renderizan RutinaDelDia y AthleteAppPage. Registro, Configuración y CP5 hacen toContain sobre la fuente .tsx. | 4/3 |
| `athlete-v7-shell.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-v7-sin-colores-viejos.spec.ts` | B | Borrado | Recorre los .ts/.tsx/.css del alumno con regex de hex, clases Tailwind viejas y emojis, y busca imports de plate-calculator. Todo es texto fuente. | - |
| `athlete-video-serie.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-video-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-video-subida.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `athlete-video-upload-modal.spec.tsx` | MIX | Se conserva | Renderiza VideoUploadModal y EjercicioActivo y chequea los mensajes exportados. Un it lee la fuente de ejercicio-activo buscando handlers. | 4/1 |
| `athlete-youtube-video.spec.ts` | MIX | Se conserva | Utilidades de YouTube, store y render de ExerciseVideoModal son comportamiento. El it F-13 hace toContain sobre la fuente de ejercicio-activo. | 13/1 |
| `auditoria-cambios-ui.spec.tsx` | A | Se conserva | Renderiza AuditoriaCambiosPanel y prueba normalizarFiltro, resumirCambio y pedirPaginaAuditoria con un cliente simulado. Auditoría es función del producto. | - |
| `auditoria-historial-keyset.spec.tsx` | A | Se conserva | Store de paginación por cursor, frescura y render de AuditoriaHistorial. Asserts sobre markup y estado. | - |
| `auditoria-rls-perf-gozs-1413.spec.ts` | A | Se conserva | PGlite con migraciones reales: visibilidad de auditoria_cambios por rol y plan de ejecución de la política RLS. | - |
| `auth-callback-recuperacion-gozs-715.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `auth-invitacion-hardening-rls.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `aviso-record-componente.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `backfill-rol-app-metadata.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `backup-restore-gozs.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `baja-administrativa-db-gozs-1374.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `baja-alumno-membresia-gozs-1824.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `bandeja-chat.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `biblioteca-busqueda-sin-rpc-por-tecla.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `biblioteca-maestra-v12-gozs-1391.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `biblioteca-maestra-v12-ui-gozs-1391.spec.tsx` | A | Se conserva | Lee el JSON semilla de taxonomía (fixture contrato) y renderiza modales, biblioteca y constructor con testing-library. | - |
| `biblioteca-v12-coach-studio-fix-gozs-1395.spec.tsx` | A | Se conserva | Renderiza biblioteca, preview, quick swap y tablero con el dataset v1.2 y afirma sobre el DOM. Solo lee JSON fixture. | - |
| `bimodal-theme-toggle.spec.ts` | B | Borrado | Los it de localStorage prueban sus propios mocks y formatIndec está reimplementado en el test. El resto es toContain sobre CSS, shells y package.json. | - |
| `bootstrap-studio-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `boton-estado-v10-gozs-1852.spec.tsx` | MIX | Se conserva | Los cinco estados de BotonEstado se renderizan y se leen. Tres it aplican regex a 03-controles.css. | 6/3 |
| `buscar-ejercicios-biblioteca-gozs-1501.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `business-kpi-strip-promocion.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `business-kpi-strip.spec.ts` | MIX | Se conserva | Solo el it de esSinEntrenar7d y dataset demo es comportamiento. Los otros hacen toContain/regex sobre la fuente de inicio, del strip y de kpi-card. | 1/3 |
| `calendario-ics.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cambio-plan-componente.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cambio-plan.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `canvas-layout-entrenador-ficha-gozs-1590.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `canvas-layout-entrenador-rls-gozs-1590.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `canvas-layout-v3-tope.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `canvas-layout-v3.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `canvas-paneles-ficha-ancho.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `canvas-paneles-ficha-reconciliacion.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cargas-por-ejercicio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `catalogo-bajo-demanda-adr007.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `catalogo-ejercicios-por-clave.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `catalogo-global-version-opt10.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `catalogo-seguridad-invariantes.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `chat-apertura-sin-pedidos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-athlete-abrir-resumen-opt01.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-athlete-acotado.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-athlete-ver-anteriores.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-bandeja-renglon-sin-cargar-gozs-1663.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-load-errors-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-notif-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `chat-notif-push-ui.spec.tsx` | MIX | Se conserva | Renders de inicio, shell, ChatFab y cancelación, más store y RPC simulados. Dos it validan texto fuente. | 12/2 |
| `chat-transferencia-auditoria-rutina.spec.ts` | A | Se conserva | PGlite: RPC transferir_conversacion_gozs, triggers de auditoría de rutina y RLS de conversaciones y auditoria_cambios ejecutados de verdad. | - |
| `chat-tras-cancelar-clase.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-ui-gozs-transferencia.spec.ts` | MIX | Se conserva | Store, cola offline, RPC simulado y handleAthleteChatKeyDown real son comportamiento. Identidad GOZS, ChatFab, ficha, filtros y focus trap por toContain en la fuente. | 8/7 |
| `chat-ui-shared-messaging.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `chat-unified-messaging.spec.ts` | BINV | Se conserva | Simula la RLS de mensajes con funciones escritas en el propio test y hace toContain sobre la migración SQL. Invariante: RLS de conversaciones y mensajes. | Parcial: chat-transferencia-auditoria-rutina.spec.ts, chat-notif-db.spec.ts. Falta PGlite de RLS INSERT en mensajes (suplantar remitente): reescribir. |
| `check-bundle-budget.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `checks-ejercicios-en-rutina.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `cierre-automatico-rol-jwt-gozs-1075.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `clase-cancelada-clases-hoy-gozs-1703.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `clase-comentario-agenda-gozs-1704.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `clases-fase2-ui.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `clases-feedback-nota-resumen.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `clases-fijas-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `clases-fijas-service.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `clases-hoy-sin-cupo-gozs-1552.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `clases-reservas-ui.spec.ts` | MIX | Se conserva | Flujos de reserva sobre el store, textoCupo y dataset son comportamiento. Persistencia, vistas de agenda y ficha y rutas por texto fuente. | 11/5 |
| `coach-mutations-and-cuestionario-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-chat-action.spec.ts` | MIX | Se conserva | menuDeFila con clicks, coach-studio store, chat store y cola offline son comportamiento. Toggle WhatsApp, 56 px, gap-2 y ficha son toContain sobre la fuente. | 7/4 |
| `coach-studio-clases-hoy-chat.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-cobros-estado-progreso-gozs-1102.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-kpis-fila-periodo.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-navigation-shell.spec.tsx` | MIX | Se conserva | Renderiza menú de cuenta, topbar y barra móvil. Secciones, tooltips, ⌘K, grilla y FAB con toContain/regex sobre la fuente. | 3/6 |
| `coach-studio-para-revisar-hoy.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-qa.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-responsive-mobile-kpi.spec.tsx` | MIX | Se conserva | Renderiza DataTable, StudioShell y la tarjeta de retención. Columnas, clases md:, barra inferior y colores por texto fuente. | 5/6 |
| `coach-studio-student-detail-header.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-sync-planes-dias.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coach-studio-v2-ui.spec.ts` | MIX | Se conserva | Solo los tres templates de generateWhatsAppArgentinoUrl son comportamiento. El resto hace toContain/regex sobre la fuente. | 3/16 |
| `coach-studio-v2.spec.ts` | MIX | Se conserva | Vigencia, WhatsApp, Epley/Brzycki/tonelaje y cola offline son reales. Semáforos reimplementados en el test y toContain sobre .tsx y SQL. | 12/20 |
| `coach-studio.test.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-contadores-vencimiento-gozs-1423.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-ficha-reales-labels.spec.tsx` | A | Se conserva | Renders y stores de cobros, ficha y modales con Supabase simulado. Solo tres asserts sueltos leen invite-student-modal. | - |
| `cobros-lecturas-acotadas.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-panel-coach-studio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-panel-ui-planes.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-periodo-gozs-1496.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-por-confirmar-gozs-1885.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-por-confirmar-roles-gozs-1885.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-primera-visita-gozs-1609.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-reales-asignar-suscripcion.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `cobros-registrar-pago-cabecera-gozs-1724.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-relectura-frescura-gozs-1559.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-renovar-gozs-1696.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-solo-lectura-coach-gozs-1768.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-una-fila-por-alumno.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cobros-vence-ciclo-vigente-gozs-1485.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `coherencia-datos.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cola-offline-duracion-y-dia-borrado.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `consentimiento-datos-frontend.spec.tsx` | MIX | Se conserva | El doc legal comparado con CONSENTIMIENTO_SECCIONES, el gate, el store y el fixture e2e son comportamiento. Un it hace regex sobre athlete-v7.css. | 13/1 |
| `consentimientos-datos-rls.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `consistencia-superserie-duracion-atras-gozs-1577.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `constructor-arrastrar-ejercicio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `constructor-busqueda-ranking-gozs-1486.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `constructor-guardado-sin-desmontar.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `contrataciones-domain.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `contrataciones-pagos-auditoria.spec.ts` | A | Se conserva | PGlite con migraciones: RLS de contrataciones y pagos, RPC de renovación idempotente, extensión auditada y vencimientos. | - |
| `copiar-dia-gozs-1498.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `critical-alerts-inbox-testeo.spec.ts` | MIX | Se conserva | Un it solo hace toContain de una condición literal en para-revisar-hoy.tsx. El otro ejercita critical-alerts-store. | 1/1 |
| `cuestionario-inicial-obligatorio-rls.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `cuestionario-inicial-obligatorio-ui.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `cuestionario-inicial-v10-gozs-1847.spec.tsx` | MIX | Se conserva | Renderiza el cuestionario con sus estados (envío, error, offline, aria). Un it hace regex sobre el CSS. | 7/1 |
| `cupo-mensual-sin-dias-fijos-gozs-1494.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `cupo-mensual-sin-dias-fijos-ui-gozs-1494.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `curva-permanencia.spec.tsx` | MIX | Se conserva | Secciones A-D y F renderizan la tarjeta y la página. La sección E es regex y contraste sobre el CSS. | 44/9 |
| `deploy-dev-workflow.spec.ts` | A | Se conserva | Lee .github/workflows/deploy-dev.yml, que es el contrato del deploy: triggers, concurrencia, environment y orden push→check. | - |
| `deshabilitado-legible-gozs-1889.spec.tsx` | MIX | Se conserva | Los indicadores de pasos del Alta se prueban con React en jsdom. Opacidad y contraste salen de parsear CSS como texto. | 2/6 |
| `design-system-doc.spec.ts` | B | Borrado | Compara DESIGN_SYSTEM.md con el código por texto: existencia de archivos, regex de tokens y clases en CSS y regex de exports. | - |
| `dev-env-badge.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `diagnostico-zona-segura-gozs-1745.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-entreno-arranque-un-viaje.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-entreno-lib.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-entreno-store-cola.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-repetibles-atleta-gozs-1711.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-repetibles-gozs-1711.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `dias-repetibles-gozs-1711.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `dias-repetibles-studio-gozs-1711.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `directorio-alumnos-paginado.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `directorio-alumnos-proyeccion.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `directorio-fichas-lote-gozs-1665.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `directorio-kpis-gozs-1561.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `directorio-sin-rutina-gozs-1561.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `documentacion-testeo.spec.ts` | MIX | Se conserva | Renderiza DocumentacionPagina y usa los ejemplos reales de 1RM. Un it hace toContain sobre studio-shell y secciones-studio. | 4/1 |
| `dolor-eva-estado-unico.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `duracion-sesion-plausible-gozs-1064.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `edge-contexto-llamante-gozs-1788.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `edge-cors-allowlist.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ejercicios-load-error-gozs-893.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ejercicios-rls-propietario-gozs-1521.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ejercicios-usa-barra.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `eliminar-proxy-sh.spec.ts` | B | Borrado | El único it hace casi todo not.toContain/regex sobre fuenteInicio; las 6 columnas de crearColumnasAlumnos quedan en otros specs de directorio. | - |
| `entrenador-apoyo-rls.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `entrenador-apoyo-ui.spec.tsx` | MIX | Se conserva | Reglas de permisos, store, API route y renders son comportamiento. El it del texto RLS obsoleto lee fuenteFicha. | 15/1 |
| `entrenador-auxiliar-finanzas-gozs-1412.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `entrenador-auxiliar-ui-gozs-1412.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `enviar-push.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `equipo-acceso-por-persona.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `equipo-acceso-reglas.spec.ts` | MIX | Se conserva | Niveles, bloqueos, frases, tira, organizacion-service y auditoría son funciones reales. La hoja 21 se prueba con regex sobre el CSS. | 24/5 |
| `equipo-finanzas-vencimiento.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `error-boundaries-telemetria-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `errores-app.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `estado-cuota-inicio-gozs-1693.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `estancamiento.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `etiquetado-canonico-ejercicios.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `feedback-clase-realtime-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `feedback-clase-realtime-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `feriados-argentina.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `feriados-lib.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-actividad-paginas.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-altos-cache.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno-actividad-pago.spec.ts` | MIX | Se conserva | Derivación de actividad, estado de pago, montos y registrarPago en el store son comportamiento. Dos it hacen toContain sobre fuenteFicha. | 11/2 |
| `ficha-alumno-scroll-y-etiqueta-1rm.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno-sin-chunk.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno-totales-servidor.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno-un-pedido.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno-vista-un-pedido.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-alumno.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ficha-carga-ejercicios-por-dia.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-carga-fuentes.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-carga-paneles.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-carga-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-cargas-por-ejercicio.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ficha-coach-sesiones-membresia-gozs-1095.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-destacar-ejercicio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-dolor-activo-live-gozs-1244.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-en-url-gozs-1297.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-marcas.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-paneles-controles.spec.tsx` | MIX | Se conserva | Primitivos, foco y arrastre en jsdom y la ficha entera con React son comportamiento. Hojas CSS, galería/doc y deuda visual por texto. | 21/9 |
| `ficha-paneles-personalizar.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ficha-volver-origen-gozs-1490.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `force-password-change-refresh-session.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `force-password-change-viajes.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `fuente-unica-alumno-al-dia.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `galeria-solo-desarrollo.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gestion-alumnos-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `gestion-alumnos-gozs-1502.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `global-error-and-not-found-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-1062-studio-editar-plantilla-rangos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-1189-buscador-ejercicios.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-1189-catalogo-lista.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-430-exercise-preview-modal.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-686-registro-sesion-datos-reales.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `gozs-873-v7-m3-fixes.spec.tsx` | MIX | Se conserva | Render de EjercicioActivo, precarga, vueltas de superserie y sugerencia son comportamiento. Biblioteca y líneas conectoras por texto. | 6/3 |
| `guardar-rutina-con-arbol.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `guardar-rutina-consolidada.spec.ts` | B | Borrado | toContain/indexOf sobre el SQL de la migración de guardar_rutina. La lógica ya se ejercita en guardar-rutina-con-arbol.db.spec.ts. | guardar-rutina-con-arbol.db.spec.ts |
| `guardar-rutina-normaliza-superseries.spec.ts` | B | Borrado | toContain/regex sobre una migración intermedia ya reemplazada. Superseries se ejercitan en guardar-rutina-con-arbol.db.spec.ts. | guardar-rutina-con-arbol.db.spec.ts |
| `guardar-rutina-versionado-activa.spec.ts` | B | Borrado | toContain/indexOf sobre una migración intermedia ya reemplazada. El archivado de la versión anterior se ejercita en guardar-rutina-con-arbol.db.spec.ts. | guardar-rutina-con-arbol.db.spec.ts |
| `guardia-auth-getuser.spec.ts` | MIX | Se conserva | Los caminos de escritura con identidad publicada son comportamiento. La guardia escanea src/ buscando auth.getUser() como texto. | 6/2 |
| `hardening-obtener-o-crear-conversacion.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `hcaptcha-login-gozs-1720.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `hcaptcha-login-pagina-gozs-1720.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `headers-seguridad-gozs-1719.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `historial-clases-gozs-848.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `historial-ejercicio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `historial-formato-gozs-1724.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `historial-sesiones.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `impacto-precio-plan.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inapp-chat-athlete-notif-drawer-cobros.spec.tsx` | A | Se conserva | Renders y clicks de menú de fila, ChatFab, banner, insignia y drawer de cobros. Un solo toContain suelto sobre fuenteInicio. | - |
| `indec-copy.spec.ts` | B | Borrado | Solo not.toContain/toContain sobre la fuente de coach-studio-view y roster-pill-label buscando el copy. | - |
| `ingresos-solo-lectura-coach-gozs-1768.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ingresos-vista-cobros.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-en-vivo-lib.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-en-vivo.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `inicio-en-vivo.spec.tsx` | MIX | Se conserva | Renders, store, reloj y descartes de Inicio en vivo son comportamiento. La hoja 28 y los contratos son regex sobre CSS y fuente. | 42/8 |
| `inicio-fichas-gozs-1742.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-fichas-gozs-1746.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-movil-fichas-sin-punto-gozs-1747.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-movil-franja-cuotas-gozs-1848.spec.tsx` | MIX | Se conserva | Renderiza la franja con sus estados y prueba agruparCuotas. Dos it hacen regex sobre 19-inicio-movil.css. | 8/2 |
| `inicio-movil-gozs-1746.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-movil-saludo-por-vencer-gozs-1887.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `inicio-sidebar-sesion-nueva-gozs-1423.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `instant-loading-studio-metrics-342.spec.tsx` | MIX | Se conserva | Solo el render de StudioLoading es comportamiento. Los demás hacen toContain sobre cargando.tsx, la vista, el shell y el dashboard. | 1/5 |
| `invitacion-miembro-gozs-1781.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `invitacion-miembro-gozs-1781.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `invitacion-org-ui-gozs-1781.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `invitar-miembro-boton-estado.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `invite-student-arancel-y-origin-gozs-1098.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `invite-student-partial-errors-g12.spec.tsx` | MIX | Se conserva | Renderiza AltaExitosaResumen e IslaRoutineWorkbench con errores parciales; un test lee la fuente. | 7/1 |
| `isla-ejercicios-por-dia.spec.tsx` | MIX | Se conserva | Panel y minigráfico montados en jsdom; la sección C lee el CSS de la hoja 27 como texto. | 43/4 |
| `isla-fuerza-1rm.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `isla-metricas-1rm.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `isla-puesta-a-punto.spec.tsx` | MIX | Se conserva | Panel, navegación y ficha en vivo reales; el bloque por dentro y un test CSS leen fuente o CSS. | 34/6 |
| `isla-salud-anamnesis-eva.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `islas-sesiones-actividad-membresia.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `job-diario-generar-cuotas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `kpi-ingresos-anual-cobros.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `kpi-ingresos-desagregado.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `kpi-ingresos-mensuales.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `kpis-alumnos-al-dia-gozs-1109.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `kpis-clave-por-rango.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `kpis-cobranza-fin-de-periodo.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `kpis-negocio-una-pasada.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `landing-session-sin-red.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `landing-stage1-gozs499.spec.tsx` | MIX | Se conserva | Casi todo es toContain sobre page.tsx, kit.tsx, globals.css y tailwind; footer, FAQ, hero y h2 se renderizan. | 4/12 |
| `landing-stage2-gozs500.spec.tsx` | MIX | Se conserva | Mayormente strings de clases en la fuente; la sección 02 y los atributos img se verifican en HTML renderizado. | 2/8 |
| `landing-storytelling-evidencia.spec.tsx` | MIX | Se conserva | Narrativa y CTAs renderizados según sesión; invariantes anti-slop y ADR-005 sobre la fuente y globals.css. | 27/8 |
| `limpiar-columnas-sin-uso.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `limpiar-ejercicios-propios.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `limpieza-sesion-fantasma-remanente.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `login-redirect-seguro.spec.ts` | MIX | Se conserva | sanitizeRedirectTo y resolvePostPasswordChangeRedirect probados unitariamente; 3 tests leen el texto de login/page.tsx. | 9/3 |
| `logros-racha.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `marcas-incrementales-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `marcas-reconciliacion-incremental-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `membresia-por-actividad-gozs-1586.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `membresias-clases-reservas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `mensajes-predeterminados-chat-gozs-1706.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `mensajes-predeterminados-rls-gozs-1706.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `metricas-permanencia-cohorte.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `metricas-salud-card.spec.tsx` | MIX | Se conserva | Tarjeta real con red falsa; la sección F y el test de caché leen CSS o fuente. | 39/7 |
| `metricas-salud-matriz.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `metricas-salud.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `mi-progreso-componente.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `mi-progreso-gozs-849.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `mi-progreso-ranking-funcional.spec.tsx` | MIX | Se conserva | Renderiza MiProgreso con ranking; una regex sobre el texto de progreso/page.tsx. | 3/1 |
| `mi-progreso.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `middleware-getclaims-rbac.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `migraciones-owner-org-definer-gozs-1816.spec.ts` | BINV | Se conserva | Seguridad de migraciones: OWNER TO org_definer dentro de la ventana GRANT/REVOKE CREATE; PGlite corre como superusuario y no lo reproduce: se conserva. | sin db.spec posible; se conserva |
| `modales-tablas-fijas-cache.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `modalidades-deal-animation.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `molestias-red-flags-sustituciones.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `molestias-red-flags-ui.spec.ts` | MIX | Se conserva | Mayormente toContain sobre la fuente de pain-report-modal, para-revisar-hoy, quick-swap y la ficha; los tests del store son comportamiento. | 5/22 |
| `motivo-cambio-dia-registro-sesiones.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `motivo-orden-entrenador-db-gozs-1710.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `motivo-orden-entrenador-ui-gozs-1710.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `multi-org-aislamiento-gozs-1765.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-backfill-gozs-1764.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-baja-head-coach-gozs-1767.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-definer-gozs-1765.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-edge-functions-gozs-1778.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-finanzas-catalogo-gozs-1768.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-fundacion-gozs-1763.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-insert-org-ajena-gozs-1829.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `multi-org-invitaciones-gozs-1766.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `no-demo-literals.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `normalizar-estado-membresia.spec.ts` | BINV | Se conserva | Enum estado_membresia y policy RLS de socios vencidos verificados como texto SQL y database.types. | parcial en db specs; ver decisión |
| `nota-intervencion-sin-dolor-gozs-1551.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `offline-queue-backoff-gozs-695.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `offline-queue-batch-ola-b.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `offline-queue-errores-app-gozs-1068.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `offline-queue-sync-gozs-283.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ola-a-sync-dedup-cola.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ola-d-cola-secundarias-y-ranking-sync.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ola1-dolor-pagos.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ola2-inicio-fidelidad-datos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `onboarding-alumno-preferencias.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `onboarding-cuestionario-vista-minimalista.spec.ts` | MIX | Se conserva | RLS en PGlite, stores y cálculos reales; la sección 5 y un test de la sección 6 leen la fuente. | 30/6 |
| `opt01-arranque-un-pedido.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `opt01-sync-alumno-bloques-nuevos-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt06-cola-un-pedido-por-envio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `opt06-registrar-entrenamiento-lote-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt09-sync-alumno-huella-plan-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt13-historial-paginado-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt13-mi-progreso-alumno-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt13-revalidacion-progreso-historial.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `opt20-series-recientes-plan-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `opt20-ultima-vez-una-vez-por-sesion.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `opt23-ranking-alumno-frescura.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `opt23-ranking-studio-paralelo.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `optimizar-triggers-volumen.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `org-definer-sin-auth-gozs-1826.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pago-ficha-cuota-impaga.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pagos-informados-por-confirmar.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pagos-monto-lista-cobrado.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pain-report-banners-by-range.spec.ts` | MIX | Se conserva | Renderiza AvisoMolestia y usa el store por rango; la sección 3 lee la fuente. | 10/4 |
| `panel-plataforma-gozs-1841.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `para-revisar-hoy.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pase-prod-multi-org-gozs-1835.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `password-minimo-10-gozs-1372.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pedir-cobro.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pendientes-hoy.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `perf-studio-lecturas-medidas.spec.ts` | MIX | Se conserva | it.each importa las páginas y cuenta createClient; un test lee la fuente del layout. | 2/1 |
| `perf-supabase-server-timing.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `perfiles-nombre-preferido.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `perfiles-onboarding-completado.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `permanencia-cohorte.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pestanas-direccion-gozs-1376.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pg-cron-job-diario-contrataciones.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pg-cron-purgar-historial.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `pipeline-alertas-dolor-historial.spec.ts` | MIX | Se conserva | Comportamiento real del store y de las alertas; 4 tests verifican el texto SQL de la migración. | 6/4 |
| `plan-alumno-una-consulta-gozs-1255.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `planes-compartidos-rls.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `planes-membresia-precios.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `planes-precios-beca-gozs-1584.spec.tsx` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `planes-precios-rls-financiero-gozs-1639.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `plantillas-genericas-asignables-gozs-1381.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `plate-calculator-modal.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `plausibilidad-series.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `poda-rpcs-search-path.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `podar-extender-vigencia-plan.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `podar-tablas-muertas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `precarga-1rm-plausibilidad-gh794.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `precio-vigente-programado-gozs-1724.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `prelaunch-edge-middleware-privacy-contract.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `prelaunch-error-resilience-cobros-agenda-ranking.spec.tsx` | A | Se conserva | Stores y componentes con errores y botón Reintentar renderizados; una sola aserción de fuente. | - |
| `prelaunch-error-resilience-dashboard-ingresos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `prelaunch-humo-ciclo-completo-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `primer-cobro-gozs-1865.spec.tsx` | MIX | Se conserva | Tarjeta y reglas de visibilidad renderizadas; 3 tests leen 29-primer-cobro.css como texto. | 25/3 |
| `primer-cobro-por-org-gozs-1879.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `primer-login-trigger.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `privacidad-sin-datos-terceros.spec.ts` | BINV | Se conserva | Sin datos personales en seeds/tests/docs: escanea con privacy-guard.mjs; es el guard en sí: se conserva. | sin otra cobertura; se conserva |
| `progresion-cargas.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `proxy-baja-administrativa-gozs-1374.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `puesta-a-punto.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `push-vapid-avisos-gozs-1837.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `pwa-install-sw.spec.ts` | A | Se conserva | Ejecuta sw.js en node:vm y verifica manifest y metadata reales; un toContain final sobre layout.tsx. | - |
| `pwa-offline-fuerza-bordes.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `qa-a11y-wcag-keyboard.spec.tsx` | MIX | Se conserva | Foco y aria reales renderizados; el contraste sale de tokens de globals.css leídos como texto. | 14/8 |
| `qa-agenda-cobros-edge.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-alta-directa-primer-login.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-athlete-resto-visual-debt-tokens.spec.tsx` | C | Borrado | Auditoría puntual: regex de texto chico y colores hardcodeados en la fuente del atleta; todo lectura de fuente. | lint de estilo; no es comportamiento |
| `qa-athlete-verificacion-integral-flujo-registro.spec.ts` | C | Borrado | Auditoría puntual de cálculos de fuerza, discos y RPE de solo lectura, ya cubiertos por specs de comportamiento. | strength-metrics.spec.ts |
| `qa-audit-gozs-351-edge-cases.spec.tsx` | MIX | Se conserva | Store de cobros, plantillas y renders reales; un test lee la fuente. El cobro inicial no tiene otra cobertura. | 9/1 |
| `qa-auth-rbac-verification.spec.ts` | C | Borrado | Middleware, contraseña, strength e invitación ya cubiertos; unos 8 tests leen la fuente. | middleware-getclaims-rbac.spec.ts; password-minimo-10-gozs-1372.spec.tsx; strength-metrics.spec.ts; tests/e2e/qa-prelaunch-auth-rbac.e2e.ts |
| `qa-canvas-user-matrix.spec.tsx` | C | Borrado | Handles, ancho y colapso ya cubiertos; la sección 9 prueba reducers reimplementados dentro del propio test. | ficha-paneles-personalizar.spec.tsx; canvas-layout-v3.spec.ts |
| `qa-coach-studio-gaps.spec.ts` | A | Se conserva | Casos borde de métricas de cobros y sanitización de WhatsApp probados sobre módulos reales. | - |
| `qa-coach-studio-multiactividad-planes-corpo.spec.tsx` | A | Se conserva | Store más renders de CobrosPanel, StudentDetail y CoachStudioView; derivarBadgePlan sin otra cobertura. | - |
| `qa-cobros-eliminar-planes-membresia.spec.tsx` | A | Se conserva | eliminarPlan y tieneContratacionesActivas más render del diálogo. | - |
| `qa-combobox-alta-sexo-cobros-descuentos.spec.tsx` | MIX | Se conserva | 4 renders reales; 6 tests leen la fuente y uno verifica una fixture. | 4/7 |
| `qa-corpo-landing-auth-rbac.spec.ts` | C | Borrado | Login, RLS y timer son mocks autocontenidos; middleware y strength ya cubiertos. | middleware-getclaims-rbac.spec.ts; strength-metrics.spec.ts |
| `qa-cupos-default-sankey-ingresos.spec.tsx` | MIX | Se conserva | Store de clases real; 3 tests leen la fuente de ClassAgenda, ingresos y coach-studio-view. | 4/3 |
| `qa-fase1-contrataciones-vencimientos-backup.spec.ts` | MIX | Se conserva | Contrataciones, backup y strength son comportamiento; contiene el escaneo de la marca vieja (ADR-005) más 4 tests de fuente. | 29/7 |
| `qa-gozs-335-admin-rutina-trigger.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-gozs-339-gabriel-dual-admin.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-gozs-343-backend-sexo-peso-perfiles-camila.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-gozs-358-backend-schema-extensions.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-gozs-359-athlete-studio-fixes.spec.tsx` | A | Se conserva | Renders de CierreDiaModal, Historial y Tooltip1RM más store; una aserción final de fuente. | - |
| `qa-gozs-360-edge-cases.spec.ts` | C | Borrado | Auditoría puntual de unidades puras de parser, validador y payload, ya cubiertas por specs no-qa. | routine-helpers.spec.ts; validar-rutina.spec.ts; routine-builder-guardar-rpc.spec.ts |
| `qa-gozs-360-routine-builder-improvements.spec.tsx` | A | Se conserva | Renders de RoutineBuilderModal (selector de tags, 0s bloqueado, toggle unilateral). | - |
| `qa-gozs-361-athlete-ss-circuit-timer-dropset.spec.tsx` | A | Se conserva | Render de LiveWorkout y store para superserie, circuito, timer y dropset. | - |
| `qa-gozs-364-reps-range-stepper-cap.spec.tsx` | A | Se conserva | Parser de rango de reps más LiveWorkout montado con testing-library. | - |
| `qa-gozs-365-coach-studio-tags-biblioteca.spec.tsx` | A | Se conserva | Render de RutinasLibrary y filtros reales de rutinas-biblioteca. | - |
| `qa-gozs-380-directorio-alumnos-datatable.spec.tsx` | A | Se conserva | Render de CoachStudioView y DataTable: filas, paginación y localStorage ignorado. | - |
| `qa-gozs-386-rutinas-tabs-emptystate.spec.tsx` | A | Se conserva | RutinasLibrary montado: tabs, EmptyState accesible, filtro por objetivo y header unificado. | - |
| `qa-gozs-394-directorio-toolbar-menu.spec.tsx` | MIX | Se conserva | Badges, filtro sincronizado con la URL y menú renderizados; el criterio 4 verifica imports en la fuente. | 6/1 |
| `qa-gozs-412-constructor-cta-pie.spec.tsx` | A | Se conserva | Renderiza RoutineBuilderModal con renderToStaticMarkup y verifica el CTA al pie y el estado de día vacío. | - |
| `qa-gozs-413-superseries-warmup-propagacion.spec.tsx` | MIX | Se conserva | Render y buildGuardarRutinaPayload reales; 4 its prueban una réplica local de handleToggleTipoSerie. | 3/4 |
| `qa-gozs-414-superseries-descanso.spec.tsx` | A | Se conserva | Renderiza RoutineBuilderModal y verifica descanso bloqueado en superseries y el payload real de buildGuardarRutinaPayload. | - |
| `qa-gozs-417-rutinas-biblioteca-ejercicios-crud.spec.tsx` | A | Se conserva | Renderiza RutinasLibrary y EjerciciosLibraryTab y verifica el CRUD visible por el usuario. | - |
| `qa-gozs-418-rpe-piramidal.spec.ts` | MIX | Se conserva | validarRutina, parseTargetRpe y PGlite reales; 2 its leen tarjeta-ejercicio y ejercicio-activo como texto. | 8/2 |
| `qa-gozs-481-ejercicios-jerarquia-video-preview.spec.tsx` | A | Se conserva | Renderiza EjerciciosLibraryTab y verifica la jerarquía y la vista previa de video en el markup. | - |
| `qa-gozs-asignar-rutina-gabi-popurri.spec.ts` | A | Se conserva | Llama al servicio real asignarRutinaAAlumno y verifica los args de la RPC; nombreUnico es real. | - |
| `qa-gozs-feedback-entrenador-acceptance.spec.tsx` | A | Se conserva | Renderiza agenda, cobros, rutinas y chat con stores sembrados y verifica el texto visible. | - |
| `qa-historial-progreso-verification.spec.ts` | MIX | Se conserva | Lógica de 1RM, récords, sugerencias y stores real; 2 its leen componentes como texto. | 20/2 |
| `qa-isla-routine-workbench.spec.tsx` | A | Se conserva | Renderiza IslaRoutineWorkbench y verifica el markup y los testids. | - |
| `qa-logout-universal-ui.spec.tsx` | A | Se conserva | Renderiza StudioShell, AthleteShell, HomePage y la cápsula de sesión, y verifica el botón accesible de Cerrar sesión. | - |
| `qa-membresias-clases-reservas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-molestias-red-flags-sustituciones.spec.ts` | MIX | Se conserva | Store, PGlite (trigger, quick_swap, CHECK) y fórmulas reales; los its del modal, el banner y package.json leen fuente. | 21/5 |
| `qa-movil-gaps-gozs-201.spec.ts` | MIX | Se conserva | Plausibilidad, youtube y cola offline reales; QA-201-22/30/31 leen el layout y migraciones como texto. | 11/3 |
| `qa-observability-subissues.spec.ts` | C | Borrado | Solo verifica el texto de un doc markdown y la ausencia de dependencias en package.json; auditoría de un issue, no contrato del producto. | - |
| `qa-pulido-app-alta-cobro-rutinas-351.spec.tsx` | MIX | Se conserva | Render del modal y cobros y plantillas reales; varios its hacen toContain sobre la fuente. | 5/5 |
| `qa-rpe-objetivo-readonly.spec.ts` | MIX | Se conserva | Fórmulas Epley/Brzycki/tonelaje reales; el resto lee ejercicio-activo, icons y useLiveWorkout como texto. | 3/8 |
| `qa-rutinas-2x1-previsualizacion-peso.spec.tsx` | MIX | Se conserva | Renderiza RutinasLibrary, AthletePreviewModal e InicioMisDias; 2 its leen la fuente del shell y de la vista. | 4/2 |
| `qa-rutinas-clonacion-historico-transaccional.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `qa-seed-clases-testeo.spec.ts` | B | Borrado | Prueba un generador de fixtures de __tests__/fixtures (coach-demo-dataset), no código de producción. | - |
| `qa-sprint2-verification.spec.ts` | MIX | Se conserva | strength-metrics real; paywall, clonación y timer prueban réplicas locales definidas en el spec. | 9/13 |
| `qa-sprint3-chat-metrics-overload.spec.ts` | MIX | Se conserva | strength-metrics real; la RLS del chat, la retención y la sobrecarga usan simuladores locales. | 4/13 |
| `qa-sprint4-material3-uiux-overhaul.spec.ts` | MIX | Se conserva | Fórmulas, timer, stores y cola reales; 2 its tautológicos afirman sobre constantes locales. | 14/2 |
| `qa-ssr-ctas-text-microinteractions.spec.tsx` | MIX | Se conserva | Render SSR de HomePage, ScrambleText y CharacterReveal; varios its leen la fuente del hook, page y globals.css. | 7/7 |
| `qa-stage3-shell-inicio-directorio-ficha.spec.tsx` | MIX | Se conserva | Render de shell, KPIs, directorio y ficha; 6 its usan toContain sobre la fuente. | 10/6 |
| `qa-stage4-isla-salud-cobros-agenda.spec.tsx` | A | Se conserva | Renderiza las islas de salud y 1RM, cobros y agenda, y verifica funciones de lib reales. | - |
| `qa-student-detail-canvas-islas.spec.tsx` | MIX | Se conserva | Renderiza StudentDetail e islas; 3 its leen la fuente de la ficha y del shell. | 13/3 |
| `qa-student-detail-layout-storage-v2.spec.tsx` | MIX | Se conserva | Render de la ficha con localStorage y a11y; 1 it lee la fuente para la clave de storage v2. | 9/1 |
| `qa-student-detail-visual-debt-tokens.spec.tsx` | C | Borrado | Auditoría con regex de microtextos, colores hardcodeados y tokens sobre la fuente de la ficha y sus islas. | studio-v3-deuda-visual.spec.ts |
| `qa-studio-analytics-overload-verification.spec.ts` | A | Se conserva | Llama a las funciones reales obtenerMetricasRetencion, detectarSobrecargaProgresiva, strength-metrics y a los stores. | - |
| `qa-visual-debt-epic-stage4-audit.spec.tsx` | C | Borrado | Regex de microtextos y colores sobre la fuente de la ficha y de athlete, testids como texto y tokens de globals.css. | studio-v3-deuda-visual.spec.ts |
| `racha-categorias.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rangos-segundos-athlete-gozs-1499.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rangos-segundos-constructor-gozs-1499.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rangos-segundos-db-gozs-1499.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ranking-funcional-gozs-824.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `ranking-funcional.spec.ts` | MIX | Se conserva | Lógica de ranking, store y render reales; 1 it lee la fuente de la agenda y del shell. | 11/1 |
| `ranking-movil-gozs-1588.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ranking-sin-datos-sexo-peso.spec.ts` | B | Borrado | toContain sobre la fuente de onboarding-alumno.tsx y ranking-funcional.tsx. | - |
| `realtime-alcance-athlete.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `realtime-lazy-adr007.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `realtime-signed-out-adr007.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `recategorizar-bloques-gozs-1520.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `record-ejercicio.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `record-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `registrar-marca-ranking-gozs-1588.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `registrar-pago-corre-vigencia-gozs-1485.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `registrar-pago-fecha-cobro.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `registrar-pago-v10-gozs-1851.spec.tsx` | MIX | Se conserva | Monta RegistrarPagoHoja con createRoot (doble envío, error, formato); 3 its aplican regex sobre el CSS. | 3/3 |
| `registro-agrupado-gozs-1698.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `registro-series-mapper.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `registro-series-plausibilidad-tester.spec.ts` | BINV | Se conserva | SQL leído como texto: CHECKs, RLS de series solo para el dueño y seed sin secretos. RLS cubierta; CHECKs: reescribir en PGlite. | rls-ataques-seguridad.spec.ts (RLS); CHECKs sin cobertura |
| `remove-plate-calculator.spec.ts` | MIX | Se conserva | La mayoría de los its hacen toContain/not.toContain sobre ejercicio-activo y page.tsx; 2 its prueban el store y strength-metrics. | 2/7 |
| `rendimiento-rls-consultas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `renovar-contratacion.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `replica-anonimizada-prod-dev.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `reset-dogfood-dev.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `reset-dogfood-workflow.spec.ts` | A | Se conserva | Lee el workflow de .github, que es el contrato (dispatch manual, permisos, sin secretos). | - |
| `resetear-password-alumno-ui.spec.tsx` | MIX | Se conserva | Servicio y estados renderizados reales; 4 its leen la fuente. | 10/4 |
| `resetear-password-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `restaurar-rutinas-respaldo.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-ataques-seguridad.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-auditoria.spec.ts` | A | Se conserva | Ejecuta la RLS de auditoría en PGlite por rol y compara filas, helpers DEFINER y buffers. | - |
| `rls-conjuntos-clases-profesor.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-clases.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-comunicacion.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-estado-cuota.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-finanzas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-planes-compartidos.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-planes.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-conjuntos-registro-series.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-delete-catalogo-studio.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rls-helpers-fijos-initplan.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rol-dual-tambien-entrena-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rol-dual-tambien-entrena-ui.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rol-perfiles-push-bandera-gozs-693.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `root-error-boundary-g12.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `router-cache-nav-feedback-gozs-1057.spec.tsx` | MIX | Se conserva | Importa next.config y renderiza los Link y el feedback; 1 it lee la fuente del menú móvil. | 4/1 |
| `routine-builder-guardar-rpc.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `routine-builder-weekly-board.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `routine-helpers.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rpc-alumnos-estancados-gozs-1256.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rpc-asignar-nombre-opcional.spec.ts` | BINV | Borrado | Regex sobre el SQL de la migración: SECURITY DEFINER, REVOKE anon y GRANT authenticated. Ya cubierto en PGlite. | catalogo-seguridad-invariantes.spec.ts (grants) + dias-repetibles-gozs-1711.db.spec.ts (nombre explícito y fallback al nombre origen con NULL, vacío y espacios; caso agregado en GOZS-1906) |
| `rpc-conversaciones-resumen-gozs-1256.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rpc-guardar-asignar-rutina.spec.ts` | BINV | Borrado | SQL como texto: autorización es_entrenador_de, sin anon, nunca borra planes, un solo plan ACTIVO. Cubierto por tests PGlite. | guardar-rutina-con-arbol.db.spec.ts + activar-rutina-atomica.db.spec.ts + catalogo-seguridad-invariantes.spec.ts |
| `rpc-kpis-negocio.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rpc-listar-entrenadores-staff.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rpc-metricas-retencion-cross-coach.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rpe-objetivo-readonly.spec.ts` | B | Borrado | Solo toContain/not.toContain sobre la fuente de ejercicio-activo e icons.tsx. | - |
| `rutina-vigencia.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-arbol-por-plan.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-biblioteca.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-grid-filtros.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-inplace-plantilla-rangos.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `rutinas-plantillas-compartidas-ui.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-sin-biblioteca-gozs-1591.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `rutinas-studio-sin-catalogo-gozs-1591.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `scripts-ci-gates-prelaunch.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `seed-produccion.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `seed-tester-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `seeds-sin-datos-personales.spec.ts` | BINV | Se conserva | Invariante de seeds sin datos personales (regex de emails y JSON parseado). Ninguna otra cobertura: se conserva. | sin otra cobertura |
| `seguridad-multi-org-gozs-1788.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `seguridad-perfiles-mass-assignment.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `seguridad-perfiles-rol.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `semana-en-curso.spec.ts` | MIX | Se conserva | Prueba funciones de fechas, tarjeta y mensajes de lib/clases; un it lee clases.ts buscando imports de librerías de fechas. | 16/1 |
| `semana-rutina-fecha-inicio-reservas.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `series-recientes-plan-rls-gozs-1255.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sesion-default-en-curso-gozs-1038.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sesion-en-curso-cola-gozs-1039.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sesion-en-curso-hasta-finalizar-gh775.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sesion-en-curso-recarga-plan-gozs-1059.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sesion-estado-local.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sesion-vencida-gozs-1576.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sesiones-fantasma-molestia-ultimo-entreno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sin-entrenar-desde-alta-gozs-1570.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `smoke.test.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sparring-box-cola-gozs-1705.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sparring-box-rls-gozs-1705.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sparring-box-ui-gozs-1705.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sprints-hevy-everfit-mynter.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `storage-videos-series.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `store-estado-cuenta-gozs-1374.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `strength-metrics.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `student-detail-adherencia-lecturas.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `student-pain-alerts-testeo.spec.ts` | MIX | Se conserva | Prueba getDemoCriticalAlerts y etiquetaNivelDolor; la mayoría busca strings en student-pain-alerts, student-detail, coach-studio-view y critical-alerts-data. | 2/5 |
| `studio-agenda-arreglos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-alta-mobile-native-gozs-1106.spec.tsx` | MIX | Se conserva | Renderiza modal de alta y ficha y valida data-testid y clases; un it además aplica regex sobre 05-ventanas.css y 03-controles.css. | 4/1 |
| `studio-analytics-overload.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-boton-estado.spec.tsx` | MIX | Se conserva | BotonEstado y StudioBotonEstado: SSR y jsdom con aria, clics y anuncios; el último describe aplica regex sobre reglas de 03-controles.css. | 27/5 |
| `studio-boton-vidrio-dialogo-movil-gozs-1689.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-cambio-pestana-gozs-1559.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-carga-agenda-seccion.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-carga-agenda-un-viaje.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-carga-catalogo-biblioteca.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-carga-catalogo.spec.ts` | MIX | Se conserva | Carga del catálogo, Cache API, hidratación y purga por sesión con mocks; un it busca pedirSyncStudio en el texto del provider/store. | 32/1 |
| `studio-carga-email-armazon.spec.ts` | MIX | Se conserva | emailDeLaSesion probado con getSession y getUser simulados; un it busca la llamada en el texto de studio-shell.tsx. | 5/1 |
| `studio-carga-frescura-inicio.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-carga-intencion.spec.tsx` | MIX | Se conserva | Precarga por intención, micro-delay y rango de Agenda son comportamiento; tres it leen studio-shell, armazon.tsx y next.config como texto. | 14/3 |
| `studio-carga-tanda1-ajustes.spec.tsx` | MIX | Se conserva | Renderiza shell y riel y prueba prefetch y micro-delay; un it aplica regex de Link prefetch={false} sobre el fuente. | 4/1 |
| `studio-carga-tanda2-gozs-1403.spec.tsx` | MIX | Se conserva | Caché LRU, login, carga lazy y recarga liviana con mocks; un it revisa los imports de las páginas en el texto. | 13/1 |
| `studio-carga-tanda3-gozs-1407.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-chat-anteriores-gozs-1256.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-cobros-layout-gozs-1408.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-cobros-planes.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-dashboard-labels-sin-fallback.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-datos-una-vez-gozs-1299.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-editar-perfil-baja-gozs-1374.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ejercicios-filtros-gozs-1501.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-estancados-sin-bloqueo.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ficha-navegacion-textos.spec.tsx` | MIX | Se conserva | Prueba navegación de la ficha, WhatsApp, auditoría y Documentación renderizada; tres it buscan strings en studio-shell, cabecera y configurar-islas. | 10/3 |
| `studio-ficha-recarga-sync-gozs-1595.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-glass-agenda.spec.tsx` | MIX | Se conserva | Renderiza la Agenda con vidrio prendido y apagado y valida testids; un it revisa los selectores de 14-vidrio.css. | 8/1 |
| `studio-glass-armazon.spec.tsx` | MIX | Se conserva | Renderiza riel y toggle con y sin vidrio; el describe del armazón busca strings en studio-shell y aplica regex sobre el CSS v3. | 9/4 |
| `studio-glass-barrido.spec.tsx` | MIX | Se conserva | Los envoltorios Studio* se renderizan en ambos modos; la mitad cuenta usos en el fuente de las pantallas. | 7/7 |
| `studio-glass-base.spec.ts` | B | Se conserva | Copia de la librería de vidrio byte a byte, ORIGEN.json, versiones de package.json, reglas CSS e imports: todo leído como texto. Se conserva: `scripts/glass-css.mjs` y `glass-vendor.mjs` delegan en este spec la integridad del CSS generado y del vendor (contrato de artefacto). | - |
| `studio-glass-envoltorios.spec.tsx` | MIX | Se conserva | Casi todo renderiza envoltorios con y sin vidrio; el cruce de clases s-* y los altos leen el CSS. | 23/2 |
| `studio-glass-riel-memo.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-glass-secciones.spec.tsx` | MIX | Se conserva | StudioTabsSeccion, botón de vidrio y textoAviso se renderizan o llaman; el resto lee fuentes y contraste de tokens CSS. | 6/8 |
| `studio-indicadores-inicio.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-indicadores.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ingresos-sankey-tabla.spec.tsx` | MIX | Se conserva | IngresosPanel y las tablas accesibles se renderizan; el primer it busca imports en el texto de page.tsx e ingresos-studio. | 5/1 |
| `studio-inicio-un-pedido.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-insignia-alumnos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-kpi-cobrado-gozs-1408.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-kpis-fechas-plural-gozs-1109.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-kpis-sin-cero-falso-gozs-1389.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-layout-proveedor-adr007.spec.tsx` | A | Se conserva | Renderiza el layout real y verifica que el proveedor no se remonta ni repite sync_studio; lee el shell solo como precondición. | - |
| `studio-layout-testeo.spec.ts` | MIX | Se conserva | Un it busca max-w-[1280px] en studio-shell; el otro prueba el store de alertas atendidas. | 1/1 |
| `studio-load-errors-prelaunch.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-local-first-aislamiento-adr007.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-local-first-flujo-adr007.spec.tsx` | MIX | Se conserva | Snapshot local-first, SWR, rollback optimista y prefetch con render real; un it busca ensureStatic y force-dynamic en el texto de src/app. | 5/1 |
| `studio-mas-sin-red-gozs-1449.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-modulos-diferidos.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-movil-agenda-c-gozs-1740.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-movil-alumnos-b-gozs-1741.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-multi-org-gozs-1769.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-novedades-gozs-1699.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-pagos-ficha.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-peticiones-gozs-1256.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-prepintado-adr007.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ranking-carga-gozs-1408.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ranking-vacio-gozs-1408.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-recarga-caliente-adr007.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-recarga-post-escritura.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-rpc-aislamiento-gozs-1407.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `studio-sankey-filtros-actividad.spec.tsx` | MIX | Se conserva | KPI Ingresos renderizado y filtros por actividad vía store; dos it buscan strings en el fuente de inicio y gestion-alumnos. | 5/2 |
| `studio-seccion-pintada-gozs-1567.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-seccion-visible-gozs-1581.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-shell-estatico-sin-datos.spec.ts` | A | Se conserva | Inspecciona el HTML prerenderizado de .next (sin datos personales) y prueba que proxy redirige sin sesión a /login. | - |
| `studio-sin-demo-gozs-685.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-sin-fanout-arranque-adr007.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-sin-monolito-lazy-adr007.spec.tsx` | MIX | Se conserva | Las cargas lazy por dominio se prueban con render y RPC simuladas; el último it busca referencias al monolito en src/ y DROP en migraciones. | 10/1 |
| `studio-snapshot-alta-recarga-gozs-1568.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ssr-cadena-gozs-1276.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ssr-lightweight-queries.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-ux-etapa-1.spec.tsx` | MIX | Se conserva | Títulos, hojas Más/Buscar, borrar día y doble clic son comportamiento; dos it recorren el fuente (metadata, confirm/alert/prompt). | 5/2 |
| `studio-ux-etapa-4.spec.tsx` | MIX | Se conserva | Dialog/Sheet, confirmaciones, RegistrarPagoHoja y canal de avisos se renderizan; un it busca dialog a mano en el fuente de coach. | 11/1 |
| `studio-v10-alta-equipo-gozs-1850.spec.tsx` | MIX | Se conserva | Alta, equipo, bajas y enlace de acceso renderizados con interacción; un it aplica regex sobre 20-alta-equipo-v10.css. | 17/1 |
| `studio-v3-base.spec.ts` | B | Borrado | Partición, ámbito, fuentes, paridad de tokens, contraste y movimiento reducido: todo regex sobre el CSS v3 y el layout. | - |
| `studio-v3-capas.spec.ts` | B | Borrado | Los z-index y tokens --s-z-* salen de regex sobre el CSS; cuenta capas literales en el fuente de las pantallas. | - |
| `studio-v3-clases.spec.ts` | B | Borrado | Extrae clases s-* de los literales de ui/*.tsx y del armazón y las cruza con los selectores del CSS. | - |
| `studio-v3-componentes-base.spec.tsx` | MIX | Se conserva | Los componentes K2 a K25 se renderizan con roles, aria y testids; el bloque de contrato de los 16 archivos lee fuentes y CSS. | 44/8 |
| `studio-v3-componentes-datos.spec.tsx` | MIX | Se conserva | Los componentes K21 a K51 se renderizan con roles y aria; el clipboard y los requisitos K0 leen el fuente y el CSS de apoyo. | 53/6 |
| `studio-v3-componentes-existentes.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-v3-deuda-visual.spec.ts` | B | Se conserva | Ratchet de deuda visual, imports directos y clases s-* medidos por regex sobre el fuente y el CSS. Se conserva: lo invoca `gate_preflight` de `harness/project.json` (arnés congelado por L-006). | - |
| `studio-v3-movimiento.spec.ts` | B | Borrado | Tokens de tiempo, perfiles, usePresencia y reducir movimiento: todo regex sobre las hojas CSS y el fuente. | - |
| `studio-v3-radios.spec.ts` | B | Borrado | Radios fuera de escala contados con regex contra una base JSON; los tokens --s-r-* salen del CSS. | - |
| `studio-v3-texto.spec.tsx` | MIX | Se conserva | Formatos, estado de cuota, CuotaBadge y mensajeDeError son comportamiento; el contrato de texto lee los archivos y las clases s-t-*. | 9/3 |
| `studio-vidrio-clic-temprano.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-vidrio-sin-gpu-gozs-1408.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `studio-volver-cobros-auditoria-adr007.spec.tsx` | A | Se conserva | Las páginas Cobros y Auditoría se renderizan desde snapshot, se aíslan entre coaches y precargan por intención. | - |
| `subscription-cloning.spec.ts` | BINV | Se conserva | Prueba simulaciones definidas dentro del test y strings del SQL. Invariante: RLS paywall VENCIDA; clonar cubierto, paywall requiere PGlite. | arbol-rutina-version-por-plan.db.spec.ts (clonar); paywall RLS: reescribir |
| `sugerencia-carga-componente.spec.ts` | MIX | Se conserva | SugerenciaCarga renderizada con texto visible y testids; dos it leen ejercicio-activo y use-live-workout como texto. | 8/2 |
| `sugerencia-carga.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `supabase-browser-env.spec.ts` | A | Se conserva | Importa browser.ts con variables de entorno simuladas y verifica errores y exports; lee el fuente solo para descartar claves hardcodeadas. | - |
| `supabase-stub-motivo-orden-entrenador-gozs-1710.spec.ts` | A | Se conserva | Levanta el stub E2E real y verifica que acepta ORDEN_ENTRENADOR y rechaza motivos desconocidos con 23514. | - |
| `supabase-stub-plan-alumno-gozs-1206.spec.ts` | A | Se conserva | Levanta el stub E2E con la fixture athlete-v7 y llama fetchPlanAlumno verificando plan, días y ejercicios. | - |
| `supabase-stub-studio-gozs-947.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `superserie-rpe-chat-push.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `superseries-por-dia-gozs-1487.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `superseries.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sustituir-ejercicio-gozs-1500.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sync-alumno-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sync-alumno-reservas-en-rango-gozs-1671-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sync-alumno-una-sola-llamada.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `sync-rol-app-metadata-update.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sync-studio-bloques-inicio.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sync-studio-delta.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `sync-studio-unificado-gozs-1664.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `table-density-testeo.spec.ts` | B | Borrado | Solo busca strings en el fuente de inicio (selector de densidad, rowPaddingClass h-14). | - |
| `table-email-testeo.spec.ts` | B | Borrado | Solo busca el placeholder y el filtro por email en el texto de coach-studio-view.tsx. | - |
| `tambien-entrena-delta-sync.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `tambien-entreno-no-reaparece.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `touch-target-tokens.spec.tsx` | MIX | Se conserva | Button, ThemeToggle y Landing renderizados con clases táctiles; los tokens CSS, tailwind.config y entrenadores/page se leen como texto. | 6/4 |
| `transferir-chat-solo-head-coach-gozs-1783.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `transferir-chat-ui-gozs-1783.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `transicion-soporte-gozs-1384.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `transicion-vista-reducida.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-agenda-editar-clase-unificado-gozs-419.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-agenda-sheet-cancel-dialog-gozs-399.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-coach-metricas-sync-emptystate.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-cobros-kpis-datatable.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-cobros-sheet-registro-pago.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ui-primitivas-shadcn.spec.tsx` | A | Se conserva | Renderiza las primitivas y verifica roles y aria; package.json solo para la regla de dependencias. | - |
| `ultima-carga-ultima-serie-gozs-1578.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ultima-vez-componente.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `ultima-vez-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `unificar-vinculo-coach-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `v-estado-alumno-y-kpis-cobros-gozs-1101.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `validar-rutina.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `vencimiento-alta-consistente-gozs-1724.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `vercel-region-gozs-1434.spec.ts` | A | Se conserva | vercel.json es el contrato (regions gru1) y se ejecuta validarProyecto del script reset-dogfood. | - |
| `version-catalogo-ejercicios.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-alumnos-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-alumnos-filtros-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-alumnos-store.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `vista-alumnos-vigilancia.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `vista-auditoria-db.spec.ts` | A | Se conserva | PGlite con migraciones reales: paginación keyset, permisos por coach y rol, y plan con Index Scan sobre vista_auditoria. | - |
| `vista-pagos-cobros.spec.tsx` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `vista-pagos-cursor-en-indice.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-pagos-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-planes-rutinas.db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-ranking-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-simple-tecnica-alumno-coach.spec.ts` | MIX | Se conserva | La elección SIMPLE/TÉCNICA y el rollback se prueban vía stores; dos it buscan textos en rutina-del-dia y el fuente de la ficha. | 5/2 |
| `vista-v-estado-alumno.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `vista-v-prs.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `visual-tokens-shadcn-radii.spec.ts` | B | Borrado | Variables de globals.css, contraste de tokens, valores de tailwind.config y clases generadas: tokens y configuración, no comportamiento. | - |
| `volumen-sesion-en-base.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `warmup-sets-w-registro.spec.ts` | MIX | Se conserva | Series W, volumen efectivo y récords se prueban con store y funciones; cuatro it buscan testids en el fuente de los componentes. | 6/4 |
| `web-vitals-db.spec.ts` | A | Se conserva | PGlite: ejecuta las migraciones reales y verifica filas, RLS o RPC. | - |
| `web-vitals-reporte.spec.ts` | A | Se conserva | No lee fuente ni SQL como texto: importa módulos, renderiza o llama al store y verifica la salida. | - |
| `zonas-cuerpo.spec.ts` | MIX | Se conserva | La matriz de zonas y las funciones de mapeo y textos son comportamiento; un it compara contra los CHECK leídos del SQL de migraciones. | 9/1 |
| `tests/qa-landings-l1-l5-audit.spec.ts` | C | Borrado | Auditoría del issue GOZS-501 (PRs existen, tamaño de AGENTS.md, deps); lo de landing lo cubren los specs de landing. | landing-stage1-gozs499.spec.tsx; landing-stage2-gozs500.spec.tsx |
| `src/__tests__/helpers/studio-v3-pares-contraste.ts` | helper | Borrado | Solo lo usaba studio-v3-base.spec.ts. El contraste lo mide tests/e2e/studio-v3-base.e2e.ts en el navegador. | - |
