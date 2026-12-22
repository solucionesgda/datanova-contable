import type { BorradorAsiento } from './asiento.js';
import { CERO, type Dec, aImporte, exigirImporte } from './decimal.js';
import { type Cuenta, type PlanDeCuentas, codigoPadre, compararCodigos } from './plan-cuentas.js';
import type { AsientoRegistrado } from './reportes.js';

/**
 * Quick expenses for the home screen, in plain words: "spent X on <category>, paid with <medio>". Under the
 * hood it is an ordinary double-entry: debe the category (an expense account) / haber the medio (cash, bank
 * or a card liability). Nothing new is invented: it is the same entry a person would write by hand.
 */
export interface Gasto {
  fecha: string;
  importe: string;
  /** Expense account (RESULTADO_NEGATIVO, imputable). */
  categoria: string;
  /** How it was paid: an imputable ACTIVO (cash, bank, wallet) or PASIVO (credit card) account. */
  medio: string;
  detalle: string;
}

export type ErrorGasto = { codigo: 'CATEGORIA_INVALIDA' } | { codigo: 'MEDIO_INVALIDO' };

export const esCategoriaDeGasto = (c: Cuenta | undefined): boolean =>
  c?.imputable === true && c.tipo === 'RESULTADO_NEGATIVO';

export const esMedioDePago = (c: Cuenta | undefined): boolean =>
  c?.imputable === true && (c.tipo === 'ACTIVO' || c.tipo === 'PASIVO');

export function validarGasto(g: Gasto, plan: PlanDeCuentas): ErrorGasto[] {
  const errores: ErrorGasto[] = [];
  if (!esCategoriaDeGasto(plan.buscar(g.categoria))) errores.push({ codigo: 'CATEGORIA_INVALIDA' });
  if (!esMedioDePago(plan.buscar(g.medio))) errores.push({ codigo: 'MEDIO_INVALIDO' });
  return errores;
}

export const asientoDeGasto = (g: Gasto): BorradorAsiento => ({
  fecha: g.fecha,
  concepto: g.detalle.trim() === '' ? 'Gasto' : g.detalle.trim(),
  lineas: [
    { cuenta: g.categoria, debe: g.importe, haber: '0.00' },
    { cuenta: g.medio, debe: '0.00', haber: g.importe },
  ],
});

export interface CategoriaResumen {
  codigo: string;
  nombre: string;
  /** Name of the parent group (e.g. "Gastos personales"), for grouping on screen. */
  grupo: string;
  total: string;
}

export interface ResumenGastos {
  ingresos: string;
  gastos: string;
  /** ingresos − gastos; may be negative, so it is signed text with 2 decimals. */
  diferencia: string;
  /** Expense accounts with movement, biggest first. */
  porCategoria: CategoriaResumen[];
  /** One row per month (YYYY-MM) with movement, in order. */
  porMes: { mes: string; ingresos: string; gastos: string }[];
}

/**
 * Where the money went in a period: expenses per category (debe − haber of each RESULTADO_NEGATIVO account),
 * income (haber − debe of RESULTADO_POSITIVO) and both per month. Reversed entries cancel out by themselves,
 * because the contraasiento is in the same list.
 */
export function resumenGastos(plan: PlanDeCuentas, asientos: readonly AsientoRegistrado[]): ResumenGastos {
  const porCuenta = new Map<string, Dec>();
  const meses = new Map<string, { ingresos: Dec; gastos: Dec }>();
  let ingresos = CERO;
  let gastos = CERO;
  for (const a of asientos) {
    const mes = a.fecha.slice(0, 7);
    const m = meses.get(mes) ?? { ingresos: CERO, gastos: CERO };
    for (const l of a.lineas) {
      const tipo = plan.buscar(l.cuenta)?.tipo;
      const neto = exigirImporte(l.debe).minus(exigirImporte(l.haber));
      if (tipo === 'RESULTADO_NEGATIVO') {
        porCuenta.set(l.cuenta, (porCuenta.get(l.cuenta) ?? CERO).plus(neto));
        gastos = gastos.plus(neto);
        m.gastos = m.gastos.plus(neto);
      } else if (tipo === 'RESULTADO_POSITIVO') {
        ingresos = ingresos.minus(neto);
        m.ingresos = m.ingresos.minus(neto);
      }
    }
    meses.set(mes, m);
  }
  const porCategoria = [...porCuenta]
    .filter(([, total]) => !total.isZero())
    .map(([codigo, total]) => {
      const padre = codigoPadre(codigo);
      return {
        codigo,
        nombre: plan.buscar(codigo)?.nombre ?? codigo,
        grupo: (padre === null ? undefined : plan.buscar(padre)?.nombre) ?? '',
        total,
      };
    })
    .sort((x, y) => y.total.comparedTo(x.total) || compararCodigos(x.codigo, y.codigo))
    .map((c) => ({ ...c, total: aImporte(c.total) }));
  return {
    ingresos: aImporte(ingresos),
    gastos: aImporte(gastos),
    diferencia: aImporte(ingresos.minus(gastos)),
    porCategoria,
    porMes: [...meses]
      .filter(([, v]) => !v.ingresos.isZero() || !v.gastos.isZero())
      .sort(([x], [y]) => (x < y ? -1 : 1))
      .map(([mes, v]) => ({ mes, ingresos: aImporte(v.ingresos), gastos: aImporte(v.gastos) })),
  };
}
