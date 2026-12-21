-- 002_integracion_fiscal: entries generated from comprobantes authorized in datanova-fiscal.
-- Append-only like the rest of the ledger.

-- Imputation rules per company (ReglasImputacion as JSON). Changing them adds a new version; the latest applies.
CREATE TABLE reglas_imputacion (
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  version INTEGER NOT NULL CHECK (version > 0),
  reglas_json TEXT NOT NULL CHECK (json_valid(reglas_json)),
  creada_en TEXT NOT NULL,
  PRIMARY KEY (empresa_id, version)
) STRICT;

-- Each comprobante received from fiscal, as received, with the entry it produced.
CREATE TABLE comprobantes_fiscales (
  comprobante_id TEXT PRIMARY KEY CHECK (length(comprobante_id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  fecha TEXT NOT NULL,
  datos_json TEXT NOT NULL CHECK (json_valid(datos_json)),
  recibido_en TEXT NOT NULL
) STRICT;
CREATE INDEX comprobantes_fiscales_fecha ON comprobantes_fiscales (empresa_id, fecha);

-- Read position in fiscal's GET /v1/autorizados feed. Each advance is a new row; the latest is current.
CREATE TABLE cursores_fiscal (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  cursor INTEGER NOT NULL CHECK (cursor >= 0),
  registrado_en TEXT NOT NULL
) STRICT;

CREATE TRIGGER reglas_imputacion_sin_update BEFORE UPDATE ON reglas_imputacion BEGIN SELECT RAISE(ABORT, 'reglas_imputacion is append-only'); END;
CREATE TRIGGER reglas_imputacion_sin_delete BEFORE DELETE ON reglas_imputacion BEGIN SELECT RAISE(ABORT, 'reglas_imputacion is append-only'); END;
CREATE TRIGGER comprobantes_fiscales_sin_update BEFORE UPDATE ON comprobantes_fiscales BEGIN SELECT RAISE(ABORT, 'comprobantes_fiscales is append-only'); END;
CREATE TRIGGER comprobantes_fiscales_sin_delete BEFORE DELETE ON comprobantes_fiscales BEGIN SELECT RAISE(ABORT, 'comprobantes_fiscales is append-only'); END;
CREATE TRIGGER cursores_fiscal_sin_update BEFORE UPDATE ON cursores_fiscal BEGIN SELECT RAISE(ABORT, 'cursores_fiscal is append-only'); END;
CREATE TRIGGER cursores_fiscal_sin_delete BEFORE DELETE ON cursores_fiscal BEGIN SELECT RAISE(ABORT, 'cursores_fiscal is append-only'); END;
