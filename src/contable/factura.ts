import { CERO, D, aImporte } from './decimal.js';

/**
 * An invoice as the person writes it on the home screen, and the `DocumentoAFacturar` that datanova-fiscal
 * expects (contract /v1, openapi/v1.yaml in that repo). Fiscal chooses the comprobante type and computes the
 * final amounts. Only issuers of Factura C (monotributo, exento) are supported: no IVA rate is asked for.
 */
export interface PedidoFactura {
  fecha: string;
  concepto: 'PRODUCTOS' | 'SERVICIOS' | 'PRODUCTOS_Y_SERVICIOS';
  periodoServicio?: { desde: string; hasta: string } | undefined;
  vencimientoPago?: string | undefined;
  receptor: {
    documentoTipo: 'CUIT' | 'CUIL' | 'DNI' | 'SIN_IDENTIFICAR';
    documentoNumero?: string | undefined;
    razonSocial?: string | undefined;
    domicilio?: string | undefined;
    condicionIva: 'CONSUMIDOR_FINAL' | 'RESPONSABLE_INSCRIPTO' | 'MONOTRIBUTO' | 'EXENTO';
  };
  lineas: { descripcion: string; cantidad: string; precioUnitario: string }[];
}

export interface DocumentoFiscal extends PedidoFactura {
  referenciaExterna: string;
  preciosIncluyenIva: true;
}

/**
 * Exact total of the lines, or null when it does not land on whole cents. The person confirms this total
 * before an invoice that cannot be deleted, so it is never a rounded guess of what fiscal will compute.
 */
export function totalExacto(lineas: PedidoFactura['lineas']): string | null {
  const total = lineas.reduce((t, l) => t.plus(new D(l.cantidad).times(l.precioUnitario)), CERO);
  return total.decimalPlaces() > 2 ? null : aImporte(total);
}

export const documentoFiscal = (id: string, p: PedidoFactura): DocumentoFiscal => ({
  referenciaExterna: id,
  ...p,
  preciosIncluyenIva: true,
});
