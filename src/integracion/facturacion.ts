import { type PedidoFactura, documentoFiscal, totalExacto } from '../contable/factura.js';
import { validarReglas } from '../contable/imputacion.js';
import type { RepositorioContable } from '../db/repositorio-contable.js';
import type { FacturaPedida, RepositorioFacturas } from '../db/repositorio-facturas.js';
import type { RepositorioIntegracion } from '../db/repositorio-integracion.js';
import { type ComprobanteEmitido, numeroCompleto } from './comprobante-fiscal.js';
import { type EmisorFiscal, ErrorFuenteFiscal, RechazoFiscal, type SaludFiscal } from './fuente-fiscal.js';
import { type ResultadoImportacion, importarDesdeFiscal } from './importador.js';

/**
 * Invoicing from the screens: checks, sends the request to datanova-fiscal and books the authorized invoice.
 *
 * An authorized invoice is final, so everything that can be checked is checked before sending: that fiscal
 * issues for THIS company's CUIT, that the total is the one the person confirmed, and that the invoice can be
 * booked afterwards. The request is stored before it is sent; its id is the Idempotency-Key.
 */

export type CodigoFacturacion =
  | 'FISCAL_NO_CONFIGURADO'
  | 'FISCAL_DESACTUALIZADO'
  | 'FISCAL_CON_PROBLEMAS'
  | 'EMISOR_DE_OTRO_CUIT'
  | 'EMISOR_NO_SOPORTADO'
  | 'TOTAL_CON_FRACCION_DE_CENTAVO'
  | 'TOTAL_DISTINTO_DEL_CONFIRMADO'
  | 'SIN_EJERCICIO_PARA_LA_FECHA'
  | 'SIN_REGLAS'
  | 'REGLAS_INVALIDAS'
  | 'FACTURA_YA_PEDIDA'
  | 'FACTURA_YA_EMITIDA'
  | 'FACTURA_DESCARTADA'
  | 'FACTURA_INEXISTENTE';

export class ErrorFacturacion extends Error {
  override readonly name = 'ErrorFacturacion';
  constructor(readonly codigo: CodigoFacturacion) {
    super(codigo);
  }
}

/** SIN_ENVIAR: fiscal does not have it. DESCONOCIDO: fiscal did not answer, so nobody knows yet. */
export type EstadoFactura = 'SIN_ENVIAR' | 'DESCONOCIDO' | 'DESCARTADA' | ComprobanteEmitido['estado'];

export interface VistaFactura {
  id: string;
  fecha: string;
  cliente: string;
  detalle: string;
  total: string;
  estado: EstadoFactura;
  /** True once its entry is in the books. */
  registrada: boolean;
  comprobante: {
    tipo: string;
    numero: string;
    cae: string;
    vencimientoCae: string;
    qr: string | null;
  } | null;
  problema: { codigo: string; detalle: string } | null;
}

type ComprobanteVisto = Pick<
  ComprobanteEmitido,
  'tipoComprobante' | 'puntoVenta' | 'numero' | 'autorizacion' | 'qr'
>;

const datosComprobante = (c: ComprobanteVisto): VistaFactura['comprobante'] =>
  c.numero === null || c.autorizacion === null
    ? null
    : {
        tipo: c.tipoComprobante.descripcion,
        numero: numeroCompleto({ puntoVenta: c.puntoVenta, numero: c.numero }),
        cae: c.autorizacion.cae,
        vencimientoCae: c.autorizacion.vencimiento,
        qr: c.qr?.url ?? null,
      };

/** The reason a person can act on: ARCA's own words when it sent any. */
const problemaDe = (c: ComprobanteEmitido): VistaFactura['problema'] => {
  if (c.error === null) return null;
  const arca = [...(c.error.arca?.errores ?? []), ...(c.error.arca?.observaciones ?? [])];
  return {
    codigo: c.error.codigo,
    detalle:
      arca.length > 0 ? arca.map((m) => `${m.mensaje} (${String(m.codigo)})`).join(' · ') : c.error.title,
  };
};

