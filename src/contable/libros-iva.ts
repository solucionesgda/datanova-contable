import { CERO, type Dec, D } from './decimal.js';

/**
 * Shared builder of the IVA subdiarios (ventas and compras): one row per comprobante, notas de crédito in
 * negative, and totals per IVA rate. Internal reports built from the comprobantes' own amounts.
 * TODO(confirmar): el formato de exportación del Libro IVA Digital se agrega solo con el diseño de registro
 * oficial citado (docs/CONSULTAS-CONTADOR.md, punto 5).
 */

export interface ImportesIva {
  neto: string;
  noGravado: string;
  exento: string;
  iva: readonly { alicuota: string; importe: string }[];
  /** Other taxes: tributos in ventas, percepciones in compras. */
  otrosTributos: string;
  total: string;
}

export interface EntradaIva<C> {
  id: string;
  fecha: string;
  comprobante: string;
  numero: string;
  letra: 'A' | 'B' | 'C';
  notaCredito: boolean;
  contraparte: C;
  importes: ImportesIva;
}

export interface FilaIva<C> {
  id: string;
  fecha: string;
  comprobante: string;
  numero: string;
  letra: 'A' | 'B' | 'C';
  contraparte: C;
  neto: string;
  noGravado: string;
  exento: string;
  /** IVA per rate, keyed by rate. */
  iva: Record<string, string>;
  otrosTributos: string;
  total: string;
}

export interface TotalesIva {
  neto: string;
  noGravado: string;
  exento: string;
  iva: Record<string, string>;
  otrosTributos: string;
  total: string;
}

export interface SubdiarioIva<C> {
  filas: FilaIva<C>[];
  totales: TotalesIva;
}

const texto = (x: Dec): string => x.toFixed(2);

export function armarSubdiario<C>(entradas: readonly EntradaIva<C>[]): SubdiarioIva<C> {
  const tot = { neto: CERO, noGravado: CERO, exento: CERO, otrosTributos: CERO, total: CERO };
  const totIva = new Map<string, Dec>();
  const ordenadas = [...entradas].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  const filas = ordenadas.map((e): FilaIva<C> => {
    const v = (s: string): Dec => new D(s).times(e.notaCredito ? -1 : 1);
    const neto = v(e.importes.neto);
    const noGravado = v(e.importes.noGravado);
    const exento = v(e.importes.exento);
    const otrosTributos = v(e.importes.otrosTributos);
    const total = v(e.importes.total);
    tot.neto = tot.neto.plus(neto);
    tot.noGravado = tot.noGravado.plus(noGravado);
    tot.exento = tot.exento.plus(exento);
    tot.otrosTributos = tot.otrosTributos.plus(otrosTributos);
    tot.total = tot.total.plus(total);
    const iva: Record<string, string> = {};
    for (const g of e.importes.iva) {
      const importe = v(g.importe);
      iva[g.alicuota] = texto(importe);
      totIva.set(g.alicuota, (totIva.get(g.alicuota) ?? CERO).plus(importe));
    }
    return {
      id: e.id,
      fecha: e.fecha,
      comprobante: e.comprobante,
      numero: e.numero,
      letra: e.letra,
      contraparte: e.contraparte,
      neto: texto(neto),
      noGravado: texto(noGravado),
      exento: texto(exento),
      iva,
      otrosTributos: texto(otrosTributos),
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
      otrosTributos: texto(tot.otrosTributos),
      total: texto(tot.total),
    },
  };
}
