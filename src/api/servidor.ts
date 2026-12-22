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
import { RepositorioFacturas } from '../db/repositorio-facturas.js';
import { RepositorioIntegracion } from '../db/repositorio-integracion.js';
import { RepositorioTesoreria } from '../db/repositorio-tesoreria.js';
import { PlanInvalidoError } from '../contable/plan-cuentas.js';
import type { EmisorFiscal } from '../integracion/fuente-fiscal.js';
import { ErrorFuenteFiscal } from '../integracion/fuente-fiscal.js';
import { ErrorFacturacion, Facturacion } from '../integracion/facturacion.js';
import { importarDesdeFiscal } from '../integracion/importador.js';
import { MODELOS, buscarModelo } from '../contable/modelos.js';
import { cargarModelo } from '../db/cargar-modelo.js';
import { GASTOS_PERSONALES } from '../contable/modelos.js';
import { resumenGastos } from '../contable/gastos.js';
import { RepositorioGastos } from '../db/repositorio-gastos.js';
import { RepositorioPlanificacion } from '../db/repositorio-planificacion.js';
import { compararMeses, estadoPresupuestos } from '../contable/planificacion.js';
import { interpretarExtracto } from '../contable/extracto-texto.js';
import { PdfIlegibleError, textoDePdf } from '../importacion/pdf.js';

/*
 * Local HTTP API (/v1) and the web screens (/). Every /v1 route needs the X-API-Key header. Bodies, keys and
 * headers are never logged. Business rejections are 422 with a `codigo`; nothing here edits or deletes data.
 */

