# Inicio: definiciones de las fichas y regla de números

GOZS-1742 (diseño GOZS-1739, variante G1 «los números son el filtro»). Esta es la referencia de qué cuenta
cada número de Inicio. Antes no había una definición escrita: solo «Al día» en `docs/GLOSSARY.md`
(«el alumno no debe ninguna cuota») y las reglas sueltas en el código.

## Regla general

**Cada ficha cuenta lo mismo que lista.** El número de la ficha es la cantidad de filas que aparecen al
tocarla, con una fila por alumno. Ficha y lista salen de la misma función
(`armarFichasInicio` en `src/lib/inicio-fichas.ts`, sobre `armarPendientes` de `src/lib/pendientes-hoy.ts`),
que es la misma que arma «Para revisar hoy» en escritorio.

La unidad es siempre **alumnos**, nunca cuotas ni eventos. Un alumno con dos cuotas vencidas cuenta una vez
en «Vencida».

Si el directorio todavía no se leyó entero (más de 50 alumnos, `faltanAlumnos`), la lista muestra los ya
leídos y la ficha usa la cuenta del servidor (`contar_alumnos` / `obtener_kpis_negocio`), que nunca es menor
que lo listado.

## Fichas

| Ficha | Regla | Fuente | Ejemplo |
|---|---|---|---|
| **Vencida** | Alumno que no está de baja, cuya cuota se puede ver (`acceso_financiero`) y cuyo estado de cuota es `VENCIDA`. | `resolverEstadoCuota` (columna `cuota` de `vista_alumnos`/`sync_studio`; sin ella, `v_estado_alumno` y cobros). Parcial: `conteo.debe`. | Ana debe dos meses → cuenta 1 en «Vencida». |
| **Sin rutina** | Alumno con membresía `ACTIVA` sin rutina activa. | `planActivoDe` sobre `plan_activo` de la fila del directorio y los planes del store. Parcial: `conteo.sin_rutina`. | Beto activo sin plan asignado → 1. |
| **Sin entrenar** | Alumno activo sin sesiones registradas hace más de 7 días; un alta reciente que nunca entrenó no cuenta (GOZS-1570). | `sin_entrenar_7d_ids` de `obtener_kpis_negocio`. | Carla entrenó hace 9 días → 1. |
| **Al día** | Alumno cuyo estado de cuota es `AL_DIA` (no debe ninguna cuota). | `esCuotaAlDia` (misma fuente que «Vencida»). Parcial: `conteo.al_dia`. | 120 de 150 activos al día → `80%`. |

Sin permiso financiero, las fichas «Vencida» y «Al día» no se muestran y la cabecera no muestra montos
(la base manda `NULL`, nunca `$0`).

«Dolor» no tiene ficha: sus filas aparecen en la lista sin filtro, primero por prioridad.

## Regla de números

| Valor | Se muestra | Ejemplo |
|---|---|---|
| Conteo de 0 a 999 | Exacto | `9`, `120` |
| Conteo desde 1.000 | Porcentaje sobre alumnos activos | `12%` |
| «Al día» | **Siempre** porcentaje sobre alumnos activos (Gabriel, 2026-12-26) | `68%`, `80%` |
| Dinero hasta 6 cifras | Exacto | `$75.000` |
| Dinero desde 7 cifras | Compacto, un decimal truncado | `$3,4 M` |

Alumnos activos = `alumnos_activos` de `obtener_kpis_negocio`; si falta, los perfiles con membresía `ACTIVA`.
Sin alumnos activos, el porcentaje es `0%`.

Implementación: `formatearConteoFicha`, `formatearAlDia` y `formatearDineroInicio` en
`src/lib/inicio-fichas.ts`.

## Cabecera

El título de la cabecera móvil es el dinero cobrado en el mes (`ingresos_mes`), con
«<mes> · faltan $…» debajo (`a_cobrar`) y una barra fina con cobrado / (cobrado + por cobrar). Al tocarlo
se abre la hoja de Cobrado: por cobrar (vencidas primero, con «Renovar») y cobrado este mes.
