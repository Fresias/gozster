-- GOZS-1639: escribir planes y precios queda para quien opera dinero (GOZS-1412).
-- Antes: planes_membresia admitía a cualquier ENTRENADOR y planes_membresia_precios solo al ADMIN,
-- así que un entrenador con acceso financiero creaba un plan pero no podía cambiarle el precio.
-- Ahora ambas tablas usan la misma regla que puedeVerFinanzas: ADMIN, o ENTRENADOR con
-- perfiles.acceso_financiero (private.tiene_acceso_financiero() ya incluye al ADMIN).
-- La lectura no cambia. planes_membresia_precios sigue append-only (REVOKE UPDATE/DELETE y el
-- trigger de inmutabilidad) y la vigencia futura la sigue validando su trigger: no se tocan.

BEGIN;

-- planes_membresia: INSERT/UPDATE/DELETE (antes *_entrenador_o_admin, GOZS-1369).
DROP POLICY IF EXISTS "planes_membresia_insert_entrenador_o_admin" ON public.planes_membresia;
DROP POLICY IF EXISTS "planes_membresia_update_entrenador_o_admin" ON public.planes_membresia;
DROP POLICY IF EXISTS "planes_membresia_delete_entrenador_o_admin" ON public.planes_membresia;

DROP POLICY IF EXISTS "planes_membresia_insert_financiero" ON public.planes_membresia;
CREATE POLICY "planes_membresia_insert_financiero"
  ON public.planes_membresia FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.tiene_acceso_financiero()));

DROP POLICY IF EXISTS "planes_membresia_update_financiero" ON public.planes_membresia;
CREATE POLICY "planes_membresia_update_financiero"
  ON public.planes_membresia FOR UPDATE TO authenticated
  USING ((SELECT private.tiene_acceso_financiero()))
  WITH CHECK ((SELECT private.tiene_acceso_financiero()));

DROP POLICY IF EXISTS "planes_membresia_delete_financiero" ON public.planes_membresia;
CREATE POLICY "planes_membresia_delete_financiero"
  ON public.planes_membresia FOR DELETE TO authenticated
  USING ((SELECT private.tiene_acceso_financiero()));

-- planes_membresia_precios: INSERT (antes solo ADMIN).
DROP POLICY IF EXISTS "planes_membresia_precios_insert_admin" ON public.planes_membresia_precios;
DROP POLICY IF EXISTS "planes_membresia_precios_insert_financiero" ON public.planes_membresia_precios;
CREATE POLICY "planes_membresia_precios_insert_financiero"
  ON public.planes_membresia_precios FOR INSERT TO authenticated
  WITH CHECK ((SELECT private.tiene_acceso_financiero()));

COMMIT;
