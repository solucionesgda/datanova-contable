import fc from 'fast-check';
import { describe, expect, it } from 'vitest';
import { PlanDeCuentas } from '../../src/contable/plan-cuentas.js';
import { type AsientoRegistrado, libroDiario, mayor, sumasYSaldos } from '../../src/contable/reportes.js';
import { PLAN_EJEMPLO, linea } from '../plan-ejemplo.js';

const plan = new PlanDeCuentas(PLAN_EJEMPLO);

const asientos: AsientoRegistrado[] = [
  {
    id: 'b',
    numero: 2,
    fecha: '2026-03-10',
    concepto: 'Venta contado',
    lineas: [linea('1.1.1', '121.00', '0.00'), linea('4.1', '0.00', '100.00'), linea('2.1', '0.00', '21.00')],
  },
  {
    id: 'a',
    numero: 1,
    fecha: '2026-01-02',
    concepto: 'Aporte de capital',
    lineas: [linea('1.1.2', '1000.00', '0.00'), linea('3.1', '0.00', '1000.00')],
  },
  {
    id: 'c',
    numero: 3,
    fecha: '2026-03-15',
    concepto: 'Pago de gastos',
    lineas: [linea('5.1', '50.00', '0.00'), linea('1.1.1', '0.00', '50.00')],
  },
];

describe('libro diario', () => {
  it('lists entries chronologically with their totals', () => {
    const d = libroDiario(asientos);
    expect(d.asientos.map((a) => [a.numero, a.total])).toEqual([
      [1, '1000.00'],
      [2, '121.00'],
      [3, '50.00'],
    ]);
    expect(d.totalDebe).toBe('1171.00');
    expect(d.totalHaber).toBe('1171.00');
  });
});

describe('mayor', () => {
  it('gives the running balance of a leaf account', () => {
    const m = mayor(asientos, '1.1.1');
    expect(m.movimientos.map((x) => x.saldo)).toEqual(['121.00', '71.00']);
    expect(m).toMatchObject({ totalDebe: '121.00', totalHaber: '50.00', saldo: '71.00' });
  });

  it('includes descendants for a parent account', () => {
    const m = mayor(asientos, '1.1');
    expect(m.movimientos.map((x) => x.cuenta)).toEqual(['1.1.2', '1.1.1', '1.1.1']);
    expect(m.saldo).toBe('1071.00');
  });

  it('shows a credit balance as negative', () => {
    expect(mayor(asientos, '4.1').saldo).toBe('-100.00');
  });
});

describe('sumas y saldos', () => {
  it('rolls up to parents and balances', () => {
    const b = sumasYSaldos(plan, asientos);
    const fila = (codigo: string) => b.filas.find((f) => f.codigo === codigo);
    expect(fila('1')).toMatchObject({
      debe: '1121.00',
      haber: '50.00',
      saldoDeudor: '1071.00',
      saldoAcreedor: '0.00',
    });
    expect(fila('4.1')).toMatchObject({ saldoDeudor: '0.00', saldoAcreedor: '100.00' });
    expect(fila('1.2')).toBeUndefined();
    expect(b.totales).toEqual({
      debe: '1171.00',
      haber: '1171.00',
      saldoDeudor: '1121.00',
      saldoAcreedor: '1121.00',
    });
  });

  it('rejects entries on accounts outside the chart', () => {
    expect(() =>
      sumasYSaldos(plan, [
        { id: 'x', numero: 1, fecha: '2026-01-01', concepto: 'x', lineas: [linea('9', '1.00', '0.00')] },
      ]),
    ).toThrow(RangeError);
  });

  it('always balances for any set of balanced entries (property)', () => {
    const hojas = plan.cuentas.filter((c) => c.imputable).map((c) => c.codigo);
    const centavos = fc.integer({ min: 1, max: 10_000_000 });
    const asiento = fc
      .tuple(
        fc.constantFrom(...hojas),
        fc.constantFrom(...hojas),
        fc.array(centavos, { minLength: 1, maxLength: 5 }),
      )
      .map(([deudora, acreedora, importes]): AsientoRegistrado => {
        const texto = (c: number) => `${String(Math.floor(c / 100))}.${String(c % 100).padStart(2, '0')}`;
        const total = importes.reduce((a, b) => a + b, 0);
        return {
          id: 'p',
          numero: 1,
          fecha: '2026-01-01',
          concepto: 'p',
          lineas: [
            ...importes.map((c) => linea(deudora, texto(c), '0.00')),
            linea(acreedora, '0.00', texto(total)),
          ],
        };
      });
    fc.assert(
      fc.property(fc.array(asiento, { maxLength: 20 }), (lista) => {
        const t = sumasYSaldos(plan, lista).totales;
        expect(t.debe).toBe(t.haber);
        expect(t.saldoDeudor).toBe(t.saldoAcreedor);
      }),
    );
  });
});
