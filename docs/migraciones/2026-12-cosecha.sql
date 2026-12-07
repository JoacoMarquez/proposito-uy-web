-- Cosecha dentro de Cultivo (consigna de Pedro, dic 2026).
-- ⚠️ Correr en la DB de PRODUCCIÓN (connection string desde Neon) ANTES de mergear.
-- Es idempotente: se puede correr más de una vez.

-- Stock por presentación (solo Cosecha; null = sin control de stock).
ALTER TABLE presentaciones ADD COLUMN IF NOT EXISTS stock integer;

-- Temporadas de cada ficha de Cosecha ("primavera-verano" / "otono-invierno").
ALTER TABLE productos ADD COLUMN IF NOT EXISTS temporadas jsonb NOT NULL DEFAULT '[]'::jsonb;

-- Categoría Cosecha (textos, imagen y notas editables desde el panel).
INSERT INTO categorias (slug, nombre, descripcion, seccion, tipo, orden) VALUES
  ('cosecha', 'Cosecha', 'Verduras de nuestra huerta, según la estación y la disponibilidad.', 'cultivo', 'cosecha', 2)
ON CONFLICT (slug) DO NOTHING;
