import { CERO, type Dec, D } from './decimal.js';
import { type ComprobanteFiscal, numeroCompleto } from '../integracion/comprobante-fiscal.js';

/**
 * Subdiario de IVA ventas: one row per comprobante received from fiscal, with notas de crédito in negative,
 * and totals per IVA rate. It is an internal report built from the amounts ARCA authorized.
 * TODO(confirmar): el formato de exportación del Libro IVA Digital se agrega solo con el diseño de registro
 * oficial citado (docs/CONSULTAS-CONTADOR.md, punto 5).
 */

export interface FilaIvaVentas {
  comprobanteId: string;
  fecha: string;
  comprobante: string;
  numero: string;
  letra: 'A' | 'B' | 'C';
  receptor: ComprobanteFiscal['receptor'];
  neto: string;
  noGravado: string;
  exento: string;
  /** IVA per rate, keyed by rate. */
  iva: Record<string, string>;
  tributos: string;
  total: string;
}

export interface SubdiarioIvaVentas {
  filas: FilaIvaVentas[];
  totales: Omit<FilaIvaVentas, 'comprobanteId' | 'fecha' | 'comprobante' | 'numero' | 'letra' | 'receptor'>;
}

const texto = (x: Dec): string => x.toFixed(2);

export function subdiarioIvaVentas(comprobantes: readonly ComprobanteFiscal[]): SubdiarioIvaVentas {
  const tot = { neto: CERO, noGravado: CERO, exento: CERO, tributos: CERO, total: CERO };
  const totIva = new Map<string, Dec>();
  const ordenados = [...comprobantes].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  const filas = ordenados.map((c): FilaIvaVentas => {
    const signo = c.clase === 'NOTA_CREDITO' ? -1 : 1;
    const v = (s: string): Dec => new D(s).times(signo);
    const neto = v(c.importes.neto);
    const noGravado = v(c.importes.noGravado);
    const exento = v(c.importes.exento);
    const tributos = v(c.importes.tributos);
    const total = v(c.importes.total);
    tot.neto = tot.neto.plus(neto);
    tot.noGravado = tot.noGravado.plus(noGravado);
    tot.exento = tot.exento.plus(exento);
    tot.tributos = tot.tributos.plus(tributos);
    tot.total = tot.total.plus(total);
    const iva: Record<string, string> = {};
    for (const g of c.importes.iva) {
      const importe = v(g.importe);
      iva[g.alicuota] = texto(importe);
      totIva.set(g.alicuota, (totIva.get(g.alicuota) ?? CERO).plus(importe));
    }
    return {
      comprobanteId: c.id,
      fecha: c.fecha,
      comprobante: c.tipoComprobante.descripcion,
      numero: numeroCompleto(c),
      letra: c.tipoComprobante.letra,
      receptor: c.receptor,
      neto: texto(neto),
      noGravado: texto(noGravado),
      exento: texto(exento),
      iva,
      tributos: texto(tributos),
      total: texto(total),
    };
  });
  return {
    filas,
    totales: {
      neto: texto(tot.neto),
      noGravado: texto(tot.noGravado),
      exento: texto(tot.exento),
      iva: Object.fromEntries([...totIva].map(([a, x]) => [a, texto(x)])),
      tributos: texto(tot.tributos),
      total: texto(tot.total),
    },
  };
}
