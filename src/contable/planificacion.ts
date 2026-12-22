import { CERO, D, type Dec, aImporte, exigirImporte } from './decimal.js';
import type { CategoriaResumen } from './gastos.js';

/*
 * Personal planning on top of the books: budgets per category, fixed expenses and installments, savings goals
 * and month-to-month comparison. Pure functions; amounts are canonical text in and out. The thresholds here
 * (80 % of a budget, 3 days before a due date) are product choices, not accounting rules.
 */

/** Share of a budget from which the screen warns "te estás acercando". */
export const UMBRAL_CERCA = new D('0.8');
/** Days before the due date from which a fixed expense shows as "vence pronto". */
export const DIAS_AVISO = 3;

// ---------------------------------------------------------------- presupuestos

export type EstadoPresupuesto = 'OK' | 'CERCA' | 'EXCEDIDO';

export interface FilaPresupuesto {
  categoria: string;
  tope: string;
  gastado: string;
  /** tope − gastado; negative when over budget. */
  restante: string;
  /** Whole percent used, rounded down (e.g. "83"). */
  porcentaje: string;
  estado: EstadoPresupuesto;
}

/** Compares each category's spending in the month with its budget. Categories without a budget are left out. */
export function estadoPresupuestos(
  topes: ReadonlyMap<string, string>,
  gastado: readonly Pick<CategoriaResumen, 'codigo' | 'total'>[],
): FilaPresupuesto[] {
  const porCategoria = new Map(gastado.map((g) => [g.codigo, D.max(CERO, new D(g.total))]));
  return [...topes]
    .filter(([, tope]) => tope !== '0.00')
    .map(([categoria, topeTexto]) => {
      const tope = exigirImporte(topeTexto);
      const g = porCategoria.get(categoria) ?? CERO;
      const proporcion = g.dividedBy(tope);
      const estado: EstadoPresupuesto = proporcion.gt(1)
        ? 'EXCEDIDO'
        : proporcion.gte(UMBRAL_CERCA)
          ? 'CERCA'
          : 'OK';
      return {
        categoria,
        tope: topeTexto,
        gastado: aImporte(g),
        restante: aImporte(tope.minus(g)),
        porcentaje: proporcion.times(100).floor().toString(),
        estado,
      };
    });
}

// ---------------------------------------------------------------- gastos fijos y cuotas

export interface GastoFijo {
  id: string;
  nombre: string;
  categoria: string;
  medio: string;
  importe: string;
  /** Due day of the month, 1 to 28 so it exists in every month. */
  dia: number;
  /** First month it applies (YYYY-MM). */
  desde: string;
  /** Number of installments; null for an open-ended fixed expense (rent, subscriptions). */
  cuotas: number | null;
  /** Month from which it no longer applies (YYYY-MM), or null. */
  bajaDesde: string | null;
}

export type EstadoFijo = 'PAGADO' | 'VENCIDO' | 'VENCE_PRONTO' | 'PENDIENTE';

export interface FijoDelMes {
  fijo: GastoFijo;
  vencimiento: string;
  /** Installment number for this month (1-based) when it has installments. */
  cuota: number | null;
  estado: EstadoFijo;
}

const indiceMes = (mes: string): number => Number(mes.slice(0, 4)) * 12 + Number(mes.slice(5, 7)) - 1;

const diasEntre = (desde: string, hasta: string): number =>
  Math.round((Date.parse(`${hasta}T00:00:00Z`) - Date.parse(`${desde}T00:00:00Z`)) / 86_400_000);

/** Installment number of a fixed expense in a month, 0 when it does not apply that month. */
export function cuotaDelMes(f: GastoFijo, mes: string): number {
  const n = indiceMes(mes) - indiceMes(f.desde) + 1;
  if (n < 1) return 0;
  if (f.cuotas !== null && n > f.cuotas) return 0;
  if (f.bajaDesde !== null && indiceMes(mes) >= indiceMes(f.bajaDesde)) return 0;
  return n;
}

