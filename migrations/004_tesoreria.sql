-- 004_tesoreria: cash and bank accounts, treasury movements, bank statements and reconciliation.
-- Append-only. A reconciliation is undone by adding a row to conciliaciones_anuladas.

CREATE TABLE cuentas_tesoreria (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) > 0),
  tipo TEXT NOT NULL CHECK (tipo IN ('CAJA', 'BANCO')),
  cuenta_codigo TEXT NOT NULL,
  creada_en TEXT NOT NULL,
  UNIQUE (empresa_id, cuenta_codigo),
  FOREIGN KEY (empresa_id, cuenta_codigo) REFERENCES cuentas (empresa_id, codigo)
) STRICT;

CREATE TABLE movimientos_tesoreria (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  cuenta_tesoreria_id TEXT NOT NULL REFERENCES cuentas_tesoreria (id),
  tipo TEXT NOT NULL CHECK (tipo IN ('COBRO', 'PAGO', 'TRANSFERENCIA')),
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  registrado_en TEXT NOT NULL
) STRICT;

CREATE TABLE extracto_lineas (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  cuenta_tesoreria_id TEXT NOT NULL REFERENCES cuentas_tesoreria (id),
  fecha TEXT NOT NULL CHECK (fecha GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  descripcion TEXT NOT NULL CHECK (length(trim(descripcion)) > 0),
  sentido TEXT NOT NULL CHECK (sentido IN ('ENTRADA', 'SALIDA')),
  importe TEXT NOT NULL CHECK (importe GLOB '*[0-9].[0-9][0-9]' AND importe NOT GLOB '*[^0-9.]*' AND importe <> '0.00'),
  -- The bank's own id of the line, when the statement has one: the same line is never loaded twice.
  referencia_banco TEXT,
  cargada_en TEXT NOT NULL,
  UNIQUE (cuenta_tesoreria_id, referencia_banco)
) STRICT;
CREATE INDEX extracto_lineas_fecha ON extracto_lineas (cuenta_tesoreria_id, fecha);

CREATE TABLE conciliaciones (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  extracto_linea_id TEXT NOT NULL REFERENCES extracto_lineas (id),
  asiento_id TEXT NOT NULL,
  orden INTEGER NOT NULL,
  conciliada_en TEXT NOT NULL,
  FOREIGN KEY (asiento_id, orden) REFERENCES lineas_asiento (asiento_id, orden)
) STRICT;

CREATE TABLE conciliaciones_anuladas (
  conciliacion_id INTEGER PRIMARY KEY REFERENCES conciliaciones (id),
  anulada_en TEXT NOT NULL
) STRICT;

CREATE TRIGGER cuentas_tesoreria_sin_update BEFORE UPDATE ON cuentas_tesoreria BEGIN SELECT RAISE(ABORT, 'cuentas_tesoreria is append-only'); END;
CREATE TRIGGER cuentas_tesoreria_sin_delete BEFORE DELETE ON cuentas_tesoreria BEGIN SELECT RAISE(ABORT, 'cuentas_tesoreria is append-only'); END;
CREATE TRIGGER movimientos_tesoreria_sin_update BEFORE UPDATE ON movimientos_tesoreria BEGIN SELECT RAISE(ABORT, 'movimientos_tesoreria is append-only'); END;
CREATE TRIGGER movimientos_tesoreria_sin_delete BEFORE DELETE ON movimientos_tesoreria BEGIN SELECT RAISE(ABORT, 'movimientos_tesoreria is append-only'); END;
CREATE TRIGGER extracto_lineas_sin_update BEFORE UPDATE ON extracto_lineas BEGIN SELECT RAISE(ABORT, 'extracto_lineas is append-only'); END;
CREATE TRIGGER extracto_lineas_sin_delete BEFORE DELETE ON extracto_lineas BEGIN SELECT RAISE(ABORT, 'extracto_lineas is append-only'); END;
CREATE TRIGGER conciliaciones_sin_update BEFORE UPDATE ON conciliaciones BEGIN SELECT RAISE(ABORT, 'conciliaciones is append-only'); END;
CREATE TRIGGER conciliaciones_sin_delete BEFORE DELETE ON conciliaciones BEGIN SELECT RAISE(ABORT, 'conciliaciones is append-only'); END;
CREATE TRIGGER conciliaciones_anuladas_sin_update BEFORE UPDATE ON conciliaciones_anuladas BEGIN SELECT RAISE(ABORT, 'conciliaciones_anuladas is append-only'); END;
CREATE TRIGGER conciliaciones_anuladas_sin_delete BEFORE DELETE ON conciliaciones_anuladas BEGIN SELECT RAISE(ABORT, 'conciliaciones_anuladas is append-only'); END;
