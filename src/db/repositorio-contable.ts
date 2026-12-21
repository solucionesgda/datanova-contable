import { randomUUID } from 'node:crypto';
import {
  type BorradorAsiento,
  type ErrorAsiento,
  type LineaAsiento,
  estaCuadrado,
  lineasContraasiento,
  validarAsiento,
} from '../contable/asiento.js';
import { esFecha } from '../contable/fecha.js';
import {
  type Cuenta,
  PlanDeCuentas,
  type TipoCuenta,
  validarPlan,
  PlanInvalidoError,
} from '../contable/plan-cuentas.js';
import type { AsientoRegistrado } from '../contable/reportes.js';
import type { Db } from './conexion.js';

export type CodigoErrorContable =
  | 'CUIT_INVALIDO'
  | 'EMPRESA_INEXISTENTE'
  | 'FECHAS_DE_EJERCICIO_INVALIDAS'
  | 'EJERCICIOS_SUPERPUESTOS'
  | 'EJERCICIO_INEXISTENTE'
  | 'EJERCICIO_YA_CERRADO'
  | 'SIN_EJERCICIO_PARA_LA_FECHA'
  | 'ASIENTO_INEXISTENTE'
  | 'ASIENTO_YA_ANULADO'
  | 'CONTRAASIENTO_NO_SE_ANULA'
  | 'ASIENTO_DESCUADRADO_EN_BASE'
  | 'PLAN_YA_CARGADO';

export class ErrorContable extends Error {
  override readonly name = 'ErrorContable';
  constructor(readonly codigo: CodigoErrorContable) {
    super(codigo);
  }
}

export interface Ejercicio {
  id: string;
  inicio: string;
  cierre: string;
  cerrado: boolean;
}

export type Origen = { tipo: 'MANUAL' } | { tipo: 'FISCAL'; referencia: string };

export type ResultadoRegistro =
  { ok: true; asiento: AsientoRegistrado; yaExistia: boolean } | { ok: false; errores: ErrorAsiento[] };

interface FilaAsiento {
  id: string;
  numero: number;
  fecha: string;
  concepto: string;
}

const ahora = (): string => new Date().toISOString();

/**
 * Persistence of the ledger. Every write is an INSERT (the schema rejects UPDATE and DELETE). Writes run
 * in one transaction each; the service is the only writer of its database.
 */
export class RepositorioContable {
  constructor(private readonly db: Db) {}

  crearEmpresa(datos: { cuit: string; razonSocial: string }): string {
    if (!/^\d{11}$/.test(datos.cuit)) throw new ErrorContable('CUIT_INVALIDO');
    const id = randomUUID();
    this.db
      .prepare('INSERT INTO empresas (id, cuit, razon_social, creada_en) VALUES (?, ?, ?, ?)')
      .run(id, datos.cuit, datos.razonSocial, ahora());
    return id;
  }

  empresas(): { id: string; cuit: string; razonSocial: string }[] {
    return this.db
      .prepare('SELECT id, cuit, razon_social AS razonSocial FROM empresas ORDER BY razon_social')
      .all() as { id: string; cuit: string; razonSocial: string }[];
  }

  existeEmpresa(empresaId: string): boolean {
    return this.db.prepare('SELECT 1 FROM empresas WHERE id = ?').get(empresaId) !== undefined;
  }

  ejercicios(empresaId: string): Ejercicio[] {
    return (
      this.db
        .prepare(
          `SELECT e.id, e.inicio, e.cierre, c.ejercicio_id IS NOT NULL AS cerrado
           FROM ejercicios e LEFT JOIN ejercicio_cierres c ON c.ejercicio_id = e.id
           WHERE e.empresa_id = ? ORDER BY e.inicio`,
        )
        .all(empresaId) as { id: string; inicio: string; cierre: string; cerrado: number }[]
    ).map((f) => ({ ...f, cerrado: f.cerrado === 1 }));
  }

  /** Closes a fiscal year of this company. */
  cerrarEjercicioDeEmpresa(empresaId: string, ejercicioId: string): void {
    if (!this.ejercicios(empresaId).some((e) => e.id === ejercicioId))
      throw new ErrorContable('EJERCICIO_INEXISTENTE');
    this.cerrarEjercicio(ejercicioId);
  }

  private exigirEmpresa(empresaId: string): void {
    if (this.db.prepare('SELECT 1 FROM empresas WHERE id = ?').get(empresaId) === undefined)
      throw new ErrorContable('EMPRESA_INEXISTENTE');
  }

