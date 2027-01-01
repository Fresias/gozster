# Glosario de Dominio (Ubiquitous Language) — GOZS

> **Estado:** Aprobado (`/grill-with-docs` completado con Gabriel)
> **Fuente de verdad:** `Guia_reunion_desarrollo_app_GOZS.docx` + ADRs `001` a `005` en `docs/adr/`.

---

## 1. Identidad, Cuenta, Contratación y Pagos (P0 · `ADR-001`)

| Término de Dominio | Definición Estricta | Entidad / Tabla Técnica | Regla de Negocio Cerrada |
| :--- | :--- | :--- | :--- |
| **Cuenta de Usuario (`Perfil`)** | Identidad de acceso (`ALUMNO`, `ENTRENADOR`, `ADMIN`). Su estado administrativo (`ACTIVO`, `SUSPENDIDO`, `BAJA_ADMINISTRATIVA`) está separado de las contrataciones y pagos. | `public.perfiles` | La **Baja Administrativa** nunca elimina rutinas, sesiones, evaluaciones, mensajes ni reportes de dolor. |
| **Contratación** | Suscripción de un alumno a un servicio (`ASESORIA_ONLINE` o `PRESENCIAL`) con período `fecha_inicio` y `fecha_fin`. Estados: `VIGENTE`, `POR_VENCER`, `VENCIDA`, `EN_PAUSA`, `PENDIENTE_RENOVACION`. | `public.contrataciones` | **`POR_VENCER`**: 5 días antes de `fecha_fin`. **`VENCIDA`**: 1 día después de `fecha_fin`. **Ciclo fijo ("no se corre la fecha"):** si venció el día 10 y paga el 18, la nueva vigencia vence el 10 del mes siguiente. |
| **Acceso de Alumno Vencido** | Estado de experiencia cuando la contratación `ASESORIA_ONLINE` está `VENCIDA`. | `src/app/(athlete)/athlete/page.tsx` | El alumno **conserva acceso a la app y al Chat GOZS habilitado**, mostrando al inicio un **aviso claro de suscripción vencida** que lo invita a hablar con el equipo GOZS. |
| **Pago** | Registro financiero manual (`TRANSFERENCIA`, `EFECTIVO`) u online (`PASARELA_ONLINE`) asociado a una `contratacion_id`, con `idempotency_key` única y estado (`PENDIENTE`, `CONFIRMADO`, `RECHAZADO`). | `public.pagos` | Dos intentos de renovación con la misma operación no duplican cobros ni períodos. Jamás se activa por simple retorno de URL sin confirmar pago. |
| **Extensión Excepcional** | Prórroga manual otorgada por administrador/entrenador sin pago asociado. | `public.auditoria_cambios` + `public.contrataciones` | Exige obligatoriamente `motivo`, `fecha` y `autorizado_por`. |

---

## 2. Onboarding y Experiencia del Alumno (P1 · `ADR-004`)

| Término de Dominio | Definición Estricta | Entidad / Tabla Técnica | Regla de Negocio Cerrada |
| :--- | :--- | :--- | :--- |
| **Cuestionario Inicial Opcional** | Solapa de preguntas iniciales (por única vez, genéricas para la demo) disponible al ingresar a la app. | `public.alumno_cuestionario_inicial` / `perfiles` | **No bloqueante:** el alumno tiene acceso inmediato a su rutina aunque todavía no haya completado la solapa del cuestionario. |
| **Vista Minimalista (`SIMPLE`) vs. Vista Técnica (`TECNICA`)** | Nivel de complejidad visual configurado por el entrenador para cada alumno (`nivel_vista_alumno`). | `public.perfiles.nivel_vista_alumno` | **`SIMPLE` (default):** solo Series × Reps × Peso + Video + Descanso. **`TECNICA`:** añade RPE, %1RM, Epley/Brzycki y métricas avanzadas. |

---

## 3. Chat Compartido e Identidad Institucional GOZS (P1 · `ADR-004`)

