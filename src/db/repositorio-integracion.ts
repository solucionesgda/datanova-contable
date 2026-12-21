import type { ComprobanteFiscal } from '../integracion/comprobante-fiscal.js';
import type { ReglasImputacion } from '../contable/imputacion.js';
import type { Db } from './conexion.js';

const ahora = (): string => new Date().toISOString();

/** Persistence of the fiscal integration: imputation rules, received comprobantes and the feed cursor. */
export class RepositorioIntegracion {
  constructor(private readonly db: Db) {}

  /** Stores a new version of the company's imputation rules and returns its number. */
  guardarReglas(empresaId: string, reglas: ReglasImputacion): number {
    return this.db.transaction(() => {
      const { version } = this.db
        .prepare(
          'SELECT COALESCE(MAX(version), 0) + 1 AS version FROM reglas_imputacion WHERE empresa_id = ?',
        )
        .get(empresaId) as { version: number };
      this.db
        .prepare(
          'INSERT INTO reglas_imputacion (empresa_id, version, reglas_json, creada_en) VALUES (?, ?, ?, ?)',
        )
        .run(empresaId, version, JSON.stringify(reglas), ahora());
      return version;
    })();
  }

  reglasVigentes(empresaId: string): ReglasImputacion | undefined {
    const fila = this.db
      .prepare('SELECT reglas_json FROM reglas_imputacion WHERE empresa_id = ? ORDER BY version DESC LIMIT 1')
      .get(empresaId) as { reglas_json: string } | undefined;
    return fila === undefined ? undefined : (JSON.parse(fila.reglas_json) as ReglasImputacion);
  }

  yaRecibido(comprobanteId: string): boolean {
    return (
      this.db.prepare('SELECT 1 FROM comprobantes_fiscales WHERE comprobante_id = ?').get(comprobanteId) !==
      undefined
    );
  }

  guardarComprobante(empresaId: string, c: ComprobanteFiscal, asientoId: string): void {
    this.db
      .prepare(
        `INSERT INTO comprobantes_fiscales (comprobante_id, empresa_id, asiento_id, fecha, datos_json, recibido_en)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(c.id, empresaId, asientoId, c.fecha, JSON.stringify(c), ahora());
  }

  comprobantes(empresaId: string, desde: string, hasta: string): ComprobanteFiscal[] {
    return (
      this.db
        .prepare(
          `SELECT datos_json FROM comprobantes_fiscales WHERE empresa_id = ? AND fecha BETWEEN ? AND ?
           ORDER BY fecha, rowid`,
        )
        .all(empresaId, desde, hasta) as { datos_json: string }[]
    ).map((f) => JSON.parse(f.datos_json) as ComprobanteFiscal);
  }

  cursor(empresaId: string): number {
    const fila = this.db
      .prepare('SELECT cursor FROM cursores_fiscal WHERE empresa_id = ? ORDER BY id DESC LIMIT 1')
      .get(empresaId) as { cursor: number } | undefined;
    return fila?.cursor ?? 0;
  }

  avanzarCursor(empresaId: string, cursor: number): void {
    if (cursor === this.cursor(empresaId)) return;
    this.db
      .prepare('INSERT INTO cursores_fiscal (empresa_id, cursor, registrado_en) VALUES (?, ?, ?)')
      .run(empresaId, cursor, ahora());
  }

  /** Runs `f` in one transaction of this database. */
  enTransaccion<T>(f: () => T): T {
    return this.db.transaction(f)();
  }
}
