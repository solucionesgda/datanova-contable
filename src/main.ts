import { Env, rutaBase } from './config/env.js';
import { crearServidor } from './api/servidor.js';
import { abrirBase } from './db/conexion.js';
import { migrar } from './db/migrador.js';
import { ClienteFiscalHttp } from './integracion/fuente-fiscal.js';

/** Entry point: validates the environment, migrates the database and serves the API and the screens. */
async function main(): Promise<void> {
  const r = Env.safeParse(process.env);
  if (!r.success) {
    // Only variable names and messages: never the values, which include API keys.
    for (const i of r.error.issues) console.error(`Configuration error in ${i.path.join('.')}: ${i.message}`);
    process.exit(1);
  }
  const env = r.data;
  const db = abrirBase(rutaBase(env));
  const m = migrar(db);
  const fiscal =
    env.FISCAL_URL !== undefined && env.FISCAL_API_KEY !== undefined
      ? new ClienteFiscalHttp(env.FISCAL_URL, env.FISCAL_API_KEY)
      : null;
  const app = crearServidor({ db, apiKey: env.CONTABLE_API_KEY, fiscal, logger: true });
  const cerrar = async (): Promise<void> => {
    await app.close();
    db.close();
    process.exit(0);
  };
  process.on('SIGINT', () => void cerrar());
  process.on('SIGTERM', () => void cerrar());
  await app.listen({ host: env.CONTABLE_HOST, port: env.CONTABLE_PORT });
  app.log.info({ migraciones: m.versionActual, fiscal: fiscal !== null }, 'datanova-contable ready');
}

void main();
