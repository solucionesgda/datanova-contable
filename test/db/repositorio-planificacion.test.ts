import { beforeEach, describe, expect, it } from 'vitest';
import type { FilaExtracto } from '../../src/contable/extracto-texto.js';
import { MODELO_MONOTRIBUTO_SERVICIOS } from '../../src/contable/modelos.js';
import { mayor } from '../../src/contable/reportes.js';
import { cargarModelo } from '../../src/db/cargar-modelo.js';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { RepositorioCompras } from '../../src/db/repositorio-compras.js';
import { RepositorioContable } from '../../src/db/repositorio-contable.js';
import { RepositorioGastos } from '../../src/db/repositorio-gastos.js';
import { RepositorioIntegracion } from '../../src/db/repositorio-integracion.js';
import { RepositorioPlanificacion } from '../../src/db/repositorio-planificacion.js';
import { RepositorioTesoreria } from '../../src/db/repositorio-tesoreria.js';

let db: Db;
let contable: RepositorioContable;
let gastos: RepositorioGastos;
let plan: RepositorioPlanificacion;
let e: string;
const asientos = () => contable.asientos(e, '2026-01-01', '2026-12-31');
const BANCO = '1.1.02';

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  contable = new RepositorioContable(db);
  gastos = new RepositorioGastos(db, contable);
  plan = new RepositorioPlanificacion(db, contable, gastos);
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

const nuevoFijo = (cambios = {}) => {
  const r = plan.crearFijo(e, {
    nombre: 'Edenor',
    categoria: '5.9.03',
    medio: BANCO,
    importe: '15200.00',
    dia: 10,
    desde: '2026-11',
    cuotas: null,
    ...cambios,
  });
  if (!r.ok) throw new Error(JSON.stringify(r.rechazo));
  return r.valor;
};

