/**
 * Columnas de `ejercicios` que lee la app (catálogo de Studio y biblioteca global cacheada).
 * ADR-007 T07 (GOZS-1545): compartidas por el cliente y el lector de servidor "use cache: remote".
 */
export const EJERCICIOS_DATASET_COLUMNS =
  "id, codigo, archivado, nombre, comentario, url_video, url_video_2, estado_video, creado_por, bloque_num, bloque, patron_movimiento, familia, material, equipamiento_tags, lateralidad, apoyo_agarre_posicion, nivel, tipo_contraccion, enfoque, alto_rendimiento, musculos_principales, musculos_secundarios, grupo_muscular_macro, que_cambia, tipo_registro, genera_pr, cuidar_molestia, alias_busqueda, regresiones_codigos, progresiones_codigos, usa_barra";
