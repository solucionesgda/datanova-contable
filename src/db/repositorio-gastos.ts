import { createHash, randomUUID } from 'node:crypto';
import { type ErrorGasto, type Gasto, asientoDeGasto, validarGasto } from '../contable/gastos.js';
import type { Db } from './conexion.js';
import { type CodigoErrorContable, ErrorContable, type RepositorioContable } from './repositorio-contable.js';

const ahora = (): string => new Date().toISOString();

export const TAMANO_MAXIMO_ADJUNTO = 8 * 1024 * 1024;

export interface Adjunto {
  nombre: string;
  datos: Buffer;
}

export type TipoAdjunto = 'image/jpeg' | 'image/png' | 'image/webp' | 'application/pdf';

/** File type by its first bytes; whatever the browser says is ignored. */
export function tipoPorContenido(b: Buffer): TipoAdjunto | null {
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return 'image/jpeg';
  if (b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])))
    return 'image/png';
  if (b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP')
    return 'image/webp';
  if (b.subarray(0, 5).toString('latin1') === '%PDF-') return 'application/pdf';
  return null;
}

export type RechazoGasto =
  | { tipo: 'GASTO_INVALIDO'; errores: ErrorGasto[] }
  | { tipo: 'ADJUNTO_INVALIDO' }
  | { tipo: 'ASIENTO_INVALIDO' }
  | { tipo: 'GASTO_INEXISTENTE' }
  | { tipo: 'CONTABLE'; codigo: CodigoErrorContable };

export type ResultadoGasto<T> = { ok: true; valor: T } | { ok: false; rechazo: RechazoGasto };

export interface GastoRegistrado extends Gasto {
  id: string;
  asientoId: string;
  anulado: boolean;
  /** Type of the attached receipt, or null when there is none. */
  adjunto: TipoAdjunto | null;
}

interface FilaGasto {
  id: string;
  asientoId: string;
  fecha: string;
  importe: string;
  categoria: string;
  medio: string;
  detalle: string;
  anulado: number;
  adjunto: TipoAdjunto | null;
}

const rechazo = <T>(r: RechazoGasto): ResultadoGasto<T> => ({ ok: false, rechazo: r });

/** Quick expenses with their entry and, optionally, the receipt. Nothing is edited: a mistake is reversed. */
export class RepositorioGastos {
  constructor(
    private readonly db: Db,
    private readonly contable: RepositorioContable,
  ) {}

  registrar(empresaId: string, g: Gasto, adjunto?: Adjunto): ResultadoGasto<GastoRegistrado> {
    const tipo = adjunto === undefined ? null : tipoPorContenido(adjunto.datos);
    if (adjunto !== undefined && (tipo === null || adjunto.datos.length > TAMANO_MAXIMO_ADJUNTO))
      return rechazo({ tipo: 'ADJUNTO_INVALIDO' });
    try {
      return this.db.transaction((): ResultadoGasto<GastoRegistrado> => {
        const errores = validarGasto(g, this.contable.planDeCuentas(empresaId));
        if (errores.length > 0) return rechazo({ tipo: 'GASTO_INVALIDO', errores });
        const r = this.contable.registrarAsiento(empresaId, asientoDeGasto(g), { tipo: 'MANUAL' });
        if (!r.ok) return rechazo({ tipo: 'ASIENTO_INVALIDO' });
        const id = randomUUID();
        const en = ahora();
        this.db
          .prepare(
            'INSERT INTO gastos (id, empresa_id, asiento_id, fecha, importe, categoria, medio, detalle, registrado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
          )
          .run(id, empresaId, r.asiento.id, g.fecha, g.importe, g.categoria, g.medio, g.detalle.trim(), en);
        if (adjunto !== undefined && tipo !== null)
          this.db
            .prepare(
              'INSERT INTO adjuntos_gasto (gasto_id, nombre, tipo, tamano, sha256, datos, subido_en) VALUES (?, ?, ?, ?, ?, ?, ?)',
            )
            .run(
              id,
              adjunto.nombre,
              tipo,
              adjunto.datos.length,
              createHash('sha256').update(adjunto.datos).digest('hex'),
              adjunto.datos,
              en,
            );
        return { ok: true, valor: this.exigir(empresaId, id) };
      })();
    } catch (e) {
      if (e instanceof ErrorContable) return rechazo({ tipo: 'CONTABLE', codigo: e.codigo });
      throw e;
    }
  }

  /** Reverses an expense with a contraasiento on its own date, so the month's totals go back to before. */
  anular(empresaId: string, gastoId: string): ResultadoGasto<GastoRegistrado> {
    const g = this.buscar(empresaId, gastoId);
    if (g === undefined) return rechazo({ tipo: 'GASTO_INEXISTENTE' });
    try {
      const r = this.contable.anularAsiento(
        empresaId,
        g.asientoId,
        g.fecha,
        `Anula gasto: ${g.detalle || 'Gasto'}`,
      );
      if (!r.ok) return rechazo({ tipo: 'ASIENTO_INVALIDO' });
    } catch (e) {
      if (e instanceof ErrorContable) return rechazo({ tipo: 'CONTABLE', codigo: e.codigo });
      throw e;
    }
    return { ok: true, valor: this.exigir(empresaId, gastoId) };
  }

  /** Expenses of a period, newest first. */
  gastos(empresaId: string, desde: string, hasta: string): GastoRegistrado[] {
    return (
      this.db
        .prepare(
          `${SELECT} WHERE g.empresa_id = ? AND g.fecha BETWEEN ? AND ? ORDER BY g.fecha DESC, g.registrado_en DESC`,
        )
        .all(empresaId, desde, hasta) as FilaGasto[]
    ).map(aGasto);
  }

  adjunto(
    empresaId: string,
    gastoId: string,
  ): { nombre: string; tipo: TipoAdjunto; datos: Buffer } | undefined {
    return this.db
      .prepare(
        'SELECT a.nombre, a.tipo, a.datos FROM adjuntos_gasto a JOIN gastos g ON g.id = a.gasto_id WHERE g.id = ? AND g.empresa_id = ?',
      )
      .get(gastoId, empresaId) as { nombre: string; tipo: TipoAdjunto; datos: Buffer } | undefined;
  }

  private buscar(empresaId: string, id: string): GastoRegistrado | undefined {
    const fila = this.db.prepare(`${SELECT} WHERE g.id = ? AND g.empresa_id = ?`).get(id, empresaId) as
      FilaGasto | undefined;
    return fila === undefined ? undefined : aGasto(fila);
  }

  private exigir(empresaId: string, id: string): GastoRegistrado {
    const g = this.buscar(empresaId, id);
    if (g === undefined) throw new Error('expense just written is missing');
    return g;
  }
}

const SELECT = `SELECT g.id, g.asiento_id AS asientoId, g.fecha, g.importe, g.categoria, g.medio, g.detalle,
    EXISTS (SELECT 1 FROM asientos x WHERE x.anula_asiento_id = g.asiento_id) AS anulado,
    (SELECT a.tipo FROM adjuntos_gasto a WHERE a.gasto_id = g.id) AS adjunto
  FROM gastos g`;

const aGasto = (f: FilaGasto): GastoRegistrado => ({ ...f, anulado: f.anulado === 1 });
