-- 003_compras: purchase comprobantes loaded by hand, and their imputation rules. Append-only.

CREATE TABLE reglas_compras (
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  version INTEGER NOT NULL CHECK (version > 0),
  reglas_json TEXT NOT NULL CHECK (json_valid(reglas_json)),
  creada_en TEXT NOT NULL,
  PRIMARY KEY (empresa_id, version)
) STRICT;

-- The entry of a purchase is registered with origin MANUAL (the asientos CHECK cannot be widened without
-- rebuilding the table); this row ties it to its comprobante.
CREATE TABLE comprobantes_recibidos (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  proveedor_cuit TEXT NOT NULL CHECK (length(proveedor_cuit) = 11 AND proveedor_cuit NOT GLOB '*[^0-9]*'),
  clase TEXT NOT NULL CHECK (clase IN ('FACTURA', 'NOTA_CREDITO')),
  letra TEXT NOT NULL CHECK (letra IN ('A', 'B', 'C')),
  punto_venta INTEGER NOT NULL CHECK (punto_venta > 0),
  numero INTEGER NOT NULL CHECK (numero > 0),
  fecha TEXT NOT NULL,
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  datos_json TEXT NOT NULL CHECK (json_valid(datos_json)),
  registrado_en TEXT NOT NULL
) STRICT;
CREATE INDEX comprobantes_recibidos_numero
  ON comprobantes_recibidos (empresa_id, proveedor_cuit, clase, letra, punto_venta, numero);
CREATE INDEX comprobantes_recibidos_fecha ON comprobantes_recibidos (empresa_id, fecha);

-- A purchase loaded by mistake is reversed (contraasiento) and listed here; it leaves the IVA compras
-- subdiario and the same number can be loaded again.
CREATE TABLE compras_anuladas (
  comprobante_recibido_id TEXT PRIMARY KEY REFERENCES comprobantes_recibidos (id),
  contraasiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  anulada_en TEXT NOT NULL
) STRICT;

CREATE TRIGGER reglas_compras_sin_update BEFORE UPDATE ON reglas_compras BEGIN SELECT RAISE(ABORT, 'reglas_compras is append-only'); END;
CREATE TRIGGER reglas_compras_sin_delete BEFORE DELETE ON reglas_compras BEGIN SELECT RAISE(ABORT, 'reglas_compras is append-only'); END;
CREATE TRIGGER comprobantes_recibidos_sin_update BEFORE UPDATE ON comprobantes_recibidos BEGIN SELECT RAISE(ABORT, 'comprobantes_recibidos is append-only'); END;
CREATE TRIGGER comprobantes_recibidos_sin_delete BEFORE DELETE ON comprobantes_recibidos BEGIN SELECT RAISE(ABORT, 'comprobantes_recibidos is append-only'); END;
CREATE TRIGGER compras_anuladas_sin_update BEFORE UPDATE ON compras_anuladas BEGIN SELECT RAISE(ABORT, 'compras_anuladas is append-only'); END;
CREATE TRIGGER compras_anuladas_sin_delete BEFORE DELETE ON compras_anuladas BEGIN SELECT RAISE(ABORT, 'compras_anuladas is append-only'); END;
