import type { ErrorAsiento } from '../contable/asiento.js';
import { type ErrorImputacion, asientoDeComprobante, validarReglas } from '../contable/imputacion.js';
import {
  type CodigoErrorContable,
  ErrorContable,
  type RepositorioContable,
} from '../db/repositorio-contable.js';
import type { RepositorioIntegracion } from '../db/repositorio-integracion.js';
import { numeroCompleto } from './comprobante-fiscal.js';
import type { FuenteFiscal } from './fuente-fiscal.js';

/**
 * Reads the comprobantes authorized in datanova-fiscal since the last stored cursor and books one entry for
 * each. Nothing is skipped: on the first comprobante that cannot be booked the import stops, the cursor
 * stays where it was, and the reason is returned so the accountant can fix it (load rules, open the fiscal
 * year) and run it again. Re-running is safe: a comprobante already booked is never booked twice.
 */

export type MotivoDetencion =
  | { tipo: 'SIN_REGLAS' }
  | { tipo: 'REGLAS_INVALIDAS'; errores: ErrorImputacion[] }
  | { tipo: 'IMPUTACION'; error: ErrorImputacion }
  | { tipo: 'ASIENTO_INVALIDO'; errores: ErrorAsiento[] }
  | { tipo: 'CONTABLE'; codigo: CodigoErrorContable };

export interface ResultadoImportacion {
  importados: number;
  yaRegistrados: number;
  cursor: number;
  detenido?: { comprobanteId?: string; comprobante?: string; motivo: MotivoDetencion };
}

export async function importarDesdeFiscal(o: {
  fuente: FuenteFiscal;
  contable: RepositorioContable;
  integracion: RepositorioIntegracion;
  empresaId: string;
  lote?: number;
}): Promise<ResultadoImportacion> {
  const resultado: ResultadoImportacion = {
    importados: 0,
    yaRegistrados: 0,
    cursor: o.integracion.cursor(o.empresaId),
  };
  const reglas = o.integracion.reglasVigentes(o.empresaId);
  if (reglas === undefined) return { ...resultado, detenido: { motivo: { tipo: 'SIN_REGLAS' } } };
  const erroresReglas = validarReglas(reglas, o.contable.planDeCuentas(o.empresaId));
  if (erroresReglas.length > 0)
    return { ...resultado, detenido: { motivo: { tipo: 'REGLAS_INVALIDAS', errores: erroresReglas } } };

  for (;;) {
    const lista = await o.fuente.autorizadosDesde(resultado.cursor, o.lote ?? 100);
    if (lista.items.length === 0) return resultado;

    for (const c of lista.items) {
      let motivo: MotivoDetencion | null;
      try {
        motivo = o.integracion.enTransaccion((): MotivoDetencion | null => {
          if (o.integracion.yaRecibido(c.id)) {
            resultado.yaRegistrados++;
            return null;
          }
          const a = asientoDeComprobante(c, reglas);
          if (!a.ok) return { tipo: 'IMPUTACION', error: a.error };
          const r = o.contable.registrarAsiento(o.empresaId, a.asiento, { tipo: 'FISCAL', referencia: c.id });
          if (!r.ok) return { tipo: 'ASIENTO_INVALIDO', errores: r.errores };
          o.integracion.guardarComprobante(o.empresaId, c, r.asiento.id);
          resultado.importados++;
          return null;
        });
      } catch (e) {
        if (!(e instanceof ErrorContable)) throw e;
        motivo = { tipo: 'CONTABLE', codigo: e.codigo };
      }
      if (motivo !== null) {
        return {
          ...resultado,
          detenido: {
            comprobanteId: c.id,
            comprobante: `${c.tipoComprobante.descripcion} ${numeroCompleto(c)}`,
            motivo,
          },
        };
      }
    }
    o.integracion.avanzarCursor(o.empresaId, lista.siguiente);
    resultado.cursor = lista.siguiente;
  }
}
