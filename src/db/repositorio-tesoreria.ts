import { randomUUID } from 'node:crypto';
import type { ErrorAsiento } from '../contable/asiento.js';
import { esFecha } from '../contable/fecha.js';
import {
  type EstadoConciliacion,
  type LineaExtracto,
  type LineaLibro,
  type MovimientoTesoreria,
  type Sugerencia,
  asientoDeMovimiento,
  claveLineaLibro,
  esLineaExtractoValida,
  estadoConciliacion,
  sugerirConciliacion,
} from '../contable/tesoreria.js';
import type { AsientoRegistrado } from '../contable/reportes.js';
import type { Db } from './conexion.js';
import { type CodigoErrorContable, ErrorContable, type RepositorioContable } from './repositorio-contable.js';

const ahora = (): string => new Date().toISOString();

export interface CuentaTesoreria {
  id: string;
  nombre: string;
  tipo: 'CAJA' | 'BANCO';
  cuentaCodigo: string;
}

export type RechazoTesoreria =
  | { tipo: 'CUENTA_TESORERIA_INEXISTENTE' }
  | { tipo: 'DESTINO_NO_ES_TESORERIA' }
  | { tipo: 'ASIENTO_INVALIDO'; errores: ErrorAsiento[] }
  | { tipo: 'CONTABLE'; codigo: CodigoErrorContable }
  | { tipo: 'LINEA_EXTRACTO_INVALIDA'; indice: number }
  | { tipo: 'YA_CONCILIADA' }
  | { tipo: 'NO_CORRESPONDEN' }
  | { tipo: 'CONCILIACION_INEXISTENTE' };

export type Resultado<T> = { ok: true; valor: T } | { ok: false; rechazo: RechazoTesoreria };

const rechazo = <T>(r: RechazoTesoreria): Resultado<T> => ({ ok: false, rechazo: r });

/** Treasury persistence: accounts, movements (each with its entry), statements and reconciliation. */
export class RepositorioTesoreria {
  constructor(
    private readonly db: Db,
    private readonly contable: RepositorioContable,
  ) {}

