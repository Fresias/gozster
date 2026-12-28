# ADR-008: Multi-organización y jerarquía de roles (HEAD_COACH / COACH / ALUMNO)

- **Estado:** Propuesto. Lo aprueba Gabriel al mergear. Las filas marcadas **[Propuesta]** son reglas nuevas que no están en las decisiones de GOZS-1751 y necesitan su confirmación.
- **Fecha:** 2026-12-26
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
| **Una persona, una organización** | Cada perfil pertenece a una sola org. Solo el superadmin lo mueve. | GOZS-1751 |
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
| Pertenencia múltiple (una persona en varias orgs) | Contradice "una persona, una org". `UNIQUE (perfil_id)` lo impone. Si un día cambia, la tabla de miembros ya existe. |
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
| P2 | Cuando el superadmin mueve un alumno a otra org, ¿su historial se va con él o queda en la org vieja? | Queda en la org vieja (ADR-002: el historial no se reescribe). El alumno sigue viendo lo suyo; la org nueva arranca de cero. |
| P3 | ¿El COACH puede invitar por mail, o solo dar de alta? | Puede invitar, solo con rol `ALUMNO` (matriz, fila 10). |
| P4 | "No modifica": ¿alcanza solo a los datos administrativos o también a rutinas y sesiones? | Solo a los datos administrativos. El coach sigue editando el entrenamiento de sus asignados (fila 12). |
| P5 | ¿Degradar un head coach a coach pide la misma mayoría que la baja? (Ya confirmados por Gabriel el 2026-12-27: el superadmin saltea la votación y la solicitud vence a los 7 días, §2.6.) | Sí (§2.6). |
| P6 | ¿Quién edita el catálogo global? Hoy lo hace cualquier `ADMIN`. | Solo el superadmin (fila 20). |
| P7 | ¿GOZS arranca con el catálogo habilitado? | Sí (§2.8). |
| P8 | `feriados`, ¿global o por org? | Global (§2.3). |
