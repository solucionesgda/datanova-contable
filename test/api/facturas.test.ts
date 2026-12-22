import { randomUUID } from 'node:crypto';
import type { FastifyInstance } from 'fastify';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { crearServidor } from '../../src/api/servidor.js';
import { type Db, abrirBase } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { FuenteFiscalFalsa } from '../plan-ejemplo.js';

const CLAVE = 'k'.repeat(40);
const PERIODO = 'desde=2026-01-01&hasta=2026-12-31';
let db: Db;
let app: FastifyInstance;
let fiscal: FuenteFiscalFalsa;
let base: string;

const llamar = async (method: 'GET' | 'POST', url: string, body?: object) => {
  const res = await app.inject({
    method,
    url: `${base}${url}`,
    headers: { 'x-api-key': CLAVE },
    ...(body === undefined ? {} : { payload: body }),
  });
  return { status: res.statusCode, body: res.json<Record<string, unknown>>() };
};

const pedido = (cambios: object = {}) => ({
  id: randomUUID() as string,
  total: '37500.50',
  pedido: {
    fecha: '2026-12-22',
    concepto: 'SERVICIOS',
    periodoServicio: { desde: '2026-12-01', hasta: '2026-12-22' },
    vencimientoPago: '2026-12-30',
    receptor: { documentoTipo: 'SIN_IDENTIFICAR', condicionIva: 'CONSUMIDOR_FINAL' },
    lineas: [
      { descripcion: 'Soporte', cantidad: '2.5', precioUnitario: '15000.00' },
      { descripcion: 'Envío', cantidad: '1', precioUnitario: '0.50' },
    ],
    ...cambios,
  },
});
const ingresos = async () => (await llamar('GET', `/resumen?${PERIODO}`)).body.ingresos;
const lista = async () =>
  (await llamar('GET', `/facturas?${PERIODO}`)).body as unknown as Record<string, unknown>[];

beforeEach(async () => {
  db = abrirBase(':memory:');
  migrar(db);
  fiscal = new FuenteFiscalFalsa();
  app = crearServidor({ db, apiKey: CLAVE, fiscal });
  base = '/v1';
  const e = await llamar('POST', '/empresas', { cuit: '20000000001', razonSocial: 'Prueba' });
  base = `/v1/empresas/${e.body.id as string}`;
  await llamar('POST', '/modelo', { modelo: 'monotributo-servicios' });
  await llamar('POST', '/ejercicios', { inicio: '2026-01-01', cierre: '2026-12-31' });
});
afterEach(async () => {
  await app.close();
});

