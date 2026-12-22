import type { ComprobanteRecibido, ReglasCompras } from '../src/contable/compras.js';
import type { ReglasImputacion } from '../src/contable/imputacion.js';
import type { Cuenta } from '../src/contable/plan-cuentas.js';
import type {
  ComprobanteEmitido,
  ComprobanteFiscal,
  ListaAutorizados,
} from '../src/integracion/comprobante-fiscal.js';
import { type DocumentoFiscal, totalExacto } from '../src/contable/factura.js';
import type { EmisorFiscal, SaludFiscal } from '../src/integracion/fuente-fiscal.js';
import { ErrorFuenteFiscal, RechazoFiscal } from '../src/integracion/fuente-fiscal.js';

/** Test-only chart of accounts. It is NOT a model chart: the real one comes from the accountant. */
export const PLAN_EJEMPLO: Cuenta[] = [
  { codigo: '1', nombre: 'Activo', tipo: 'ACTIVO', imputable: false },
  { codigo: '1.1', nombre: 'Caja y bancos', tipo: 'ACTIVO', imputable: false },
  { codigo: '1.1.1', nombre: 'Caja', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.1.2', nombre: 'Banco cuenta corriente', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.1.3', nombre: 'Banco caja de ahorro', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.2', nombre: 'Deudores por ventas', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.3', nombre: 'IVA credito fiscal', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.4', nombre: 'Percepciones sufridas', tipo: 'ACTIVO', imputable: true },
  { codigo: '2', nombre: 'Pasivo', tipo: 'PASIVO', imputable: false },
  { codigo: '2.1', nombre: 'IVA debito fiscal', tipo: 'PASIVO', imputable: true },
  { codigo: '2.2', nombre: 'IVA debito fiscal 10,5', tipo: 'PASIVO', imputable: true },
  { codigo: '2.3', nombre: 'Proveedores', tipo: 'PASIVO', imputable: true },
  { codigo: '3', nombre: 'Patrimonio neto', tipo: 'PATRIMONIO_NETO', imputable: false },
  { codigo: '3.1', nombre: 'Capital', tipo: 'PATRIMONIO_NETO', imputable: true },
  { codigo: '4', nombre: 'Ingresos', tipo: 'RESULTADO_POSITIVO', imputable: false },
  { codigo: '4.1', nombre: 'Ventas', tipo: 'RESULTADO_POSITIVO', imputable: true },
  { codigo: '5', nombre: 'Egresos', tipo: 'RESULTADO_NEGATIVO', imputable: false },
  { codigo: '5.1', nombre: 'Gastos generales', tipo: 'RESULTADO_NEGATIVO', imputable: true },
  { codigo: '5.2', nombre: 'Compras de mercaderia', tipo: 'RESULTADO_NEGATIVO', imputable: true },
];

export const linea = (cuenta: string, debe: string, haber: string) => ({ cuenta, debe, haber });

/** Test-only imputation rules over PLAN_EJEMPLO. */
export const REGLAS_EJEMPLO: ReglasImputacion = {
  contrapartida: '1.1.1',
  ventas: '4.1',
  noGravado: '4.1',
  exento: '4.1',
  ivaPorAlicuota: { '21': '2.1', '10.5': '2.2' },
  tributos: '5.1',
};

let secuencia = 0;

/** An authorized Factura B of 100 + 21% IVA, as datanova-fiscal returns it. */
export const comprobante = (cambios: Partial<ComprobanteFiscal> = {}): ComprobanteFiscal => {
  secuencia++;
  return {
    id: `00000000-0000-4000-8000-${String(secuencia).padStart(12, '0')}`,
    clase: 'FACTURA',
    estado: 'AUTORIZADO',
    tipoComprobante: { codigo: 6, descripcion: 'Factura B', letra: 'B' },
    puntoVenta: 1,
    numero: secuencia,
    fecha: '2026-03-10',
    moneda: { codigo: 'PES', cotizacion: '1' },
    receptor: { documentoTipo: 'SIN_IDENTIFICAR', condicionIva: 'CONSUMIDOR_FINAL' },
    importes: {
      neto: '100.00',
      noGravado: '0.00',
      exento: '0.00',
      iva: [{ alicuota: '21', baseImponible: '100.00', importe: '21.00' }],
      ivaTotal: '21.00',
      tributos: '0.00',
      total: '121.00',
    },
    autorizacion: { cae: '12345678901234', vencimiento: '2026-03-20' },
    ...cambios,
  };
};

/** In-memory fiscal feed: the cursor is the position in the list, as rowids would be. */
export class FuenteFiscalFalsa implements EmisorFiscal {
  readonly autorizados: ComprobanteFiscal[] = [];
  pedidos = 0;
  estado: SaludFiscal = {
    estado: 'DEGRADADO',
    ambiente: 'PRODUCCION',
    modoArca: 'wsfe',
    emisor: { cuit: '20000000001', condicionIva: 'MONOTRIBUTO' },
  };
  /** What happens to the next invoices. PIERDE_RESPUESTA: created, but the caller never hears about it. */
  modo: 'AUTORIZA' | 'PENDIENTE' | 'RECHAZA' | 'CAIDO' | 'PIERDE_RESPUESTA' = 'AUTORIZA';
  readonly emitidos = new Map<string, { documento: DocumentoFiscal; c: ComprobanteEmitido }>();

  salud(): Promise<SaludFiscal> {
    return Promise.resolve(this.estado);
  }

  emitir(documento: DocumentoFiscal, clave: string): Promise<ComprobanteEmitido> {
    if (this.modo === 'CAIDO') return Promise.reject(new ErrorFuenteFiscal('down'));
    if (this.modo === 'RECHAZA')
      return Promise.reject(new RechazoFiscal('FECHA_FUERA_DE_MARGEN', 'out of window'));
    const previo = this.emitidos.get(clave);
    if (previo !== undefined) return Promise.resolve(previo.c);
    const total = totalExacto(documento.lineas) ?? '';
    const importes = { ...comprobante().importes, neto: total, iva: [], ivaTotal: '0.00', total };
    const a = comprobante({
      tipoComprobante: { codigo: 11, descripcion: 'Factura C', letra: 'C' },
      fecha: documento.fecha,
      importes,
      referenciaExterna: documento.referenciaExterna,
      qr: { url: 'https://www.arca.gob.ar/fe/qr/?p=x' },
    });
    const pendiente = this.modo === 'PENDIENTE';
    const c: ComprobanteEmitido = {
      id: a.id,
      estado: pendiente ? 'PENDIENTE' : 'AUTORIZADO',
      tipoComprobante: a.tipoComprobante,
      puntoVenta: a.puntoVenta,
      numero: pendiente ? null : a.numero,
      autorizacion: pendiente ? null : a.autorizacion,
      qr: pendiente ? null : { url: 'https://www.arca.gob.ar/fe/qr/?p=x' },
      error: null,
    };
    if (!pendiente) this.autorizados.push(a);
    this.emitidos.set(clave, { documento, c });
    return this.modo === 'PIERDE_RESPUESTA'
      ? Promise.reject(new ErrorFuenteFiscal('timeout'))
      : Promise.resolve(c);
  }

  porReferencia(referencia: string): Promise<ComprobanteEmitido | null> {
    if (this.modo === 'CAIDO') return Promise.reject(new ErrorFuenteFiscal('down'));
    return Promise.resolve(this.emitidos.get(referencia)?.c ?? null);
  }

  autorizadosDesde(desde: number, limite: number): Promise<ListaAutorizados> {
    this.pedidos++;
    const items = this.autorizados.slice(desde, desde + limite);
    return Promise.resolve({ items, siguiente: desde + items.length });
  }
}

/** Test-only purchase rules over PLAN_EJEMPLO. */
export const REGLAS_COMPRAS_EJEMPLO: ReglasCompras = {
  contrapartida: '2.3',
  compras: '5.2',
  noGravado: '5.2',
  exento: '5.2',
  ivaPorAlicuota: { '21': '1.3', '10.5': '1.3' },
  percepciones: '1.4',
};

let numeroCompra = 0;

/** A Factura A from a supplier: 1000 + 21% IVA + 30 percepciones. Fictitious CUIT. */
export const compra = (cambios: Partial<ComprobanteRecibido> = {}): ComprobanteRecibido => {
  numeroCompra++;
  return {
    proveedor: { cuit: '30000000007', razonSocial: 'Proveedor de prueba SA' },
    clase: 'FACTURA',
    letra: 'A',
    puntoVenta: 2,
    numero: numeroCompra,
    fecha: '2026-03-05',
    importes: {
      neto: '1000.00',
      noGravado: '0.00',
      exento: '0.00',
      iva: [{ alicuota: '21', baseImponible: '1000.00', importe: '210.00' }],
      percepciones: '30.00',
      total: '1240.00',
    },
    ...cambios,
  };
};
