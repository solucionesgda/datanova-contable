import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearServidor } from '../../src/api/servidor.js';
import { Env } from '../../src/config/env.js';
import { abrirBase } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import {
  FuenteFiscalFalsa,
  PLAN_EJEMPLO,
  REGLAS_COMPRAS_EJEMPLO,
  REGLAS_EJEMPLO,
  compra,
  comprobante,
} from '../plan-ejemplo.js';
import { pdfConTexto } from '../importacion/pdf-ejemplo.js';

const CLAVE = 'k'.repeat(40);
let app: FastifyInstance;
let fuente: FuenteFiscalFalsa;

const llamar = async (method: 'GET' | 'POST', url: string, body?: unknown, clave: string | null = CLAVE) => {
  const res = await app.inject({
    method,
    url,
    headers: clave === null ? {} : { 'x-api-key': clave },
    ...(body === undefined ? {} : { payload: body as object }),
  });
  return {
    status: res.statusCode,
    body: res.json<Record<string, unknown> & unknown[]>(),
    headers: res.headers,
  };
};

const prepararEmpresa = async (): Promise<string> => {
  const e = await llamar('POST', '/v1/empresas', { cuit: '20000000001', razonSocial: 'Empresa de prueba' });
  const id = e.body.id as string;
  await llamar('POST', `/v1/empresas/${id}/ejercicios`, { inicio: '2026-01-01', cierre: '2026-12-31' });
  await llamar('POST', `/v1/empresas/${id}/cuentas`, PLAN_EJEMPLO);
  return id;
};

beforeEach(() => {
  const db = abrirBase(':memory:');
  migrar(db);
  fuente = new FuenteFiscalFalsa();
  app = crearServidor({ db, apiKey: CLAVE, fiscal: fuente });
});
afterEach(async () => {
  await app.close();
});

