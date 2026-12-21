import { z } from 'zod';

/**
 * The part of datanova-fiscal's `Comprobante` (contract /v1, openapi/v1.yaml in that repo) that the ledger
 * uses. Fiscal is the source of truth: amounts are taken as final and never recalculated here.
 * Unknown fields are ignored so fiscal can add fields without breaking this side.
 */

const Importe = z.string().regex(/^\d{1,13}\.\d{2}$/);

export const ComprobanteFiscal = z.object({
  id: z.uuid(),
  clase: z.enum(['FACTURA', 'NOTA_CREDITO']),
  estado: z.literal('AUTORIZADO'),
  tipoComprobante: z.object({
    codigo: z.number().int(),
    descripcion: z.string(),
    letra: z.enum(['A', 'B', 'C']),
  }),
  puntoVenta: z.number().int().min(1),
  numero: z.number().int().min(1),
  fecha: z.iso.date(),
  moneda: z.object({ codigo: z.string(), cotizacion: z.string() }),
  receptor: z.object({
    documentoTipo: z.string(),
    documentoNumero: z.string().optional(),
    razonSocial: z.string().optional(),
    condicionIva: z.string(),
  }),
  importes: z.object({
    neto: Importe,
    noGravado: Importe,
    exento: Importe,
    iva: z.array(z.object({ alicuota: z.string(), baseImponible: Importe, importe: Importe })),
    ivaTotal: Importe,
    tributos: Importe,
    total: Importe,
  }),
  autorizacion: z.object({ cae: z.string(), vencimiento: z.string() }),
});
export type ComprobanteFiscal = z.infer<typeof ComprobanteFiscal>;

export const ListaAutorizados = z.object({
  items: z.array(ComprobanteFiscal),
  siguiente: z.number().int().min(0),
});
export type ListaAutorizados = z.infer<typeof ListaAutorizados>;

/** Number as printed on the comprobante: punto de venta (5 digits) - número (8 digits). */
export const numeroCompleto = (c: Pick<ComprobanteFiscal, 'puntoVenta' | 'numero'>): string =>
  `${String(c.puntoVenta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}`;
