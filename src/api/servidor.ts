import { createHash, timingSafeEqual } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Fastify, { type FastifyInstance, type FastifyRequest } from 'fastify';
import { z } from 'zod';
import { TIPOS_CUENTA } from '../contable/plan-cuentas.js';
import { subdiarioIvaCompras } from '../contable/iva-compras.js';
import { subdiarioIvaVentas } from '../contable/iva-ventas.js';
import { posicionIva } from '../contable/posicion-iva.js';
import { libroDiario, mayor, sumasYSaldos } from '../contable/reportes.js';
import type { Db } from '../db/conexion.js';
import { RepositorioCompras } from '../db/repositorio-compras.js';
import { ErrorContable, RepositorioContable } from '../db/repositorio-contable.js';
import { RepositorioIntegracion } from '../db/repositorio-integracion.js';
import { RepositorioTesoreria } from '../db/repositorio-tesoreria.js';
import { PlanInvalidoError } from '../contable/plan-cuentas.js';
import type { FuenteFiscal } from '../integracion/fuente-fiscal.js';
import { ErrorFuenteFiscal } from '../integracion/fuente-fiscal.js';
import { importarDesdeFiscal } from '../integracion/importador.js';
import { MODELOS, buscarModelo } from '../contable/modelos.js';
import { cargarModelo } from '../db/cargar-modelo.js';
import { GASTOS_PERSONALES } from '../contable/modelos.js';
import { resumenGastos } from '../contable/gastos.js';
import { RepositorioGastos } from '../db/repositorio-gastos.js';

/*
 * Local HTTP API (/v1) and the web screens (/). Every /v1 route needs the X-API-Key header. Bodies, keys and
 * headers are never logged. Business rejections are 422 with a `codigo`; nothing here edits or deletes data.
 */

export interface OpcionesServidor {
  db: Db;
  apiKey: string;
  /** Source for importing authorized comprobantes; null when fiscal is not configured. */
  fiscal: FuenteFiscal | null;
  logger?: boolean;
}

class FallaHttp extends Error {
  constructor(
    readonly status: number,
    readonly cuerpo: Record<string, unknown>,
  ) {
    super(String(cuerpo.codigo));
  }
}

const fallar = (status: number, codigo: string, extra: Record<string, unknown> = {}): never => {
  throw new FallaHttp(status, { codigo, ...extra });
};

const leer = <T>(schema: z.ZodType<T>, valor: unknown): T => {
  const r = schema.safeParse(valor);
  if (!r.success)
    fallar(400, 'VALIDACION', {
      errores: r.error.issues.map((i) => ({ campo: i.path.join('.'), mensaje: i.message })),
    });
  return (r as { data: T }).data;
};

/** Business result → 200/201, or 422 with the reason when the domain rejected it. */
const resultado = (r: { ok: boolean }, status = 201) => {
  if (!r.ok) {
    const x = r as Record<string, unknown>;
    fallar(422, 'RECHAZADO', { motivo: x.motivo ?? x.rechazo ?? x.errores });
  }
  return { status, body: r };
};

const Fecha = z.iso.date();
const Importe = z.string().regex(/^(0|[1-9]\d{0,14})\.\d{2}$/, 'canonical amount, e.g. 1234.50');
const Periodo = z.object({ desde: Fecha, hasta: Fecha });
const Linea = z.object({ cuenta: z.string().min(1), debe: Importe, haber: Importe });
const Alicuotas = z.record(z.string().regex(/^\d{1,2}(\.\d{1,2})?$/), z.string().min(1));

