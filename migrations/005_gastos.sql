-- 005_gastos: quick expenses from the home screen and the receipt (photo or PDF) attached to them.
-- Append-only. An expense is a MANUAL entry (debe category / haber how it was paid); this row ties it to
-- what the person typed. Reversing it is a contraasiento, found through asientos.anula_asiento_id.

CREATE TABLE gastos (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  fecha TEXT NOT NULL CHECK (fecha GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  importe TEXT NOT NULL,
  categoria TEXT NOT NULL,
  medio TEXT NOT NULL,
  detalle TEXT NOT NULL CHECK (length(detalle) <= 200),
  registrado_en TEXT NOT NULL
) STRICT;
CREATE INDEX gastos_fecha ON gastos (empresa_id, fecha);

-- Receipt bytes live in the database, next to the data they back (one file to back up). Type is checked by
-- its first bytes on the server, not taken from the browser.
CREATE TABLE adjuntos_gasto (
  gasto_id TEXT PRIMARY KEY REFERENCES gastos (id),
  nombre TEXT NOT NULL CHECK (length(nombre) BETWEEN 1 AND 200),
  tipo TEXT NOT NULL CHECK (tipo IN ('image/jpeg', 'image/png', 'image/webp', 'application/pdf')),
  tamano INTEGER NOT NULL CHECK (tamano > 0 AND tamano <= 8388608),
  sha256 TEXT NOT NULL CHECK (length(sha256) = 64),
  datos BLOB NOT NULL,
  subido_en TEXT NOT NULL
) STRICT;

CREATE TRIGGER gastos_sin_update BEFORE UPDATE ON gastos BEGIN SELECT RAISE(ABORT, 'gastos is append-only'); END;
CREATE TRIGGER gastos_sin_delete BEFORE DELETE ON gastos BEGIN SELECT RAISE(ABORT, 'gastos is append-only'); END;
CREATE TRIGGER adjuntos_gasto_sin_update BEFORE UPDATE ON adjuntos_gasto BEGIN SELECT RAISE(ABORT, 'adjuntos_gasto is append-only'); END;
CREATE TRIGGER adjuntos_gasto_sin_delete BEFORE DELETE ON adjuntos_gasto BEGIN SELECT RAISE(ABORT, 'adjuntos_gasto is append-only'); END;
