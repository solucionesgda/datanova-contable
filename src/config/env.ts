import { isIP } from 'node:net';
import { join } from 'node:path';
import { z } from 'zod';

/**
 * Environment of the service. Secrets (API keys) and data (the database) come from here, never from the repo.
 * The server listens only on this PC unless CONTABLE_PERMITIR_RED=true, like datanova-fiscal.
 */

const esLoopback = (host: string): boolean =>
  host === 'localhost' || host === '::1' || (isIP(host) === 4 && host.startsWith('127.'));

export const Env = z
  .object({
    CONTABLE_DATA_DIR: z.string().min(1),
    CONTABLE_API_KEY: z.string().min(32, 'CONTABLE_API_KEY must have at least 32 characters'),
    CONTABLE_HOST: z.string().min(1).default('127.0.0.1'),
    CONTABLE_PORT: z.coerce.number().int().min(1).max(65535).default(8790),
    CONTABLE_PERMITIR_RED: z.enum(['true', 'false']).default('false'),
    /** Base URL of the local datanova-fiscal, e.g. http://127.0.0.1:8787. Optional: without it, no import. */
    FISCAL_URL: z.url().optional(),
    FISCAL_API_KEY: z.string().min(1).optional(),
  })
  .superRefine((e, ctx) => {
    if (!esLoopback(e.CONTABLE_HOST) && e.CONTABLE_PERMITIR_RED !== 'true')
      ctx.addIssue({
        code: 'custom',
        path: ['CONTABLE_HOST'],
        message: `listening on ${e.CONTABLE_HOST} exposes the API beyond this PC; set CONTABLE_PERMITIR_RED=true to allow it`,
      });
    if ((e.FISCAL_URL === undefined) !== (e.FISCAL_API_KEY === undefined))
      ctx.addIssue({
        code: 'custom',
        path: ['FISCAL_URL'],
        message: 'FISCAL_URL and FISCAL_API_KEY go together',
      });
  });
export type Env = z.infer<typeof Env>;

export const rutaBase = (env: Env): string => join(env.CONTABLE_DATA_DIR, 'contable.sqlite');
