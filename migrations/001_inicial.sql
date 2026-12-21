-- 001_inicial: initial schema of the ledger.
--
-- Rules (see docs/ARQUITECTURA.md):
-- * STRICT tables. Amounts are TEXT canonical decimals ("1234.50"), never REAL.
-- * Accounting data is append-only: every table rejects UPDATE and DELETE through triggers. A registered
--   entry is corrected with a reversing entry (contraasiento); a closed fiscal year is a row in
--   ejercicio_cierres.
-- * Migrations are additive only (never drop or rename).

CREATE TABLE empresas (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  cuit TEXT NOT NULL UNIQUE CHECK (length(cuit) = 11 AND cuit NOT GLOB '*[^0-9]*'),
  razon_social TEXT NOT NULL CHECK (length(trim(razon_social)) > 0),
  creada_en TEXT NOT NULL
) STRICT;

CREATE TABLE ejercicios (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  inicio TEXT NOT NULL CHECK (inicio GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  cierre TEXT NOT NULL CHECK (cierre GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  creado_en TEXT NOT NULL,
  CHECK (cierre > inicio)
) STRICT;
CREATE INDEX ejercicios_empresa ON ejercicios (empresa_id, inicio);

CREATE TABLE ejercicio_cierres (
  ejercicio_id TEXT PRIMARY KEY REFERENCES ejercicios (id),
  cerrado_en TEXT NOT NULL
) STRICT;

CREATE TABLE cuentas (
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  codigo TEXT NOT NULL CHECK (length(codigo) > 0 AND codigo NOT GLOB '*[^0-9.]*'),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  tipo TEXT NOT NULL CHECK (
    tipo IN ('ACTIVO', 'PASIVO', 'PATRIMONIO_NETO', 'RESULTADO_POSITIVO', 'RESULTADO_NEGATIVO')
  ),
  imputable INTEGER NOT NULL CHECK (imputable IN (0, 1)),
  creada_en TEXT NOT NULL,
  PRIMARY KEY (empresa_id, codigo)
) STRICT;

CREATE TABLE asientos (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  ejercicio_id TEXT NOT NULL REFERENCES ejercicios (id),
  -- Correlative per fiscal year, in registration order.
  numero INTEGER NOT NULL CHECK (numero > 0),
  fecha TEXT NOT NULL CHECK (fecha GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  concepto TEXT NOT NULL CHECK (length(trim(concepto)) > 0),
  origen TEXT NOT NULL CHECK (origen IN ('MANUAL', 'FISCAL', 'CONTRAASIENTO')),
  -- For FISCAL: the comprobante id in datanova-fiscal. The same reference never produces two entries.
  referencia_origen TEXT CHECK (referencia_origen IS NULL OR length(referencia_origen) BETWEEN 1 AND 100),
  -- For CONTRAASIENTO: the entry it reverses. An entry can be reversed only once.
  anula_asiento_id TEXT UNIQUE REFERENCES asientos (id),
  -- Number of lines, fixed at registration: lines beyond it are rejected, so an entry cannot grow later.
  cantidad_lineas INTEGER NOT NULL CHECK (cantidad_lineas >= 2),
  registrado_en TEXT NOT NULL,
  UNIQUE (ejercicio_id, numero),
  UNIQUE (empresa_id, origen, referencia_origen),
  CHECK ((origen = 'CONTRAASIENTO') = (anula_asiento_id IS NOT NULL)),
  CHECK ((origen = 'FISCAL') = (referencia_origen IS NOT NULL))
) STRICT;
CREATE INDEX asientos_fecha ON asientos (empresa_id, fecha, numero);

CREATE TABLE lineas_asiento (
  asiento_id TEXT NOT NULL REFERENCES asientos (id),
  orden INTEGER NOT NULL CHECK (orden >= 0),
  empresa_id TEXT NOT NULL,
  cuenta_codigo TEXT NOT NULL,
  debe TEXT NOT NULL CHECK (debe GLOB '*[0-9].[0-9][0-9]' AND debe NOT GLOB '*[^0-9.]*' AND debe NOT GLOB '*.*.*'),
  haber TEXT NOT NULL CHECK (haber GLOB '*[0-9].[0-9][0-9]' AND haber NOT GLOB '*[^0-9.]*' AND haber NOT GLOB '*.*.*'),
  PRIMARY KEY (asiento_id, orden),
  FOREIGN KEY (empresa_id, cuenta_codigo) REFERENCES cuentas (empresa_id, codigo),
  -- Exactly one side carries the amount.
  CHECK ((debe = '0.00') <> (haber = '0.00'))
) STRICT;
CREATE INDEX lineas_cuenta ON lineas_asiento (empresa_id, cuenta_codigo);

-- A line belongs to an entry of the same company, within the entry's declared number of lines.
CREATE TRIGGER lineas_asiento_sellado BEFORE INSERT ON lineas_asiento
WHEN NOT EXISTS (
  SELECT 1 FROM asientos a
  WHERE a.id = NEW.asiento_id AND a.empresa_id = NEW.empresa_id AND NEW.orden < a.cantidad_lineas
)
BEGIN SELECT RAISE(ABORT, 'line outside its entry'); END;

-- Append-only enforcement.
CREATE TRIGGER empresas_sin_update BEFORE UPDATE ON empresas BEGIN SELECT RAISE(ABORT, 'empresas is append-only'); END;
CREATE TRIGGER empresas_sin_delete BEFORE DELETE ON empresas BEGIN SELECT RAISE(ABORT, 'empresas is append-only'); END;
CREATE TRIGGER ejercicios_sin_update BEFORE UPDATE ON ejercicios BEGIN SELECT RAISE(ABORT, 'ejercicios is append-only'); END;
CREATE TRIGGER ejercicios_sin_delete BEFORE DELETE ON ejercicios BEGIN SELECT RAISE(ABORT, 'ejercicios is append-only'); END;
CREATE TRIGGER ejercicio_cierres_sin_update BEFORE UPDATE ON ejercicio_cierres BEGIN SELECT RAISE(ABORT, 'ejercicio_cierres is append-only'); END;
CREATE TRIGGER ejercicio_cierres_sin_delete BEFORE DELETE ON ejercicio_cierres BEGIN SELECT RAISE(ABORT, 'ejercicio_cierres is append-only'); END;
CREATE TRIGGER cuentas_sin_update BEFORE UPDATE ON cuentas BEGIN SELECT RAISE(ABORT, 'cuentas is append-only'); END;
CREATE TRIGGER cuentas_sin_delete BEFORE DELETE ON cuentas BEGIN SELECT RAISE(ABORT, 'cuentas is append-only'); END;
CREATE TRIGGER asientos_sin_update BEFORE UPDATE ON asientos BEGIN SELECT RAISE(ABORT, 'asientos is append-only'); END;
CREATE TRIGGER asientos_sin_delete BEFORE DELETE ON asientos BEGIN SELECT RAISE(ABORT, 'asientos is append-only'); END;
CREATE TRIGGER lineas_asiento_sin_update BEFORE UPDATE ON lineas_asiento BEGIN SELECT RAISE(ABORT, 'lineas_asiento is append-only'); END;
CREATE TRIGGER lineas_asiento_sin_delete BEFORE DELETE ON lineas_asiento BEGIN SELECT RAISE(ABORT, 'lineas_asiento is append-only'); END;
