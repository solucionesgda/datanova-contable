import { z } from 'zod';
import type { DocumentoFiscal } from '../contable/factura.js';
import { ComprobanteEmitido, ListaAutorizados } from './comprobante-fiscal.js';

/** Where authorized comprobantes come from: datanova-fiscal's GET /v1/autorizados. */
export interface FuenteFiscal {
  autorizadosDesde(desde: number, limite: number): Promise<ListaAutorizados>;
}

/** datanova-fiscal as an issuer: the same source, plus creating invoices and following them. */
export interface EmisorFiscal extends FuenteFiscal {
  salud(): Promise<SaludFiscal>;
  /** Creates the invoice, or returns the existing one when `clave` was already used for it. */
  emitir(documento: DocumentoFiscal, clave: string): Promise<ComprobanteEmitido>;
  porReferencia(referencia: string): Promise<ComprobanteEmitido | null>;
}

export const SaludFiscal = z.object({
  estado: z.enum(['OK', 'DEGRADADO', 'ERROR']),
  ambiente: z.enum(['HOMOLOGACION', 'PRODUCCION']),
  modoArca: z.enum(['mock', 'wsfe']),
  /** Missing in versions of fiscal older than this feature. */
  emisor: z
    .object({
      cuit: z.string(),
      condicionIva: z.enum(['RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO']),
    })
    .optional(),
});
export type SaludFiscal = z.infer<typeof SaludFiscal>;

/** No usable answer from fiscal: whatever was asked may or may not have happened. */
export class ErrorFuenteFiscal extends Error {
  override readonly name = 'ErrorFuenteFiscal';

  constructor(
    message: string,
    /** FISCAL_CLAVE_RECHAZADA: the service is up, but FISCAL_API_KEY is not its key. */
    readonly codigo: 'FISCAL_NO_DISPONIBLE' | 'FISCAL_CLAVE_RECHAZADA' = 'FISCAL_NO_DISPONIBLE',
  ) {
    super(message);
  }
}

const errorHttp = (status: number): ErrorFuenteFiscal =>
  new ErrorFuenteFiscal(
    `datanova-fiscal answered HTTP ${String(status)}`,
    status === 401 ? 'FISCAL_CLAVE_RECHAZADA' : 'FISCAL_NO_DISPONIBLE',
  );

/** Fiscal answered and refused the request, so no comprobante was created. */
export class RechazoFiscal extends Error {
  override readonly name = 'RechazoFiscal';
  constructor(
    readonly codigo: string,
    readonly detalle: string,
  ) {
    super(codigo);
  }
}

const Problema = z.object({
  codigo: z.string(),
  title: z.string(),
  errores: z.array(z.object({ campo: z.string(), mensaje: z.string() })).optional(),
});

/** Refusals that say nothing about the invoice itself: the same request may work later. */
const NO_ES_RECHAZO = new Set(['NO_AUTENTICADO', 'IDEMPOTENCIA_EN_CURSO', 'IDEMPOTENCIA_CONFLICTO']);

/** Seconds fiscal may wait for ARCA before answering PENDIENTE (Prefer: wait, at most 30). */
const ESPERA_ARCA_S = 20;

/**
 * HTTP client for a local datanova-fiscal. The API key comes from configuration (environment), never from
 * the repo, and is never logged.
 */
export class ClienteFiscalHttp implements EmisorFiscal {
  constructor(
    private readonly urlBase: string,
    private readonly apiKey: string,
    private readonly timeoutMs = 10_000,
  ) {}

  private async pedir(
    url: URL,
    init: { method?: string; headers?: Record<string, string>; body?: string } = {},
    timeoutMs = this.timeoutMs,
  ): Promise<{ status: number; ok: boolean; cuerpo: unknown }> {
    try {
      const res = await fetch(url, {
        ...init,
        headers: { 'X-API-Key': this.apiKey, accept: 'application/json', ...init.headers },
        signal: AbortSignal.timeout(timeoutMs),
      });
      // The body is read here so that a cut or a non-JSON answer is also "no usable answer".
      return { status: res.status, ok: res.ok, cuerpo: await res.json() };
    } catch (e) {
      throw new ErrorFuenteFiscal(
        `datanova-fiscal unreachable: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
  }

  private leer<T>(schema: z.ZodType<T>, cuerpo: unknown): T {
    const r = schema.safeParse(cuerpo);
    if (!r.success)
      throw new ErrorFuenteFiscal(`Unexpected response from datanova-fiscal: ${r.error.message}`);
    return r.data;
  }

  async autorizadosDesde(desde: number, limite: number): Promise<ListaAutorizados> {
    const url = new URL('/v1/autorizados', this.urlBase);
    url.searchParams.set('desde', String(desde));
    url.searchParams.set('limite', String(limite));
    const r = await this.pedir(url);
    if (!r.ok) throw errorHttp(r.status);
    return this.leer(ListaAutorizados, r.cuerpo);
  }

  async salud(): Promise<SaludFiscal> {
    const r = await this.pedir(new URL('/v1/salud', this.urlBase));
    // 503 carries the same body, with estado ERROR.
    if (!r.ok && r.status !== 503) throw errorHttp(r.status);
    return this.leer(SaludFiscal, r.cuerpo);
  }

  async emitir(documento: DocumentoFiscal, clave: string): Promise<ComprobanteEmitido> {
    const r = await this.pedir(
      new URL('/v1/comprobantes', this.urlBase),
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'Idempotency-Key': clave,
          Prefer: `wait=${String(ESPERA_ARCA_S)}`,
        },
        body: JSON.stringify(documento),
      },
      this.timeoutMs + ESPERA_ARCA_S * 1000,
    );
    if (r.ok) return this.leer(ComprobanteEmitido, r.cuerpo);
    const p = Problema.safeParse(r.cuerpo);
    if (r.status >= 500 || !p.success || NO_ES_RECHAZO.has(p.data.codigo)) throw errorHttp(r.status);
    const campos = (p.data.errores ?? []).map((e) => `${e.campo}: ${e.mensaje}`).join('; ');
    throw new RechazoFiscal(p.data.codigo, campos === '' ? p.data.title : campos);
  }

  async porReferencia(referencia: string): Promise<ComprobanteEmitido | null> {
    const url = new URL('/v1/comprobantes', this.urlBase);
    url.searchParams.set('referenciaExterna', referencia);
    const r = await this.pedir(url);
    if (!r.ok) throw errorHttp(r.status);
    return this.leer(z.object({ items: z.array(ComprobanteEmitido) }), r.cuerpo).items[0] ?? null;
  }
}
