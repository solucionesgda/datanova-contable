import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { mayor } from '../../src/contable/reportes.js';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { RepositorioContable } from '../../src/db/repositorio-contable.js';
import { RepositorioIntegracion } from '../../src/db/repositorio-integracion.js';
import { ClienteFiscalHttp, ErrorFuenteFiscal } from '../../src/integracion/fuente-fiscal.js';
import { importarDesdeFiscal } from '../../src/integracion/importador.js';
import { FuenteFiscalFalsa, PLAN_EJEMPLO, REGLAS_EJEMPLO, comprobante } from '../plan-ejemplo.js';

let db: Db;
let contable: RepositorioContable;
let integracion: RepositorioIntegracion;
let fuente: FuenteFiscalFalsa;
let empresaId: string;

const importar = (lote?: number) =>
  importarDesdeFiscal({ fuente, contable, integracion, empresaId, ...(lote === undefined ? {} : { lote }) });
const asientos = () => contable.asientos(empresaId, '2000-01-01', '2100-12-31');

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  contable = new RepositorioContable(db);
  integracion = new RepositorioIntegracion(db);
  fuente = new FuenteFiscalFalsa();
  empresaId = contable.crearEmpresa({ cuit: '20000000001', razonSocial: 'Empresa de prueba' });
  contable.abrirEjercicio(empresaId, { inicio: '2026-01-01', cierre: '2026-12-31' });
  contable.agregarCuentas(empresaId, PLAN_EJEMPLO);
  integracion.guardarReglas(empresaId, REGLAS_EJEMPLO);
});

describe('importarDesdeFiscal', () => {
  it('books one entry per authorized comprobante and keeps the comprobante for IVA ventas', async () => {
    fuente.autorizados.push(comprobante(), comprobante({ fecha: '2026-03-11' }));
    const r = await importar(1);
    expect(r).toEqual({ importados: 2, yaRegistrados: 0, cursor: 2 });
    expect(asientos().map((a) => a.concepto)).toEqual(
      fuente.autorizados.map((c) => `Factura B 00001-${String(c.numero).padStart(8, '0')}`),
    );
    expect(mayor(asientos(), '2.1').saldo).toBe('-42.00');
    expect(integracion.comprobantes(empresaId, '2026-01-01', '2026-12-31')).toHaveLength(2);
    expect(integracion.cursor(empresaId)).toBe(2);
  });

  it('only asks for what is new on the next run and never books twice', async () => {
    fuente.autorizados.push(comprobante());
    await importar();
    expect(await importar()).toEqual({ importados: 0, yaRegistrados: 0, cursor: 1 });
    fuente.autorizados.push(comprobante({ clase: 'NOTA_CREDITO' }));
    expect(await importar()).toMatchObject({ importados: 1, cursor: 2 });
    expect(asientos()).toHaveLength(2);
    expect(mayor(asientos(), '1.1.1').saldo).toBe('0.00');
  });

  it('a comprobante seen again (e.g. cursor lost) is not booked twice', async () => {
    fuente.autorizados.push(comprobante());
    await importar();
    fuente.autorizados.push(fuente.autorizados[0] ?? comprobante());
    expect(await importar()).toMatchObject({ importados: 0, yaRegistrados: 1, cursor: 2 });
    expect(asientos()).toHaveLength(1);
  });

  it('stops without skipping when a comprobante cannot be booked, and resumes once fixed', async () => {
    fuente.autorizados.push(comprobante(), comprobante({ fecha: '2027-01-05' }), comprobante());
    const r = await importar();
    expect(r).toMatchObject({
      importados: 1,
      cursor: 0,
      detenido: {
        comprobante: expect.stringMatching(/^Factura B /) as unknown,
        motivo: { tipo: 'CONTABLE', codigo: 'SIN_EJERCICIO_PARA_LA_FECHA' },
      },
    });
    expect(integracion.cursor(empresaId)).toBe(0);

    contable.abrirEjercicio(empresaId, { inicio: '2027-01-01', cierre: '2027-12-31' });
    expect(await importar()).toEqual({ importados: 2, yaRegistrados: 1, cursor: 3 });
    expect(asientos()).toHaveLength(3);
  });

  it('stops on comprobantes it must not guess', async () => {
    fuente.autorizados.push(comprobante({ moneda: { codigo: 'DOL', cotizacion: '1000' } }));
    expect((await importar()).detenido?.motivo).toEqual({
      tipo: 'IMPUTACION',
      error: { codigo: 'MONEDA_EXTRANJERA_NO_SOPORTADA', moneda: 'DOL' },
    });
    expect(asientos()).toHaveLength(0);
  });

  it('needs valid imputation rules before reading anything', async () => {
    const otra = contable.crearEmpresa({ cuit: '20000000002', razonSocial: 'Sin reglas' });
    const r = await importarDesdeFiscal({ fuente, contable, integracion, empresaId: otra });
    expect(r.detenido?.motivo).toEqual({ tipo: 'SIN_REGLAS' });
    integracion.guardarReglas(empresaId, { ...REGLAS_EJEMPLO, ventas: '4' });
    expect((await importar()).detenido?.motivo).toMatchObject({ tipo: 'REGLAS_INVALIDAS' });
    expect(fuente.pedidos).toBe(0);
  });
});

describe('ClienteFiscalHttp', () => {
  let servidor: Server;
  let url: string;
  let respuesta: { status: number; body: unknown };
  let claveRecibida: string | undefined;
  let consulta: string | undefined;

  beforeEach(async () => {
    servidor = createServer((req, res) => {
      claveRecibida = req.headers['x-api-key'] as string | undefined;
      consulta = req.url;
      res.writeHead(respuesta.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(respuesta.body));
    });
    await new Promise<void>((r) => servidor.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${String((servidor.address() as AddressInfo).port)}`;
  });
  afterEach(async () => {
    await new Promise((r) => servidor.close(r));
  });

  it('reads the feed with the API key', async () => {
    const c = comprobante();
    respuesta = { status: 200, body: { items: [{ ...c, campoNuevo: 1 }], siguiente: 7 } };
    const r = await new ClienteFiscalHttp(url, 'clave-de-prueba').autorizadosDesde(3, 50);
    expect(r).toEqual({ items: [c], siguiente: 7 });
    expect(claveRecibida).toBe('clave-de-prueba');
    expect(consulta).toBe('/v1/autorizados?desde=3&limite=50');
  });

  it('fails clearly on HTTP errors and unexpected bodies', async () => {
    const cliente = new ClienteFiscalHttp(url, 'k');
    respuesta = { status: 401, body: { codigo: 'NO_AUTENTICADO' } };
    await expect(cliente.autorizadosDesde(0, 1)).rejects.toThrow(ErrorFuenteFiscal);
    await expect(cliente.salud()).rejects.toMatchObject({ codigo: 'FISCAL_CLAVE_RECHAZADA' });
    respuesta = { status: 500, body: {} };
    await expect(cliente.salud()).rejects.toMatchObject({ codigo: 'FISCAL_NO_DISPONIBLE' });
    respuesta = { status: 200, body: { items: [{ id: 'x' }], siguiente: 1 } };
    await expect(cliente.autorizadosDesde(0, 1)).rejects.toThrow(/Unexpected response/);
    await expect(
      new ClienteFiscalHttp('http://127.0.0.1:1', 'k', 500).autorizadosDesde(0, 1),
    ).rejects.toThrow(/unreachable/);
  });
});
