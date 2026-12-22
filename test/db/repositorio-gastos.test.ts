import { beforeEach, describe, expect, it } from 'vitest';
import { MODELO_MONOTRIBUTO_SERVICIOS } from '../../src/contable/modelos.js';
import { mayor } from '../../src/contable/reportes.js';
import { cargarModelo } from '../../src/db/cargar-modelo.js';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { RepositorioCompras } from '../../src/db/repositorio-compras.js';
import { RepositorioContable } from '../../src/db/repositorio-contable.js';
import { RepositorioGastos, tipoPorContenido } from '../../src/db/repositorio-gastos.js';
import { RepositorioIntegracion } from '../../src/db/repositorio-integracion.js';
import { RepositorioTesoreria } from '../../src/db/repositorio-tesoreria.js';

let db: Db;
let contable: RepositorioContable;
let gastos: RepositorioGastos;
let e: string;
const gasto = {
  fecha: '2026-12-05',
  importe: '15000.00',
  categoria: '5.9.01',
  medio: '1.1.01',
  detalle: 'Súper',
};
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);
const asientos = () => contable.asientos(e, '2026-01-01', '2026-12-31');

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  contable = new RepositorioContable(db);
  gastos = new RepositorioGastos(db, contable);
  e = contable.crearEmpresa({ cuit: '20000000001', razonSocial: 'Prueba' });
  contable.abrirEjercicio(e, { inicio: '2026-01-01', cierre: '2026-12-31' });
  cargarModelo(
    db,
    {
      contable,
      integracion: new RepositorioIntegracion(db),
      compras: new RepositorioCompras(db, contable),
      tesoreria: new RepositorioTesoreria(db, contable),
    },
    e,
    MODELO_MONOTRIBUTO_SERVICIOS,
  );
});

describe('RepositorioGastos', () => {
  it('saves an expense with its entry and its receipt', () => {
    const r = gastos.registrar(e, gasto, { nombre: 'ticket.png', datos: PNG });
    if (!r.ok) throw new Error(JSON.stringify(r.rechazo));
    expect(r.valor).toMatchObject({ ...gasto, anulado: false, adjunto: 'image/png' });
    expect(mayor(asientos(), '1.1.01').saldo).toBe('-15000.00');
    expect(gastos.adjunto(e, r.valor.id)).toMatchObject({ tipo: 'image/png', nombre: 'ticket.png' });
    expect(gastos.adjunto(e, r.valor.id)?.datos.equals(PNG)).toBe(true);
  });

  it('rejects a receipt that is not a photo or a PDF, and saves nothing', () => {
    const r = gastos.registrar(e, gasto, { nombre: 'x.html', datos: Buffer.from('<html>') });
    expect(r).toEqual({ ok: false, rechazo: { tipo: 'ADJUNTO_INVALIDO' } });
    expect(asientos()).toEqual([]);
  });

  it('says so when there is no open year for the date', () => {
    expect(gastos.registrar(e, { ...gasto, fecha: '2027-01-02' })).toEqual({
      ok: false,
      rechazo: { tipo: 'CONTABLE', codigo: 'SIN_EJERCICIO_PARA_LA_FECHA' },
    });
  });

  it('reverses an expense on its own date, once, and keeps it listed as reversed', () => {
    const r = gastos.registrar(e, gasto);
    if (!r.ok) throw new Error('setup');
    expect(gastos.anular(e, r.valor.id)).toMatchObject({ ok: true, valor: { anulado: true } });
    expect(gastos.anular(e, r.valor.id)).toMatchObject({
      ok: false,
      rechazo: { codigo: 'ASIENTO_YA_ANULADO' },
    });
    expect(mayor(asientos(), '5.9.01').saldo).toBe('0.00');
    expect(gastos.gastos(e, '2026-12-01', '2026-12-31')).toHaveLength(1);
    expect(() => db.prepare('DELETE FROM gastos').run()).toThrow(/append-only/);
  });

  it('detects file types by content', () => {
    expect(tipoPorContenido(Buffer.from('%PDF-1.7'))).toBe('application/pdf');
    expect(tipoPorContenido(Buffer.from([0xff, 0xd8, 0xff, 0xe0]))).toBe('image/jpeg');
    expect(tipoPorContenido(Buffer.from('RIFF0000WEBPVP8 '))).toBe('image/webp');
    expect(tipoPorContenido(Buffer.from('GIF89a'))).toBeNull();
  });
});