  /** Marks a leaf account of the chart as a cash or bank account. */
  crearCuenta(empresaId: string, datos: Omit<CuentaTesoreria, 'id'>): Resultado<string> {
    const cuenta = this.contable.planDeCuentas(empresaId).buscar(datos.cuentaCodigo);
    if (cuenta?.imputable !== true || cuenta.tipo !== 'ACTIVO')
      return rechazo({ tipo: 'CUENTA_TESORERIA_INEXISTENTE' });
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO cuentas_tesoreria (id, empresa_id, nombre, tipo, cuenta_codigo, creada_en) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, empresaId, datos.nombre, datos.tipo, datos.cuentaCodigo, ahora());
    return { ok: true, valor: id };
  }

  cuentas(empresaId: string): CuentaTesoreria[] {
    return this.db
      .prepare(
        'SELECT id, nombre, tipo, cuenta_codigo AS cuentaCodigo FROM cuentas_tesoreria WHERE empresa_id = ? ORDER BY nombre',
      )
      .all(empresaId) as CuentaTesoreria[];
  }

  private cuenta(empresaId: string, id: string): CuentaTesoreria | undefined {
    return this.db
      .prepare(
        'SELECT id, nombre, tipo, cuenta_codigo AS cuentaCodigo FROM cuentas_tesoreria WHERE id = ? AND empresa_id = ?',
      )
      .get(id, empresaId) as CuentaTesoreria | undefined;
  }

  /**
   * Registers a collection, payment or transfer with its entry. For a transfer `contrapartida` is the id of the
   * destination cash or bank account.
   */
  registrarMovimiento(
    empresaId: string,
    m: Omit<MovimientoTesoreria, 'cuentaTesoreria'> & { cuentaTesoreriaId: string },
  ): Resultado<AsientoRegistrado> {
    try {
      return this.db.transaction((): Resultado<AsientoRegistrado> => {
        const origen = this.cuenta(empresaId, m.cuentaTesoreriaId);
        if (origen === undefined) return rechazo({ tipo: 'CUENTA_TESORERIA_INEXISTENTE' });
        let contrapartida = m.contrapartida;
        if (m.tipo === 'TRANSFERENCIA') {
          const destino = this.cuenta(empresaId, m.contrapartida);
          if (destino === undefined || destino.id === origen.id)
            return rechazo({ tipo: 'DESTINO_NO_ES_TESORERIA' });
          contrapartida = destino.cuentaCodigo;
        }
        const borrador = asientoDeMovimiento({ ...m, cuentaTesoreria: origen.cuentaCodigo, contrapartida });
        const r = this.contable.registrarAsiento(empresaId, borrador, { tipo: 'MANUAL' });
        if (!r.ok) return rechazo({ tipo: 'ASIENTO_INVALIDO', errores: r.errores });
        this.db
          .prepare(
            'INSERT INTO movimientos_tesoreria (id, empresa_id, cuenta_tesoreria_id, tipo, asiento_id, registrado_en) VALUES (?, ?, ?, ?, ?, ?)',
          )
          .run(randomUUID(), empresaId, origen.id, m.tipo, r.asiento.id, ahora());
        return { ok: true, valor: r.asiento };
      })();
    } catch (e) {
      if (e instanceof ErrorContable) return rechazo({ tipo: 'CONTABLE', codigo: e.codigo });
      throw e;
    }
  }

  /**
   * Loads statement lines. All or nothing: one invalid line rejects the whole load. A line with a bank
   * reference already loaded is skipped (the same statement can be loaded again).
   */
  cargarExtracto(
    empresaId: string,
    cuentaTesoreriaId: string,
    lineas: readonly (Omit<LineaExtracto, 'id'> & { referenciaBanco?: string })[],
  ): Resultado<{ cargadas: number; repetidas: number }> {
    return this.db.transaction((): Resultado<{ cargadas: number; repetidas: number }> => {
      if (this.cuenta(empresaId, cuentaTesoreriaId) === undefined)
        return rechazo({ tipo: 'CUENTA_TESORERIA_INEXISTENTE' });
      const invalida = lineas.findIndex((l) => !esFecha(l.fecha) || !esLineaExtractoValida(l));
      if (invalida !== -1) return rechazo({ tipo: 'LINEA_EXTRACTO_INVALIDA', indice: invalida });
      const insertar = this.db.prepare(
        `INSERT INTO extracto_lineas (id, cuenta_tesoreria_id, fecha, descripcion, sentido, importe, referencia_banco, cargada_en)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?) ON CONFLICT (cuenta_tesoreria_id, referencia_banco) DO NOTHING`,
      );
      let cargadas = 0;
      for (const l of lineas) {
        const r = insertar.run(
          randomUUID(),
          cuentaTesoreriaId,
          l.fecha,
          l.descripcion,
          l.sentido,
          l.importe,
          l.referenciaBanco ?? null,
          ahora(),
        );
        cargadas += r.changes;
      }
      return { ok: true, valor: { cargadas, repetidas: lineas.length - cargadas } };
    })();
  }

  private extracto(cuentaTesoreriaId: string, hasta: string): LineaExtracto[] {
    return this.db
      .prepare(
        'SELECT id, fecha, descripcion, sentido, importe FROM extracto_lineas WHERE cuenta_tesoreria_id = ? AND fecha <= ? ORDER BY fecha, rowid',
      )
      .all(cuentaTesoreriaId, hasta) as LineaExtracto[];
  }

  private libro(empresaId: string, cuentaCodigo: string, hasta: string): LineaLibro[] {
    return (
      this.db
        .prepare(
          `SELECT l.asiento_id AS asientoId, l.orden, a.fecha, a.concepto, l.debe, l.haber
           FROM lineas_asiento l JOIN asientos a ON a.id = l.asiento_id
           WHERE l.empresa_id = ? AND l.cuenta_codigo = ? AND a.fecha <= ?
           ORDER BY a.fecha, a.numero, l.orden`,
        )
        .all(empresaId, cuentaCodigo, hasta) as {
        asientoId: string;
        orden: number;
        fecha: string;
        concepto: string;
        debe: string;
        haber: string;
      }[]
    ).map((f) => ({
      asientoId: f.asientoId,
      orden: f.orden,
      fecha: f.fecha,
      concepto: f.concepto,
      sentido: f.debe !== '0.00' ? 'ENTRADA' : 'SALIDA',
      importe: f.debe !== '0.00' ? f.debe : f.haber,
    }));
  }

  private conciliadas(cuentaTesoreriaId: string): { id: number; extracto: string; libro: string }[] {
    return (
      this.db
        .prepare(
          `SELECT c.id, c.extracto_linea_id AS extracto, c.asiento_id AS asientoId, c.orden
           FROM conciliaciones c JOIN extracto_lineas e ON e.id = c.extracto_linea_id
           WHERE e.cuenta_tesoreria_id = ?
             AND NOT EXISTS (SELECT 1 FROM conciliaciones_anuladas x WHERE x.conciliacion_id = c.id)`,
        )
        .all(cuentaTesoreriaId) as { id: number; extracto: string; asientoId: string; orden: number }[]
    ).map((f) => ({ id: f.id, extracto: f.extracto, libro: claveLineaLibro(f) }));
  }

  /** Matches one statement line with one ledger line of the same account, direction and amount. */
  conciliar(
    empresaId: string,
    extractoLineaId: string,
    libro: { asientoId: string; orden: number },
  ): Resultado<number> {
    return this.db.transaction((): Resultado<number> => {
      const e = this.db
        .prepare(
          `SELECT e.cuenta_tesoreria_id AS cuentaId, e.sentido, e.importe FROM extracto_lineas e
           JOIN cuentas_tesoreria t ON t.id = e.cuenta_tesoreria_id WHERE e.id = ? AND t.empresa_id = ?`,
        )
        .get(extractoLineaId, empresaId) as
        { cuentaId: string; sentido: string; importe: string } | undefined;
      if (e === undefined) return rechazo({ tipo: 'NO_CORRESPONDEN' });
      const cuenta = this.cuenta(empresaId, e.cuentaId);
      if (cuenta === undefined) return rechazo({ tipo: 'CUENTA_TESORERIA_INEXISTENTE' });
      const l = this.libro(empresaId, cuenta.cuentaCodigo, '9999-12-31').find(
        (x) => x.asientoId === libro.asientoId && x.orden === libro.orden,
      );
      if (l?.sentido !== e.sentido || l.importe !== e.importe) return rechazo({ tipo: 'NO_CORRESPONDEN' });
      const activas = this.conciliadas(e.cuentaId);
      if (activas.some((c) => c.extracto === extractoLineaId || c.libro === claveLineaLibro(libro)))
        return rechazo({ tipo: 'YA_CONCILIADA' });
      const r = this.db
        .prepare(
          'INSERT INTO conciliaciones (extracto_linea_id, asiento_id, orden, conciliada_en) VALUES (?, ?, ?, ?)',
        )
        .run(extractoLineaId, libro.asientoId, libro.orden, ahora());
      return { ok: true, valor: Number(r.lastInsertRowid) };
    })();
  }

  desconciliar(conciliacionId: number): Resultado<null> {
    return this.db.transaction((): Resultado<null> => {
      if (this.db.prepare('SELECT 1 FROM conciliaciones WHERE id = ?').get(conciliacionId) === undefined)
        return rechazo({ tipo: 'CONCILIACION_INEXISTENTE' });
      const r = this.db
        .prepare(
          'INSERT INTO conciliaciones_anuladas (conciliacion_id, anulada_en) VALUES (?, ?) ON CONFLICT DO NOTHING',
        )
        .run(conciliacionId, ahora());
      return r.changes === 0 ? rechazo({ tipo: 'CONCILIACION_INEXISTENTE' }) : { ok: true, valor: null };
    })();
  }

  /** Reconciliation status up to a date, with suggested matches for what is still pending. */
  conciliacion(
    empresaId: string,
    cuentaTesoreriaId: string,
    hasta: string,
    toleranciaDias = 5,
  ): Resultado<EstadoConciliacion & { sugerencias: Sugerencia[] }> {
    const cuenta = this.cuenta(empresaId, cuentaTesoreriaId);
    if (cuenta === undefined) return rechazo({ tipo: 'CUENTA_TESORERIA_INEXISTENTE' });
    const activas = this.conciliadas(cuentaTesoreriaId);
    const estado = estadoConciliacion(
      this.libro(empresaId, cuenta.cuentaCodigo, hasta),
      this.extracto(cuentaTesoreriaId, hasta),
      {
        libro: new Set(activas.map((c) => c.libro)),
        extracto: new Set(activas.map((c) => c.extracto)),
      },
    );
    return {
      ok: true,
      valor: {
        ...estado,
        sugerencias: sugerirConciliacion(estado.extractoPendiente, estado.libroPendiente, toleranciaDias),
      },
    };
  }
}
