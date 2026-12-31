# ADR-008: Multi-organización y jerarquía de roles (HEAD_COACH / COACH / ALUMNO)

- **Estado:** Propuesto. Lo aprueba Gabriel al mergear. Las filas marcadas **[Propuesta]** son reglas nuevas que no están en las decisiones de GOZS-1751 y necesitan su confirmación.
- **Fecha:** 2026-12-26 · **Addendum:** 2026-12-29 (GOZS-1813, GOZS-1815, §7): cada organización es hermética y una persona pertenece a una sola org (sigue §2.1). La multimembresía queda diferida (§7.4).
- **Prioridad:** P0 · Estructural (cambia el modelo de permisos de toda la base)
- **Origen:** GOZS-1751 (decisiones de Gabriel, 2026-12-26) · GOZS-1760 (este ADR)
- **Relacionado con:** ADR-001 (estados de cuenta y baja administrativa), ADR-002 (historial inmutable), ADR-003 (presencial/online), ADR-007 (sync delta por `updated_at`), GOZS-1412 (`acceso_financiero`), GOZS-1521 (RLS de `ejercicios` por propietario), GOZS-1530 (`tambien_entrena`)

---

## 1. Contexto

Hoy GOZSter es un solo negocio. Los permisos salen de `perfiles.rol` (`rol_usuario`: `ADMIN`, `ENTRENADOR`, `ALUMNO`) y de cuatro helpers:

| Helper (hoy) | Qué decide | Cuerpo vigente |
|---|---|---|
| `es_admin()` | ve y edita todo | `perfiles.rol = 'ADMIN'` del usuario |
| `es_entrenador_o_admin()` | es staff | `rol IN ('ENTRENADOR','ADMIN')` |
| `es_entrenador_de(alumno)` | vínculo coach-alumno | alumno con `profesor_asignado_id` o `profesor_apoyo_id` = yo |
| `es_entrenador_financiero_de(alumno)` | ve montos | `tiene_acceso_financiero()` y (`es_admin()` o `es_entrenador_de`), más los alumnos del admin que creó al auxiliar (GOZS-1412) |

Los cuerpos viven en el esquema `private` (`SECURITY DEFINER`) y `public.*` los envuelve como `SECURITY INVOKER` (GOZS-1369). `es_admin()` aparece **508 veces en 94 migraciones**, y hay **145 archivos de la app** que comparan contra `'ADMIN'`. El rol también viaja en el JWT (`raw_app_meta_data.rol`) y el proxy de `/athlete` lo lee de ahí.

Gabriel pidió pasar a multi-organización: varias organizaciones (por ejemplo GOZS y PIRULO) totalmente aisladas, cada una con su jerarquía de roles. Online, funcional y boxeo siguen siendo **actividades dentro de GOZS** (ADR-003), no organizaciones.

## 2. Decisión

### 2.1 Modelo

| Concepto | Regla | Fuente |
|---|---|---|
| **Organización** | Unidad de aislamiento total. Ninguna fila de negocio de una org se ve desde otra. | GOZS-1751 |
| **Superadmin de plataforma** | Solo Gabriel. Crea organizaciones, mueve personas entre orgs, habilita features por org y filtra la vista por org. Es una bandera sin UI: se da de alta por SQL. No es un rol de organización. | GOZS-1751 |
| **Una persona, una organización** | Cada perfil pertenece a una sola org. Solo el superadmin lo mueve. Confirmada por Gabriel el 2026-12-29 (§7.1); la multimembresía queda diferida (§7.4). | GOZS-1751, GOZS-1813 |
| **HEAD_COACH** | Socio de la org. Alta, baja y modificación de cualquier miembro. Nombra head coach, coach y alumno. Invita por mail eligiendo el rol. Ve las finanzas de toda su org. Puede entrenar (`tambien_entrena`). | GOZS-1751 |
| **COACH** | Ve solo sus alumnos asignados. Da de alta alumnos, que quedan asignados a él. No da de baja ni modifica miembros. Ve finanzas solo si un head coach lo habilita: solo lectura y solo de sus alumnos asignados. Puede entrenar (`tambien_entrena`). | GOZS-1751 |
| **ALUMNO** | Ve y escribe solo lo suyo (sin cambios respecto de hoy). | Regla vigente |
| **Sin rol intermedio** | No hay permiso parcial de edición: se es coach o head coach. | GOZS-1751 |
| **Bajas** | Soft-delete. Se conserva el historial (ADR-002, ADR-001). | GOZS-1751 |
| **Baja de un head coach** | Requiere la mayoría de los head coach de la org (con 2, ambos). La org nunca queda sin head coach. | GOZS-1751 |
| **Catálogo de ejercicios** | Feature de pago por org. Lo habilita el superadmin con un interruptor. Sin habilitar, la org no lo ve. | GOZS-1751 |

### 2.2 Tablas nuevas (las crea GOZS-1763)

Nombres orientativos; el detalle de columnas lo cierra la issue de fundación.

| Tabla | Para qué | Claves y restricciones |
|---|---|---|
| `organizaciones` | Una fila por org (`nombre`, `slug`, `estado`, `deleted_at`). | `slug` único. Soft-delete. |
| `organizacion_miembros` | Pertenencia y rol: `perfil_id`, `organizacion_id`, `rol` (`rol_organizacion`: `HEAD_COACH`, `COACH`, `ALUMNO`), `ve_finanzas` (solo COACH), `estado` (`ACTIVO`/`BAJA`), `fecha_baja`. | **`UNIQUE (perfil_id)`**: impone "una persona, una org" en la base. |
| `platform_admins` | Superadmins (`user_id`). Sin políticas de escritura: alta solo por SQL con `service_role`. | PK `user_id`. |
| `organizacion_features` | Interruptores por org (`feature`, `habilitado`). Primer valor: `CATALOGO_EJERCICIOS`. | PK `(organizacion_id, feature)`. Solo el superadmin escribe. |
| `invitaciones` | Invitación por mail con rol destino (GOZS-1766). | `estado`, `expira_at`, `invitado_por`. |
| `bajas_head_coach` + votos | Solicitud de baja de un head coach y los votos (GOZS-1767). | Un voto por head coach por solicitud; el afectado no vota con más de 2. `expira_at` = apertura + 7 días. |

`tambien_entrena` se queda en `perfiles` (GOZS-1530): es independiente del rol en la org.

### 2.3 `organizacion_id` en las tablas de negocio

Cada tabla de negocio lleva `organizacion_id NOT NULL` con índice, completado por defecto con la org de quien inserta (trigger) y validado contra la org del alumno cuando la fila tiene `alumno_id`. La RLS filtra con `organizacion_id = (SELECT private.mi_organizacion())`, que el planificador resuelve una vez por consulta (InitPlan, ADR-006).

| Grupo | Tablas (ejemplos) | Alcance |
|---|---|---|
| De alumno | `registro_sesiones`, `registro_series`, `planes_entrenamiento`, `contrataciones`, `cobros`, `pagos`, `mensajes`, `alumno_historial_dolor` | por org |
| De la org sin alumno | `clases`, `clases_horario`, `planes_membresia`, `planes_membresia_precios`, `mensajes_predeterminados`, `ejercicios` propios, plantillas | por org |
| De plataforma | `feriados`, `web_vitals`, `errores_app`, catálogo global de `ejercicios` (`creado_por IS NULL`) | global; el catálogo, condicionado por la feature |

**[Propuesta]** `feriados` queda global (son feriados nacionales de Argentina). Si una org de otro país lo necesita, se resuelve en otra issue.

### 2.4 Helpers nuevos y estrategia de migración de `es_admin()`

Los helpers nuevos siguen el patrón vigente: cuerpo en `private` (`SECURITY DEFINER`, `search_path = ''`) y envoltorio `public` `SECURITY INVOKER`.

| Helper nuevo | Devuelve |
|---|---|
| `es_superadmin()` | `auth.uid()` está en `platform_admins` |
| `mi_organizacion()` | `organizacion_id` del miembro activo |
| `mi_rol_org()` | `HEAD_COACH` / `COACH` / `ALUMNO` del miembro activo |
| `es_head_coach()` | `mi_rol_org() = 'HEAD_COACH'` |
| `org_tiene_feature(feature)` | interruptor de `organizacion_features` para mi org |

Estrategia (no se reescriben los 508 usos de una vez):