describe('invoicing from the screens', () => {
  it('issues the invoice in fiscal and books it as income in the same step', async () => {
    const p = pedido();
    const r = await llamar('POST', '/facturas', p);
    expect(r).toMatchObject({
      status: 201,
      body: {
        factura: {
          estado: 'AUTORIZADO',
          registrada: true,
          total: '37500.50',
          comprobante: { tipo: 'Factura C' },
        },
        registro: { importados: 1 },
      },
    });
    expect(await ingresos()).toBe('37500.50');
    expect(fiscal.emitidos.get(p.id)?.documento).toMatchObject({
      referenciaExterna: p.id,
      preciosIncluyenIva: true,
    });
    expect(await lista()).toMatchObject([{ id: p.id, estado: 'AUTORIZADO', registrada: true }]);
  });

  it('never issues twice for the same id', async () => {
    const p = pedido();
    const [a, b] = await Promise.all([llamar('POST', '/facturas', p), llamar('POST', '/facturas', p)]);
    expect([a.status, b.status].sort()).toEqual([201, 409]);
    expect(fiscal.autorizados).toHaveLength(1);
  });

  it('recovers when the answer is lost: the list finds it and a retry does not duplicate it', async () => {
    fiscal.modo = 'PIERDE_RESPUESTA';
    const p = pedido();
    expect((await llamar('POST', '/facturas', p)).body).toMatchObject({ factura: { estado: 'DESCONOCIDO' } });
    expect(await lista()).toMatchObject([{ estado: 'AUTORIZADO', registrada: false }]);
    expect((await llamar('POST', `/facturas/${p.id}/descarte`)).body).toEqual({
      codigo: 'FACTURA_YA_EMITIDA',
    });
    fiscal.modo = 'AUTORIZA';
    expect((await llamar('POST', `/facturas/${p.id}/reenvio`)).body).toMatchObject({
      factura: { estado: 'AUTORIZADO', registrada: true },
    });
    expect(fiscal.autorizados).toHaveLength(1);
    expect(await ingresos()).toBe('37500.50');
  });

  it('keeps an invoice that never reached fiscal, to retry or discard it', async () => {
    fiscal.modo = 'CAIDO';
    const p = pedido();
    await llamar('POST', '/facturas', p);
    expect(await lista()).toMatchObject([{ estado: 'DESCONOCIDO' }]);
    expect((await llamar('POST', `/facturas/${p.id}/descarte`)).status).toBe(502);
    fiscal.modo = 'AUTORIZA';
    expect(await lista()).toMatchObject([{ estado: 'SIN_ENVIAR' }]);
    expect((await llamar('POST', `/facturas/${p.id}/descarte`)).body).toMatchObject({ estado: 'DESCARTADA' });
    expect((await llamar('POST', `/facturas/${p.id}/reenvio`)).body).toEqual({
      codigo: 'FACTURA_DESCARTADA',
    });
    expect(fiscal.autorizados).toHaveLength(0);
  });

  it('shows a refusal and a pending invoice without booking anything', async () => {
    fiscal.modo = 'RECHAZA';
    expect((await llamar('POST', '/facturas', pedido())).body).toMatchObject({
      factura: { estado: 'DESCARTADA', problema: { codigo: 'FECHA_FUERA_DE_MARGEN' } },
    });
    fiscal.modo = 'PENDIENTE';
    expect((await llamar('POST', '/facturas', pedido())).body).toMatchObject({
      factura: { estado: 'PENDIENTE', comprobante: null },
      registro: null,
    });
    expect(await ingresos()).toBe('0.00');
  });

  it('does not count test invoices as income', async () => {
    fiscal.estado = { ...fiscal.estado, ambiente: 'HOMOLOGACION' };
    expect((await llamar('GET', '/facturacion')).body).toEqual({ real: false });
    expect((await llamar('POST', '/facturas', pedido())).body).toMatchObject({
      factura: { estado: 'AUTORIZADO', registrada: false },
      registro: null,
    });
    expect(await ingresos()).toBe('0.00');
  });

  it('checks everything it can before issuing', async () => {
    const codigo = async (p: object) => (await llamar('POST', '/facturas', p)).body.codigo;
    expect(await codigo({ ...pedido(), total: '37500.00' })).toBe('TOTAL_DISTINTO_DEL_CONFIRMADO');
    expect(
      await codigo(pedido({ lineas: [{ descripcion: 'x', cantidad: '0.333', precioUnitario: '1.00' }] })),
    ).toBe('TOTAL_CON_FRACCION_DE_CENTAVO');
    expect(await codigo(pedido({ fecha: '2027-01-02' }))).toBe('SIN_EJERCICIO_PARA_LA_FECHA');
    const e = fiscal.estado;
    fiscal.estado = { ...e, emisor: { cuit: '20000000002', condicionIva: 'MONOTRIBUTO' } };
    expect(await codigo(pedido())).toBe('EMISOR_DE_OTRO_CUIT');
    fiscal.estado = { ...e, emisor: { cuit: '20000000001', condicionIva: 'RESPONSABLE_INSCRIPTO' } };
    expect(await codigo(pedido())).toBe('EMISOR_NO_SOPORTADO');
    fiscal.estado = { ...e, emisor: undefined };
    expect(await codigo(pedido())).toBe('FISCAL_DESACTUALIZADO');
    fiscal.estado = { ...e, estado: 'ERROR' };
    expect(await codigo(pedido())).toBe('FISCAL_CON_PROBLEMAS');
    expect(fiscal.emitidos.size).toBe(0);
    expect(await lista()).toEqual([]);
  });

  it('keeps invoice requests append-only', async () => {
    await llamar('POST', '/facturas', pedido());
    expect(() => db.exec("UPDATE facturas_pedidas SET total = '1.00'")).toThrow(/append-only/);
    expect(() => db.exec('DELETE FROM facturas_pedidas')).toThrow(/append-only/);
  });
});