  abrirEjercicio(empresaId: string, fechas: { inicio: string; cierre: string }): string {
    return this.db.transaction(() => {
      this.exigirEmpresa(empresaId);
      if (!esFecha(fechas.inicio) || !esFecha(fechas.cierre) || fechas.cierre <= fechas.inicio)
        throw new ErrorContable('FECHAS_DE_EJERCICIO_INVALIDAS');
      const superpuesto = this.db
        .prepare('SELECT 1 FROM ejercicios WHERE empresa_id = ? AND inicio <= ? AND cierre >= ?')
        .get(empresaId, fechas.cierre, fechas.inicio);
      if (superpuesto !== undefined) throw new ErrorContable('EJERCICIOS_SUPERPUESTOS');
      const id = randomUUID();
      this.db
        .prepare('INSERT INTO ejercicios (id, empresa_id, inicio, cierre, creado_en) VALUES (?, ?, ?, ?, ?)')
        .run(id, empresaId, fechas.inicio, fechas.cierre, ahora());
      return id;
    })();
  }

  /** After closing, no entry can be registered with a date in that fiscal year. */
  cerrarEjercicio(ejercicioId: string): void {
    this.db.transaction(() => {
      const e = this.db.prepare('SELECT 1 FROM ejercicios WHERE id = ?').get(ejercicioId);
      if (e === undefined) throw new ErrorContable('EJERCICIO_INEXISTENTE');
      if (
        this.db.prepare('SELECT 1 FROM ejercicio_cierres WHERE ejercicio_id = ?').get(ejercicioId) !==
        undefined
      )
        throw new ErrorContable('EJERCICIO_YA_CERRADO');
      this.db
        .prepare('INSERT INTO ejercicio_cierres (ejercicio_id, cerrado_en) VALUES (?, ?)')
        .run(ejercicioId, ahora());
    })();
  }

  ejercicioDeFecha(empresaId: string, fecha: string): Ejercicio | undefined {
    const fila = this.db
      .prepare(
        `SELECT e.id, e.inicio, e.cierre, c.ejercicio_id IS NOT NULL AS cerrado
         FROM ejercicios e LEFT JOIN ejercicio_cierres c ON c.ejercicio_id = e.id
         WHERE e.empresa_id = ? AND e.inicio <= ? AND e.cierre >= ?`,
      )
      .get(empresaId, fecha, fecha) as
      { id: string; inicio: string; cierre: string; cerrado: number } | undefined;
    return fila === undefined ? undefined : { ...fila, cerrado: fila.cerrado === 1 };
  }

  /** Adds accounts to the company's chart. The resulting chart (existing + new) must be valid. */
  agregarCuentas(empresaId: string, nuevas: readonly Cuenta[]): void {
    this.db.transaction(() => {
      this.exigirEmpresa(empresaId);
      const problemas = validarPlan([...this.cuentas(empresaId), ...nuevas]);
      if (problemas.length > 0) throw new PlanInvalidoError(problemas);
      const insertar = this.db.prepare(
        'INSERT INTO cuentas (empresa_id, codigo, nombre, tipo, imputable, creada_en) VALUES (?, ?, ?, ?, ?, ?)',
      );
      const en = ahora();
      for (const c of nuevas) insertar.run(empresaId, c.codigo, c.nombre, c.tipo, c.imputable ? 1 : 0, en);
    })();
  }

  private cuentas(empresaId: string): Cuenta[] {
    return (
      this.db
        .prepare('SELECT codigo, nombre, tipo, imputable FROM cuentas WHERE empresa_id = ?')
        .all(empresaId) as { codigo: string; nombre: string; tipo: TipoCuenta; imputable: number }[]
    ).map((f) => ({ ...f, imputable: f.imputable === 1 }));
  }

  planDeCuentas(empresaId: string): PlanDeCuentas {
    return new PlanDeCuentas(this.cuentas(empresaId));
  }

  /**
   * Registers an entry. For origin FISCAL the call is idempotent: the same comprobante reference returns
   * the entry already registered, without creating another.
   */
  registrarAsiento(empresaId: string, borrador: BorradorAsiento, origen: Origen): ResultadoRegistro {
    return this.db.transaction((): ResultadoRegistro => {
      this.exigirEmpresa(empresaId);
      if (origen.tipo === 'FISCAL') {
        const previo = this.db
          .prepare(
            `SELECT id FROM asientos WHERE empresa_id = ? AND origen = 'FISCAL' AND referencia_origen = ?`,
          )
          .get(empresaId, origen.referencia) as { id: string } | undefined;
        if (previo !== undefined) return { ok: true, asiento: this.asiento(previo.id), yaExistia: true };
      }
      const ejercicio = this.ejercicioDeFecha(empresaId, borrador.fecha);
      if (ejercicio === undefined) throw new ErrorContable('SIN_EJERCICIO_PARA_LA_FECHA');
      const v = validarAsiento(borrador, this.planDeCuentas(empresaId), ejercicio);
      if (!v.ok) return v;
      const id = this.insertar(empresaId, ejercicio.id, borrador, {
        origen: origen.tipo,
        referencia: origen.tipo === 'FISCAL' ? origen.referencia : null,
        anula: null,
      });
      return { ok: true, asiento: this.asiento(id), yaExistia: false };
    })();
  }