1. **Mismo nombre, cuerpo nuevo.** `private.es_admin()` pasa a significar "head coach de mi org" (`CREATE OR REPLACE`, mismo OID: las políticas existentes toman el cuerpo nuevo sin recrearse). `es_entrenador_o_admin()` pasa a "HEAD_COACH o COACH de mi org". `es_entrenador_de(alumno)` suma la condición "mismo `organizacion_id`". ~~El superadmin **no** entra por `es_admin()`: tiene sus propias políticas.~~ Ver la enmienda de abajo.

   > **Enmienda (GOZS-1779, decisión de Gabriel del 2026-12-27): el superadmin entra como HEAD_COACH de su org activa.** Esto es lo que hace la base desde GOZS-1765 (`20261231248000_multi_org_aislamiento_rls.sql`, líneas 77-91) y reemplaza la frase tachada:
   >
   > - `private.mi_organizacion()` devuelve, para un superadmin, la org que eligió con `fijar_organizacion_activa(org)` (guardada en `private.superadmin_org_activa`). Si no eligió ninguna, o la elegida está borrada, devuelve la org de su propia membresía activa.
   > - `private.mi_rol_org()` devuelve `HEAD_COACH` para un superadmin siempre que `mi_organizacion()` no sea `NULL`, sin mirar su rol en `organizacion_miembros`. Por eso pasa `es_head_coach()`, `es_admin()` y `es_entrenador_o_admin()` sobre esa org, y solo sobre esa: la política restrictiva `<tabla>_aislamiento_org` le sigue cortando las filas de las demás orgs.
   > - El espejo de §2.4.2 le pone `perfiles.rol = 'ADMIN'` por estar en `platform_admins`, no por su rol en la org, que no cambia.
   > - Fuera de eso conserva puertas propias por `es_superadmin()`: crear orgs, elegir la org activa, escribir el catálogo global de `ejercicios`, ver errores anónimos de `errores_app` y escribir `feriados`.
   >
   > **Motivo:** operación de la plataforma. Para ver y operar una org (matriz §2.5, filas 3 y 5 a 17) el superadmin usa la misma RLS que un head coach y cambia de org eligiendo otra, en lugar de sumar una política `OR es_superadmin()` a cada una de las 81 políticas y RPC, cada una sin filtro de org. Es una puerta única, acotada a una org por vez, y el aislamiento entre orgs sigue en la política restrictiva. La alternativa descartada en §4 ("superadmin como rol dentro de una org") sigue descartada: no tiene una fila de miembro en cada org; el rol sale de su bandera más la org que eligió.
2. **`perfiles.rol` queda como espejo de compatibilidad.** Un trigger lo mantiene en sincronía con `organizacion_miembros.rol` (`HEAD_COACH → ADMIN`, `COACH → ENTRENADOR`, `ALUMNO → ALUMNO`), así los 145 archivos de la app y el claim del JWT siguen funcionando mientras se migran. Se elimina en una issue posterior, cuando nada lo lea.
3. **Filtro por org en todas las políticas y RPC.** Redefinir `es_admin()` no alcanza: un head coach de PIRULO pasaría `es_admin()` sobre filas de GOZS. GOZS-1765 agrega `organizacion_id = mi_organizacion()` a cada política de tabla de negocio y a cada RPC `SECURITY DEFINER` (KPIs, `obtener_dataset_studio`, cobros), que no pasan por RLS.
   - **Decisión de Gabriel (2026-12-28), aplicada en GOZS-1765 lote 2:** en vez del filtro explícito en cada RPC `SECURITY DEFINER`, las funciones `SECURITY DEFINER` de negocio pasan a ser de un rol dueño `org_definer` (NOLOGIN, sin `BYPASSRLS` ni superusuario). Ese rol tiene una política permisiva `USING (true)` en cada tabla con RLS, así que sigue salteando la RLS por rol como antes. Además recibe un clon de cada RESTRICTIVE por org, así que ya no saltea la org. Sin usuario en sesión (pg_cron, `service_role`) no hay org que aplicar y la función ve todo. Solo los helpers de identidad (`es_admin`, `mi_organizacion`, `es_coach_de`, `mis_alumnos`…) quedan con un dueño con `BYPASSRLS`. Un test guardián (`advisors-definer-sin-bypassrls-gozs-1765`) falla si aparece otra función `SECURITY DEFINER` expuesta a `authenticated` con un dueño así. Motivo: el filtro cubre todas las funciones y también las futuras; el filtro explícito obligaba a reescribir ~55 cuerpos y una función nueva sin el filtro volvía a abrir datos entre orgs. | Fuente: Gabriel 2026-12-28
4. **Candado de segunda org.** Hasta que GOZS-1765 esté mergeado y sus tests de aislamiento GOZS vs PIRULO pasen en dev, `crear_organizacion` rechaza crear una segunda org fuera de dev. Con una sola org, los pasos 1 y 2 no cambian lo que ve nadie.
5. **Inventario desde la base, no desde el grep.** Los 508 usos incluyen versiones ya reemplazadas. El inventario real sale de `pg_policies` y `pg_proc` en dev (réplica anonimizada, GOZS-1761) y se adjunta en GOZS-1765.
6. **JWT.** ~~Se suman `organizacion_id` y `rol_org` a `raw_app_meta_data`. Un cambio de rol o de org revoca sesiones, igual que hoy la degradación de rol.~~
   > **Enmienda (GOZS-1779): no se implementó así. Estado vigente:**
   >
   > - El JWT **no** lleva `organizacion_id` ni `rol_org` como claims. Solo lleva `rol` (el espejo `perfiles.rol`, `20261203150000_sync_perfiles_rol_a_jwt.sql`). La org y el rol de org se resuelven en la base en cada consulta (`mi_organizacion()`, `mi_rol_org()`), así que la RLS nunca depende de un claim viejo. El único `raw_app_meta_data.organizacion_id` que existe es de un solo uso: lo escribe la Edge Function de alta (con `service_role`) para que el trigger de perfil nuevo sepa en qué org dar de alta (`20261231248000`, línea 325). No se mantiene después ni se lee para autorizar.
   > - Un cambio de org **no** revoca sesiones: ni mover a un miembro de org ni que el superadmin cambie su org activa. Solo se revocan las sesiones cuando `perfiles.rol` baja de `ENTRENADOR`/`ADMIN` a `ALUMNO` (trigger de `20261203150000`). Un HEAD_COACH degradado a COACH (`ADMIN` → `ENTRENADOR`) tampoco revoca.
   > - Consecuencia: después de un cambio de org, el servidor ya filtra por la org nueva, pero la caché offline del cliente (ADR-007) puede seguir guardando filas de la org vieja hasta que se resincroniza. La mitigación de §5 ("al cambiar `organizacion_id` o `rol_org` en el JWT el cliente borra la caché") no tiene hoy un claim que la dispare. Si hace falta, se resuelve en otra issue.

### 2.5 Matriz rol × acción

`Sí` = permitido; `No` = denegado por RLS/RPC; `Asig.` = solo sobre sus alumnos asignados (titular o apoyo). Toda acción de HEAD_COACH, COACH y ALUMNO está acotada a su propia org.

| # | Acción | Superadmin | HEAD_COACH | COACH | ALUMNO | Fuente |
|---|---|---|---|---|---|---|
| 1 | Crear organización | Sí | No | No | No | GOZS-1751 |
| 2 | Mover una persona a otra org | Sí | No | No | No | GOZS-1751 |
| 3 | Ver todas las orgs y filtrar la vista por org | Sí | No | No | No | GOZS-1751 |
| 4 | Habilitar o quitar el catálogo de ejercicios a una org | Sí | No | No | No | GOZS-1751 |
| 5 | Ver filas de otra org | Sí | No | No | No | GOZS-1751 |
| 6 | Ver miembros de su org | Sí | Todos | Asig. | Solo él | GOZS-1751 |
| 7 | Dar de alta un alumno | Sí | Sí | Sí, queda asignado a él | No | GOZS-1751 |
| 8 | Dar de alta o nombrar coach | Sí | Sí | No | No | GOZS-1751 |
| 9 | Nombrar head coach | Sí | Sí, sin votación | No | No | GOZS-1751 |
| 10 | Invitar por mail eligiendo el rol | Sí | Cualquier rol | Solo `ALUMNO` **[Propuesta]** | No | GOZS-1751 (+ propuesta) |
| 11 | Modificar datos administrativos de un miembro (perfil, rol, cuenta, membresía, asignación de coach) | Sí | Sí | No | Solo su perfil propio | GOZS-1751 |
| 12 | Editar el entrenamiento (rutinas, sesiones, sustituciones, chat, molestias) | Sí | Sí | Asig. **[Propuesta]** | No (reporta, ADR-002) | Regla vigente (+ propuesta) |
| 13 | Dar de baja un alumno o un coach (soft-delete) | Sí | Sí | No | No | GOZS-1751 |
| 14 | Dar de baja un head coach | Sí, sin votación (nunca deja la org sin head coach) | Con mayoría (§2.6) | No | No | GOZS-1751 + Gabriel 2026-12-27 |
| 15 | Ver finanzas de la org (cobros, pagos, KPIs) | Sí | Toda la org | Asig., solo lectura, si `ve_finanzas` | No | GOZS-1751 |
| 16 | Registrar pago o cobro | Sí | Sí | No | No | GOZS-1751 ("solo lectura") |
| 17 | Habilitar o quitar `ve_finanzas` a un coach | Sí | Sí | No | No | GOZS-1751 |
| 18 | Recibir aviso de alta hecha por un coach (push + aviso en Studio + cobro pendiente) | No | Sí | No | No | GOZS-1751 |
| 19 | Ver el catálogo global de ejercicios | Sí | Si la org lo tiene habilitado | Si la org lo tiene habilitado | Solo los ejercicios de su plan | GOZS-1751 |
| 20 | Crear, editar o borrar el catálogo global | Sí | No **[Propuesta]** | No | No | Propuesta |
| 21 | Crear ejercicios propios | Sí | Sí | Sí | No | Regla vigente (GOZS-1521) |
| 22 | Activar `tambien_entrena` | Sí | Para sí y para cualquier miembro | Solo para sí | No | GOZS-1751 + GOZS-1530 |

