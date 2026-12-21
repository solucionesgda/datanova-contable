import { Decimal } from 'decimal.js';

/**
 * Decimal constructor for all accounting arithmetic. Amounts are never JS numbers.
 *
 * Accounting entries only add and subtract amounts that already have 2 decimals, so no rounding happens
 * here. ROUND_HALF_EVEN is kept as the default for consistency with datanova-fiscal, whose amounts feed
 * the ledger (WSFEv1: "El criterio de redondeo que utilizamos en este servicio es Round Half Even").
 */
export const D = Decimal.clone({
  precision: 50,
  rounding: Decimal.ROUND_HALF_EVEN,
  toExpNeg: -40,
  toExpPos: 40,
});
export type Dec = InstanceType<typeof D>;

export const CERO = new D(0);

/**
 * Canonical amount: non-negative, exactly 2 decimals, no leading zeros, at most 15 integer digits.
 * Only this form is accepted, so the same amount always has the same text in the database.
 */
const IMPORTE = /^(0|[1-9]\d{0,14})\.\d{2}$/;

export const esImporte = (texto: string): boolean => IMPORTE.test(texto);

/** Parses a canonical amount; returns null when the text is not one. */
export const leerImporte = (texto: string): Dec | null => (esImporte(texto) ? new D(texto) : null);

/** Canonical 2-decimal text of an amount that already has at most 2 decimals. */
export const aImporte = (x: Dec): string => {
  if (x.decimalPlaces() > 2) throw new RangeError(`Amount has more than 2 decimals: ${x.toString()}`);
  return x.toFixed(2);
};

export const sumar = (importes: readonly Dec[]): Dec => importes.reduce((a, b) => a.plus(b), CERO);

/** Parses an amount that must already be canonical (read from the ledger); throws otherwise. */
export const exigirImporte = (texto: string): Dec => {
  const x = leerImporte(texto);
  if (x === null) throw new RangeError(`Not a canonical amount: ${JSON.stringify(texto)}`);
  return x;
};