const vista = (f: FacturaPedida, c: ComprobanteEmitido | null | 'SIN_RESPUESTA'): VistaFactura => {
  const { receptor, lineas } = f.documento;
  const base = {
    id: f.id,
    fecha: f.fecha,
    cliente: receptor.razonSocial ?? receptor.documentoNumero ?? 'Consumidor final',
    detalle: lineas.map((l) => l.descripcion).join(', '),
    total: f.total,
    registrada: f.registrado !== null,
    comprobante: null,
    problema: null,
  };
  if (f.registrado !== null)
    return {
      ...base,
      estado: 'AUTORIZADO',
      comprobante: datosComprobante({ ...f.registrado, qr: f.registrado.qr ?? null }),
    };
  if (f.descarte !== null) return { ...base, estado: 'DESCARTADA', problema: f.descarte };
  if (c === 'SIN_RESPUESTA') return { ...base, estado: 'DESCONOCIDO' };
  if (c === null) return { ...base, estado: 'SIN_ENVIAR' };
  return { ...base, estado: c.estado, comprobante: datosComprobante(c), problema: problemaDe(c) };
};

/** Real invoices only: a test one (homologación or mock) has no fiscal validity and must not reach the books. */
export const esReal = (s: Pick<SaludFiscal, 'ambiente' | 'modoArca'>): boolean =>
  s.ambiente === 'PRODUCCION' && s.modoArca === 'wsfe';

export class Facturacion {
  constructor(
    private readonly o: {
      fiscal: EmisorFiscal | null;
      contable: RepositorioContable;
      integracion: RepositorioIntegracion;
      facturas: RepositorioFacturas;
    },
  ) {}

  private fiscal(): EmisorFiscal {
    if (this.o.fiscal === null) throw new ErrorFacturacion('FISCAL_NO_CONFIGURADO');
    return this.o.fiscal;
  }

  /** Whether this company can invoice right now; throws the reason when it cannot. */
  async estado(empresaId: string): Promise<{ real: boolean }> {
    const s = await this.fiscal().salud();
    if (s.emisor === undefined) throw new ErrorFacturacion('FISCAL_DESACTUALIZADO');
    if (s.emisor.cuit !== this.o.contable.empresas().find((e) => e.id === empresaId)?.cuit)
      throw new ErrorFacturacion('EMISOR_DE_OTRO_CUIT');
    // A Responsable Inscripto needs an IVA rate per line, which this form does not ask for.
    if (s.emisor.condicionIva === 'RESPONSABLE_INSCRIPTO') throw new ErrorFacturacion('EMISOR_NO_SOPORTADO');
    if (s.estado === 'ERROR') throw new ErrorFacturacion('FISCAL_CON_PROBLEMAS');
    return { real: esReal(s) };
  }

  async emitir(
    empresaId: string,
    id: string,
    pedido: PedidoFactura,
    totalConfirmado: string,
  ): Promise<{ factura: VistaFactura; registro: ResultadoImportacion | null }> {
    const total = totalExacto(pedido.lineas);
    if (total === null) throw new ErrorFacturacion('TOTAL_CON_FRACCION_DE_CENTAVO');
    if (total !== totalConfirmado) throw new ErrorFacturacion('TOTAL_DISTINTO_DEL_CONFIRMADO');
    this.exigirRegistrable(empresaId, pedido.fecha);
    const { real } = await this.estado(empresaId);
    // Same id again (a double click): the stored request is the one that counts, see reenviar().
    if (this.o.facturas.obtener(empresaId, id) !== undefined) throw new ErrorFacturacion('FACTURA_YA_PEDIDA');
    this.o.facturas.guardar(empresaId, documentoFiscal(id, pedido), total);
    return this.enviar(empresaId, id, real);
  }

  /** Sends a stored request again with the same Idempotency-Key: fiscal never issues it twice. */
  async reenviar(empresaId: string, id: string) {
    const f = this.exigirPendiente(empresaId, id);
    this.exigirRegistrable(empresaId, f.fecha);
    const { real } = await this.estado(empresaId);
    return this.enviar(empresaId, id, real);
  }

