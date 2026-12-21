import { ListaAutorizados } from './comprobante-fiscal.js';

/** Where authorized comprobantes come from: datanova-fiscal's GET /v1/autorizados. */
export interface FuenteFiscal {
  autorizadosDesde(desde: number, limite: number): Promise<ListaAutorizados>;
}

export class ErrorFuenteFiscal extends Error {
  override readonly name = 'ErrorFuenteFiscal';
}

/**
 * HTTP client for a local datanova-fiscal. The API key comes from configuration (environment), never from
 * the repo, and is never logged.
 */
export class ClienteFiscalHttp implements FuenteFiscal {
  constructor(
    private readonly urlBase: string,
    private readonly apiKey: string,
    private readonly timeoutMs = 10_000,
  ) {}

  async autorizadosDesde(desde: number, limite: number): Promise<ListaAutorizados> {
    const url = new URL('/v1/autorizados', this.urlBase);
    url.searchParams.set('desde', String(desde));
    url.searchParams.set('limite', String(limite));
    let res: Response;
    try {
      res = await fetch(url, {
        headers: { 'X-API-Key': this.apiKey, accept: 'application/json' },
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch (e) {
      throw new ErrorFuenteFiscal(
        `datanova-fiscal unreachable: ${e instanceof Error ? e.message : String(e)}`,
      );
    }
    if (!res.ok) throw new ErrorFuenteFiscal(`datanova-fiscal answered HTTP ${String(res.status)}`);
    const r = ListaAutorizados.safeParse(await res.json());
    if (!r.success)
      throw new ErrorFuenteFiscal(`Unexpected response from datanova-fiscal: ${r.error.message}`);
    return r.data;
  }
}
