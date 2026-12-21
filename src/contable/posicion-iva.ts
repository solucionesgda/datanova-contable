import { CERO, type Dec, D } from './decimal.js';
import type { SubdiarioIva } from './libros-iva.js';

/**
 * Monthly IVA position from the two subdiarios: débito fiscal (ventas) minus crédito fiscal (compras), per
 * month and per rate. A positive saldo is IVA to pay for the month; a negative one is in favour.
 *
 * Informative only: the real declaration also carries the previous month's balance in favour, percepciones,
 * retenciones and other items that are not computed here.
 * TODO(confirmar): conceptos de la declaración jurada mensual de IVA (CONSULTAS-CONTADOR, punto 7).
 */

export interface PosicionMensual {
  /** YYYY-MM */
  mes: string;
  debitoPorAlicuota: Record<string, string>;
  creditoPorAlicuota: Record<string, string>;
  debito: string;
  credito: string;
  saldo: string;
}

export function posicionIva(
  ventas: SubdiarioIva<unknown>,
  compras: SubdiarioIva<unknown>,
): PosicionMensual[] {
  const meses = new Map<string, { debito: Map<string, Dec>; credito: Map<string, Dec> }>();
  const acumular = (s: SubdiarioIva<unknown>, lado: 'debito' | 'credito'): void => {
    for (const f of s.filas) {
      const mes = f.fecha.slice(0, 7);
      const m = meses.get(mes) ?? { debito: new Map<string, Dec>(), credito: new Map<string, Dec>() };
      meses.set(mes, m);
      for (const [alicuota, importe] of Object.entries(f.iva))
        m[lado].set(alicuota, (m[lado].get(alicuota) ?? CERO).plus(new D(importe)));
    }
  };
  acumular(ventas, 'debito');
  acumular(compras, 'credito');

  const total = (m: Map<string, Dec>): Dec => [...m.values()].reduce((a, b) => a.plus(b), CERO);
  const textos = (m: Map<string, Dec>): Record<string, string> =>
    Object.fromEntries([...m].map(([a, x]) => [a, x.toFixed(2)]));
  return [...meses]
    .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    .map(([mes, m]) => ({
      mes,
      debitoPorAlicuota: textos(m.debito),
      creditoPorAlicuota: textos(m.credito),
      debito: total(m.debito).toFixed(2),
      credito: total(m.credito).toFixed(2),
      saldo: total(m.debito).minus(total(m.credito)).toFixed(2),
    }));
}
