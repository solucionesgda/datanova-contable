import { type ComprobanteRecibido, type ProveedorCompra, entradaCompra } from './compras.js';
import { type SubdiarioIva, armarSubdiario } from './libros-iva.js';

/** Subdiario de IVA compras from the purchases in force. `otrosTributos` holds the percepciones. */
export const subdiarioIvaCompras = (
  compras: readonly { id: string; comprobante: ComprobanteRecibido }[],
): SubdiarioIva<ProveedorCompra> => armarSubdiario(compras.map((c) => entradaCompra(c.id, c.comprobante)));
