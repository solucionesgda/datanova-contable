import type { BorradorAsiento, LineaAsiento } from './asiento.js';
import { CERO, type Dec, D, aImporte } from './decimal.js';
import { type ComprobanteFiscal, numeroCompleto } from '../integracion/comprobante-fiscal.js';
import type { PlanDeCuentas } from './plan-cuentas.js';

/**
 * Accounts used to book each authorized comprobante. This is per-company DATA, loaded by the accountant:
 * which accounts to use is an accounting criterion we do not decide (docs/CONSULTAS-CONTADOR.md, point 2).
 *
 * Factura: debe `contrapartida` (total) / haber `ventas` (neto), `noGravado`, `exento`, IVA per rate, `tributos`.
 * Nota de crédito: the same lines with debe and haber swapped.
 */
export interface ReglasImputacion {
  /** Counter-account of the sale, e.g. caja or deudores por ventas. */
  contrapartida: string;
  ventas: string;
  noGravado: string;
  exento: string;
  /** IVA débito fiscal account per rate, keyed by the rate as fiscal sends it ("21", "10.5"). */
  ivaPorAlicuota: Readonly<Record<string, string>>;
  tributos: string;
}

export type ErrorImputacion =
  | { codigo: 'MONEDA_EXTRANJERA_NO_SOPORTADA'; moneda: string }
  | { codigo: 'ALICUOTA_SIN_CUENTA'; alicuota: string }
  | { codigo: 'CUENTA_DE_REGLA_INVALIDA'; regla: string; cuenta: string }
  | { codigo: 'IMPORTES_NO_CIERRAN' };

/** Checks that every account named by the rules exists in the chart and takes entries. */
export function validarReglas(reglas: ReglasImputacion, plan: PlanDeCuentas): ErrorImputacion[] {
  const cuentas: [string, string][] = [
    ['contrapartida', reglas.contrapartida],
    ['ventas', reglas.ventas],
    ['noGravado', reglas.noGravado],
    ['exento', reglas.exento],
    ['tributos', reglas.tributos],
    ...Object.entries(reglas.ivaPorAlicuota).map(([a, c]): [string, string] => [`ivaPorAlicuota.${a}`, c]),
  ];
  return cuentas
    .filter(([, c]) => plan.buscar(c)?.imputable !== true)
    .map(([regla, cuenta]) => ({ codigo: 'CUENTA_DE_REGLA_INVALIDA', regla, cuenta }));
}

/** Pesos code in WSFEv1 (MonId). Same constant as datanova-fiscal src/fiscal/fecae.ts. */
const PESOS = 'PES';

/**
 * Builds the entry of an authorized comprobante. Lines with zero amount are left out. Foreign currency is
 * not booked yet: converting with the comprobante's exchange rate is an accounting criterion to confirm.
 * TODO(confirmar): tratamiento contable de comprobantes en moneda extranjera (CONSULTAS-CONTADOR, punto 4).
 */
export function asientoDeComprobante(
  c: ComprobanteFiscal,
  reglas: ReglasImputacion,
): { ok: true; asiento: BorradorAsiento } | { ok: false; error: ErrorImputacion } {
  if (c.moneda.codigo !== PESOS)
    return { ok: false, error: { codigo: 'MONEDA_EXTRANJERA_NO_SOPORTADA', moneda: c.moneda.codigo } };

  const haberes: { cuenta: string; importe: Dec }[] = [
    { cuenta: reglas.ventas, importe: new D(c.importes.neto) },
    { cuenta: reglas.noGravado, importe: new D(c.importes.noGravado) },
    { cuenta: reglas.exento, importe: new D(c.importes.exento) },
    { cuenta: reglas.tributos, importe: new D(c.importes.tributos) },
  ];
  for (const g of c.importes.iva) {
    const cuenta = reglas.ivaPorAlicuota[g.alicuota];
    if (cuenta === undefined)
      return { ok: false, error: { codigo: 'ALICUOTA_SIN_CUENTA', alicuota: g.alicuota } };
    haberes.push({ cuenta, importe: new D(g.importe) });
  }
  const total = new D(c.importes.total);
  // Fiscal's total is the sum of its parts; if it is not, booking it would hide the difference.
  if (!haberes.reduce((t, h) => t.plus(h.importe), CERO).equals(total))
    return { ok: false, error: { codigo: 'IMPORTES_NO_CIERRAN' } };

  const factura = c.clase === 'FACTURA';
  const linea = (cuenta: string, importe: Dec, alDebe: boolean): LineaAsiento => ({
    cuenta,
    debe: alDebe ? aImporte(importe) : '0.00',
    haber: alDebe ? '0.00' : aImporte(importe),
  });
  const lineas = [
    linea(reglas.contrapartida, total, factura),
    ...haberes.filter((h) => !h.importe.isZero()).map((h) => linea(h.cuenta, h.importe, !factura)),
  ];
  return {
    ok: true,
    asiento: { fecha: c.fecha, concepto: `${c.tipoComprobante.descripcion} ${numeroCompleto(c)}`, lineas },
  };
}