### 2.6 Bajas

- **Soft-delete siempre.** La baja de un miembro pone `organizacion_miembros.estado = 'BAJA'` y `fecha_baja`. Para un alumno sigue valiendo `perfiles.estado_cuenta = 'BAJA_ADMINISTRATIVA'` (ADR-001, GOZS-1374). No se borra ninguna fila de historial (ADR-002).
- **Cambio respecto de hoy:** el `ENTRENADOR` puede dar de baja y cambiar membresía, cuenta o vencimiento de sus alumnos (GOZS-1412, ronda 1). Con ADR-008 eso queda solo para HEAD_COACH, porque el COACH "no da de baja ni modifica".
- **Baja de un head coach:**
  - Se abre una solicitud. Sea `n` la cantidad de head coach **activos** de la org, afectado incluido:
    - Con `n = 2` votan ambos, cada uno sobre el otro: hacen falta los 2 votos.
    - Con `n > 2` el afectado **no vota**. La aprueba la mayoría simple de los `n - 1` restantes: umbral `floor((n-1)/2) + 1`. Con 3, dos; con 4, dos; con 5, tres.
  - Con un solo head coach la baja se rechaza: la org nunca queda sin head coach. Esto se valida dentro de la misma transacción (`SELECT ... FOR UPDATE` sobre los head coach de la org) para que dos bajas simultáneas no dejen la org vacía.
  - **[Propuesta]** Degradar un head coach a coach cuenta como baja de head coach y pide la misma mayoría.
  - El superadmin puede dar de baja un head coach sin votación, pero tampoco puede dejar la org sin head coach (Gabriel, 2026-12-27).
  - La solicitud vence a los 7 días si no alcanza la mayoría (Gabriel, 2026-12-27).

### 2.7 Finanzas

- HEAD_COACH ve todos los montos de su org.
- COACH sin `ve_finanzas`: los montos no salen de la base (mismo mecanismo que GOZS-1412).
- COACH con `ve_finanzas`: lectura de cobros, pagos y KPIs recalculados **solo sobre sus alumnos asignados**.

Diferencias con hoy, que se derivan de las decisiones del padre:

| Hoy (GOZS-1412) | Con ADR-008 |
|---|---|
| El entrenador con permiso ve los totales del negocio igual que el admin. | Ve los KPIs calculados solo sobre sus alumnos asignados. |
| El auxiliar ve las finanzas de los alumnos del admin que lo creó. | Se elimina: solo ve a sus asignados. |
| El entrenador con permiso puede registrar pagos. | Solo lectura. Registrar pagos queda para HEAD_COACH. |

`perfiles.acceso_financiero` se migra a `organizacion_miembros.ve_finanzas`.

**Finanzas con fecha de fin (Equipo · acceso por persona, migración `20261231270000`).** El permiso de un coach puede llevar vencimiento: `organizacion_miembros.ve_finanzas_hasta` (`NULL` = sin fecha de fin).

- La fecha la calcula la base. `fijar_ve_finanzas_coach(p_perfil_id, p_habilitado, p_dias DEFAULT NULL)` acepta solo una duración de la lista cerrada (hoy, 30 días) y nunca una fecha del cliente. El permiso vale hasta el último día inclusive, en días civiles de Buenos Aires.
- Vence en el servidor: `private.tiene_acceso_financiero()` (la única puerta de lectura de montos de un coach) deja de dar acceso pasada la fecha, sin depender de la pantalla ni de un proceso. Un barrido diario (`apagar_ve_finanzas_vencidas`, pg_cron) solo ordena la fila y el espejo `perfiles.acceso_financiero`.
- Cada cambio de rol o de finanzas de alguien del equipo deja rastro en `auditoria_cambios` (entidad `organizacion_miembros`): quién, a quién, qué y hasta cuándo. El vencimiento por barrido queda sin autor.
- Equipo se lee en un viaje con `listar_equipo_org`: personas, acceso vigente, último día, total de alumnos de la org y cuántos ve cada persona.

### 2.8 Catálogo de ejercicios

- `organizacion_features (org, 'CATALOGO_EJERCICIOS')` habilita el catálogo global (`ejercicios.creado_por IS NULL`) para esa org.
- Sin la feature, la org ve solo sus ejercicios propios. El alumno sigue viendo los ejercicios de su plan aunque vengan del catálogo, para que no se rompa una rutina ya asignada (misma regla de "uso" que GOZS-1521).
- **[Propuesta]** GOZS arranca con el catálogo habilitado en el backfill, para no quitarle nada a lo que ya usa.

## 3. Orden de issues (un issue con migración SQL a la vez)

| Etapa | Issue | Contenido | ¿Migración? |
|---|---|---|---|
| 1 | GOZS-1760 | Este ADR | No |
| 1 | GOZS-1761 | Réplica anonimizada prod → dev | No |
| 1 | GOZS-1762 | Spec de diseño Studio | No |
| 2 | GOZS-1763 | Tablas y helpers de §2.2 y §2.4, `crear_organizacion` con candado | Sí |
| 3 | GOZS-1764 | Backfill: org GOZS, Gonzalo HEAD_COACH, `ENTRENADOR` → COACH, `ALUMNO` → ALUMNO, `organizacion_id` en tablas de negocio | Sí |
| 4 | GOZS-1765 | Filtro por org en RLS/RPC/KPIs; tests de aislamiento GOZS vs PIRULO (`qa-eng-high`) | Sí |
| 5 | GOZS-1766 | Invitaciones por mail con rol y avisos al head coach | Sí |
| 6 | GOZS-1767 | Baja de head coach por mayoría (umbral de §2.6, vencimiento a 7 días, superadmin sin votación) | Sí |
| 7 | GOZS-1768 | Finanzas por rol y asignación; catálogo por org | Sí |
| 8 | GOZS-1769 | UI Studio: equipo, selector de org del superadmin, permisos | No |

Todo se prueba primero en dev con la réplica anonimizada. El pase a `main` necesita el OK escrito de Gabriel.

## 4. Alternativas descartadas

| Alternativa | Por qué no |
|---|---|
| Un proyecto Supabase o un schema Postgres por org | Multiplica migraciones, despliegues y costo. El superadmin no podría ver todas las orgs desde una sola sesión. |
| Orgs como actividades de GOZS (online / funcional / boxeo) | Gabriel lo descartó: las actividades comparten alumnos y finanzas, las orgs no. |
| Pertenencia múltiple (una persona en varias orgs) | Contradice "una persona, una org" y la organización hermética. Se analizó en GOZS-1813 y quedó **diferida**, no descartada para siempre: §7.3 dice cuándo reabrirla y §7.4 conserva el análisis. |
| `perfiles.organizacion_id` + agregar valores a `rol_usuario` | Mezcla el rol de plataforma con el rol de org y obliga a tocar el enum que leen el JWT y 145 archivos. La tabla de miembros deja convivir el esquema viejo y el nuevo. |
| Reemplazar los 508 usos de `es_admin()` en una sola migración | Diff imposible de revisar y sin vuelta atrás. Redefinir el cuerpo (mismo OID) y agregar el filtro por org es incremental y se puede probar. |
| Derivar la org de cada fila con un join a `perfiles` en la RLS (sin `organizacion_id` en la tabla) | Un join por fila en cada política. Con la columna indexada y el helper en InitPlan, el filtro sale una vez por consulta (ADR-006). |
| Permiso intermedio de edición para COACH | Gabriel lo descartó: o es coach o es head coach. |
| Superadmin como rol dentro de una org | Le daría filas de una org por `es_admin()`. Como bandera aparte, su acceso es explícito y auditable. |

## 5. Riesgos

