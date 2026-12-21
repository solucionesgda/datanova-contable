import { randomUUID } from 'node:crypto';
import type { ErrorAsiento } from '../contable/asiento.js';
import {
  type ComprobanteRecibido,
  type ErrorCompra,
  type ReglasCompras,
  asientoDeCompra,
  validarComprobanteRecibido,
  validarReglasCompras,
} from '../contable/compras.js';
import type { AsientoRegistrado } from '../contable/reportes.js';
import type { Db } from './conexion.js';
import { type CodigoErrorContable, ErrorContable, type RepositorioContable } from './repositorio-contable.js';

const ahora = (): string => new Date().toISOString();

export type ResultadoCompra =
  { ok: true; id: string; asiento: AsientoRegistrado } | { ok: false; motivo: MotivoRechazoCompra };

export type MotivoRechazoCompra =
  | { tipo: 'COMPROBANTE_INVALIDO'; errores: ErrorCompra[] }
  | { tipo: 'SIN_REGLAS' }
  | { tipo: 'REGLAS_INVALIDAS'; cuentas: { regla: string; cuenta: string }[] }
  | { tipo: 'ALICUOTA_SIN_CUENTA'; alicuota: string }
  | { tipo: 'DUPLICADO'; existente: string }
  | { tipo: 'ASIENTO_INVALIDO'; errores: ErrorAsiento[] }
  | { tipo: 'CONTABLE'; codigo: CodigoErrorContable };

export interface CompraRegistrada {
  id: string;
  comprobante: ComprobanteRecibido;
}

/** Purchases: rules, loading (with its entry) and reversal. Every write is an INSERT. */
export class RepositorioCompras {
  constructor(
    private readonly db: Db,
    private readonly contable: RepositorioContable,
  ) {}

  guardarReglas(empresaId: string, reglas: ReglasCompras): number {
    return this.db.transaction(() => {
      const { version } = this.db
        .prepare('SELECT COALESCE(MAX(version), 0) + 1 AS version FROM reglas_compras WHERE empresa_id = ?')
        .get(empresaId) as { version: number };
      this.db
        .prepare(
          'INSERT INTO reglas_compras (empresa_id, version, reglas_json, creada_en) VALUES (?, ?, ?, ?)',
        )
        .run(empresaId, version, JSON.stringify(reglas), ahora());
      return version;
    })();
  }

  reglasVigentes(empresaId: string): ReglasCompras | undefined {
    const fila = this.db
      .prepare('SELECT reglas_json FROM reglas_compras WHERE empresa_id = ? ORDER BY version DESC LIMIT 1')
      .get(empresaId) as { reglas_json: string } | undefined;
    return fila === undefined ? undefined : (JSON.parse(fila.reglas_json) as ReglasCompras);
  }

  /**
   * Loads a purchase comprobante and books its entry, in one transaction. The same comprobante (supplier,
   * class, letter, point of sale and number) cannot be loaded twice unless the earlier one was reversed.
   */
  registrar(empresaId: string, c: ComprobanteRecibido): ResultadoCompra {
    try {
      return this.registrarEnTransaccion(empresaId, c);
    } catch (e) {
      // E.g. no fiscal year for the date: a business answer, not a crash. The transaction was rolled back.
      if (e instanceof ErrorContable) return { ok: false, motivo: { tipo: 'CONTABLE', codigo: e.codigo } };
      throw e;
    }
  }