  /** Gives up on a request that fiscal does not have. Needs fiscal's answer: without it, it may exist. */
  async descartar(empresaId: string, id: string): Promise<VistaFactura> {
    this.exigirPendiente(empresaId, id);
    if ((await this.fiscal().porReferencia(id)) !== null) throw new ErrorFacturacion('FACTURA_YA_EMITIDA');
    this.o.facturas.descartar(id, 'DESCARTADA', '');
    return vista(this.exigir(empresaId, id), null);
  }

  /** Requests of the period with their current state, asking fiscal only for those not settled here. */
  async listar(empresaId: string, desde: string, hasta: string): Promise<VistaFactura[]> {
    return Promise.all(
      this.o.facturas.listar(empresaId, desde, hasta).map(async (f) => {
        if (f.registrado !== null || f.descarte !== null) return vista(f, null);
        if (this.o.fiscal === null) return vista(f, 'SIN_RESPUESTA');
        try {
          return vista(f, await this.o.fiscal.porReferencia(f.id));
        } catch (e) {
          if (!(e instanceof ErrorFuenteFiscal)) throw e;
          return vista(f, 'SIN_RESPUESTA');
        }
      }),
    );
  }

  private exigir(empresaId: string, id: string): FacturaPedida {
    const f = this.o.facturas.obtener(empresaId, id);
    if (f === undefined) throw new ErrorFacturacion('FACTURA_INEXISTENTE');
    return f;
  }

  private exigirPendiente(empresaId: string, id: string): FacturaPedida {
    const f = this.exigir(empresaId, id);
    if (f.descarte !== null) throw new ErrorFacturacion('FACTURA_DESCARTADA');
    if (f.registrado !== null) throw new ErrorFacturacion('FACTURA_YA_EMITIDA');
    return f;
  }

  /** The invoice will need an open fiscal year and valid rules; find out before issuing it, not after. */
  private exigirRegistrable(empresaId: string, fecha: string): void {
    const abierto = this.o.contable
      .ejercicios(empresaId)
      .some((e) => !e.cerrado && e.inicio <= fecha && fecha <= e.cierre);
    if (!abierto) throw new ErrorFacturacion('SIN_EJERCICIO_PARA_LA_FECHA');
    const reglas = this.o.integracion.reglasVigentes(empresaId);
    if (reglas === undefined) throw new ErrorFacturacion('SIN_REGLAS');
    if (validarReglas(reglas, this.o.contable.planDeCuentas(empresaId)).length > 0)
      throw new ErrorFacturacion('REGLAS_INVALIDAS');
  }

  private async enviar(
    empresaId: string,
    id: string,
    real: boolean,
  ): Promise<{ factura: VistaFactura; registro: ResultadoImportacion | null }> {
    const f = this.exigir(empresaId, id);
    let c: ComprobanteEmitido;
    try {
      c = await this.fiscal().emitir(f.documento, id);
    } catch (e) {
      if (e instanceof RechazoFiscal) {
        this.o.facturas.descartar(id, e.codigo, e.detalle);
        return { factura: vista(this.exigir(empresaId, id), null), registro: null };
      }
      // The answer was lost: it may or may not have been registered. The list finds out by reference.
      if (e instanceof ErrorFuenteFiscal) return { factura: vista(f, 'SIN_RESPUESTA'), registro: null };
      throw e;
    }
    if (c.estado !== 'AUTORIZADO' || !real) return { factura: vista(f, c), registro: null };
    let registro: ResultadoImportacion | null = null;
    try {
      registro = await importarDesdeFiscal({
        fuente: this.fiscal(),
        contable: this.o.contable,
        integracion: this.o.integracion,
        empresaId,
      });
    } catch (e) {
      // Issued but not booked yet: the next import books it. Never report the invoice itself as failed.
      if (!(e instanceof ErrorFuenteFiscal)) throw e;
    }
    return { factura: vista(this.exigir(empresaId, id), c), registro };
  }
}