| Riesgo | Mitigación |
|---|---|
| **508 usos de `es_admin()` en 94 migraciones.** Una política o RPC sin filtro por org filtra datos de salud entre orgs. | Inventario desde `pg_policies`/`pg_proc` (§2.4.5). Candado de segunda org (§2.4.4). Tests de aislamiento por tabla en GOZS-1765 con `qa-eng-high`. |
| RPC `SECURITY DEFINER` (KPIs, dataset de Studio, cobros, ranking funcional) ignoran la RLS. | Cada una se revisa en GOZS-1765 y recibe el filtro explícito. Un test por RPC con dos orgs. |
| Edge Functions con `service_role` (`alta-alumno-directa`, `enviar-push`, `resetear-password-alumno`) | Validan la org del que llama antes de escribir. Se prueban en GOZS-1765/1766. |
| Storage y Realtime (videos de series, canales de reservas y chat) | Las políticas de `storage.objects` y las suscripciones Realtime pasan por las mismas tablas. Se incluyen en el inventario. |
| Sync delta (ADR-007): un cambio de org o de rol deja filas viejas en la caché local, porque el delta por `updated_at` no trae lo que dejó de ser visible. | Al cambiar `organizacion_id` o `rol_org` en el JWT, el cliente borra la caché y hace una resincronización completa. **Pendiente:** hoy el JWT no lleva esos claims (enmienda de §2.4.6). |
| JWT viejo con el rol anterior | La RLS no lee el rol de org del JWT: lo resuelve en la base en cada consulta. Hoy solo se revocan sesiones al bajar a `ALUMNO`; un cambio de org no las revoca (enmienda de §2.4.6). |
| Backfill sobre prod | Primero en dev con la réplica (GOZS-1761). El pase a `main` necesita el OK escrito de Gabriel. |
| `perfiles.rol` espejo desincronizado | Un solo trigger escribe el espejo; nadie más lo actualiza. Test en GOZS-1763. |

## 6. Preguntas abiertas para Gabriel

Ninguna bloquea GOZS-1763. Hasta que haya respuesta, rige la recomendación.

| # | Pregunta | Recomendación |
|---|---|---|
| P1 | Gabriel es hoy `ADMIN` con rol dual en GOZS (`20261103190000`). Como superadmin, ¿sigue además como HEAD_COACH de GOZS? | Sí: superadmin (plataforma) y HEAD_COACH de GOZS son independientes. |
| P2 | Cuando el superadmin mueve un alumno a otra org, ¿su historial se va con él o queda en la org vieja? | **Respondida (Gabriel, 2026-12-29, hallazgo 9):** queda en la org vieja (ADR-002); el alumno lo pide a su head coach de esa org (§7.2.4). |
| P3 | ¿El COACH puede invitar por mail, o solo dar de alta? | Puede invitar, solo con rol `ALUMNO` (matriz, fila 10). |
| P4 | "No modifica": ¿alcanza solo a los datos administrativos o también a rutinas y sesiones? | Solo a los datos administrativos. El coach sigue editando el entrenamiento de sus asignados (fila 12). |
| P5 | ¿Degradar un head coach a coach pide la misma mayoría que la baja? (Ya confirmados por Gabriel el 2026-12-27: el superadmin saltea la votación y la solicitud vence a los 7 días, §2.6.) | Sí (§2.6). |
| P6 | ¿Quién edita el catálogo global? Hoy lo hace cualquier `ADMIN`. | Solo el superadmin (fila 20). |
| P7 | ¿GOZS arranca con el catálogo habilitado? | Sí (§2.8). |
| P8 | `feriados`, ¿global o por org? | Global (§2.3). |

---

## 7. Addendum 2026-12-29: organización hermética, una persona en una sola org (GOZS-1813, GOZS-1815)

- **Estado:** Decidido por Gabriel el 2026-12-29 (GOZS-1813, P1). **Cada organización es hermética y encapsulada, y por ahora una persona pertenece a UNA sola organización.** La multimembresía queda como opción diferida (§7.4): no está aprobada ni planificada.
- **Origen:** GOZS-1813 (hijo de GOZS-1751), con los hallazgos de la auditoría GOZS-1787. Reencuadre en GOZS-1815.
- **Evidencia:** las referencias `archivo:línea` son sobre `develop` en `98dac6d6`. Las migraciones se citan por nombre corto (`…246000` = `supabase/migrations/20261231246000_multi_org_fundacion.sql`, y así con `247000` backfill, `248000` aislamiento RLS, `250000` invitaciones y avisos, `251000` baja de head coach, `254000` seguridad de la auditoría).

### 7.1 Decisión vigente

| Regla | Detalle | Fuente |
|---|---|---|
| **Organización hermética** | Cada org es una unidad encapsulada: ninguna fila de negocio de una org se ve ni se escribe desde otra, y una org no se entera de nada de otra (tampoco de si una persona está o estuvo en otra). Solo el superadmin ve más de una org. | Gabriel, 2026-12-29 (GOZS-1813 P1); GOZS-1751 |
| **Una persona, una organización** | Sigue vigente §2.1: cada perfil tiene una sola membresía. Se mantiene **`UNIQUE (perfil_id)`** en `organizacion_miembros` (`…246000:108`). Solo el superadmin mueve a una persona de org (`mover_persona_org`). | Gabriel, 2026-12-29 (GOZS-1813 P1) |
| **Sin cambios de esquema** | `mi_organizacion()`, `mi_rol_org()`, `org_de_perfil()` y las RESTRICTIVE por org siguen como están: con una sola membresía por persona dan una única respuesta. | Consecuencia de la regla anterior |
| **Multimembresía diferida** | Se puede evaluar más adelante con los criterios de §7.3. El análisis previo queda en §7.4 como referencia. | Gabriel, 2026-12-29 |

### 7.2 Decisiones vigentes que no dependen de la multimembresía

#### 7.2.1 Hallazgo 5: error genérico en invitaciones

**Decisión (Gabriel, 2026-12-29):** invitar nunca revela si un mail pertenece a otra org. Hoy `invitar_miembro_org` responde «Esa persona ya pertenece a otra organización.» (`…250000:221-223`) y `completar_invitacion_org` lo mismo (`…250000:364-367`), distinto del mensaje de duplicado (`…250000:224-225`): eso es un oráculo que cruza el aislamiento. Con una persona por org, invitar a un mail de otra org **sigue siendo un rechazo**, pero todo rechazo por el mail (persona o invitación pendiente en mi org, persona en otra org, cuenta existente que no se puede usar) responde lo mismo: «No se pudo invitar a ese mail.» con el mismo código. Las validaciones de formato siguen con su mensaje. Se suma un límite de invitaciones por hora por persona (recomendación de la auditoría). Se implementa en su propia issue, con migración nueva.

#### 7.2.2 Hallazgo 7: clases fijas visibles para los coaches de la misma org