/** Fixed expenses that apply in `mes`, with their due date and whether they are paid, due soon or late. */
export function fijosDelMes(
  fijos: readonly GastoFijo[],
  mes: string,
  hoy: string,
  pagados: ReadonlySet<string>,
): FijoDelMes[] {
  return fijos
    .map((fijo) => ({ fijo, n: cuotaDelMes(fijo, mes) }))
    .filter(({ n }) => n > 0)
    .map(({ fijo, n }) => {
      const vencimiento = `${mes}-${String(fijo.dia).padStart(2, '0')}`;
      const dias = diasEntre(hoy, vencimiento);
      const estado: EstadoFijo = pagados.has(fijo.id)
        ? 'PAGADO'
        : dias < 0
          ? 'VENCIDO'
          : dias <= DIAS_AVISO
            ? 'VENCE_PRONTO'
            : 'PENDIENTE';
      return { fijo, vencimiento, cuota: fijo.cuotas === null ? null : n, estado };
    })
    .sort((a, b) => (a.vencimiento < b.vencimiento ? -1 : a.vencimiento > b.vencimiento ? 1 : 0));
}

// ---------------------------------------------------------------- metas de ahorro

export interface MovimientoMeta {
  tipo: 'APORTE' | 'RETIRO';
  importe: string;
}

export interface AvanceMeta {
  ahorrado: string;
  /** What is still missing, never below zero. */
  falta: string;
  porcentaje: string;
  /** Amount per month to reach the goal by its date (rounded up to the cent), or null without a date. */
  porMes: string | null;
  cumplida: boolean;
}

export function avanceMeta(
  objetivo: string,
  movimientos: readonly MovimientoMeta[],
  hoy: string,
  fechaLimite: string | null,
): AvanceMeta {
  const meta = exigirImporte(objetivo);
  const ahorrado = movimientos.reduce<Dec>(
    (s, m) => (m.tipo === 'APORTE' ? s.plus(exigirImporte(m.importe)) : s.minus(exigirImporte(m.importe))),
    CERO,
  );
  const falta = D.max(CERO, meta.minus(ahorrado));
  let porMes: string | null = null;
  if (fechaLimite !== null && falta.gt(0)) {
    // Months left counting the current one, at least one.
    const meses = Math.max(1, indiceMes(fechaLimite.slice(0, 7)) - indiceMes(hoy.slice(0, 7)) + 1);
    porMes = aImporte(falta.dividedBy(meses).toDecimalPlaces(2, D.ROUND_UP));
  }
  return {
    ahorrado: aImporte(ahorrado),
    falta: aImporte(falta),
    porcentaje: D.min(100, D.max(0, ahorrado.dividedBy(meta).times(100)))
      .floor()
      .toString(),
    porMes,
    cumplida: falta.isZero(),
  };
}

// ---------------------------------------------------------------- comparar meses

export interface FilaComparacion {
  codigo: string;
  nombre: string;
  actual: string;
  anterior: string;
  /** actual − anterior: positive means more spending than last month. */
  diferencia: string;
}

/** Category by category, this month against the previous one, biggest change first. */
export function compararMeses(
  actual: readonly CategoriaResumen[],
  anterior: readonly CategoriaResumen[],
): FilaComparacion[] {
  const filas = new Map<string, { nombre: string; actual: Dec; anterior: Dec }>();
  for (const c of actual) filas.set(c.codigo, { nombre: c.nombre, actual: new D(c.total), anterior: CERO });
  for (const c of anterior) {
    const f = filas.get(c.codigo) ?? { nombre: c.nombre, actual: CERO, anterior: CERO };
    f.anterior = new D(c.total);
    filas.set(c.codigo, f);
  }
  return [...filas]
    .map(([codigo, f]) => ({
      codigo,
      nombre: f.nombre,
      actual: f.actual,
      anterior: f.anterior,
      dif: f.actual.minus(f.anterior),
    }))
    .sort((a, b) => b.dif.abs().comparedTo(a.dif.abs()) || (a.codigo < b.codigo ? -1 : 1))
    .map((f) => ({
      codigo: f.codigo,
      nombre: f.nombre,
      actual: aImporte(f.actual),
      anterior: aImporte(f.anterior),
      diferencia: aImporte(f.dif),
    }));
}
