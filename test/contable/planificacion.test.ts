import { describe, expect, it } from 'vitest';
import {
  type GastoFijo,
  avanceMeta,
  compararMeses,
  cuotaDelMes,
  estadoPresupuestos,
  fijosDelMes,
} from '../../src/contable/planificacion.js';

const cat = (codigo: string, total: string) => ({ codigo, nombre: codigo, grupo: '', total });

describe('presupuestos', () => {
  it('warns from 80 % and when over the budget', () => {
    const topes = new Map([
      ['5.9.01', '100000.00'],
      ['5.9.06', '20000.00'],
      ['5.9.02', '10000.00'],
      ['5.9.05', '0.00'],
    ]);
    const r = estadoPresupuestos(topes, [
      cat('5.9.01', '50000.00'),
      cat('5.9.06', '16000.00'),
      cat('5.9.02', '12500.50'),
    ]);
    expect(r.map((f) => [f.categoria, f.estado, f.porcentaje, f.restante])).toEqual([
      ['5.9.01', 'OK', '50', '50000.00'],
      ['5.9.06', 'CERCA', '80', '4000.00'],
      ['5.9.02', 'EXCEDIDO', '125', '-2500.50'],
    ]);
  });
});

const fijo = (cambios: Partial<GastoFijo> = {}): GastoFijo => ({
  id: 'f1',
  nombre: 'Alquiler',
  categoria: '5.9.03',
  medio: '1.1.02',
  importe: '350000.00',
  dia: 10,
  desde: '2026-10',
  cuotas: null,
  bajaDesde: null,
  ...cambios,
});

describe('gastos fijos y cuotas', () => {
  it('numbers installments and stops after the last one or after a baja', () => {
    const tele = fijo({ cuotas: 6, desde: '2026-11' });
    expect([
      cuotaDelMes(tele, '2026-10'),
      cuotaDelMes(tele, '2026-11'),
      cuotaDelMes(tele, '2027-04'),
      cuotaDelMes(tele, '2027-05'),
    ]).toEqual([0, 1, 6, 0]);
    expect(cuotaDelMes(fijo({ bajaDesde: '2027-01' }), '2026-12')).toBe(1 + 2);
    expect(cuotaDelMes(fijo({ bajaDesde: '2027-01' }), '2027-01')).toBe(0);
  });

  it('says what is paid, late, due soon or pending', () => {
    const r = fijosDelMes(
      [
        fijo(),
        fijo({ id: 'f2', dia: 8 }),
        fijo({ id: 'f3', dia: 24 }),
        fijo({ id: 'f4', dia: 28 }),
        fijo({ id: 'f5', dia: 1 }),
      ],
      '2026-12',
      '2026-12-22',
      new Set(['f5']),
    );
    expect(r.map((x) => [x.fijo.id, x.estado])).toEqual([
      ['f5', 'PAGADO'],
      ['f2', 'VENCIDO'],
      ['f1', 'VENCIDO'],
      ['f3', 'VENCE_PRONTO'],
      ['f4', 'PENDIENTE'],
    ]);
  });
});

describe('metas de ahorro', () => {
  it('tracks what is saved, what is missing and how much per month', () => {
    const r = avanceMeta(
      '1000000.00',
      [
        { tipo: 'APORTE', importe: '300000.00' },
        { tipo: 'RETIRO', importe: '50000.00' },
      ],
      '2026-12-22',
      '2027-03-31',
    );
    expect(r).toEqual({
      ahorrado: '250000.00',
      falta: '750000.00',
      porcentaje: '25',
      porMes: '187500.00',
      cumplida: false,
    });
    expect(
      avanceMeta('100.00', [{ tipo: 'APORTE', importe: '100.00' }], '2026-12-22', '2027-01-31'),
    ).toMatchObject({
      falta: '0.00',
      porMes: null,
      cumplida: true,
      porcentaje: '100',
    });
    expect(avanceMeta('100.00', [], '2026-12-22', '2027-02-28').porMes).toBe('33.34');
  });
});

describe('comparar meses', () => {
  it('shows each category against last month, biggest change first', () => {
    expect(
      compararMeses([cat('a', '100.00'), cat('b', '50.00')], [cat('a', '120.00'), cat('c', '300.00')]).map(
        (f) => [f.codigo, f.diferencia],
      ),
    ).toEqual([
      ['c', '-300.00'],
      ['b', '50.00'],
      ['a', '-20.00'],
    ]);
  });
});