describe('API /v1', () => {
  it('requires the API key on every /v1 route', async () => {
    expect((await llamar('GET', '/v1/empresas', undefined, null)).status).toBe(401);
    expect((await llamar('GET', '/v1/empresas', undefined, 'otra')).status).toBe(401);
    expect((await llamar('GET', '/v1/empresas')).status).toBe(200);
  });

  it('serves the screens with a strict content security policy and no data', async () => {
    for (const url of ['/', '/app.js', '/estilos.css']) {
      const res = await app.inject({ method: 'GET', url });
      expect(res.statusCode).toBe(200);
      expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    }
    expect((await app.inject({ method: 'GET', url: '/' })).body).toContain('Mis cuentas');
  });

  it('runs the books end to end: entry, journal, ledger, trial balance and reversal', async () => {
    const e = await prepararEmpresa();
    const base = `/v1/empresas/${e}`;
    const a = await llamar('POST', `${base}/asientos`, {
      fecha: '2026-02-01',
      concepto: 'Aporte',
      lineas: [
        { cuenta: '1.1.2', debe: '1000.00', haber: '0.00' },
        { cuenta: '3.1', debe: '0.00', haber: '1000.00' },
      ],
    });
    expect(a.status).toBe(201);
    const p = 'desde=2026-01-01&hasta=2026-12-31';
    expect((await llamar('GET', `${base}/diario?${p}`)).body).toMatchObject({ totalDebe: '1000.00' });
    expect((await llamar('GET', `${base}/mayor?${p}&cuenta=1.1`)).body).toMatchObject({ saldo: '1000.00' });
    expect((await llamar('GET', `${base}/sumas-y-saldos?${p}`)).body).toMatchObject({
      totales: { debe: '1000.00', haber: '1000.00' },
    });
    const asiento = (a.body as unknown as { asiento: { id: string } }).asiento;
    const anul = await llamar('POST', `${base}/asientos/${asiento.id}/anulacion`, {
      fecha: '2026-02-02',
      concepto: 'Error',
    });
    expect(anul.status).toBe(201);
    expect((await llamar('GET', `${base}/mayor?${p}&cuenta=1.1.2`)).body).toMatchObject({ saldo: '0.00' });
  });

  it('answers validation, business and missing-resource errors with a code', async () => {
    const e = await prepararEmpresa();
    const descuadrado = await llamar('POST', `/v1/empresas/${e}/asientos`, {
      fecha: '2026-02-01',
      concepto: 'x',
      lineas: [
        { cuenta: '1.1.2', debe: '1.00', haber: '0.00' },
        { cuenta: '3.1', debe: '0.00', haber: '2.00' },
      ],
    });
    expect(descuadrado).toMatchObject({
      status: 422,
      body: { codigo: 'RECHAZADO', motivo: [{ codigo: 'DESCUADRADO' }] },
    });
    expect((await llamar('POST', `/v1/empresas/${e}/asientos`, { fecha: 'ayer' })).body).toMatchObject({
      codigo: 'VALIDACION',
    });
    expect((await llamar('GET', '/v1/empresas/no-existe/cuentas')).status).toBe(404);
    expect((await llamar('POST', '/v1/empresas', { cuit: '20000000001', razonSocial: 'Otra' })).status).toBe(
      409,
    );
    expect(
      (await llamar('POST', `/v1/empresas/${e}/ejercicios`, { inicio: '2026-06-01', cierre: '2027-05-31' }))
        .body,
    ).toEqual({
      codigo: 'EJERCICIOS_SUPERPUESTOS',
    });
    expect(
      (
        await llamar('POST', `/v1/empresas/${e}/cuentas`, [
          { codigo: '1.1.1.1', nombre: 'x', tipo: 'ACTIVO', imputable: true },
        ])
      ).body,
    ).toMatchObject({
      codigo: 'PLAN_INVALIDO',
    });
  });

  it('imports from fiscal, loads purchases and reports IVA', async () => {
    const e = await prepararEmpresa();
    const base = `/v1/empresas/${e}`;
    expect((await llamar('POST', `${base}/importaciones-fiscal`)).body).toMatchObject({
      detenido: { motivo: { tipo: 'SIN_REGLAS' } },
    });
    await llamar('POST', `${base}/reglas-ventas`, REGLAS_EJEMPLO);
    await llamar('POST', `${base}/reglas-compras`, REGLAS_COMPRAS_EJEMPLO);
    fuente.autorizados.push(comprobante());
    expect((await llamar('POST', `${base}/importaciones-fiscal`)).body).toEqual({
      importados: 1,
      yaRegistrados: 0,
      cursor: 1,
    });
    expect((await llamar('POST', `${base}/compras`, compra())).status).toBe(201);
    const p = 'desde=2026-01-01&hasta=2026-12-31';
    expect((await llamar('GET', `${base}/iva-ventas?${p}`)).body).toMatchObject({
      totales: { iva: { '21': '21.00' } },
    });
    expect((await llamar('GET', `${base}/iva-compras?${p}`)).body).toMatchObject({
      totales: { iva: { '21': '210.00' } },
    });
    expect((await llamar('GET', `${base}/posicion-iva?${p}`)).body).toMatchObject([
      { mes: '2026-03', saldo: '-189.00' },
    ]);
  });

  it('says so when fiscal is not configured', async () => {
    const db = abrirBase(':memory:');
    migrar(db);
    await app.close();
    app = crearServidor({ db, apiKey: CLAVE, fiscal: null });
    const e = await prepararEmpresa();
    expect((await llamar('POST', `/v1/empresas/${e}/importaciones-fiscal`)).body).toEqual({
      codigo: 'FISCAL_NO_CONFIGURADO',
    });
  });

  it('handles treasury and reconciliation', async () => {
    const e = await prepararEmpresa();
    const base = `/v1/empresas/${e}/tesoreria`;
    const banco = (
      await llamar('POST', `${base}/cuentas`, { nombre: 'Banco', tipo: 'BANCO', cuentaCodigo: '1.1.2' })
    ).body.valor as string;
    const mov = await llamar('POST', `${base}/movimientos`, {
      tipo: 'COBRO',
      fecha: '2026-03-01',
      importe: '500.00',
      cuentaTesoreriaId: banco,
      contrapartida: '1.2',
      concepto: 'Cobro',
    });
    expect(mov.status).toBe(201);
    await llamar('POST', `${base}/cuentas/${banco}/extracto`, [
      {
        fecha: '2026-03-02',
        descripcion: 'Deposito',
        sentido: 'ENTRADA',
        importe: '500.00',
        referenciaBanco: 'R1',
      },
    ]);
    const c = (await llamar('GET', `${base}/cuentas/${banco}/conciliacion?hasta=2026-03-31`)).body.valor as {
      sugerencias: { extractoId: string; libro: string }[];
    };
    const s = c.sugerencias[0];
    if (s === undefined) throw new Error('no suggestion');
    const [asientoId, orden] = s.libro.split('#');
    const r = await llamar('POST', `${base}/conciliaciones`, {
      extractoLineaId: s.extractoId,
      asientoId,
      orden: Number(orden),
    });
    expect(r.status).toBe(201);
    expect((await llamar('POST', `${base}/conciliaciones/${String(r.body.valor)}/anulacion`)).status).toBe(
      201,
    );
  });
  it('loads the monotributo model into an empty company, all at once, and only once', async () => {
    const modelos = await llamar('GET', '/v1/modelos');
    expect(modelos.body.map((m) => (m as { id: string }).id)).toEqual(['monotributo-servicios']);
    const e = await llamar('POST', '/v1/empresas', { cuit: '20000000001', razonSocial: 'Empresa de prueba' });
    const id = e.body.id as string;
    const base = `/v1/empresas/${id}`;

    expect((await llamar('POST', `${base}/modelo`, { modelo: 'otro' })).status).toBe(404);
    const r = await llamar('POST', `${base}/modelo`, { modelo: 'monotributo-servicios' });
    expect(r.status).toBe(201);
    expect((await llamar('GET', `${base}/reglas-ventas`)).body).toMatchObject({ contrapartida: '1.2.01' });
    expect((await llamar('GET', `${base}/reglas-compras`)).body).toMatchObject({ contrapartida: '2.1.01' });
    expect((await llamar('GET', `${base}/tesoreria/cuentas`)).body).toHaveLength(3);

    const otra = await llamar('POST', `${base}/modelo`, { modelo: 'monotributo-servicios' });
    expect(otra).toMatchObject({ status: 409, body: { codigo: 'PLAN_YA_CARGADO' } });

    // And the company works end to end: a Factura C from fiscal is booked with the model's rules.
    await llamar('POST', `${base}/ejercicios`, { inicio: '2026-01-01', cierre: '2026-12-31' });
    fuente.autorizados.push(
      comprobante({
        tipoComprobante: { codigo: 11, descripcion: 'Factura C', letra: 'C' },
        importes: {
          neto: '500.00',
          noGravado: '0.00',
          exento: '0.00',
          iva: [],
          ivaTotal: '0.00',
          tributos: '0.00',
          total: '500.00',
        },
      }),
    );
    expect((await llamar('POST', `${base}/importaciones-fiscal`)).body).toMatchObject({ importados: 1 });
    const ss = await llamar('GET', `${base}/sumas-y-saldos?desde=2026-01-01&hasta=2026-12-31`);
    expect(JSON.stringify(ss.body)).toContain('4.1.01');
  });

  it('does not load a model over an existing chart', async () => {
    const id = await prepararEmpresa();
    const r = await llamar('POST', `/v1/empresas/${id}/modelo`, { modelo: 'monotributo-servicios' });
    expect(r.status).toBe(409);
    expect((await llamar('GET', `/v1/empresas/${id}/tesoreria/cuentas`)).body).toEqual([]);
  });
  it('loads expenses from the home screen, with the receipt, and summarizes the month', async () => {
    const e = await llamar('POST', '/v1/empresas', { cuit: '20000000001', razonSocial: 'Prueba' });
    const base = `/v1/empresas/${e.body.id as string}`;
    await llamar('POST', `${base}/modelo`, { modelo: 'monotributo-servicios' });
    await llamar('POST', `${base}/ejercicios`, { inicio: '2026-01-01', cierre: '2026-12-31' });
    const pdf = Buffer.from('%PDF-1.4 ticket').toString('base64');
    const g = await llamar('POST', `${base}/gastos`, {
      fecha: '2026-12-05',
      importe: '15000.00',
      categoria: '5.9.01',
      medio: '1.1.01',
      detalle: 'Súper',
      adjunto: { nombre: 'ticket.pdf', base64: pdf },
    });
    expect(g.status).toBe(201);
    const id = (g.body as unknown as { valor: { id: string } }).valor.id;
    expect(
      (
        await llamar('POST', `${base}/gastos`, {
          fecha: '2026-12-05',
          importe: '0.00',
          categoria: '5.9.01',
          medio: '1.1.01',
        })
      ).status,
    ).toBe(400);

    const adj = await app.inject({
      method: 'GET',
      url: `${base}/gastos/${id}/adjunto`,
      headers: { 'x-api-key': CLAVE },
    });
    expect(adj.headers['content-type']).toBe('application/pdf');
    expect(adj.headers['content-security-policy']).toContain('sandbox');
    expect(adj.body).toBe('%PDF-1.4 ticket');
    expect((await app.inject({ method: 'GET', url: `${base}/gastos/${id}/adjunto` })).statusCode).toBe(401);

    const r = await llamar('GET', `${base}/resumen?desde=2026-12-01&hasta=2026-12-31`);
    expect(r.body).toMatchObject({
      gastos: '15000.00',
      porCategoria: [{ codigo: '5.9.01', total: '15000.00' }],
    });
    expect((await llamar('POST', `${base}/gastos/${id}/anulacion`)).status).toBe(201);
    expect((await llamar('GET', `${base}/resumen?desde=2026-12-01&hasta=2026-12-31`)).body).toMatchObject({
      gastos: '0.00',
    });
  });

  it('adds the personal categories to an existing chart only once', async () => {
    const id = await prepararEmpresa();
    const primera = await llamar('POST', `/v1/empresas/${id}/gastos-personales`);
    expect(primera.status).toBe(201);
    const segunda = await llamar('POST', `/v1/empresas/${id}/gastos-personales`);
    expect(segunda.body).toHaveLength(primera.body.length);
  });
  it('plans: budgets, fixed expenses, goals, month comparison and statement import', async () => {
    const e = await llamar('POST', '/v1/empresas', { cuit: '20000000001', razonSocial: 'Prueba' });
    const base = `/v1/empresas/${e.body.id as string}`;
    await llamar('POST', `${base}/modelo`, { modelo: 'monotributo-servicios' });
    await llamar('POST', `${base}/ejercicios`, { inicio: '2026-01-01', cierre: '2026-12-31' });
    await llamar('POST', `${base}/gastos`, {
      fecha: '2026-11-05',
      importe: '10000.00',
      categoria: '5.9.06',
      medio: '1.1.01',
    });
    await llamar('POST', `${base}/gastos`, {
      fecha: '2026-12-05',
      importe: '18000.00',
      categoria: '5.9.06',
      medio: '1.1.01',
    });

    expect(
      (await llamar('POST', `${base}/presupuestos`, { categoria: '5.9.06', tope: '20000.00' })).status,
    ).toBe(201);
    expect((await llamar('GET', `${base}/presupuestos?mes=2026-12`)).body).toMatchObject([
      { categoria: '5.9.06', estado: 'CERCA' },
    ]);
    expect((await llamar('GET', `${base}/comparacion?mes=2026-12`)).body).toMatchObject({
      anterior: '2026-11',
      filas: [{ codigo: '5.9.06', diferencia: '8000.00' }],
    });

    const f = await llamar('POST', `${base}/fijos`, {
      nombre: 'Alquiler',
      categoria: '5.9.03',
      medio: '1.1.02',
      importe: '350000.00',
      dia: 10,
      desde: '2026-12',
    });
    const fijoId = (f.body as unknown as { valor: { id: string } }).valor.id;
    expect((await llamar('GET', `${base}/fijos?mes=2026-12&hoy=2026-12-08`)).body).toMatchObject([
      { estado: 'VENCE_PRONTO', cuota: null },
    ]);
    expect(
      (await llamar('POST', `${base}/fijos/${fijoId}/pago`, { mes: '2026-12', fecha: '2026-12-09' })).status,
    ).toBe(201);

    const m = await llamar('POST', `${base}/metas`, { nombre: 'Moto', objetivo: '1000000.00' });
    const metaId = (m.body as unknown as { valor: string }).valor;
    await llamar('POST', `${base}/metas/${metaId}/movimientos`, {
      tipo: 'APORTE',
      importe: '100000.00',
      fecha: '2026-12-22',
      medio: '1.1.02',
    });
    expect((await llamar('GET', `${base}/metas?hoy=2026-12-22`)).body).toMatchObject([
      { avance: { porcentaje: '10' } },
    ]);

    const texto =
      'Fecha\tDescripción\tCaja de ahorro\tCuenta corriente\tSaldo total\n15/12/2026\tDEBITO AUTOMATICO NETFLIX\t-9.000,00\t\t1.000,00';
    const vista = await llamar('POST', `${base}/importaciones/vista-previa`, { medio: '1.1.02', texto });
    expect(vista.body).toMatchObject({
      perfil: 'santander',
      filas: [{ importe: '9000.00', sentido: 'SALIDA', yaImportada: false }],
    });
    const fila = (vista.body as unknown as { filas: Record<string, unknown>[] }).filas[0] ?? {};
    const imp = await llamar('POST', `${base}/importaciones`, {
      medio: '1.1.02',
      lineas: [
        {
          linea: fila.linea,
          fecha: fila.fecha,
          descripcion: fila.descripcion,
          importe: fila.importe,
          sentido: fila.sentido,
          categoria: '5.9.06',
        },
      ],
    });
    expect(imp.body).toMatchObject({ valor: { importadas: 1 } });
    const pdfMacro = pdfConTexto([
      { x: 40, y: 700, texto: 'Fecha' },
      { x: 110, y: 700, texto: 'Comprobante' },
      { x: 190, y: 700, texto: 'Detalle de la transacción' },
      { x: 420, y: 700, texto: 'Pesos' },
      { x: 500, y: 700, texto: 'Dólares' },
      { x: 40, y: 680, texto: '03/12/26' },
      { x: 190, y: 680, texto: 'SUPERMERCADO' },
      { x: 420, y: 680, texto: '45.320,50' },
    ]);
    expect(
      (
        await llamar('POST', `${base}/importaciones/vista-previa`, {
          medio: '2.3.01',
          pdf: Buffer.from(pdfMacro).toString('base64'),
        })
      ).body,
    ).toMatchObject({ perfil: 'macro', filas: [{ importe: '45320.50', sentido: 'SALIDA' }] });
    expect(
      (
        await llamar('POST', `${base}/importaciones/vista-previa`, {
          medio: '1.1.02',
          pdf: Buffer.from('no').toString('base64'),
        })
      ).body,
    ).toMatchObject({ codigo: 'PDF_ILEGIBLE' });
  });
});

describe('Env', () => {
  const base = { CONTABLE_DATA_DIR: '/tmp/x', CONTABLE_API_KEY: CLAVE };
  it('listens on this PC only unless allowed, and pairs the fiscal settings', () => {
    expect(Env.parse(base).CONTABLE_HOST).toBe('127.0.0.1');
    expect(Env.safeParse({ ...base, CONTABLE_HOST: '0.0.0.0' }).success).toBe(false);
    expect(Env.safeParse({ ...base, CONTABLE_HOST: '0.0.0.0', CONTABLE_PERMITIR_RED: 'true' }).success).toBe(
      true,
    );
    expect(Env.safeParse({ ...base, FISCAL_URL: 'http://127.0.0.1:8787' }).success).toBe(false);
    expect(Env.safeParse({ ...base, CONTABLE_API_KEY: 'corta' }).success).toBe(false);
  });
});