export interface OpcionesServidor {
  db: Db;
  apiKey: string;
  /** datanova-fiscal, to issue invoices and import authorized comprobantes; null when not configured. */
  fiscal: EmisorFiscal | null;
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
const Mes = z.string().regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'month, e.g. 2026-12');
const ImportePositivo = Importe.refine((v) => v !== '0.00', 'must be more than zero');
const Sentido = z.enum(['ENTRADA', 'SALIDA']);
const ColumnasExtracto = z.object({
  fecha: z.number().int().min(0),
  descripcion: z.number().int().min(0),
  importe: z.number().int().min(0).optional(),
  importe2: z.number().int().min(0).optional(),
  debito: z.number().int().min(0).optional(),
  credito: z.number().int().min(0).optional(),
});
/** Today in this PC's time zone, for due dates when the screen does not send it. */
const hoyLocal = (): string => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const finDeMes = (mes: string): string => {
  const [a, m] = mes.split('-').map(Number);
  return `${mes}-${String(new Date(Date.UTC(a ?? 0, m ?? 0, 0)).getUTCDate()).padStart(2, '0')}`;
};
const mesAnterior = (mes: string): string => {
  const [a = 0, m = 1] = mes.split('-').map(Number);
  return m === 1 ? `${String(a - 1)}-12` : `${String(a)}-${String(m - 1).padStart(2, '0')}`;
};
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
  presupuesto: z.object({ categoria: z.string().min(1), tope: Importe }),
  fijo: z.object({
    nombre: z.string().trim().min(1).max(100),
    categoria: z.string().min(1),
    medio: z.string().min(1),
    importe: ImportePositivo,
    dia: z.number().int().min(1).max(28),
    desde: Mes,
    cuotas: z.number().int().min(1).max(120).nullable().default(null),
  }),
  pagoFijo: z.object({ mes: Mes, fecha: Fecha, importe: ImportePositivo.optional() }),
  meta: z.object({
    nombre: z.string().trim().min(1).max(100),
    objetivo: ImportePositivo,
    fechaLimite: Fecha.nullable().default(null),
  }),
  movimientoMeta: z.object({
    tipo: z.enum(['APORTE', 'RETIRO']),
    importe: ImportePositivo,
    fecha: Fecha,
    medio: z.string().min(1),
  }),
  vistaPrevia: z.object({
    medio: z.string().min(1),
    texto: z
      .string()
      .min(1)
      .max(4 * 1024 * 1024)
      .optional(),
    // A statement PDF as base64 (text PDFs only, not scanned images).
    pdf: z
      .base64()
      .max(8 * 1024 * 1024)
      .optional(),
    columnas: ColumnasExtracto.optional(),
    positivos: Sentido.optional(),
  }),
  importacion: z.object({
    medio: z.string().min(1),
    lineas: z
      .array(
        z.object({
          linea: z.number().int().min(0),
          fecha: Fecha,
          descripcion: z.string().trim().min(1).max(200),
          importe: ImportePositivo,
          sentido: Sentido,
          categoria: z.string().min(1),
          fijoId: z.uuid().optional(),
        }),
      )
      .min(1)
      .max(5000),
  }),
  factura: z.object({
    // Made by the screen and sent again on a retry: it is the Idempotency-Key in fiscal.
    id: z.uuid(),
    /** Total the person saw and confirmed. */
    total: ImportePositivo,
    pedido: z
      .object({
        fecha: Fecha,
        concepto: z.enum(['PRODUCTOS', 'SERVICIOS', 'PRODUCTOS_Y_SERVICIOS']),
        periodoServicio: z.object({ desde: Fecha, hasta: Fecha }).optional(),
        vencimientoPago: Fecha.optional(),
        receptor: z.object({
          documentoTipo: z.enum(['CUIT', 'CUIL', 'DNI', 'SIN_IDENTIFICAR']),
          documentoNumero: z
            .string()
            .regex(/^\d{7,11}$/)
            .optional(),
          razonSocial: z.string().trim().min(1).max(200).optional(),
          domicilio: z.string().trim().min(1).max(300).optional(),
          condicionIva: z.enum(['CONSUMIDOR_FINAL', 'RESPONSABLE_INSCRIPTO', 'MONOTRIBUTO', 'EXENTO']),
        }),
        lineas: z
          .array(
            z.object({
              descripcion: z.string().trim().min(1).max(200),
              cantidad: z.string().regex(/^\d{1,9}(\.\d{1,6})?$/),
              precioUnitario: ImportePositivo,
            }),
          )
          .min(1)
          .max(50),
      })
      .strict(),
  }),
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
  const plan = new RepositorioPlanificacion(o.db, contable, gastos);
  const facturacion = new Facturacion({
    fiscal: o.fiscal,
    contable,
    integracion,
    facturas: new RepositorioFacturas(o.db),
  });
  const resumenDelMes = (e: string, mes: string) =>
    resumenGastos(contable.planDeCuentas(e), contable.asientos(e, `${mes}-01`, finDeMes(mes)));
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
    if (error instanceof ErrorFacturacion)
      return reply
        .status(
          error.codigo === 'FACTURA_INEXISTENTE' ? 404 : error.codigo === 'FACTURA_YA_PEDIDA' ? 409 : 422,
        )
        .send({ codigo: error.codigo });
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

  // ---- presupuestos, fijos y cuotas, metas, comparación e importación de resúmenes
  const qMes = (req: FastifyRequest) => leer(z.object({ mes: Mes, hoy: Fecha.optional() }), req.query);
  ruta('GET', '/presupuestos', (req, e) => {
    const { mes } = qMes(req);
    return ok(estadoPresupuestos(plan.presupuestos(e), resumenDelMes(e, mes).porCategoria));
  });
  ruta('POST', '/presupuestos', (req, e) => {
    const p = leer(Esquemas.presupuesto, req.body);
    return resultado(plan.fijarPresupuesto(e, p.categoria, p.tope));
  });
  ruta('GET', '/fijos', (req, e) => {
    const q = qMes(req);
    return ok(plan.fijosDelMes(e, q.mes, q.hoy ?? hoyLocal()));
  });
  ruta('POST', '/fijos', (req, e) => resultado(plan.crearFijo(e, leer(Esquemas.fijo, req.body))));
  ruta('POST', '/fijos/:fijoId/baja', (req, e) =>
    resultado(plan.darDeBajaFijo(e, param(req, 'fijoId'), leer(z.object({ desde: Mes }), req.body).desde)),
  );
  ruta('POST', '/fijos/:fijoId/pago', (req, e) => {
    const p = leer(Esquemas.pagoFijo, req.body);
    return resultado(
      plan.pagarFijo(e, param(req, 'fijoId'), p.mes, {
        fecha: p.fecha,
        ...(p.importe === undefined ? {} : { importe: p.importe }),
      }),
    );
  });
  ruta('GET', '/metas', (req, e) =>
    ok(plan.metas(e, leer(z.object({ hoy: Fecha.optional() }), req.query).hoy ?? hoyLocal())),
  );
  ruta('POST', '/metas', (req, e) => resultado(plan.crearMeta(e, leer(Esquemas.meta, req.body))));
  ruta('POST', '/metas/:metaId/movimientos', (req, e) =>
    resultado(plan.moverMeta(e, param(req, 'metaId'), leer(Esquemas.movimientoMeta, req.body))),
  );
  ruta('GET', '/comparacion', (req, e) => {
    const { mes } = qMes(req);
    return ok({
      mes,
      anterior: mesAnterior(mes),
      filas: compararMeses(
        resumenDelMes(e, mes).porCategoria,
        resumenDelMes(e, mesAnterior(mes)).porCategoria,
      ),
    });
  });
  ruta(
    'POST',
    '/importaciones/vista-previa',
    async (req, e) => {
      const v = leer(Esquemas.vistaPrevia, req.body);
      let texto = v.texto;
      if (v.pdf !== undefined) {
        try {
          texto = await textoDePdf(Buffer.from(v.pdf, 'base64'));
        } catch (error) {
          if (error instanceof PdfIlegibleError) return fallar(422, 'PDF_ILEGIBLE');
          throw error;
        }
      }
      if (texto === undefined)
        return fallar(400, 'VALIDACION', { errores: [{ campo: 'texto', mensaje: 'texto o pdf' }] });
      const r = interpretarExtracto(texto, {
        ...(v.columnas === undefined ? {} : { columnas: v.columnas }),
        ...(v.positivos === undefined ? {} : { positivos: v.positivos }),
      });
      return ok({ ...r, filas: plan.vistaPrevia(e, v.medio, r.filas) });
    },
    6 * 1024 * 1024,
  );
  ruta(
    'POST',
    '/importaciones',
    (req, e) => {
      const i = leer(Esquemas.importacion, req.body);
      return resultado(plan.importar(e, i.medio, i.lineas));
    },
    6 * 1024 * 1024,
  );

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

  // ---- facturar (emite en datanova-fiscal y registra el ingreso)
  ruta('GET', '/facturacion', async (_req, e) => ok(await facturacion.estado(e)));
  ruta('GET', '/facturas', async (req, e) => {
    const p = periodo(req);
    return ok(await facturacion.listar(e, p.desde, p.hasta));
  });
  ruta('POST', '/facturas', async (req, e) => {
    const f = leer(Esquemas.factura, req.body);
    return ok(await facturacion.emitir(e, f.id, f.pedido, f.total), 201);
  });
  ruta('POST', '/facturas/:facturaId/reenvio', async (req, e) =>
    ok(await facturacion.reenviar(e, param(req, 'facturaId'))),
  );
  ruta('POST', '/facturas/:facturaId/descarte', async (req, e) =>
    ok(await facturacion.descartar(e, param(req, 'facturaId'))),
  );

  // ---- ventas desde fiscal
  ruta('GET', '/reglas-ventas', (_req, e) => ok(integracion.reglasVigentes(e) ?? null));
  ruta('POST', '/reglas-ventas', (req, e) =>
    ok({ version: integracion.guardarReglas(e, leer(Esquemas.reglasVentas, req.body)) }, 201),
  );
  ruta('POST', '/importaciones-fiscal', async (_req, e) => {
    if (o.fiscal === null) fallar(422, 'FISCAL_NO_CONFIGURADO');
    return ok(
      await importarDesdeFiscal({ fuente: o.fiscal as EmisorFiscal, contable, integracion, empresaId: e }),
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
