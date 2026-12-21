import type { BorradorAsiento, LineaAsiento } from './asiento.js';
import { CERO, type Dec, aImporte, leerImporte } from './decimal.js';
import { esFecha } from './fecha.js';
import type { EntradaIva } from './libros-iva.js';
import type { PlanDeCuentas } from './plan-cuentas.js';

/**
 * Purchase comprobantes (comprobantes recibidos), loaded by hand from the supplier's invoice. The amounts are
 * the ones printed on the comprobante: they are checked to add up, never recalculated.
 *
 * Which IVA counts as crédito fiscal, and how B and C purchases are booked, are criteria of the accountant,
 * not of this code: the rules below only say which account each amount goes to.
 * TODO(confirmar): cómputo del crédito fiscal según la letra del comprobante (CONSULTAS-CONTADOR, punto 6).
 */

export interface ComprobanteRecibido {
  proveedor: { cuit: string; razonSocial: string };
  clase: 'FACTURA' | 'NOTA_CREDITO';
  letra: 'A' | 'B' | 'C';
  puntoVenta: number;
  numero: number;
  fecha: string;
  importes: {
    neto: string;
    noGravado: string;
    exento: string;
    iva: readonly { alicuota: string; baseImponible: string; importe: string }[];
    /** Percepciones and other taxes charged on the comprobante. */
    percepciones: string;
    total: string;
  };
  /** Account for the net amount when it is not the rules' default `compras` (e.g. a specific expense). */
  cuentaNeto?: string;
}

export type CodigoErrorCompra =
  | 'CUIT_INVALIDO'
  | 'RAZON_SOCIAL_VACIA'
  | 'NUMERACION_INVALIDA'
  | 'FECHA_INVALIDA'
  | 'IMPORTE_INVALIDO'
  | 'ALICUOTA_INVALIDA'
  | 'ALICUOTA_REPETIDA'
  | 'IMPORTES_NO_CIERRAN'
  | 'TOTAL_EN_CERO';

export interface ErrorCompra {
  codigo: CodigoErrorCompra;
  campo?: string;
}

/** Rate as fiscal sends it ("21", "10.5"): same text form, so ventas and compras group under the same key. */
const ALICUOTA = /^\d{1,2}(\.\d{1,2})?$/;

export function validarComprobanteRecibido(c: ComprobanteRecibido): ErrorCompra[] {
  const errores: ErrorCompra[] = [];
  if (!/^\d{11}$/.test(c.proveedor.cuit)) errores.push({ codigo: 'CUIT_INVALIDO' });
  if (c.proveedor.razonSocial.trim() === '') errores.push({ codigo: 'RAZON_SOCIAL_VACIA' });
  if (!Number.isInteger(c.puntoVenta) || c.puntoVenta < 1 || !Number.isInteger(c.numero) || c.numero < 1)
    errores.push({ codigo: 'NUMERACION_INVALIDA' });
  if (!esFecha(c.fecha)) errores.push({ codigo: 'FECHA_INVALIDA' });

  const partes: [string, string][] = [
    ['neto', c.importes.neto],
    ['noGravado', c.importes.noGravado],
    ['exento', c.importes.exento],
    ['percepciones', c.importes.percepciones],
    ...c.importes.iva.flatMap((g): [string, string][] => [
      [`iva.${g.alicuota}.baseImponible`, g.baseImponible],
      [`iva.${g.alicuota}.importe`, g.importe],
    ]),
  ];
  const vistas = new Set<string>();
  for (const g of c.importes.iva) {
    if (!ALICUOTA.test(g.alicuota)) errores.push({ codigo: 'ALICUOTA_INVALIDA', campo: g.alicuota });
    if (vistas.has(g.alicuota)) errores.push({ codigo: 'ALICUOTA_REPETIDA', campo: g.alicuota });
    vistas.add(g.alicuota);
  }
  const total = leerImporte(c.importes.total);
  let suma: Dec = CERO;
  let validos = total !== null;
  if (total === null) errores.push({ codigo: 'IMPORTE_INVALIDO', campo: 'total' });
  for (const [campo, texto] of partes) {
    const x = leerImporte(texto);
    if (x === null) {
      errores.push({ codigo: 'IMPORTE_INVALIDO', campo });
      validos = false;
    } else if (!campo.endsWith('baseImponible')) suma = suma.plus(x);
  }
  if (validos && total !== null) {
    if (total.isZero()) errores.push({ codigo: 'TOTAL_EN_CERO' });
    else if (!suma.equals(total)) errores.push({ codigo: 'IMPORTES_NO_CIERRAN' });
  }
  return errores;
}

