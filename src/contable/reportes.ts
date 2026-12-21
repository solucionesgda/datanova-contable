import { CERO, type Dec, aImporte, exigirImporte } from './decimal.js';
import type { LineaAsiento } from './asiento.js';
import { PlanDeCuentas, compararCodigos, perteneceA } from './plan-cuentas.js';

/**
 * Books and reports computed from registered entries. Pure functions: the caller passes the entries of
 * one company (usually one fiscal year) and gets the report; nothing is stored.
 *
 * Balances are debe − haber: positive is a debit balance (saldo deudor), negative a credit balance
 * (saldo acreedor).
 */

export interface AsientoRegistrado {
  id: string;
  numero: number;
  fecha: string;
  concepto: string;
  lineas: readonly LineaAsiento[];
}

/** Chronological order: by date, then by number. */
export const ordenCronologico = (a: AsientoRegistrado, b: AsientoRegistrado): number =>
  a.fecha < b.fecha ? -1 : a.fecha > b.fecha ? 1 : a.numero - b.numero;

export interface AsientoDiario extends AsientoRegistrado {
  total: string;
}

export interface LibroDiario {
  asientos: AsientoDiario[];
  totalDebe: string;
  totalHaber: string;
}

export function libroDiario(asientos: readonly AsientoRegistrado[]): LibroDiario {
  let totalDebe = CERO;
  let totalHaber = CERO;
  const ordenados = [...asientos].sort(ordenCronologico).map((a) => {
    let debe = CERO;
    for (const l of a.lineas) {
      debe = debe.plus(exigirImporte(l.debe));
      totalHaber = totalHaber.plus(exigirImporte(l.haber));
    }
    totalDebe = totalDebe.plus(debe);
    return { ...a, total: aImporte(debe) };
  });
  return { asientos: ordenados, totalDebe: aImporte(totalDebe), totalHaber: aImporte(totalHaber) };
}

export interface MovimientoMayor {
  asientoId: string;
  numero: number;
  fecha: string;
  concepto: string;
  cuenta: string;
  debe: string;
  haber: string;
  /** Running balance after this movement (debe − haber). */
  saldo: string;
}

export interface Mayor {
  cuenta: string;
  movimientos: MovimientoMayor[];
  totalDebe: string;
  totalHaber: string;
  saldo: string;
}

/** General ledger of one account. For a parent account it includes the movements of all its descendants. */
export function mayor(asientos: readonly AsientoRegistrado[], cuenta: string): Mayor {
  let saldo = CERO;
  let totalDebe = CERO;
  let totalHaber = CERO;
  const movimientos: MovimientoMayor[] = [];
  for (const a of [...asientos].sort(ordenCronologico)) {
    for (const l of a.lineas) {
      if (!perteneceA(l.cuenta, cuenta)) continue;
      const debe = exigirImporte(l.debe);
      const haber = exigirImporte(l.haber);
      totalDebe = totalDebe.plus(debe);
      totalHaber = totalHaber.plus(haber);
      saldo = saldo.plus(debe).minus(haber);
      movimientos.push({
        asientoId: a.id,
        numero: a.numero,
        fecha: a.fecha,
        concepto: a.concepto,
        cuenta: l.cuenta,
        debe: l.debe,
        haber: l.haber,
        saldo: saldo.toFixed(2),
      });
    }
  }
  return {
    cuenta,
    movimientos,
    totalDebe: aImporte(totalDebe),
    totalHaber: aImporte(totalHaber),
    saldo: saldo.toFixed(2),
  };
}

export interface FilaSumasYSaldos {
  codigo: string;
  nombre: string;
  nivel: number;
  imputable: boolean;
  debe: string;
  haber: string;
  saldoDeudor: string;
  saldoAcreedor: string;
}

export interface SumasYSaldos {
  filas: FilaSumasYSaldos[];
  /** Totals over leaf accounts only, so parent rows are not counted twice. */
  totales: { debe: string; haber: string; saldoDeudor: string; saldoAcreedor: string };
}

/**
 * Trial balance (balance de sumas y saldos). One row per account with movements, parents included with
 * the sum of their descendants, in code order. In a ledger of balanced entries total debe equals total
 * haber and total saldo deudor equals total saldo acreedor.
 */
export function sumasYSaldos(plan: PlanDeCuentas, asientos: readonly AsientoRegistrado[]): SumasYSaldos {
  const sumas = new Map<string, { debe: Dec; haber: Dec }>();
  for (const a of asientos) {
    for (const l of a.lineas) {
      const s = sumas.get(l.cuenta) ?? { debe: CERO, haber: CERO };
      sumas.set(l.cuenta, {
        debe: s.debe.plus(exigirImporte(l.debe)),
        haber: s.haber.plus(exigirImporte(l.haber)),
      });
    }
  }
  for (const codigo of sumas.keys()) {
    if (plan.buscar(codigo) === undefined)
      throw new RangeError(`Entry uses an account not in the chart: ${codigo}`);
  }

  const filas: FilaSumasYSaldos[] = [];
  const tot = { debe: CERO, haber: CERO, deudor: CERO, acreedor: CERO };
  for (const c of plan.cuentas) {
    let debe = CERO;
    let haber = CERO;
    let conMovimientos = false;
    for (const [codigo, s] of sumas) {
      if (!perteneceA(codigo, c.codigo)) continue;
      conMovimientos = true;
      debe = debe.plus(s.debe);
      haber = haber.plus(s.haber);
    }
    if (!conMovimientos) continue;
    const saldo = debe.minus(haber);
    const deudor = saldo.isPositive() ? saldo : CERO;
    const acreedor = saldo.isNegative() ? saldo.negated() : CERO;
    filas.push({
      codigo: c.codigo,
      nombre: c.nombre,
      nivel: PlanDeCuentas.nivel(c.codigo),
      imputable: c.imputable,
      debe: aImporte(debe),
      haber: aImporte(haber),
      saldoDeudor: aImporte(deudor),
      saldoAcreedor: aImporte(acreedor),
    });
    if (c.imputable) {
      tot.debe = tot.debe.plus(debe);
      tot.haber = tot.haber.plus(haber);
      tot.deudor = tot.deudor.plus(deudor);
      tot.acreedor = tot.acreedor.plus(acreedor);
    }
  }
  filas.sort((a, b) => compararCodigos(a.codigo, b.codigo));
  return {
    filas,
    totales: {
      debe: aImporte(tot.debe),
      haber: aImporte(tot.haber),
      saldoDeudor: aImporte(tot.deudor),
      saldoAcreedor: aImporte(tot.acreedor),
    },
  };
}
