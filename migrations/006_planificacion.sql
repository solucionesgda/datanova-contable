-- 006_planificacion: budgets, fixed expenses and installments, savings goals, and imported statement lines.
-- Append-only, like everything else: a change is a new row (new budget version, a baja, a reversal).

-- Monthly budget per expense category. The latest version wins; tope '0.00' means "no budget".
CREATE TABLE presupuestos (
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  categoria TEXT NOT NULL,
  version INTEGER NOT NULL CHECK (version > 0),
  tope TEXT NOT NULL,
  creado_en TEXT NOT NULL,
  PRIMARY KEY (empresa_id, categoria, version)
) STRICT;

CREATE TABLE gastos_fijos (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 100),
  categoria TEXT NOT NULL,
  medio TEXT NOT NULL,
  importe TEXT NOT NULL,
  dia INTEGER NOT NULL CHECK (dia BETWEEN 1 AND 28),
  desde TEXT NOT NULL CHECK (desde GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  cuotas INTEGER CHECK (cuotas IS NULL OR cuotas BETWEEN 1 AND 120),
  creado_en TEXT NOT NULL
) STRICT;

CREATE TABLE gastos_fijos_bajas (
  gasto_fijo_id TEXT PRIMARY KEY REFERENCES gastos_fijos (id),
  desde TEXT NOT NULL CHECK (desde GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  creada_en TEXT NOT NULL
) STRICT;

-- A month of a fixed expense is paid by an ordinary expense (gastos); this row ties them.
CREATE TABLE gastos_fijos_pagos (
  gasto_id TEXT PRIMARY KEY REFERENCES gastos (id),
  gasto_fijo_id TEXT NOT NULL REFERENCES gastos_fijos (id),
  mes TEXT NOT NULL CHECK (mes GLOB '[0-9][0-9][0-9][0-9]-[0-1][0-9]'),
  creado_en TEXT NOT NULL
) STRICT;
CREATE INDEX gastos_fijos_pagos_mes ON gastos_fijos_pagos (gasto_fijo_id, mes);

CREATE TABLE metas_ahorro (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  nombre TEXT NOT NULL CHECK (length(trim(nombre)) BETWEEN 1 AND 100),
  objetivo TEXT NOT NULL,
  fecha_limite TEXT,
  creada_en TEXT NOT NULL
) STRICT;

-- Money set aside for a goal (or taken back): an entry between the savings account and the cash/bank used.
CREATE TABLE movimientos_meta (
  id TEXT PRIMARY KEY CHECK (length(id) = 36),
  meta_id TEXT NOT NULL REFERENCES metas_ahorro (id),
  tipo TEXT NOT NULL CHECK (tipo IN ('APORTE', 'RETIRO')),
  importe TEXT NOT NULL,
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  creado_en TEXT NOT NULL
) STRICT;

-- Lines imported from a bank, card or wallet statement. The fingerprint keeps the same line from being
-- imported twice when the same statement is pasted again.
CREATE TABLE lineas_importadas (
  empresa_id TEXT NOT NULL REFERENCES empresas (id),
  huella TEXT NOT NULL CHECK (length(huella) = 64),
  medio TEXT NOT NULL,
  fecha TEXT NOT NULL,
  descripcion TEXT NOT NULL,
  importe TEXT NOT NULL,
  sentido TEXT NOT NULL CHECK (sentido IN ('ENTRADA', 'SALIDA')),
  categoria TEXT NOT NULL,
  asiento_id TEXT NOT NULL UNIQUE REFERENCES asientos (id),
  importada_en TEXT NOT NULL,
  PRIMARY KEY (empresa_id, huella)
) STRICT;
CREATE INDEX lineas_importadas_descripcion ON lineas_importadas (empresa_id, descripcion);

CREATE TRIGGER presupuestos_sin_update BEFORE UPDATE ON presupuestos BEGIN SELECT RAISE(ABORT, 'presupuestos is append-only'); END;
CREATE TRIGGER presupuestos_sin_delete BEFORE DELETE ON presupuestos BEGIN SELECT RAISE(ABORT, 'presupuestos is append-only'); END;
CREATE TRIGGER gastos_fijos_sin_update BEFORE UPDATE ON gastos_fijos BEGIN SELECT RAISE(ABORT, 'gastos_fijos is append-only'); END;
CREATE TRIGGER gastos_fijos_sin_delete BEFORE DELETE ON gastos_fijos BEGIN SELECT RAISE(ABORT, 'gastos_fijos is append-only'); END;
CREATE TRIGGER gastos_fijos_bajas_sin_update BEFORE UPDATE ON gastos_fijos_bajas BEGIN SELECT RAISE(ABORT, 'gastos_fijos_bajas is append-only'); END;
CREATE TRIGGER gastos_fijos_bajas_sin_delete BEFORE DELETE ON gastos_fijos_bajas BEGIN SELECT RAISE(ABORT, 'gastos_fijos_bajas is append-only'); END;
CREATE TRIGGER gastos_fijos_pagos_sin_update BEFORE UPDATE ON gastos_fijos_pagos BEGIN SELECT RAISE(ABORT, 'gastos_fijos_pagos is append-only'); END;
CREATE TRIGGER gastos_fijos_pagos_sin_delete BEFORE DELETE ON gastos_fijos_pagos BEGIN SELECT RAISE(ABORT, 'gastos_fijos_pagos is append-only'); END;
CREATE TRIGGER metas_ahorro_sin_update BEFORE UPDATE ON metas_ahorro BEGIN SELECT RAISE(ABORT, 'metas_ahorro is append-only'); END;
CREATE TRIGGER metas_ahorro_sin_delete BEFORE DELETE ON metas_ahorro BEGIN SELECT RAISE(ABORT, 'metas_ahorro is append-only'); END;
CREATE TRIGGER movimientos_meta_sin_update BEFORE UPDATE ON movimientos_meta BEGIN SELECT RAISE(ABORT, 'movimientos_meta is append-only'); END;
CREATE TRIGGER movimientos_meta_sin_delete BEFORE DELETE ON movimientos_meta BEGIN SELECT RAISE(ABORT, 'movimientos_meta is append-only'); END;
CREATE TRIGGER lineas_importadas_sin_update BEFORE UPDATE ON lineas_importadas BEGIN SELECT RAISE(ABORT, 'lineas_importadas is append-only'); END;
CREATE TRIGGER lineas_importadas_sin_delete BEFORE DELETE ON lineas_importadas BEGIN SELECT RAISE(ABORT, 'lineas_importadas is append-only'); END;