/** Accounts for purchases: per-company data loaded by the accountant (CONSULTAS-CONTADOR, punto 6). */
export interface ReglasCompras {
  /** Counter-account, e.g. proveedores or caja. */
  contrapartida: string;
  /** Default account for the net amount. */
  compras: string;
  noGravado: string;
  exento: string;
  /** IVA crédito fiscal account per rate. */
  ivaPorAlicuota: Readonly<Record<string, string>>;
  percepciones: string;
}

export function validarReglasCompras(
  reglas: ReglasCompras,
  plan: PlanDeCuentas,
): { regla: string; cuenta: string }[] {
  const cuentas: [string, string][] = [
    ['contrapartida', reglas.contrapartida],
    ['compras', reglas.compras],
    ['noGravado', reglas.noGravado],
    ['exento', reglas.exento],
    ['percepciones', reglas.percepciones],
    ...Object.entries(reglas.ivaPorAlicuota).map(([a, c]): [string, string] => [`ivaPorAlicuota.${a}`, c]),
  ];
  return cuentas
    .filter(([, c]) => plan.buscar(c)?.imputable !== true)
    .map(([regla, cuenta]) => ({ regla, cuenta }));
}

export const numeroRecibido = (c: Pick<ComprobanteRecibido, 'puntoVenta' | 'numero'>): string =>
  `${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}`;

const descripcion = (c: ComprobanteRecibido): string =>
  `${c.clase === 'FACTURA' ? 'Factura' : 'Nota de Crédito'} ${c.letra}`;

/**
 * Entry of a valid purchase comprobante. Factura: debe net, no gravado, exento, IVA per rate and percepciones;
 * haber the counter-account for the total. Nota de crédito: debe and haber swapped. Zero lines are left out.
 */
export function asientoDeCompra(
  c: ComprobanteRecibido,
  reglas: ReglasCompras,
): { ok: true; asiento: BorradorAsiento } | { ok: false; alicuotaSinCuenta: string } {
  const valor = (s: string): Dec => leerImporte(s) ?? CERO;
  const partes: { cuenta: string; importe: Dec }[] = [
    { cuenta: c.cuentaNeto ?? reglas.compras, importe: valor(c.importes.neto) },
    { cuenta: reglas.noGravado, importe: valor(c.importes.noGravado) },
    { cuenta: reglas.exento, importe: valor(c.importes.exento) },
    { cuenta: reglas.percepciones, importe: valor(c.importes.percepciones) },
  ];
  for (const g of c.importes.iva) {
    const cuenta = reglas.ivaPorAlicuota[g.alicuota];
    if (cuenta === undefined) return { ok: false, alicuotaSinCuenta: g.alicuota };
    partes.push({ cuenta, importe: valor(g.importe) });
  }
  const factura = c.clase === 'FACTURA';
  const linea = (cuenta: string, importe: Dec, alDebe: boolean): LineaAsiento => ({
    cuenta,
    debe: alDebe ? aImporte(importe) : '0.00',
    haber: alDebe ? '0.00' : aImporte(importe),
  });
  return {
    ok: true,
    asiento: {
      fecha: c.fecha,
      concepto: `${descripcion(c)} ${numeroRecibido(c)} ${c.proveedor.razonSocial}`,
      lineas: [
        ...partes.filter((p) => !p.importe.isZero()).map((p) => linea(p.cuenta, p.importe, factura)),
        linea(reglas.contrapartida, valor(c.importes.total), !factura),
      ],
    },
  };
}

export type ProveedorCompra = ComprobanteRecibido['proveedor'];

export const entradaCompra = (id: string, c: ComprobanteRecibido): EntradaIva<ProveedorCompra> => ({
  id,
  fecha: c.fecha,
  comprobante: descripcion(c),
  numero: numeroRecibido(c),
  letra: c.letra,
  notaCredito: c.clase === 'NOTA_CREDITO',
  contraparte: c.proveedor,
  importes: { ...c.importes, otrosTributos: c.importes.percepciones },
});