| Término de Dominio | Definición Estricta | Entidad / Tabla Técnica | Regla de Negocio Cerrada |
| :--- | :--- | :--- | :--- |
| **Identidad Equipo GOZS** | Presentación institucional unificada frente al alumno en la bandeja de mensajes. | `public.conversaciones` + `public.mensajes` | **Sin firma individual hacia el alumno ("Somos un equipo"):** el alumno ve siempre a **GOZS**. En base de datos y en el Coach Studio queda registrado el `remitente_id` real de cada mensaje. |
| **Transferencia de Responsable** | Asignación o traspaso de una conversación a un profesor responsable dentro del Coach Studio. | `public.conversaciones.responsable_id` + `public.perfiles.profesor_asignado_id` | Al transferir una conversación a un ENTRENADOR, pasa a ser el profesor asignado del alumno (vínculo único coach↔alumno), con contexto completo (chat + rutina). |

---

## 4. Molestias, Síntomas de Alarma y Sustitución de Ejercicios (P1 · `ADR-002`)

| Término de Dominio | Definición Estricta | Entidad / Tabla Técnica | Regla de Negocio Cerrada |
| :--- | :--- | :--- | :--- |
| **Reporte de Molestia** | Aviso iniciado por el alumno desde el botón **"Tengo una molestia"** (en sesión o ejercicio). | `public.alumno_historial_dolor` + `public.alertas_entrenador` | Registra zona corporal, intensidad, `momento_aparicion`, ejercicio asociado, checks de alarma y comentario. Ciclo del caso: `PENDIENTE` → `ATENDIDO` → `CERRADO`. |
| **Síntomas de Alarma (Red Flags)** | Indicadores de riesgo agudo en el reporte de molestia. | `public.alumno_historial_dolor.es_sintoma_alarma` | Dispara alerta `CRITICA` al equipo y recomienda al alumno **frenar por hoy y avisar en el gimnasio o al entrenador cercano**. |
| **Sustitución Trazable por Entrenador** | Reemplazo de un ejercicio por una alternativa biomecánica para toda la rutina vigente. | `public.sustituciones_ejercicios` + `public.ejercicios_alternativas` | **El alumno NO puede elegir ni cambiar el ejercicio alternativo.** Lo asigna exclusivamente el entrenador para toda la rutina vigente, guardando original, sustituto, fecha, motivo y responsable sin alterar sesiones ya completadas. |

---

## 5. Marca Limpia y Respaldo Verificado (P0 · `ADR-005`)

| Término de Dominio | Definición Estricta | Entidad / Tabla Técnica | Regla de Negocio Cerrada |
| :--- | :--- | :--- | :--- |
| **Exclusividad de Marca GOZS** | Ausencia total de referencias a plataformas de terceros ("Mynter") en la interfaz web y móvil. | `src/app/page.tsx`, `live-workout.tsx`, `studio-shell.tsx` | Ningún texto, selector ni footer puede mostrar la palabra "Mynter". |
| **Respaldo Recuperable GOZS** | Copia exportable y restaurable de la base de datos probada mediante test automatizado. | `scripts/backup-restore-gozs.mjs` | Debe existir copia recuperable con prueba automatizada de restauración íntegra. |

---

## 6. Vocabulario y formatos de Coach Studio

Lo que ve el coach en `/studio`. Las tablas, RPC, enums e identificadores conservan su nombre técnico: acá se define solo cómo se escribe. Lo traba `src/__tests__/studio-v3-texto.spec.tsx`.

### Términos