const Esquemas = {
  empresa: z.object({ cuit: z.string().regex(/^\d{11}$/), razonSocial: z.string().trim().min(1).max(200) }),
  ejercicio: z.object({ inicio: Fecha, cierre: Fecha }),
  cuentas: z.array(
    z.object({
      codigo: z.string().min(1),
      nombre: z.string().trim().min(1).max(200),
      tipo: z.enum(TIPOS_CUENTA),
      imputable: z.boolean(),
    }),
  ),
  asiento: z.object({
    fecha: Fecha,
    concepto: z.string().trim().min(1).max(300),
    lineas: z.array(Linea).min(2),
  }),
  anulacion: z.object({ fecha: Fecha, concepto: z.string().trim().min(1).max(300) }),
  reglasVentas: z.object({
    contrapartida: z.string().min(1),
    ventas: z.string().min(1),
    noGravado: z.string().min(1),
    exento: z.string().min(1),
    ivaPorAlicuota: Alicuotas,
    tributos: z.string().min(1),
  }),
  reglasCompras: z.object({
    contrapartida: z.string().min(1),
    compras: z.string().min(1),
    noGravado: z.string().min(1),
    exento: z.string().min(1),
    ivaPorAlicuota: Alicuotas,
    percepciones: z.string().min(1),
  }),
  compra: z.object({
    proveedor: z.object({ cuit: z.string(), razonSocial: z.string() }),
    clase: z.enum(['FACTURA', 'NOTA_CREDITO']),
    letra: z.enum(['A', 'B', 'C']),
    puntoVenta: z.number().int(),
    numero: z.number().int(),
    fecha: z.string(),
    importes: z.object({
      neto: z.string(),
      noGravado: z.string(),
      exento: z.string(),
      iva: z.array(z.object({ alicuota: z.string(), baseImponible: z.string(), importe: z.string() })),
      percepciones: z.string(),
      total: z.string(),
    }),
    cuentaNeto: z.string().min(1).optional(),
  }),
  cuentaTesoreria: z.object({
    nombre: z.string().trim().min(1).max(100),
    tipo: z.enum(['CAJA', 'BANCO']),
    cuentaCodigo: z.string().min(1),
  }),
  movimiento: z.object({
    tipo: z.enum(['COBRO', 'PAGO', 'TRANSFERENCIA']),
    fecha: Fecha,
    importe: Importe,
    cuentaTesoreriaId: z.uuid(),
    contrapartida: z.string().min(1),
    concepto: z.string().trim().min(1).max(300),
  }),
  extracto: z.array(
    z.object({
      fecha: Fecha,
      descripcion: z.string().trim().min(1).max(300),
      sentido: z.enum(['ENTRADA', 'SALIDA']),
      importe: Importe,
      referenciaBanco: z.string().min(1).max(100).optional(),
    }),
  ),
  conciliacion: z.object({ extractoLineaId: z.uuid(), asientoId: z.uuid(), orden: z.number().int().min(0) }),
  gasto: z.object({
    fecha: Fecha,
    importe: Importe.refine((v) => v !== '0.00', 'must be more than zero'),
    categoria: z.string().min(1),
    medio: z.string().min(1),
    detalle: z.string().max(200).default(''),
    // Receipt as base64 (photo or PDF). Its real type is checked by content in the repository.
    adjunto: z
      .object({ nombre: z.string().trim().min(1).max(200), base64: z.base64().max(12 * 1024 * 1024) })
      .optional(),
  }),
};

const huella = (s: string): Buffer => createHash('sha256').update(s).digest();

const WEB = new URL('../web/', import.meta.url);
const ARCHIVOS_WEB: Record<string, string> = {
  '/': 'index.html',
  '/app.js': 'app.js',
  '/estilos.css': 'estilos.css',
};
const TIPOS_WEB: Record<string, string> = {
  html: 'text/html; charset=utf-8',
  js: 'text/javascript; charset=utf-8',
  css: 'text/css; charset=utf-8',
};

