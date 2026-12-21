import { CERO, type Dec, aImporte, exigirImporte, leerImporte, sumar } from './decimal.js';
import { esFecha } from './fecha.js';
import type { PlanDeCuentas } from './plan-cuentas.js';

/**
 * Double-entry journal entries (asientos). An entry is valid when it has at least two lines, every line
 * goes to an existing leaf account with an amount on exactly one side, and total debe equals total haber.
 * A registered entry is immutable: it is corrected with a reversing entry (contraasiento).
 */

export interface LineaAsiento {
  cuenta: string;
  /** Canonical amount ("0.00" when the line is on the haber side). */
  debe: string;
  /** Canonical amount ("0.00" when the line is on the debe side). */
  haber: string;
}

export interface BorradorAsiento {
  fecha: string;
  concepto: string;
  lineas: readonly LineaAsiento[];
}

export interface Ejercicio {
  inicio: string;
  cierre: string;
  cerrado: boolean;
}

export type CodigoErrorAsiento =
  | 'FECHA_INVALIDA'
  | 'FUERA_DEL_EJERCICIO'
  | 'EJERCICIO_CERRADO'
  | 'CONCEPTO_VACIO'
  | 'MENOS_DE_DOS_LINEAS'
  | 'IMPORTE_INVALIDO'
  | 'LINEA_EN_CERO'
  | 'LINEA_CON_DEBE_Y_HABER'
  | 'CUENTA_INEXISTENTE'
  | 'CUENTA_NO_IMPUTABLE'
  | 'DESCUADRADO';

export interface ErrorAsiento {
  codigo: CodigoErrorAsiento;
  /** Index of the offending line, when the error is about one line. */
  linea?: number;
}

export type ResultadoValidacion = { ok: true; total: string } | { ok: false; errores: ErrorAsiento[] };

export function validarAsiento(
  borrador: BorradorAsiento,
  plan: PlanDeCuentas,
  ejercicio: Ejercicio,
): ResultadoValidacion {
  const errores: ErrorAsiento[] = [];

  if (!esFecha(borrador.fecha)) errores.push({ codigo: 'FECHA_INVALIDA' });
  else if (borrador.fecha < ejercicio.inicio || borrador.fecha > ejercicio.cierre)
    errores.push({ codigo: 'FUERA_DEL_EJERCICIO' });
  if (ejercicio.cerrado) errores.push({ codigo: 'EJERCICIO_CERRADO' });
  if (borrador.concepto.trim() === '') errores.push({ codigo: 'CONCEPTO_VACIO' });
  if (borrador.lineas.length < 2) errores.push({ codigo: 'MENOS_DE_DOS_LINEAS' });

  const debes: Dec[] = [];
  const haberes: Dec[] = [];
  let importesValidos = true;
  for (const [linea, l] of borrador.lineas.entries()) {
    const cuenta = plan.buscar(l.cuenta);
    if (cuenta === undefined) errores.push({ codigo: 'CUENTA_INEXISTENTE', linea });
    else if (!cuenta.imputable) errores.push({ codigo: 'CUENTA_NO_IMPUTABLE', linea });

    const debe = leerImporte(l.debe);
    const haber = leerImporte(l.haber);
    if (debe === null || haber === null) {
      errores.push({ codigo: 'IMPORTE_INVALIDO', linea });
      importesValidos = false;
      continue;
    }
    if (debe.isZero() && haber.isZero()) errores.push({ codigo: 'LINEA_EN_CERO', linea });
    else if (!debe.isZero() && !haber.isZero()) errores.push({ codigo: 'LINEA_CON_DEBE_Y_HABER', linea });
    debes.push(debe);
    haberes.push(haber);
  }

  const totalDebe = sumar(debes);
  if (importesValidos && !totalDebe.equals(sumar(haberes))) errores.push({ codigo: 'DESCUADRADO' });

  return errores.length > 0 ? { ok: false, errores } : { ok: true, total: aImporte(totalDebe) };
}

/** Lines of the reversing entry: same accounts and amounts, debe and haber swapped. */
export const lineasContraasiento = (lineas: readonly LineaAsiento[]): LineaAsiento[] =>
  lineas.map((l) => ({ cuenta: l.cuenta, debe: l.haber, haber: l.debe }));

/** True when total debe equals total haber. Throws on non-canonical amounts (ledger data must be valid). */
export const estaCuadrado = (lineas: readonly LineaAsiento[]): boolean => {
  const debe = lineas.reduce((t: Dec, l) => t.plus(exigirImporte(l.debe)), CERO);
  const haber = lineas.reduce((t: Dec, l) => t.plus(exigirImporte(l.haber)), CERO);
  return debe.equals(haber);
};