| Término | Qué es | No confundir con |
| :--- | :--- | :--- |
| **Alumno** | La persona que entrena. Es la única palabra para nombrarla en Studio. | «Atleta»: queda solo en nombres técnicos (`/athlete`, ids, `data-testid`). |
| **Membresía** | El vínculo comercial del alumno con el gimnasio: qué plan tiene, desde cuándo y con qué día de vencimiento (`public.contrataciones`). | La cuenta (`public.perfiles`), que existe aunque no haya membresía. |
| **Plan** | Lo que se contrata: actividad, clases por semana y precio (`public.planes_membresia`). | La rutina. «Plan» nunca nombra el entrenamiento. |
| **Rutina** | El entrenamiento asignado: días, ejercicios y series (`public.planes_entrenamiento`). Una **plantilla** es una rutina sin alumno. | El plan de membresía. |
| **Arancel** | El precio mensual pactado con un alumno para su membresía (`contrataciones.precio_pactado`). Puede diferir del precio de lista del plan. Cuando cambia el precio del plan, cambia en la misma proporción (`aplicar_precios_vigentes`). | La cuota: el arancel es el precio, la cuota es lo que se cobra cada mes. |
| **Cuota** | Lo que se cobra por un período de la membresía, con su fecha de vencimiento (`public.cobros`). | El pago (`public.pagos`), que es el registro de que se cobró. |
| **Ficha** | La pantalla de un alumno en Studio. Está dividida en **paneles**. | «Isla»: queda solo en el código (`islas/`, ids, `data-testid`). |
| **Personalizar paneles** | Elegir qué paneles se ven en las fichas, en qué orden y con qué ancho. La ficha tiene dos columnas: un panel **medio** ocupa la suya y uno **a lo ancho** (entero) ocupa las dos. Un panel se **quita** y se vuelve a **agregar**; no se borra nada. Todo es de quien mira y se guarda en su cuenta. | «Configurar islas». No cambia lo que ve el alumno. No hay grilla libre ni anchos en columnas o porcentajes. |
| **Puesta a punto** | El panel de la ficha que comprueba, con lo que ya está cargado, si el alumno tiene todo en orden: cuota (solo para quien ve finanzas), rutina, entrenamiento, cuestionario y dolor. Cada línea queda **en orden**, **para mirar** o **falta**, y lleva al panel donde se resuelve (`src/lib/puesta-a-punto.ts`). | «Para revisar hoy», la lista de Inicio con todos los alumnos. Tampoco es el resumen de la ficha: no lo reemplaza y no cambia nada. |
| **Ver como alumno** | La muestra de la rutina de un alumno tal como la ve en su app, sin guardar nada. | «Vista previa de…». **Vista del alumno** es otra cosa: el enlace que abre la app del alumno (`/athlete`). |
| **Historial de cambios** | El registro de quién cambió qué (`public.auditoria_cambios`). Los ids se muestran con su nombre. | «Auditoría», «Registro de cambios». |
| **Modalidad** | «Funcional», «Boxeo» o «Rutina online», siempre escrita. | Letras sueltas (F, B, P). |
| **Alumnos que siguen** | La tarjeta de Métricas que toma las altas de un mes (una **cohorte**) y cuenta cuántas siguen al cierre de cada uno de los 6 meses siguientes. «Sigue» quien no estaba de baja a ese cierre. La curva está **firme** desde el mes a partir del cual ningún mes pierde más de un alumno (`src/lib/permanencia-cohorte.ts`, `docs/specs/metricas-alumnos-que-siguen.md`). | «Alumnos activos», que cuenta a los de hoy. Tampoco es un historial: la baja es el estado actual, así que quien se fue y volvió cuenta como que siguió. |

### Estado de la cuota (`src/lib/estado-cuota.ts`, `CuotaBadge`)

| Rótulo | Cuándo |
| :--- | :--- |
| **Al día** | El alumno no debe ninguna cuota. |
| **Pagada** | Una cuota puntual ya cobrada. |
| **Por vencer** | Cuota sin pagar que todavía no venció (`PENDIENTE`, `PENDIENTE_RENOVACION`). |
| **Vencida** | Cuota sin pagar con la fecha pasada (`VENCIDO`, `VENCIDA`). |
| **En pausa**, **Sin plan**, **Inactiva**, **De baja** | La membresía está pausada, no existe, está inactiva o se dio de baja. |

### Formatos

| Dato | Forma | Función |
| :--- | :--- | :--- |
| Dinero | `$25.000` | `formatearDinero` (`src/lib/formato.ts`) |
| Porcentaje | `80,4 %` | `formatearPorcentaje` |
| Fecha | `4 ene 2027` | `fechaCorta` (`src/lib/fechas-ar.ts`) |
| Fecha y hora | `4 ene 2027, 18:30` | `fechaHora` |
| Fecha relativa | `Hoy`, `Ayer`, `Hace 8 días` | `textoHaceDias`, `tiempoRelativoAr` |
| Hora | `18:30` | `horaLocal` (`src/lib/hora-gimnasio.ts`) |
| Iniciales | `AF` (Abril Figueroa) | `iniciales` |

### Voz

Voseo («Elegí», «Intentá de nuevo»), mayúscula solo inicial, «…» en un solo carácter y errores con «No pudimos…». El detalle técnico de un error va a `errores_app` (`mensajeDeError`), no a la pantalla. El título de cada página es el rótulo del riel; la excepción es el saludo de Inicio.
