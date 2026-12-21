import { beforeEach, describe, expect, it } from 'vitest';
import { mayor } from '../../src/contable/reportes.js';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { RepositorioContable } from '../../src/db/repositorio-contable.js';
import { RepositorioTesoreria } from '../../src/db/repositorio-tesoreria.js';
import { PLAN_EJEMPLO } from '../plan-ejemplo.js';

let db: Db;
let contable: RepositorioContable;
let tesoreria: RepositorioTesoreria;
let empresaId: string;
let banco: string;
let caja: string;
const asientos = () => contable.asientos(empresaId, '2026-01-01', '2026-12-31');
const exigir = <T>(r: { ok: true; valor: T } | { ok: false }): T => {
  if (!r.ok) throw new Error(JSON.stringify(r));
  return r.valor;
};

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  contable = new RepositorioContable(db);
  tesoreria = new RepositorioTesoreria(db, contable);
  empresaId = contable.crearEmpresa({ cuit: '20000000001', razonSocial: 'Empresa de prueba' });
  contable.abrirEjercicio(empresaId, { inicio: '2026-01-01', cierre: '2026-12-31' });
  contable.agregarCuentas(empresaId, PLAN_EJEMPLO);
  banco = exigir(tesoreria.crearCuenta(empresaId, { nombre: 'Banco', tipo: 'BANCO', cuentaCodigo: '1.1.2' }));
  caja = exigir(tesoreria.crearCuenta(empresaId, { nombre: 'Caja', tipo: 'CAJA', cuentaCodigo: '1.1.1' }));
});

describe('RepositorioTesoreria', () => {
  it('only marks leaf asset accounts as cash or bank', () => {
    expect(tesoreria.crearCuenta(empresaId, { nombre: 'X', tipo: 'BANCO', cuentaCodigo: '1.1' }).ok).toBe(
      false,
    );
    expect(tesoreria.crearCuenta(empresaId, { nombre: 'X', tipo: 'BANCO', cuentaCodigo: '2.3' }).ok).toBe(
      false,
    );
    expect(tesoreria.cuentas(empresaId).map((c) => c.nombre)).toEqual(['Banco', 'Caja']);
  });

  it('books collections, payments and transfers', () => {
    const base = { fecha: '2026-03-01', concepto: 'mov' };
    exigir(
      tesoreria.registrarMovimiento(empresaId, {
        ...base,
        tipo: 'COBRO',
        importe: '1000.00',
        cuentaTesoreriaId: banco,
        contrapartida: '1.2',
      }),
    );
    exigir(
      tesoreria.registrarMovimiento(empresaId, {
        ...base,
        tipo: 'PAGO',
        importe: '300.00',
        cuentaTesoreriaId: banco,
        contrapartida: '2.3',
      }),
    );
    exigir(
      tesoreria.registrarMovimiento(empresaId, {
        ...base,
        tipo: 'TRANSFERENCIA',
        importe: '200.00',
        cuentaTesoreriaId: banco,
        contrapartida: caja,
      }),
    );
    expect(mayor(asientos(), '1.1.2').saldo).toBe('500.00');
    expect(mayor(asientos(), '1.1.1').saldo).toBe('200.00');
    expect(
      tesoreria.registrarMovimiento(empresaId, {
        ...base,
        tipo: 'TRANSFERENCIA',
        importe: '1.00',
        cuentaTesoreriaId: banco,
        contrapartida: banco,
      }),
    ).toEqual({ ok: false, rechazo: { tipo: 'DESTINO_NO_ES_TESORERIA' } });
    expect(
      tesoreria.registrarMovimiento(empresaId, {
        ...base,
        fecha: '2027-01-01',
        tipo: 'COBRO',
        importe: '1.00',
        cuentaTesoreriaId: banco,
        contrapartida: '1.2',
      }),
    ).toEqual({ ok: false, rechazo: { tipo: 'CONTABLE', codigo: 'SIN_EJERCICIO_PARA_LA_FECHA' } });
  });

  it('loads statements once per bank reference, all or nothing', () => {
    const l = {
      fecha: '2026-03-02',
      descripcion: 'Deposito',
      sentido: 'ENTRADA' as const,
      importe: '1000.00',
    };
    expect(exigir(tesoreria.cargarExtracto(empresaId, banco, [{ ...l, referenciaBanco: 'R1' }, l]))).toEqual({
      cargadas: 2,
      repetidas: 0,
    });
    expect(exigir(tesoreria.cargarExtracto(empresaId, banco, [{ ...l, referenciaBanco: 'R1' }]))).toEqual({
      cargadas: 0,
      repetidas: 1,
    });
    expect(tesoreria.cargarExtracto(empresaId, banco, [l, { ...l, importe: '0.00' }])).toEqual({
      ok: false,
      rechazo: { tipo: 'LINEA_EXTRACTO_INVALIDA', indice: 1 },
    });
  });

  it('reconciles with suggestions, rejects mismatches and can undo a match', () => {
    const cobro = exigir(
      tesoreria.registrarMovimiento(empresaId, {
        fecha: '2026-03-01',
        concepto: 'Cobro',
        tipo: 'COBRO',
        importe: '1000.00',
        cuentaTesoreriaId: banco,
        contrapartida: '1.2',
      }),
    );
    exigir(
      tesoreria.registrarMovimiento(empresaId, {
        fecha: '2026-03-03',
        concepto: 'Pago',
        tipo: 'PAGO',
        importe: '300.00',
        cuentaTesoreriaId: banco,
        contrapartida: '2.3',
      }),
    );
    exigir(
      tesoreria.cargarExtracto(empresaId, banco, [
        { fecha: '2026-03-02', descripcion: 'Deposito', sentido: 'ENTRADA', importe: '1000.00' },
        { fecha: '2026-03-05', descripcion: 'Comision', sentido: 'SALIDA', importe: '12.00' },
      ]),
    );
    const antes = exigir(tesoreria.conciliacion(empresaId, banco, '2026-03-31'));
    expect(antes).toMatchObject({ saldoLibros: '700.00', saldoExtracto: '988.00', diferencia: '-288.00' });
    expect(antes.sugerencias).toHaveLength(1);
    const sugerida = antes.sugerencias[0];
    if (sugerida === undefined) throw new Error('setup');
    expect(sugerida.libro).toBe(`${cobro.id}#0`);

    const comision = antes.extractoPendiente.find((e) => e.descripcion === 'Comision');
    if (comision === undefined) throw new Error('setup');
    expect(tesoreria.conciliar(empresaId, comision.id, { asientoId: cobro.id, orden: 0 })).toEqual({
      ok: false,
      rechazo: { tipo: 'NO_CORRESPONDEN' },
    });
    const id = exigir(tesoreria.conciliar(empresaId, sugerida.extractoId, { asientoId: cobro.id, orden: 0 }));
    expect(tesoreria.conciliar(empresaId, sugerida.extractoId, { asientoId: cobro.id, orden: 0 })).toEqual({
      ok: false,
      rechazo: { tipo: 'YA_CONCILIADA' },
    });
    const despues = exigir(tesoreria.conciliacion(empresaId, banco, '2026-03-31'));
    expect(despues.libroPendiente.map((l) => l.concepto)).toEqual(['Pago']);
    expect(despues.extractoPendiente.map((l) => l.descripcion)).toEqual(['Comision']);

    exigir(tesoreria.desconciliar(id));
    expect(tesoreria.desconciliar(id).ok).toBe(false);
    expect(exigir(tesoreria.conciliacion(empresaId, banco, '2026-03-31')).libroPendiente).toHaveLength(2);
  });
});