  private registrarEnTransaccion(empresaId: string, c: ComprobanteRecibido): ResultadoCompra {
    return this.db.transaction((): ResultadoCompra => {
      const errores = validarComprobanteRecibido(c);
      if (errores.length > 0) return { ok: false, motivo: { tipo: 'COMPROBANTE_INVALIDO', errores } };
      const reglas = this.reglasVigentes(empresaId);
      if (reglas === undefined) return { ok: false, motivo: { tipo: 'SIN_REGLAS' } };
      const malas = validarReglasCompras(reglas, this.contable.planDeCuentas(empresaId));
      if (malas.length > 0) return { ok: false, motivo: { tipo: 'REGLAS_INVALIDAS', cuentas: malas } };

      const previo = this.db
        .prepare(
          `SELECT r.id FROM comprobantes_recibidos r
           WHERE r.empresa_id = ? AND r.proveedor_cuit = ? AND r.clase = ? AND r.letra = ? AND r.punto_venta = ?
             AND r.numero = ? AND NOT EXISTS (SELECT 1 FROM compras_anuladas a WHERE a.comprobante_recibido_id = r.id)`,
        )
        .get(empresaId, c.proveedor.cuit, c.clase, c.letra, c.puntoVenta, c.numero) as
        { id: string } | undefined;
      if (previo !== undefined) return { ok: false, motivo: { tipo: 'DUPLICADO', existente: previo.id } };

      const a = asientoDeCompra(c, reglas);
      if (!a.ok) return { ok: false, motivo: { tipo: 'ALICUOTA_SIN_CUENTA', alicuota: a.alicuotaSinCuenta } };
      const r = this.contable.registrarAsiento(empresaId, a.asiento, { tipo: 'MANUAL' });
      if (!r.ok) return { ok: false, motivo: { tipo: 'ASIENTO_INVALIDO', errores: r.errores } };

      const id = randomUUID();
      this.db
        .prepare(
          `INSERT INTO comprobantes_recibidos (id, empresa_id, proveedor_cuit, clase, letra, punto_venta, numero, fecha,
                                               asiento_id, datos_json, registrado_en)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          id,
          empresaId,
          c.proveedor.cuit,
          c.clase,
          c.letra,
          c.puntoVenta,
          c.numero,
          c.fecha,
          r.asiento.id,
          JSON.stringify(c),
          ahora(),
        );
      return { ok: true, id, asiento: r.asiento };
    })();
  }

  /** Reverses a purchase loaded by mistake: contraasiento dated `fecha`, and it leaves the subdiario. */
  anular(empresaId: string, compraId: string, fecha: string): ResultadoCompra {
    return this.db.transaction((): ResultadoCompra => {
      const fila = this.db
        .prepare('SELECT asiento_id, datos_json FROM comprobantes_recibidos WHERE id = ? AND empresa_id = ?')
        .get(compraId, empresaId) as { asiento_id: string; datos_json: string } | undefined;
      if (fila === undefined) throw new ErrorContable('ASIENTO_INEXISTENTE');
      const r = this.contable.anularAsiento(empresaId, fila.asiento_id, fecha, `Anula compra ${compraId}`);
      if (!r.ok) return { ok: false, motivo: { tipo: 'ASIENTO_INVALIDO', errores: r.errores } };
      this.db
        .prepare(
          'INSERT INTO compras_anuladas (comprobante_recibido_id, contraasiento_id, anulada_en) VALUES (?, ?, ?)',
        )
        .run(compraId, r.asiento.id, ahora());
      return { ok: true, id: compraId, asiento: r.asiento };
    })();
  }

  /** Purchases in force (not reversed) between two dates, for the IVA compras subdiario. */
  vigentes(empresaId: string, desde: string, hasta: string): CompraRegistrada[] {
    return (
      this.db
        .prepare(
          `SELECT r.id, r.datos_json FROM comprobantes_recibidos r
           WHERE r.empresa_id = ? AND r.fecha BETWEEN ? AND ?
             AND NOT EXISTS (SELECT 1 FROM compras_anuladas a WHERE a.comprobante_recibido_id = r.id)
           ORDER BY r.fecha, r.rowid`,
        )
        .all(empresaId, desde, hasta) as { id: string; datos_json: string }[]
    ).map((f) => ({ id: f.id, comprobante: JSON.parse(f.datos_json) as ComprobanteRecibido }));
  }
}
