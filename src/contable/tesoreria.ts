import type { BorradorAsiento } from './asiento.js';
import { CERO, type Dec, D, esImporte } from './decimal.js';

/**
 * Treasury: cash and bank accounts are leaf accounts of the chart, marked as CAJA or BANCO. Collections,
 * payments and transfers are ordinary entries on them. Bank reconciliation matches each line of the bank
 * statement with one ledger line of the bank account, whatever entry produced it (a payment, a purchase paid
 * by bank, a manual entry).
 */

export type TipoMovimiento = 'COBRO' | 'PAGO' | 'TRANSFERENCIA';

export interface MovimientoTesoreria {
  tipo: TipoMovimiento;
  fecha: string;
  importe: string;
  /** Account of the cash or bank where the money comes in (COBRO), goes out (PAGO) or leaves (TRANSFERENCIA). */
  cuentaTesoreria: string;
  /** COBRO/PAGO: the other side (deudores, proveedores, a gasto). TRANSFERENCIA: the destination cash or bank. */
  contrapartida: string;
  concepto: string;
}

export const asientoDeMovimiento = (m: MovimientoTesoreria): BorradorAsiento => {
  const [debe, haber] =
    m.tipo === 'COBRO' ? [m.cuentaTesoreria, m.contrapartida] : [m.contrapartida, m.cuentaTesoreria];
  return {
    fecha: m.fecha,
    concepto: m.concepto,
    lineas: [
      { cuenta: debe, debe: m.importe, haber: '0.00' },
      { cuenta: haber, debe: '0.00', haber: m.importe },
    ],
  };
};

/** Money into the account (CREDITO in the bank's words) or out of it (DEBITO). */
export type Sentido = 'ENTRADA' | 'SALIDA';

export interface LineaExtracto {
  id: string;
  fecha: string;
  descripcion: string;
  sentido: Sentido;
  importe: string;
}

/** One line of the ledger on the bank account. */
export interface LineaLibro {
  asientoId: string;
  orden: number;
  fecha: string;
  concepto: string;
  sentido: Sentido;
  importe: string;
}

export const claveLineaLibro = (l: Pick<LineaLibro, 'asientoId' | 'orden'>): string =>
  `${l.asientoId}#${String(l.orden)}`;

export const esLineaExtractoValida = (l: Omit<LineaExtracto, 'id'>): boolean =>
  esImporte(l.importe) && !new D(l.importe).isZero() && l.descripcion.trim() !== '';

const dias = (a: string, b: string): number => Math.abs(Date.parse(a) - Date.parse(b)) / 86_400_000;

export interface Sugerencia {
  extractoId: string;
  libro: string;
  diferenciaDias: number;
}

/**
 * Suggested matches: same direction and same amount, dates at most `toleranciaDias` apart. Each line is used
 * once; among candidates the closest date wins, then the earliest. Suggestions are only shown: the user
 * confirms each match.
 */
export function sugerirConciliacion(
  extracto: readonly LineaExtracto[],
  libro: readonly LineaLibro[],
  toleranciaDias: number,
): Sugerencia[] {
  const usadas = new Set<string>();
  const sugerencias: Sugerencia[] = [];
  const ordenado = [...extracto].sort((a, b) => (a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : 0));
  for (const e of ordenado) {
    let mejor: { clave: string; d: number; fecha: string } | undefined;
    for (const l of libro) {
      const clave = claveLineaLibro(l);
      if (usadas.has(clave) || l.sentido !== e.sentido || !new D(l.importe).equals(new D(e.importe)))
        continue;
      const d = dias(e.fecha, l.fecha);
      if (d > toleranciaDias) continue;
      if (mejor === undefined || d < mejor.d || (d === mejor.d && l.fecha < mejor.fecha))
        mejor = { clave, d, fecha: l.fecha };
    }
    if (mejor !== undefined) {
      usadas.add(mejor.clave);
      sugerencias.push({ extractoId: e.id, libro: mejor.clave, diferenciaDias: mejor.d });
    }
  }
  return sugerencias;
}

export interface EstadoConciliacion {
  /** Balance of the bank account in the ledger (entradas − salidas). */
  saldoLibros: string;
  /** Balance by the statement lines loaded (entradas − salidas). */
  saldoExtracto: string;
  libroPendiente: LineaLibro[];
  extractoPendiente: LineaExtracto[];
  /** saldoLibros − saldoExtracto; it must equal the pending ledger lines minus the pending statement lines. */
  diferencia: string;
}

const neto = (lineas: readonly { sentido: Sentido; importe: string }[]): Dec =>
  lineas.reduce((t, l) => (l.sentido === 'ENTRADA' ? t.plus(l.importe) : t.minus(l.importe)), CERO);

export function estadoConciliacion(
  libro: readonly LineaLibro[],
  extracto: readonly LineaExtracto[],
  conciliadas: { libro: ReadonlySet<string>; extracto: ReadonlySet<string> },
): EstadoConciliacion {
  const saldoLibros = neto(libro);
  const saldoExtracto = neto(extracto);
  return {
    saldoLibros: saldoLibros.toFixed(2),
    saldoExtracto: saldoExtracto.toFixed(2),
    libroPendiente: libro.filter((l) => !conciliadas.libro.has(claveLineaLibro(l))),
    extractoPendiente: extracto.filter((e) => !conciliadas.extracto.has(e.id)),
    diferencia: saldoLibros.minus(saldoExtracto).toFixed(2),
  };
}