  /** Reverses an entry with a new one dated `fecha`: same lines, debe and haber swapped. */
  anularAsiento(empresaId: string, asientoId: string, fecha: string, concepto: string): ResultadoRegistro {
    return this.db.transaction((): ResultadoRegistro => {
      const original = this.db
        .prepare('SELECT origen FROM asientos WHERE id = ? AND empresa_id = ?')
        .get(asientoId, empresaId) as { origen: string } | undefined;
      if (original === undefined) throw new ErrorContable('ASIENTO_INEXISTENTE');
      if (original.origen === 'CONTRAASIENTO') throw new ErrorContable('CONTRAASIENTO_NO_SE_ANULA');
      if (this.db.prepare('SELECT 1 FROM asientos WHERE anula_asiento_id = ?').get(asientoId) !== undefined)
        throw new ErrorContable('ASIENTO_YA_ANULADO');
      const ejercicio = this.ejercicioDeFecha(empresaId, fecha);
      if (ejercicio === undefined) throw new ErrorContable('SIN_EJERCICIO_PARA_LA_FECHA');
      const borrador: BorradorAsiento = {
        fecha,
        concepto,
        lineas: lineasContraasiento(this.asiento(asientoId).lineas),
      };
      const v = validarAsiento(borrador, this.planDeCuentas(empresaId), ejercicio);
      if (!v.ok) return v;
      const id = this.insertar(empresaId, ejercicio.id, borrador, {
        origen: 'CONTRAASIENTO',
        referencia: null,
        anula: asientoId,
      });
      return { ok: true, asiento: this.asiento(id), yaExistia: false };
    })();
  }

  private insertar(
    empresaId: string,
    ejercicioId: string,
    borrador: BorradorAsiento,
    o: { origen: 'MANUAL' | 'FISCAL' | 'CONTRAASIENTO'; referencia: string | null; anula: string | null },
  ): string {
    const id = randomUUID();
    const { numero } = this.db
      .prepare('SELECT COALESCE(MAX(numero), 0) + 1 AS numero FROM asientos WHERE ejercicio_id = ?')
      .get(ejercicioId) as { numero: number };
    this.db
      .prepare(
        `INSERT INTO asientos (id, empresa_id, ejercicio_id, numero, fecha, concepto, origen, referencia_origen,
                               anula_asiento_id, cantidad_lineas, registrado_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        id,
        empresaId,
        ejercicioId,
        numero,
        borrador.fecha,
        borrador.concepto,
        o.origen,
        o.referencia,
        o.anula,
        borrador.lineas.length,
        ahora(),
      );
    const linea = this.db.prepare(
      'INSERT INTO lineas_asiento (asiento_id, orden, empresa_id, cuenta_codigo, debe, haber) VALUES (?, ?, ?, ?, ?, ?)',
    );
    borrador.lineas.forEach((l, orden) => linea.run(id, orden, empresaId, l.cuenta, l.debe, l.haber));
    // Second check on what was actually stored, inside the same transaction: a mismatch rolls it back.
    if (!estaCuadrado(this.lineas(id))) throw new ErrorContable('ASIENTO_DESCUADRADO_EN_BASE');
    return id;
  }

  private lineas(asientoId: string): LineaAsiento[] {
    return this.db
      .prepare(
        'SELECT cuenta_codigo AS cuenta, debe, haber FROM lineas_asiento WHERE asiento_id = ? ORDER BY orden',
      )
      .all(asientoId) as LineaAsiento[];
  }

  asiento(asientoId: string): AsientoRegistrado {
    const fila = this.db
      .prepare('SELECT id, numero, fecha, concepto FROM asientos WHERE id = ?')
      .get(asientoId) as FilaAsiento | undefined;
    if (fila === undefined) throw new ErrorContable('ASIENTO_INEXISTENTE');
    return { ...fila, lineas: this.lineas(asientoId) };
  }

  /** Entries of a company between two dates (inclusive), in chronological order. */
  asientos(empresaId: string, desde: string, hasta: string): AsientoRegistrado[] {
    const filas = this.db
      .prepare(
        'SELECT id, numero, fecha, concepto FROM asientos WHERE empresa_id = ? AND fecha BETWEEN ? AND ? ORDER BY fecha, numero',
      )
      .all(empresaId, desde, hasta) as FilaAsiento[];
    return filas.map((f) => ({ ...f, lineas: this.lineas(f.id) }));
  }
}
