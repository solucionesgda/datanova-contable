-- 007_facturas: invoices requested from the home screen and sent to datanova-fiscal. Append-only.
-- The request is stored BEFORE it is sent, and its id is the Idempotency-Key: sending it again after a cut
-- never issues a second invoice. The state (PENDIENTE, AUTORIZADO…) is not copied here: fiscal owns it.

CREATE TABLE facturas_pedidas (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  fecha TEXT NOT NULL CHECK (fecha GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]-[0-3][0-9]'),
  total TEXT NOT NULL,
  -- Exact body sent to fiscal (DocumentoAFacturar).
  documento_json TEXT NOT NULL CHECK (json_valid(documento_json)),
  pedida_en TEXT NOT NULL
) STRICT;
CREATE INDEX facturas_pedidas_fecha ON facturas_pedidas (empresa_id, fecha);

-- Requests that will never become a comprobante: fiscal refused them, or the person discarded them.
CREATE TABLE facturas_descartadas (
  factura_id TEXT PRIMARY KEY REFERENCES facturas_pedidas (id),
  codigo TEXT NOT NULL,
  detalle TEXT NOT NULL,
  registrada_en TEXT NOT NULL
) STRICT;

CREATE TRIGGER facturas_pedidas_sin_update BEFORE UPDATE ON facturas_pedidas BEGIN SELECT RAISE(ABORT, 'facturas_pedidas is append-only'); END;
CREATE TRIGGER facturas_pedidas_sin_delete BEFORE DELETE ON facturas_pedidas BEGIN SELECT RAISE(ABORT, 'facturas_pedidas is append-only'); END;
CREATE TRIGGER facturas_descartadas_sin_update BEFORE UPDATE ON facturas_descartadas BEGIN SELECT RAISE(ABORT, 'facturas_descartadas is append-only'); END;
CREATE TRIGGER facturas_descartadas_sin_delete BEFORE DELETE ON facturas_descartadas BEGIN SELECT RAISE(ABORT, 'facturas_descartadas is append-only'); END;
