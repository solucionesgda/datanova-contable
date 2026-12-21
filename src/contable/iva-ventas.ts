import { type ComprobanteFiscal, numeroCompleto } from '../integracion/comprobante-fiscal.js';
import { type EntradaIva, type SubdiarioIva, armarSubdiario } from './libros-iva.js';

/** Subdiario de IVA ventas from the comprobantes received from datanova-fiscal. */

export type ReceptorVenta = ComprobanteFiscal['receptor'];

export const entradaVenta = (c: ComprobanteFiscal): EntradaIva<ReceptorVenta> => ({
  id: c.id,
  fecha: c.fecha,
  comprobante: c.tipoComprobante.descripcion,
  numero: numeroCompleto(c),
  letra: c.tipoComprobante.letra,
  notaCredito: c.clase === 'NOTA_CREDITO',
  contraparte: c.receptor,
  importes: { ...c.importes, otrosTributos: c.importes.tributos },
});

export const subdiarioIvaVentas = (comprobantes: readonly ComprobanteFiscal[]): SubdiarioIva<ReceptorVenta> =>
  armarSubdiario(comprobantes.map(entradaVenta));
