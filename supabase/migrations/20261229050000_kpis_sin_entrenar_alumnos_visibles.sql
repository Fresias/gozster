-- ============================================================================
-- GOZS-1561: "Sin entrenar +7 días" cuenta solo a los alumnos que ve quien consulta.
--
-- `obtener_kpis_negocio` (SECURITY DEFINER) armaba `sin_entrenar_7d_ids` con todos los alumnos
-- del gimnasio. Un ENTRENADOR con 0 alumnos veía 1 (el ADMIN de rol dual, que nunca registró
-- sesión) y uno con alumnos al día veía la lista de otros entrenadores.
--
-- Ahora la lista sigue la misma visibilidad que el directorio (`contar_alumnos`):
--   * ADMIN: todos los alumnos.
--   * ENTRENADOR: sus alumnos asignados o de apoyo.
-- El resto de la RPC (montos y totales del negocio, GOZS-1412) no cambia.
--
-- Reescribe solo el fragmento del cuerpo vigente (mismo OID: grants y firma intactos).
-- Idempotente: se salta si el marcador ya está; falla si el fragmento esperado no está.
-- ============================================================================

DO $$
DECLARE
  v_def text := pg_get_functiondef('public.obtener_kpis_negocio(date,date)'::regprocedure);
  v_viejo constant text :=
    'AND (p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - INTERVAL ''7 days'');';
  v_nuevo constant text :=
    'AND (p.ultimo_entreno_at IS NULL OR p.ultimo_entreno_at < now() - INTERVAL ''7 days'')
    -- GOZS-1561: solo alumnos visibles para quien consulta
    AND (public.es_admin() OR p.profesor_asignado_id = auth.uid() OR p.profesor_apoyo_id = auth.uid());';
BEGIN
  IF position('GOZS-1561' IN v_def) > 0 THEN
    RETURN;
  END IF;
  IF position(v_viejo IN v_def) = 0 THEN
    RAISE EXCEPTION 'GOZS-1561: obtener_kpis_negocio no contiene el filtro esperado de sin entrenar';
  END IF;
  EXECUTE replace(v_def, v_viejo, v_nuevo);
END;
$$;