export function crearServidor(o: OpcionesServidor): FastifyInstance {
  const app = Fastify({
    logger:
      o.logger === true
        ? {
            redact: ['req.headers["x-api-key"]', 'req.headers.authorization'],
            serializers: {
              req: (r: FastifyRequest) => ({ method: r.method, url: r.url.split('?')[0] ?? '' }),
            },
          }
        : false,
    bodyLimit: 2 * 1024 * 1024,
  });
  const contable = new RepositorioContable(o.db);
  const integracion = new RepositorioIntegracion(o.db);
  const compras = new RepositorioCompras(o.db, contable);
  const tesoreria = new RepositorioTesoreria(o.db, contable);
  const gastos = new RepositorioGastos(o.db, contable);
  const clave = huella(o.apiKey);

  // Screens: static files, no data inside; every data call from the page goes to /v1 with the key.
  for (const [ruta, archivo] of Object.entries(ARCHIVOS_WEB)) {
    const contenido = readFileSync(new URL(archivo, WEB));
    const tipo = TIPOS_WEB[archivo.split('.').at(-1) ?? ''] ?? 'text/plain';
    app.get(ruta, (_req, reply) =>
      reply
        .header('content-type', tipo)
        .header('content-security-policy', "default-src 'self'; img-src 'self' blob:; frame-ancestors 'none'")
        .header('x-content-type-options', 'nosniff')
        .send(contenido),
    );
  }

  app.addHook('onRequest', async (req, reply) => {
    if (!req.url.startsWith('/v1/')) return;
    const recibida = req.headers['x-api-key'];
    if (typeof recibida !== 'string' || !timingSafeEqual(huella(recibida), clave))
      return reply.status(401).send({ codigo: 'NO_AUTENTICADO' });
  });

  app.setErrorHandler((e, _req, reply) => {
    const error = e as Error & { code?: string; statusCode?: number };
    if (error instanceof FallaHttp) return reply.status(error.status).send(error.cuerpo);
    if (error instanceof ErrorContable) {
      const status = error.codigo.endsWith('INEXISTENTE')
        ? 404
        : error.codigo === 'PLAN_YA_CARGADO'
          ? 409
          : 422;
      return reply.status(status).send({ codigo: error.codigo });
    }
    if (error instanceof PlanInvalidoError)
      return reply.status(422).send({ codigo: 'PLAN_INVALIDO', problemas: error.problemas });
    if (error instanceof ErrorFuenteFiscal)
      return reply.status(502).send({ codigo: 'FISCAL_NO_DISPONIBLE', detalle: error.message });
    if (error.code === 'SQLITE_CONSTRAINT_UNIQUE') return reply.status(409).send({ codigo: 'DUPLICADO' });
    if (error.statusCode === 400)
      return reply.status(400).send({ codigo: 'VALIDACION', detalle: error.message });
    app.log.error({ err: { name: error.name, message: error.message } }, 'unhandled error');
    return reply.status(500).send({ codigo: 'INTERNO' });
  });
  app.setNotFoundHandler((_req, reply) => reply.status(404).send({ codigo: 'NO_ENCONTRADO' }));

  type Manejador = (
    req: FastifyRequest,
    empresaId: string,
  ) => { status: number; body: unknown } | Promise<{ status: number; body: unknown }>;
  const ruta = (metodo: 'GET' | 'POST', url: string, f: Manejador, bodyLimit?: number): void => {
    app.route({
      method: metodo,
      url: `/v1/empresas/:empresaId${url}`,
      ...(bodyLimit === undefined ? {} : { bodyLimit }),
      handler: async (req, reply) => {
        const { empresaId } = req.params as { empresaId: string };
        if (!contable.existeEmpresa(empresaId)) fallar(404, 'EMPRESA_INEXISTENTE');
        const r = await f(req, empresaId);
        return reply.status(r.status).send(r.body);
      },
    });
  };
  const ok = (body: unknown, status = 200) => ({ status, body });
  const periodo = (req: FastifyRequest) => leer(Periodo, req.query);
  const param = (req: FastifyRequest, nombre: string): string =>
    (req.params as Record<string, string>)[nombre] ?? '';

  // ---- empresas, ejercicios, plan de cuentas
  app.get('/v1/empresas', () => contable.empresas());
  app.post('/v1/empresas', async (req, reply) => {
    const id = contable.crearEmpresa(leer(Esquemas.empresa, req.body));
    return reply.status(201).send({ id });
  });
  app.get('/v1/modelos', () =>
    MODELOS.map((m) => ({ id: m.id, nombre: m.nombre, descripcion: m.descripcion, fuente: m.fuente })),
  );
  ruta('POST', '/modelo', (req, e) => {
    const { modelo: id } = leer(z.object({ modelo: z.string().min(1) }), req.body);
    const modelo = buscarModelo(id);
    if (modelo === undefined) return fallar(404, 'MODELO_INEXISTENTE');
    cargarModelo(o.db, { contable, integracion, compras, tesoreria }, e, modelo);
    return ok({ cuentas: contable.planDeCuentas(e).cuentas, tesoreria: tesoreria.cuentas(e) }, 201);
  });
  ruta('POST', '/gastos-personales', (_req, e) => {
    const existentes = new Set(contable.planDeCuentas(e).cuentas.map((c) => c.codigo));
    const nuevas = GASTOS_PERSONALES.filter((c) => !existentes.has(c.codigo));
    if (nuevas.length > 0) contable.agregarCuentas(e, nuevas);
    return ok(contable.planDeCuentas(e).cuentas, 201);
  });

  // ---- gastos rápidos (pantalla de inicio)
  ruta(
    'POST',
    '/gastos',
    (req, e) => {
      const { adjunto, ...g } = leer(Esquemas.gasto, req.body);
      return resultado(
        gastos.registrar(
          e,
          g,
          adjunto === undefined
            ? undefined
            : { nombre: adjunto.nombre, datos: Buffer.from(adjunto.base64, 'base64') },
        ),
      );
    },
    16 * 1024 * 1024,
  );
  ruta('GET', '/gastos', (req, e) => {
    const p = periodo(req);
    return ok(gastos.gastos(e, p.desde, p.hasta));
  });
  ruta('POST', '/gastos/:gastoId/anulacion', (req, e) => resultado(gastos.anular(e, param(req, 'gastoId'))));
  ruta('GET', '/resumen', (req, e) => {
    const p = periodo(req);
    return ok(resumenGastos(contable.planDeCuentas(e), contable.asientos(e, p.desde, p.hasta)));
  });
  app.get('/v1/empresas/:empresaId/gastos/:gastoId/adjunto', (req, reply) => {
    const { empresaId, gastoId } = req.params as { empresaId: string; gastoId: string };
    const a = gastos.adjunto(empresaId, gastoId);
    if (a === undefined) return reply.status(404).send({ codigo: 'ADJUNTO_INEXISTENTE' });
    return reply
      .header('content-type', a.tipo)
      .header('content-disposition', 'inline')
      .header('content-security-policy', "default-src 'none'; sandbox")
      .header('x-content-type-options', 'nosniff')
      .send(a.datos);
  });

  ruta('GET', '/ejercicios', (_req, e) => ok(contable.ejercicios(e)));
  ruta('POST', '/ejercicios', (req, e) =>
    ok({ id: contable.abrirEjercicio(e, leer(Esquemas.ejercicio, req.body)) }, 201),
  );
  ruta('POST', '/ejercicios/:ejercicioId/cierre', (req, e) => {
    contable.cerrarEjercicioDeEmpresa(e, param(req, 'ejercicioId'));
    return ok({ cerrado: true }, 201);
  });
  ruta('GET', '/cuentas', (_req, e) => ok(contable.planDeCuentas(e).cuentas));
  ruta('POST', '/cuentas', (req, e) => {
    contable.agregarCuentas(e, leer(Esquemas.cuentas, req.body));
    return ok(contable.planDeCuentas(e).cuentas, 201);
  });

  // ---- asientos y reportes
  ruta('POST', '/asientos', (req, e) =>
    resultado(contable.registrarAsiento(e, leer(Esquemas.asiento, req.body), { tipo: 'MANUAL' })),
  );
  ruta('POST', '/asientos/:asientoId/anulacion', (req, e) => {
    const a = leer(Esquemas.anulacion, req.body);
    return resultado(contable.anularAsiento(e, param(req, 'asientoId'), a.fecha, a.concepto));
  });
  ruta('GET', '/diario', (req, e) => {
    const p = periodo(req);
    return ok(libroDiario(contable.asientos(e, p.desde, p.hasta)));
  });
  ruta('GET', '/mayor', (req, e) => {
    const q = leer(Periodo.extend({ cuenta: z.string().min(1) }), req.query);
    return ok(mayor(contable.asientos(e, q.desde, q.hasta), q.cuenta));
  });
  ruta('GET', '/sumas-y-saldos', (req, e) => {
    const p = periodo(req);
    return ok(sumasYSaldos(contable.planDeCuentas(e), contable.asientos(e, p.desde, p.hasta)));
  });

  // ---- ventas desde fiscal
  ruta('GET', '/reglas-ventas', (_req, e) => ok(integracion.reglasVigentes(e) ?? null));
  ruta('POST', '/reglas-ventas', (req, e) =>
    ok({ version: integracion.guardarReglas(e, leer(Esquemas.reglasVentas, req.body)) }, 201),
  );
  ruta('POST', '/importaciones-fiscal', async (_req, e) => {
    if (o.fiscal === null) fallar(422, 'FISCAL_NO_CONFIGURADO');
    return ok(
      await importarDesdeFiscal({ fuente: o.fiscal as FuenteFiscal, contable, integracion, empresaId: e }),
    );
  });
  ruta('GET', '/iva-ventas', (req, e) => {
    const p = periodo(req);
    return ok(subdiarioIvaVentas(integracion.comprobantes(e, p.desde, p.hasta)));
  });

  // ---- compras
  ruta('GET', '/reglas-compras', (_req, e) => ok(compras.reglasVigentes(e) ?? null));
  ruta('POST', '/reglas-compras', (req, e) =>
    ok({ version: compras.guardarReglas(e, leer(Esquemas.reglasCompras, req.body)) }, 201),
  );
  ruta('POST', '/compras', (req, e) => {
    const c = leer(Esquemas.compra, req.body);
    const { cuentaNeto, ...resto } = c;
    return resultado(compras.registrar(e, cuentaNeto === undefined ? resto : { ...resto, cuentaNeto }));
  });
  ruta('GET', '/compras', (req, e) => {
    const p = periodo(req);
    return ok(compras.vigentes(e, p.desde, p.hasta));
  });
  ruta('POST', '/compras/:compraId/anulacion', (req, e) =>
    resultado(compras.anular(e, param(req, 'compraId'), leer(z.object({ fecha: Fecha }), req.body).fecha)),
  );
  ruta('GET', '/iva-compras', (req, e) => {
    const p = periodo(req);
    return ok(subdiarioIvaCompras(compras.vigentes(e, p.desde, p.hasta)));
  });
  ruta('GET', '/posicion-iva', (req, e) => {
    const p = periodo(req);
    return ok(
      posicionIva(
        subdiarioIvaVentas(integracion.comprobantes(e, p.desde, p.hasta)),
        subdiarioIvaCompras(compras.vigentes(e, p.desde, p.hasta)),
      ),
    );
  });

  // ---- tesorería
  ruta('GET', '/tesoreria/cuentas', (_req, e) => ok(tesoreria.cuentas(e)));
  ruta('POST', '/tesoreria/cuentas', (req, e) =>
    resultado(tesoreria.crearCuenta(e, leer(Esquemas.cuentaTesoreria, req.body))),
  );
  ruta('POST', '/tesoreria/movimientos', (req, e) =>
    resultado(tesoreria.registrarMovimiento(e, leer(Esquemas.movimiento, req.body))),
  );
  ruta('POST', '/tesoreria/cuentas/:cuentaId/extracto', (req, e) => {
    const lineas = leer(Esquemas.extracto, req.body).map(({ referenciaBanco, ...l }) =>
      referenciaBanco === undefined ? l : { ...l, referenciaBanco },
    );
    return resultado(tesoreria.cargarExtracto(e, param(req, 'cuentaId'), lineas));
  });
  ruta('GET', '/tesoreria/cuentas/:cuentaId/conciliacion', (req, e) => {
    const q = leer(z.object({ hasta: Fecha }), req.query);
    return resultado(tesoreria.conciliacion(e, param(req, 'cuentaId'), q.hasta), 200);
  });
  ruta('POST', '/tesoreria/conciliaciones', (req, e) => {
    const c = leer(Esquemas.conciliacion, req.body);
    return resultado(tesoreria.conciliar(e, c.extractoLineaId, { asientoId: c.asientoId, orden: c.orden }));
  });
  ruta('POST', '/tesoreria/conciliaciones/:id/anulacion', (req) =>
    resultado(tesoreria.desconciliar(leer(z.coerce.number().int().min(1), param(req, 'id')))),
  );

  return app;
}