**Decisión (Gabriel, 2026-12-29): queda como está.** Dentro de la misma org, un COACH ve las clases fijas de toda la org, incluidas las de alumnos que no tiene asignados, porque la clase es una operación compartida del gimnasio. La política es `clases_fijas_select_alumno_o_staff`: `alumno_id = auth.uid() OR es_entrenador_o_admin()` (`supabase/migrations/20261214120000_rls_helpers_fijos_initplan.sql:71-72`). Lo mismo vale para las reservas de las clases que dicta (`clase_id IN mis_clases()`, auditoría GOZS-1787 #7). Nunca cruza orgs: la RESTRICTIVE por org sigue aplicando. Es una excepción documentada a "el coach ve solo sus alumnos asignados" de §2.1.

#### 7.2.3 Hallazgo 8 (P6): la baja de un head coach exige mayoría

**Decisión (Gabriel, 2026-12-29):** la baja de un head coach exige mayoría; con 2 head coach, ambos (§2.6 sigue igual). Hoy el código cierra el pedido con el primer "no" (`…251000:317-324`, `IF NOT p_aprueba THEN … estado = 'RECHAZADA'`), así que con 5 head coach un solo "no" corta un pedido que podía llegar a 3 "sí". **Regla:** el pedido se aprueba cuando los "sí" llegan al umbral `floor((n-1)/2)+1`; se rechaza solo cuando los "no" hacen imposible llegar al umbral (votantes que faltan + "sí" < umbral), o vence a los 7 días. Con 2 head coach, un "no" ya lo hace imposible, así que se rechaza enseguida, igual que hoy. Decidido por Gabriel (GOZS-1813 P6). La implementación va en su propia issue (solo `votar_baja_head_coach` / `resolver_baja_head_coach`), sin correr en paralelo con otra issue con migración.

#### 7.2.4 Hallazgo 9 (P7): el historial queda en la org de origen y el alumno lo pide a su head coach

**Decisión (Gabriel, 2026-12-29):** el historial de una persona (entrenamiento, cobros, mensajes) queda en la org donde se generó. Cuando una persona deja una org (baja o `mover_persona_org`, que cambia solo la membresía, `…254000:335-336`), sus filas siguen con la `organizacion_id` vieja y las sigue viendo esa org. No se copian ni se mueven (ADR-002: el historial no se reescribe). Esto responde §6 P2.

**El alumno puede pedir su historial (P7, decidido):** lo pide **a su head coach** de la org de origen, que le entrega una **exportación de sus sesiones y de sus registros de la app** de esa org. Las filas propias ya le son visibles por la rama `alumno_id = auth.uid()` de la RESTRICTIVE (`…248000:414-418`), pero la app las carga por la org, así que después de dejarla no las ve. No se le devuelve acceso de lectura a la org vieja. Formato, plazo y si queda registro en `auditoria_cambios` se cierran en la issue de implementación.

### 7.3 Criterios para reabrir la evaluación de multimembresía

La multimembresía se vuelve a evaluar solo si aparece un caso real que la regla de una org no resuelve. Ejemplos:

| Caso | Por qué no alcanza una org por persona | Qué implicaría |
|---|---|---|
| Un alumno con plan online en una org y gimnasio en otra que necesita acceso a las dos cápsulas | Hoy tendría que elegir una org o tener dos cuentas | ALUMNO en varias orgs: mover coach asignado, plan, estado de cuenta y vencimiento (`profesor_asignado_id`, `profesor_apoyo_id`, `estado_membresia`, `estado_cuenta`, `fecha_vencimiento_cuota`, `fecha_baja`, `acceso_financiero`) de `perfiles` a `organizacion_miembros`, y reescribir los helpers, el sync y la app que los leen (§7.4.2, #13). Es la cadena más grande. |
| Un coach o head coach que trabaja para dos orgs | Necesitaría dos cuentas con mails distintos | Staff en varias orgs: org activa por sesión, `es_miembro_de` en lugar de `org_de_perfil`, triggers sin ambigüedad y selector de org para todos (§7.4.3). |
| Volumen de pedidos de cambio de org al superadmin que muestre que la regla molesta | `mover_persona_org` es manual | Evaluar primero si alcanza con mejorar el movimiento antes de abrir la multimembresía. |

Para reabrir hace falta: (1) el caso concreto escrito en una issue; (2) la decisión de Gabriel sobre P1 de §7.4.7 (¿ALUMNO en dos orgs?), porque cambia el tamaño de la cadena; (3) volver a verificar las referencias `archivo:línea` de §7.4 contra `develop`, porque quedaron fijadas en `98dac6d6`.

### 7.4 Opción diferida: una persona en más de una organización

> **No aprobada ni planificada.** Es el análisis de GOZS-1813 conservado como referencia para cuando se cumplan los criterios de §7.3. Nada de esta sección rige hoy, no hay issues creadas para ella y no se implementa. Donde dice "pasa a", "se reemplaza" o "cambio propuesto", léase "habría que".

#### 7.4.1 Regla que se había propuesto

| Regla | Detalle | Fuente |
|---|---|---|
| **Una persona puede pertenecer a más de una org** | Se la da de alta en la otra org **manteniendo la primera**. Cada pertenencia es una fila propia de `organizacion_miembros` con su rol y su estado. | Gabriel, 2026-12-29 |
| **Aviso al superadmin** | Cuando una persona queda en dos orgs, el superadmin recibe «X pertenece a la org Y y a la org Z», para que vea si es un error. Si nadie reclama, no pasa nada: **no bloquea ni pide aprobación**. | Gabriel, 2026-12-29 |
| **Rol por org** | El rol vale para cada org por separado: alguien puede ser HEAD_COACH en Y y ALUMNO en Z. | Gabriel, 2026-12-29 (GOZS-1813 punto d) |
| **El aislamiento no cambia** | Una org sigue sin ver nada de otra. Que una persona esté en las dos no le da a ninguna org datos de la otra, y ninguna org se entera de que la persona está en otra (solo el superadmin). | GOZS-1751, sigue vigente |
| **Una sesión trabaja en una sola org** | En cada momento la sesión tiene **una** org activa; todo lo que lee y escribe es de esa org. Cambiar de org es un acto explícito. | Propuesta de diseño (§7.4.3 a) |
| **Error genérico en invitaciones** (hallazgo 5) | Invitar nunca revela si un mail está en otra org. Ya decidido; se implementa con esta cadena (§7.4.3 e). | Gabriel, 2026-12-29 |

#### 7.4.2 Análisis de impacto: qué supone hoy una sola org por persona

**Idea central:** casi todo el aislamiento pregunta "¿cuál es **mi** org?" (`mi_organizacion()`). Si esa función pasa a devolver **la org activa de la sesión** (una sola), las ~67 llamadas a `mi_organizacion()` de las migraciones multi-org, la RESTRICTIVE `<tabla>_aislamiento_org` de cada tabla de negocio y sus clones para `org_definer` siguen igual. Lo que se rompe es lo que pregunta "¿cuál es **la** org de **esta persona**?", porque con dos membresías esa pregunta deja de tener una sola respuesta.

##### 7.4.2.1 Base de datos: restricción y helpers

| # | Objeto | Qué supone hoy | Evidencia | Qué pasa con 2 membresías | Cambio propuesto |
|---|---|---|---|---|---|
| 1 | Restricción `organizacion_miembros_una_org_por_persona` | `UNIQUE (perfil_id)` | `…246000:108` | Impide la segunda fila. | Pasa a `UNIQUE (perfil_id, organizacion_id)`. Si se confirma P1 (§7.4.7), además un índice único parcial "una sola membresía ALUMNO activa por persona". |
| 2 | `private.mi_organizacion()` | La rama de membresía es una subconsulta escalar sin `LIMIT` | `…248000:68-73` | Postgres corta con `more than one row returned by a subquery`: la persona no puede usar la app. | Devuelve la org activa de la sesión (§7.4.3 a), validada contra una membresía `ACTIVO`. Si no eligió y tiene una sola membresía activa, esa (mismo comportamiento que hoy). Si tiene 2 o más y no eligió: `NULL`. |
| 3 | `private.mi_rol_org()` | Igual que el #2 | `…248000:77-91` | Mismo error, o un rol de otra org. | Rol de la membresía de la org activa. El superadmin sigue siendo HEAD_COACH en la org que eligió. |
| 4 | `private.superadmin_org_activa` + `fijar_organizacion_activa()` | La org activa existe solo para el superadmin, y es **por usuario** (`user_id` PK) | `…248000:46-50`, `…248000:202-217` (exige superadmin en `:206-208`) | Hace falta para cualquier persona con 2 membresías. | Se generaliza: tabla por **sesión** (§7.4.3 a). `fijar_organizacion_activa` la puede llamar cualquiera, pero solo con una org donde tiene membresía `ACTIVO` (el superadmin, con cualquier org). |
| 5 | `private.org_de_perfil(p)` | "La org de una persona" | `…248000:94-98` (función SQL escalar: con 2 filas devuelve **la primera que encuentre**, sin error) | Resultado al azar. Lo usan las RESTRICTIVE de `perfiles` (`…248000:448-464`): un perfil de Y y Z puede quedar invisible para Z o visible según el orden físico. Lo usan también `invitar_miembro_org` (`…250000:229`) y otras funciones (18 líneas con `org_de_perfil(` entre `…248000` y `…256000`, definición incluida). | Se reemplaza por `private.es_miembro_de(p_perfil, p_org)` (EXISTS). Las RESTRICTIVE de `perfiles` quedan `id = uid OR es_miembro_de(id, mi_organizacion())`. `org_de_perfil` se borra cuando no quede ningún uso, para que nadie lo vuelva a usar. |
| 6 | `private.org_por_defecto()` | Segunda rama: "la membresía de `auth.uid()`" | `…254000:78-88` (rama en `:83`) | Con 2 membresías, otra subconsulta escalar que corta. | Solo `mi_organizacion()` o, sin usuario, la única org si hay una. Sin org clara: `NULL` y el `NOT NULL` corta (ya es la línea de la auditoría #2). |
| 7 | Trigger `private.completar_organizacion_id('alumno')` | La org de la fila es "la org del alumno" | `…247000:69-74` (`SELECT … INTO v_org … WHERE perfil_id = NEW.alumno_id`, sin `STRICT`: toma la primera) | **Fuga de escritura:** una sesión de Y que inserta una fila del alumno P (que también está en Z) puede sellarla con Z, o al revés. | Orden: (1) si hay sesión, `mi_organizacion()`, y el alumno tiene que ser miembro `ACTIVO` de esa org (si no, error); (2) sin sesión (cron, `service_role`), la membresía ALUMNO del alumno, que es una sola si se confirma P1; (3) si no hay una sola respuesta, `NULL` y corta. |
| 8 | Trigger `espejar_perfil_a_membresia` (espejo `perfiles.rol` ↔ membresía) | Una membresía por perfil | `…248000:321` (`SELECT m.rol INTO v_actual … WHERE perfil_id`), `:337` (`ON CONFLICT (perfil_id)`), `:345-348` (`UPDATE … WHERE perfil_id = NEW.id`: cambia **todas** las membresías) | Cambiar `perfiles.rol` en Y cambiaría el rol de la persona en Z. | El espejo pasa a ir en un solo sentido, membresías → `perfiles.rol` (§7.4.3 d). `perfiles.rol` deja de ser una vía para cambiar el rol de una org: el rol se cambia solo con las RPC de membresía (`cambiar_rol_miembro`). El alta (rama `NOT FOUND`) sigue creando la primera membresía. |
| 9 | `private.es_coach_de`, `private.mis_alumnos()`, `mis_alumnos_finanzas()` | Ya cruzan con `mi_organizacion()` | `…246000:220-231`, `…254000:347-355`, `…248000:143-161` | Siguen correctos si `mi_organizacion()` es la org activa. | Sin cambios de lógica. Dependen de P1 (`profesor_asignado_id` vive en `perfiles`, ver #13). |
| 10 | RESTRICTIVE `<tabla>_aislamiento_org` (30 tablas) | `organizacion_id = mi_organizacion() OR alumno_id = auth.uid()` | `…248000:409-424` (expresión en `:414-418`) | Correctas con la org activa. La rama `alumno_id = auth.uid()` deja que la persona vea **sus propias** filas de alumno de cualquier org: no cruza datos de otra persona. | Sin cambios. Se documenta que las filas propias se ven siempre (es lo que permite que el alumno mantenga su historial, §7.2.4). |

##### 7.4.2.2 RPC y funciones `SECURITY DEFINER`

| # | Función | Qué supone hoy | Evidencia | Cambio propuesto |
|---|---|---|---|---|
| 11 | Las ~55 `SECURITY DEFINER` de negocio con dueño `org_definer` | Filtran por el clon de la RESTRICTIVE, que llama a `mi_organizacion()` | §2.4.3 | Sin cambios: heredan la org activa. Es la ventaja de la decisión de Gabriel del 2026-12-28. |
| 12 | `public.mover_persona_org` | Mueve **la** membresía: `SELECT … WHERE perfil_id = p FOR UPDATE` | `…254000:309`, `UPDATE … WHERE perfil_id` en `:335-336` | Con varias membresías, "mover" se vuelve dos operaciones: `agregar_membresia_org` (superadmin) y la baja en la org vieja. `mover_persona_org` queda para corregir errores y recibe la org de origen explícita. |
| 13 | Columnas de `perfiles` que en realidad son "de la org" | Un perfil = una org | `rol`, `estado_membresia`, `profesor_asignado_id`, `fecha_baja` (`20261016000000_initial_schema_rls.sql:54-57`); `fecha_vencimiento_cuota` (`20261017100000_alertas_historial_dolor_quick_swap.sql:15`); `estado_cuenta` (`20261019000000_contrataciones_pagos_auditoria_backup.sql:30`); `profesor_apoyo_id` (`20261123160000_entrenador_apoyo_acceso_financiero.sql:9`); `acceso_financiero` (`20261213120000_entrenador_auxiliar_acceso_financiero.sql:23`); `tambien_entrena` (`20261227120000_rol_dual_tambien_entrena.sql:25`) | Si la persona es ALUMNO en una sola org (P1), estas columnas siguen siendo de esa org y no hay que moverlas. Si puede ser ALUMNO en dos, hay que pasarlas a `organizacion_miembros` y reescribir los helpers y la app que las leen: es otra cadena de issues, más grande. |
| 14 | `public.registrar_aviso_alta_alumno` | "La membresía COACH del coach" | `…250000:271-272` (`SELECT … INTO v_org … WHERE perfil_id = p_coach_id AND rol = 'COACH'`) | Un coach de Y y Z elegiría una org al azar. Recibe la org explícita (la del alumno recién creado). |
| 15 | `private.preparar_email_invitacion` + `public.invitar_miembro_org` | Un mail en otra org es un error (`OTRA_ORG`) | `…250000:162-168`, `:173-176`; mensaje en `:220-226` | Ver §7.4.3 e. |
| 16 | `public.completar_invitacion_org` | Una membresía en otra org corta el aceptar; upsert por `perfil_id` | `…250000:364-367` (`OTRA_ORG`), `:369-372` (`ON CONFLICT (perfil_id) DO UPDATE`) | Agrega una membresía nueva (`ON CONFLICT (perfil_id, organizacion_id)`) y dispara el aviso al superadmin (§7.4.3 c). |
| 17 | Baja de head coach | Ya usa `mi_organizacion()` y `mi_rol_org()` | `…251000:290-292` | Sin cambios por multi-membresía. El cambio de la regla de mayoría (§7.2.3) va en su propia issue. |

##### 7.4.2.3 Edge Functions, proxy y app

| # | Pieza | Qué supone hoy | Evidencia | Cambio propuesto |
|---|---|---|---|---|
| 18 | `resetear-password-alumno` | Lee **la** org del alumno con `.maybeSingle()` | `supabase/functions/resetear-password-alumno/index.ts:50-54` | Con 2 filas `maybeSingle()` devuelve error. Pasa a "el alumno es miembro `ACTIVO` de la org activa de quien llama" (el contexto con el JWT del llamante, como ya hace `alta-alumno-directa`). |
| 19 | `alta-alumno-directa` | Ya toma la org y el rol activos del JWT de quien da el alta (GOZS-1788) | `supabase/functions/alta-alumno-directa/handler.ts:73-80` | Sin cambios de lógica. Un mail que ya tiene cuenta no se puede dar de alta directo: va por invitación (§7.4.3 e). |
| 20 | `invitacion-miembro` (aceptar) | Siempre crea una cuenta nueva; si el mail ya tiene cuenta, error genérico | `supabase/functions/invitacion-miembro/handler.ts:227`, `:236-237`; `index.ts:103-107` | Con cuenta existente, la página de invitación pide iniciar sesión con esa cuenta y acepta con su JWT (§7.4.3 e). |
| 21 | Proxy de `/studio` y `/athlete` | Enruta por `app_metadata.rol`, un solo rol | `src/proxy.ts:95-96`, `:166` | `app_metadata.rol` pasa a ser el rol más alto entre las membresías activas (solo para enrutar); la app decide la vista con el rol de la org activa (§7.4.3 d). |
| 22 | Caché local y cola offline (ADR-007) | Clave por `userId` | `.claude/rules/arquitectura-ultraligera.md:6` | Clave por `(userId, orgId)`; cambiar de org purga la caché de la otra y hace resync completo. Cada mutación encolada lleva su `orgId` y no se aplica si la sesión ya está en otra org (§7.4.5 R4). |
| 23 | Selector de org | Solo para el superadmin (GOZS-1769) | `src/services/organizacion-service.ts:103` | El mismo selector, para cualquier persona con 2 o más membresías activas. |

#### 7.4.3 Diseño propuesto

##### a) Organización activa de una sesión

| Opción | Cómo funciona | A favor | En contra |
|---|---|---|---|
| **A1. Tabla por sesión** (`private.sesion_org_activa`, clave `session_id` del JWT) | `fijar_organizacion_activa(org)` escribe la fila de la sesión actual (`auth.jwt() ->> 'session_id'`). `mi_organizacion()` la lee y la valida contra una membresía `ACTIVO`. | Sin refrescar el token: el cambio vale en la consulta siguiente. Cada dispositivo o pestaña con su sesión trabaja en su org. Generaliza la tabla del superadmin, que ya funciona. RLS, Realtime y las Edge Functions que usan el JWT del llamante la ven igual. | Una lectura más por consulta (InitPlan, una vez por consulta, ADR-006). Hay que limpiar las filas de sesiones cerradas (cron diario o al cerrar sesión). |
| A2. Claim en el JWT (Custom Access Token Hook) | El hook agrega `org_activa`; cambiar de org = escribirla y `refreshSession()`. | El claim viaja firmado. | Hay que refrescar el token en cada cambio; el hook vive en la configuración de Auth y no en una migración; igual hay que validar la membresía en cada consulta, porque un token dura hasta 1 h después de una baja. |
| A3. Parámetro o header en cada pedido | El cliente manda la org en cada RPC o en un header y la base la valida. | Explícito. | Hay que tocar cada RPC y cada consulta; Realtime y Storage no lo pasan; olvidarse en una consulta nueva vuelve a abrir el problema. |

**Recomendación: A1.** Además:
- **Sin selección y con 2 o más membresías activas:** `mi_organizacion()` devuelve `NULL`. La RESTRICTIVE deja ver solo las filas propias de alumno (`alumno_id = auth.uid()`) y nada de ninguna org. La app muestra el selector antes de cargar Studio o la Athlete App. Con una sola membresía activa no hay selector y todo sigue como hoy.
- El dispositivo recuerda la última org elegida y la vuelve a fijar al iniciar sesión (P8).
- Si la membresía de la org activa se da de baja, `mi_organizacion()` devuelve `NULL` en la consulta siguiente: la sesión no queda "pegada" a una org donde ya no está.
- `fijar_organizacion_activa` también la usa el superadmin; `private.superadmin_org_activa` se migra a la tabla nueva y se borra.

##### b) Cómo se evita que una persona con 2 membresías cruce datos

1. **Invariante:** cada fila de negocio tiene **una** `organizacion_id` y cada sesión trabaja en **una** org. Lo que no es de la org activa no se ve ni se escribe (las RESTRICTIVE existentes, #10).
2. **Ningún helper pregunta "la org de una persona"** sin decir cuál: `org_de_perfil` se reemplaza por `es_miembro_de(persona, org)` (#5); los triggers y RPC que buscan la membresía por `perfil_id` solo reciben la org explícita o usan la activa (#6, #7, #8, #12, #14).
3. **El rol sale de la membresía de la org activa** (#3): ser HEAD_COACH en Y no da nada en Z, donde es ALUMNO.
4. **Test guardián en el catálogo:** falla si una función o política lee `organizacion_miembros` filtrando por `perfil_id` sin `organizacion_id` (sobre `pg_proc.prosrc` y `pg_policies`, mismo estilo que `advisors-definer-sin-bypassrls-gozs-1765`).
5. **Candado:** como en §2.4.4, hasta que pasen los tests de §7.4.6 en dev, `agregar_membresia_org` y el aceptar de invitaciones rechazan crear una segunda membresía fuera de dev.
6. La prueba GOZS vs PIRULO (`src/__tests__/multi-org-aislamiento-gozs-1765.db.spec.ts`) se mantiene y suma el caso "persona en las dos orgs" (§7.4.6).

##### c) Notificación al superadmin

| Punto | Propuesta |
|---|---|
| Cuándo | Trigger `AFTER INSERT OR UPDATE OF estado` en `organizacion_miembros`: cuando una membresía queda `ACTIVO` y la persona tiene otra membresía `ACTIVO` en otra org. Lo dispara la invitación aceptada, `agregar_membresia_org` o una reactivación. |
| Canal | Aviso en Studio (tabla `avisos_superadmin`, la lee solo el superadmin por RLS) + push por `push_cola`, igual que el aviso de alta. No se manda mail (P3). |
| Texto en Studio | «{Nombre} pertenece a la org {Y} y a la org {Z}.» Con botones «Está bien» (descarta) y «Ver persona». |
| Texto del push | «Una persona quedó en dos organizaciones.» Sin nombres, como exige `enviar-push` (auditoría GOZS-1787, `enviar-push/handler.ts:68,78`). |
| Idempotencia | Clave única `(perfil_id, org_menor, org_mayor)`: un aviso por persona y par de orgs, aunque se repitan los eventos. Si el aviso estaba descartado y la membresía se da de baja y se vuelve a activar, se reabre (nuevo push). Con 3 orgs, un aviso por cada par nuevo. |
| Relación con el aviso de alta | Son independientes. El aviso de alta (`avisos_alta_alumno`, `…250000:63-73`) va a los head coach de **la org donde se dio el alta**, cuando el alta la hizo un COACH. El aviso nuevo va **solo al superadmin**. Si las dos cosas pasan juntas, salen los dos. **El head coach nunca recibe un aviso que diga que la persona está en otra org**: eso rompería el aislamiento. |
| Sin bloqueo | El aviso no frena nada; descartar es opcional. |

##### d) Rol por org

- El rol vive en cada fila de `organizacion_miembros` (ya es así, `…246000:102`). `mi_rol_org()` lee la de la org activa (#3).
- `perfiles.rol` y `app_metadata.rol` quedan como **espejo de enrutamiento**: el rol más alto entre las membresías activas (`HEAD_COACH → ADMIN` > `COACH → ENTRENADOR` > `ALUMNO`). Alguien HEAD_COACH en Y y ALUMNO en Z entra a Studio; si elige Z, la app lo lleva a la Athlete App. **Ningún permiso de la base se decide por `perfiles.rol`**: las Edge Functions que todavía lo leen (auditoría #6) pasan a leer el rol de la org activa (#18).
- El espejo va solo de membresías a `perfiles.rol` (#8).
- **P1:** ¿alguien puede ser ALUMNO en dos orgs a la vez? Define si `profesor_asignado_id`, `estado_cuenta` y las demás columnas de #13 se quedan en `perfiles` (recomendado para esta etapa) o se mudan a la membresía.
- `tambien_entrena` (staff que entrena, GOZS-1530) deja al staff como su propio titular (`profesor_asignado_id = yo`). Si se confirma P1, una persona con membresía ALUMNO en otra org no puede tener `tambien_entrena`: entrena como alumno de esa org (P1).

##### e) Invitaciones y hallazgo 5

- `OTRA_ORG` deja de ser un error: invitar a un mail que está en otra org crea la invitación como cualquier otra. Así desaparece el oráculo del hallazgo 5 por diseño.
- **Error genérico (decidido):** todo rechazo por el mail (persona o invitación pendiente en mi org, cuenta existente que no se puede usar) responde lo mismo: «No se pudo invitar a ese mail.» con el mismo código. Las validaciones de formato siguen con su mensaje. Se suma un límite de invitaciones por hora por persona (recomendación de la auditoría).
- **Aceptar con cuenta existente:** la página de invitación detecta que el mail ya tiene cuenta (solo lo ve quien tiene el token, que es el dueño del mail) y pide iniciar sesión con esa cuenta; el aceptar se hace con su JWT y agrega la membresía sin tocar la contraseña. Sin cuenta, sigue el flujo de hoy (crea la cuenta).
- **Quién agrega una segunda membresía (P2):** recomendado, solo por invitación aceptada por la persona (consentimiento: la otra org va a ver su nombre y su mail) o por el superadmin. El alta directa de un mail que ya tiene cuenta responde el mismo error genérico y sugiere invitar.

##### f) Migración de datos y plan de issues

**Datos actuales:** no hay que mover filas. Hoy cada persona tiene una sola membresía (auditoría GOZS-1787: 0 perfiles con 2 membresías en dev). Con la regla "una sola membresía activa → esa es la org activa" (§7.4.3 a), nadie nota el cambio hasta que exista la primera persona con dos orgs. `private.superadmin_org_activa` se copia a la tabla por sesión (la fila del superadmin se aplica a sus sesiones nuevas).

**Issues que habría que crear, en orden (una migración SQL a la vez). No están creadas ni planificadas:**

| Orden | Issue (a crear) | Contenido | ¿Migración? |
|---|---|---|---|
| 1 | Multi-membresía 1/5: helpers por org activa sin cambiar comportamiento | `private.sesion_org_activa` y `fijar_organizacion_activa` para cualquier miembro; `mi_organizacion()` y `mi_rol_org()` por sesión (#2-#4); `es_miembro_de` en lugar de `org_de_perfil` (#5); `org_por_defecto`, `completar_organizacion_id`, espejo de rol y `registrar_aviso_alta_alumno` sin ambigüedad (#6-#8, #14). `UNIQUE (perfil_id)` **sigue**. Tests: los de aislamiento existentes pasan igual + test guardián (§7.4.3 b.4). | Sí |
| 2 | Multi-membresía 2/5: segunda membresía y aviso al superadmin | `UNIQUE (perfil_id, organizacion_id)` (+ parcial ALUMNO si P1); `agregar_membresia_org` y `mover_persona_org` con org de origen (#12); `avisos_superadmin` + trigger + push (§7.4.3 c); candado fuera de dev. Tests de aislamiento con una persona en dos orgs (`qa-eng-high`, §7.4.6). | Sí |
| 3 | Multi-membresía 3/5: invitaciones | `preparar_email_invitacion` sin `OTRA_ORG`, error genérico y límite por hora (#15); `completar_invitacion_org` agrega membresía (#16); Edge Function y página de aceptar con cuenta existente (#20). | Sí |
| 4 | Multi-membresía 4/5: Edge Functions y enrutamiento | `resetear-password-alumno` con la org activa (#18); espejo de enrutamiento en `app_metadata.rol` (#21); Edge Functions sin `perfiles.rol` para permisos. | No (salvo que el espejo de enrutamiento necesite función; se decide en la issue) |
| 5 | Multi-membresía 5/5: UI | Selector de org para todos los que tienen 2+ membresías (reusa el de GOZS-1769); caché y cola offline por `(userId, orgId)` (#22); cambio Studio ↔ Athlete según el rol de la org activa; avisos del superadmin en Studio. E2E con Playwright y stubs. | No |

Si al reabrir se admite ALUMNO en dos orgs (P1 diferida), se suma antes de la 2/5 una issue para mudar las columnas de #13 a `organizacion_miembros`, que toca helpers, sync y app.

#### 7.4.4 Cambios que habría que hacer a otras partes de este ADR

Ninguno está aplicado: §2.1, §2.2 y §2.4 siguen como están.

| Sección | Cambio |
|---|---|
| §2.1 "Una persona, una organización" | Se reemplazaría por §7.4.1. |
| §2.2 `organizacion_miembros` | `UNIQUE (perfil_id)` pasa a `UNIQUE (perfil_id, organizacion_id)` (issue 2/5). |
| §2.4 helpers | `mi_organizacion()` y `mi_rol_org()` pasan a ser "de la org activa de la sesión" (issue 1/5). |
| §2.4.6 JWT | Ya no se agrega `organizacion_id` al JWT como fuente de permisos: la org activa vive en la tabla por sesión. `app_metadata.organizacion_id` queda solo como dato de alta (la org de la invitación). |
| §2.5 fila 2 | "Mover una persona a otra org" se suma "agregar una membresía en otra org" (superadmin) y "aceptar una invitación de otra org" (la persona). |
| §2.5 fila 3 | El selector de org deja de ser exclusivo del superadmin: lo usa cualquiera con 2+ membresías, pero solo con sus orgs. |

#### 7.4.5 Riesgos

| # | Riesgo | Mitigación |
|---|---|---|
| R1 | Un helper o trigger nuevo vuelve a buscar "la org de una persona" por `perfil_id` y elige una org al azar (#5, #7). | Test guardián en el catálogo (§7.4.3 b.4); revisión `qa-eng-high` de cada issue de la cadena. |
| R2 | Una fila escrita sin sesión (cron, `service_role`) queda en la org equivocada. | `org_por_defecto()` sin respuesta ambigua: `NULL` y el `NOT NULL` corta (#6, #7). |
| R3 | La sesión queda con una org activa donde la persona ya no es miembro. | `mi_organizacion()` valida la membresía `ACTIVO` en cada consulta (§7.4.3 a). |
| R4 | Una mutación offline encolada en Y se sincroniza después de cambiar a Z. | Cada mutación lleva `orgId`; el cambio de org exige la cola vacía (o la descarta con aviso), y la base rechaza la escritura si la fila no es de la org activa (#7). |
| R5 | La caché local mezcla datos de dos orgs. | Clave `(userId, orgId)` y purga al cambiar de org (#22). |
| R6 | Un head coach de Y deduce que la persona está en Z (invitación, aviso de alta, mensajes de error). | Error genérico (§7.4.3 e); el aviso de doble membresía va solo al superadmin (§7.4.3 c). |
| R7 | Cambios a datos personales compartidos (`perfiles`: nombre, mail, teléfono) hechos por una org afectan lo que ve la otra. | P4. |
| R8 | Una baja administrativa en una org bloquea la cuenta en la otra (`perfiles.estado_cuenta` es global). | P1 y P5: con una sola membresía ALUMNO, `estado_cuenta` es de esa org y no bloquea el acceso de staff en otra. |
| R9 | Realtime: canales suscriptos con la org anterior. | La app cancela y vuelve a suscribir al cambiar de org; Realtime evalúa la RLS con el mismo JWT y la misma tabla por sesión. |

#### 7.4.6 Tests de seguridad que exigiría `qa-eng-high`

Fixture común: orgs Y y Z con datos; persona P con membresía HEAD_COACH en Y y ALUMNO en Z; un coach y un alumno solo de Y y solo de Z.

| # | Caso | Resultado esperado |
|---|---|---|
| T1 | P con org activa Y recorre todas las tablas de negocio de `public` y las de `private` con grant a `authenticated` | Ninguna fila de Z, salvo sus propias filas de alumno (`alumno_id = P`). |
| T2 | P con org activa Z | Ve solo lo de un alumno: nada de otros alumnos de Z, ninguna acción de staff (`mi_rol_org() = ALUMNO`), nada de Y. |
| T3 | P sin org elegida | `mi_organizacion()` es `NULL`; 0 filas de negocio de Y y de Z, salvo las propias. Ninguna RPC devuelve error 21000 (`more than one row`). |
| T4 | `fijar_organizacion_activa` con una org donde no es miembro activo | `42501`. Después de dar de baja su membresía en Y, la sesión que tenía Y activa ve 0 filas de Y en la consulta siguiente. |
| T5 | Dos sesiones de P al mismo tiempo, una en Y y otra en Z | Cada una ve solo su org. |
| T6 | `completar_organizacion_id`: staff de Y inserta una fila de un alumno de Y; P inserta una fila propia con Z activa; cron sin usuario inserta una fila del alumno P | Y; Z; la org de su membresía ALUMNO. Un caso sin respuesta única corta con `NOT NULL`. |
| T7 | RPC `org_definer` (KPIs, `sync_studio`, finanzas, ranking) llamadas por P en Y | Solo datos de Y. |
| T8 | Head coach de Y invita a un mail que está en Z, a uno libre y a uno duplicado en Y | Los dos primeros crean la invitación igual; el duplicado da «No se pudo invitar a ese mail.». Ninguna respuesta distingue "está en otra org". |
| T9 | Aceptar una invitación de Z con la cuenta existente de un miembro de Y | Se agrega la membresía de Z; la de Y sigue igual; no cambia la contraseña; se crea **un** aviso al superadmin; aceptar dos veces no crea otro. |
| T10 | Head coach de Y o de Z lee `avisos_superadmin` | 0 filas. El push no lleva nombres. |
| T11 | Escalada: P (HEAD_COACH en Y) con Z activa intenta `cambiar_rol_miembro`, `invitar_miembro_org`, `fijar_ve_finanzas_coach`, editar `perfiles` de otro alumno de Z | Todo `42501` o 0 filas. |
| T12 | Edge Functions `resetear-password-alumno` y `alta-alumno-directa` llamadas por P | Actúan solo en la org activa; con un alumno de la otra org, error. |
| T13 | Storage `videos-series` y canal Realtime de chat con P en Y | Nada de Z. |
| T14 | Test guardián del catálogo (§7.4.3 b.4) | Falla si aparece una función o política que lea `organizacion_miembros` por `perfil_id` sin `organizacion_id`. |
| T15 | Restricciones | No hay dos membresías de la misma persona en la misma org; si se confirma P1, no hay dos membresías ALUMNO activas. |
| T16 | Caso existente GOZS vs PIRULO (`multi-org-aislamiento-gozs-1765.db.spec.ts`) | Sigue pasando sin cambios en la issue 1/5. |

#### 7.4.7 Preguntas diferidas

P1 está respondida para hoy (una persona, una org: §7.1). P6 y P7 se decidieron y están en §7.2.3 y §7.2.4. Las demás (P2, P3, P4, P5, P8) solo aplican a la multimembresía: quedan **diferidas** y se retoman si se reabre (§7.3).

| # | Pregunta | Opciones | Recomendación al momento del análisis |
|---|---|---|---|
| P1 | ¿Una persona puede ser **ALUMNO en dos orgs a la vez**? | (a) No: como mucho una membresía ALUMNO; (b) Sí. | **(a)** para esta etapa. Con (b) hay que mudar de `perfiles` a la membresía el coach asignado, el estado de cuenta, el vencimiento y el acceso financiero (§7.4.2 #13): es otra cadena de issues. |
| P2 | ¿Quién puede sumar a alguien que ya está en otra org? | (a) Solo con invitación aceptada por la persona, o el superadmin; (b) además el alta directa del head coach o coach. | **(a)**: la persona consiente que otra org vea su nombre y su mail. |
| P3 | Canal del aviso al superadmin | (a) Aviso en Studio + push sin nombres; (b) además mail; (c) solo aviso en Studio. | **(a)**. |
| P4 | Los datos personales del perfil (nombre, mail, teléfono) son uno solo para todas las orgs. ¿Quién los edita? | (a) La persona y el superadmin; (b) además el head coach de cualquiera de sus orgs; (c) además, solo el head coach de la org donde es ALUMNO. | **(c)**: mantiene lo que hace hoy el head coach con sus alumnos (§2.5 fila 11) sin que otra org cambie datos de su staff. |
| P5 | La baja en una org, ¿afecta a las otras? | (a) No: solo da de baja esa membresía; la baja administrativa del alumno (`estado_cuenta`) solo la usa la org donde es ALUMNO; (b) Sí, bloquea la cuenta entera. | **(a)**. |
| P8 | ¿El dispositivo recuerda la última org elegida? | (a) Sí, y la vuelve a fijar al iniciar sesión; (b) No, pregunta cada vez. | **(a)**. |