describe('RepositorioPlanificacion', () => {
  it('keeps the latest budget per category; zero removes it', () => {
    expect(plan.fijarPresupuesto(e, '5.9.06', '20000.00').ok).toBe(true);
    plan.fijarPresupuesto(e, '5.9.06', '25000.00');
    plan.fijarPresupuesto(e, '5.9.01', '100000.00');
    plan.fijarPresupuesto(e, '5.9.01', '0.00');
    expect([...plan.presupuestos(e)]).toEqual([['5.9.06', '25000.00']]);
    expect(plan.fijarPresupuesto(e, '1.1.01', '10.00')).toEqual({
      ok: false,
      rechazo: { tipo: 'CATEGORIA_INVALIDA' },
    });
  });

  it('pays a month of a fixed expense once; reversing the payment makes it pending again', () => {
    const f = nuevoFijo();
    expect(plan.fijosDelMes(e, '2026-12', '2026-12-22')[0]?.estado).toBe('VENCIDO');
    const pago = plan.pagarFijo(e, f.id, '2026-12', { fecha: '2026-12-11' });
    if (!pago.ok) throw new Error('setup');
    expect(plan.fijosDelMes(e, '2026-12', '2026-12-22')[0]).toMatchObject({
      estado: 'PAGADO',
      gastoId: pago.valor.gastoId,
    });
    expect(plan.pagarFijo(e, f.id, '2026-12', { fecha: '2026-12-12' })).toEqual({
      ok: false,
      rechazo: { tipo: 'FIJO_YA_PAGADO' },
    });
    gastos.anular(e, pago.valor.gastoId);
    expect(plan.fijosDelMes(e, '2026-12', '2026-12-22')[0]?.estado).toBe('VENCIDO');
    expect(plan.pagarFijo(e, f.id, '2026-10', { fecha: '2026-10-10' })).toEqual({
      ok: false,
      rechazo: { tipo: 'FIJO_NO_CORRESPONDE_AL_MES' },
    });
  });

  it('labels installments and stops listing a fixed expense after its baja', () => {
    const tv = nuevoFijo({ nombre: 'Televisor', cuotas: 6, desde: '2026-12', categoria: '5.9.09' });
    plan.pagarFijo(e, tv.id, '2026-12', { fecha: '2026-12-10' });
    expect(gastos.gastos(e, '2026-12-01', '2026-12-31')[0]?.detalle).toBe('Televisor (cuota 1/6)');
    const luz = nuevoFijo();
    plan.darDeBajaFijo(e, luz.id, '2027-01');
    expect(plan.fijosDelMes(e, '2027-01', '2027-01-01').map((x) => x.fijo.nombre)).toEqual(['Televisor']);
  });

  it('sets money aside for a goal and takes it back, never more than saved', () => {
    const m = plan.crearMeta(e, { nombre: 'Vacaciones', objetivo: '500000.00', fechaLimite: '2027-02-28' });
    if (!m.ok) throw new Error('setup');
    expect(
      plan.moverMeta(e, m.valor, { tipo: 'APORTE', importe: '200000.00', fecha: '2026-12-22', medio: BANCO })
        .ok,
    ).toBe(true);
    expect(
      plan.moverMeta(e, m.valor, { tipo: 'RETIRO', importe: '300000.00', fecha: '2026-12-22', medio: BANCO }),
    ).toEqual({
      ok: false,
      rechazo: { tipo: 'RETIRO_MAYOR_QUE_LO_AHORRADO' },
    });
    plan.moverMeta(e, m.valor, { tipo: 'RETIRO', importe: '50000.00', fecha: '2026-12-22', medio: BANCO });
    expect(plan.metas(e, '2026-12-22')[0]?.avance).toMatchObject({
      ahorrado: '150000.00',
      falta: '350000.00',
      porMes: '116666.67',
    });
    expect(mayor(asientos(), '1.1.04').saldo).toBe('150000.00');
    expect(mayor(asientos(), BANCO).saldo).toBe('-150000.00');
  });

  it('imports statement lines once, learns categories and recognizes automatic debits of fixed expenses', () => {
    const f = nuevoFijo();
    const filas: [FilaExtracto, FilaExtracto, FilaExtracto, FilaExtracto] = [
      {
        linea: 2,
        fecha: '2026-12-10',
        descripcion: 'DEBITO AUTOMATICO EDENOR',
        importe: '15200.00',
        sentido: 'SALIDA',
      },
      { linea: 3, fecha: '2026-12-11', descripcion: 'CAFE', importe: '1500.00', sentido: 'SALIDA' },
      { linea: 4, fecha: '2026-12-11', descripcion: 'CAFE', importe: '1500.00', sentido: 'SALIDA' },
      {
        linea: 5,
        fecha: '2026-12-12',
        descripcion: 'TRANSFERENCIA RECIBIDA',
        importe: '250000.00',
        sentido: 'ENTRADA',
      },
    ];
    const vista = plan.vistaPrevia(e, BANCO, filas);
    expect(vista.map((v) => [v.yaImportada, v.fijoSugerido, v.categoriaSugerida])).toEqual([
      [false, f.id, '5.9.03'],
      [false, null, null],
      [false, null, null],
      [false, null, null],
    ]);
    const lineas = [
      { ...filas[0], categoria: '5.9.03', fijoId: f.id },
      { ...filas[1], categoria: '5.9.02' },
      { ...filas[2], categoria: '5.9.02' },
      { ...filas[3], categoria: '4.1.01' },
    ];
    expect(plan.importar(e, BANCO, lineas)).toEqual({ ok: true, valor: { importadas: 4, yaEstaban: 0 } });
    expect(plan.importar(e, BANCO, lineas)).toEqual({ ok: true, valor: { importadas: 0, yaEstaban: 4 } });
    expect(plan.fijosDelMes(e, '2026-12', '2026-12-22')[0]?.estado).toBe('PAGADO');
    expect(mayor(asientos(), BANCO).saldo).toBe('231800.00');
    const otraVez = plan.vistaPrevia(e, BANCO, [{ ...filas[1], fecha: '2026-12-20' }]);
    expect(otraVez[0]).toMatchObject({ yaImportada: false, categoriaSugerida: '5.9.02' });
  });

  it('imports nothing when one line is wrong', () => {
    const r = plan.importar(e, BANCO, [
      {
        linea: 2,
        fecha: '2026-12-11',
        descripcion: 'CAFE',
        importe: '1500.00',
        sentido: 'SALIDA',
        categoria: '5.9.02',
      },
      {
        linea: 3,
        fecha: '2026-12-11',
        descripcion: 'X',
        importe: '1.00',
        sentido: 'SALIDA',
        categoria: '4.1.01',
      },
    ]);
    expect(r).toEqual({ ok: false, rechazo: { tipo: 'CATEGORIA_INVALIDA' } });
    expect(asientos()).toEqual([]);
  });
});
