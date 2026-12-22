import { describe, expect, it } from 'vitest';
import { asientoDeGasto, resumenGastos, validarGasto } from '../../src/contable/gastos.js';
import { MODELO_MONOTRIBUTO_SERVICIOS } from '../../src/contable/modelos.js';
import { PlanDeCuentas } from '../../src/contable/plan-cuentas.js';
import { lineasContraasiento } from '../../src/contable/asiento.js';
import type { AsientoRegistrado } from '../../src/contable/reportes.js';

const plan = new PlanDeCuentas(MODELO_MONOTRIBUTO_SERVICIOS.cuentas);
const gasto = {
  fecha: '2026-12-05',
  importe: '15000.00',
  categoria: '5.9.01',
  medio: '1.1.01',
  detalle: 'Súper',
};
let n = 0;
const registrado = (b: ReturnType<typeof asientoDeGasto>): AsientoRegistrado => ({
  ...b,
  id: String(++n),
  numero: n,
});

describe('gastos', () => {
  it('books an expense as debe category / haber the way it was paid', () => {
    expect(asientoDeGasto(gasto)).toEqual({
      fecha: '2026-12-05',
      concepto: 'Súper',
      lineas: [
        { cuenta: '5.9.01', debe: '15000.00', haber: '0.00' },
        { cuenta: '1.1.01', debe: '0.00', haber: '15000.00' },
      ],
    });
    expect(asientoDeGasto({ ...gasto, detalle: '  ' }).concepto).toBe('Gasto');
  });

  it('accepts cash, bank or a credit card as the way to pay, and only expense accounts as category', () => {
    expect(validarGasto(gasto, plan)).toEqual([]);
    expect(validarGasto({ ...gasto, medio: '2.3.01' }, plan)).toEqual([]);
    expect(validarGasto({ ...gasto, categoria: '4.1.01', medio: '5.2.01' }, plan)).toEqual([
      { codigo: 'CATEGORIA_INVALIDA' },
      { codigo: 'MEDIO_INVALIDO' },
    ]);
    expect(validarGasto({ ...gasto, categoria: '5.9' }, plan)).toEqual([{ codigo: 'CATEGORIA_INVALIDA' }]);
  });

  it('summarizes where the money went, by category and month, and a reversal cancels out', () => {
    const super1 = registrado(asientoDeGasto(gasto));
    const asientos = [
      super1,
      registrado(asientoDeGasto({ ...gasto, importe: '4000.50', categoria: '5.2.01', fecha: '2026-12-10' })),
      registrado(asientoDeGasto({ ...gasto, importe: '999.99', categoria: '5.9.06', fecha: '2026-11-30' })),
      registrado({
        fecha: '2026-12-01',
        concepto: 'Factura C',
        lineas: [
          { cuenta: '1.2.01', debe: '100000.00', haber: '0.00' },
          { cuenta: '4.1.01', debe: '0.00', haber: '100000.00' },
        ],
      }),
      registrado(asientoDeGasto({ ...gasto, importe: '700.00', categoria: '5.9.02' })),
    ];
    const anulado = asientos[4];
    if (anulado === undefined) throw new Error('setup');
    asientos.push(
      registrado({ fecha: anulado.fecha, concepto: 'Anula', lineas: lineasContraasiento(anulado.lineas) }),
    );

    const r = resumenGastos(plan, asientos);
    expect(r.porCategoria).toEqual([
      { codigo: '5.9.01', nombre: 'Supermercado', grupo: 'Gastos personales', total: '15000.00' },
      { codigo: '5.2.01', nombre: 'Internet, hosting y dominios', grupo: 'Gastos', total: '4000.50' },
      { codigo: '5.9.06', nombre: 'Salidas y ocio', grupo: 'Gastos personales', total: '999.99' },
    ]);
    expect(r).toMatchObject({ ingresos: '100000.00', gastos: '20000.49', diferencia: '79999.51' });
    expect(r.porMes).toEqual([
      { mes: '2026-11', ingresos: '0.00', gastos: '999.99' },
      { mes: '2026-12', ingresos: '100000.00', gastos: '19000.50' },
    ]);
  });

  it('shows a negative difference when more went out than came in', () => {
    expect(resumenGastos(plan, [registrado(asientoDeGasto(gasto))]).diferencia).toBe('-15000.00');
  });
});
