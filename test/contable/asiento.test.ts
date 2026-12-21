import { describe, expect, it } from 'vitest';
import { estaCuadrado, lineasContraasiento, validarAsiento } from '../../src/contable/asiento.js';
import { PlanDeCuentas } from '../../src/contable/plan-cuentas.js';
import { PLAN_EJEMPLO, linea } from '../plan-ejemplo.js';

const plan = new PlanDeCuentas(PLAN_EJEMPLO);
const ejercicio = { inicio: '2026-01-01', cierre: '2026-12-31', cerrado: false };
const venta = {
  fecha: '2026-03-10',
  concepto: 'Venta contado',
  lineas: [linea('1.1.1', '121.00', '0.00'), linea('4.1', '0.00', '100.00'), linea('2.1', '0.00', '21.00')],
};
const codigos = (r: ReturnType<typeof validarAsiento>) => (r.ok ? [] : r.errores.map((e) => e.codigo));

describe('validarAsiento', () => {
  it('accepts a balanced entry and returns its total', () => {
    expect(validarAsiento(venta, plan, ejercicio)).toEqual({ ok: true, total: '121.00' });
  });

  it('rejects an unbalanced entry, even by one cent', () => {
    const r = validarAsiento(
      { ...venta, lineas: [linea('1.1.1', '121.01', '0.00'), ...venta.lineas.slice(1)] },
      plan,
      ejercicio,
    );
    expect(codigos(r)).toEqual(['DESCUADRADO']);
  });

  it('does not lose cents the way floats would (0.10 + 0.20 = 0.30)', () => {
    const r = validarAsiento(
      {
        ...venta,
        lineas: [linea('5.1', '0.10', '0.00'), linea('5.1', '0.20', '0.00'), linea('1.1.1', '0.00', '0.30')],
      },
      plan,
      ejercicio,
    );
    expect(r).toEqual({ ok: true, total: '0.30' });
  });

  it('rejects accounts that do not exist or are not leaves', () => {
    const r = validarAsiento(
      { ...venta, lineas: [linea('9.9', '1.00', '0.00'), linea('1.1', '0.00', '1.00')] },
      plan,
      ejercicio,
    );
    expect(r.ok ? [] : r.errores).toEqual([
      { codigo: 'CUENTA_INEXISTENTE', linea: 0 },
      { codigo: 'CUENTA_NO_IMPUTABLE', linea: 1 },
    ]);
  });

  it.each([
    ['1', 'IMPORTE_INVALIDO'],
    ['1.5', 'IMPORTE_INVALIDO'],
    ['-1.00', 'IMPORTE_INVALIDO'],
    ['01.00', 'IMPORTE_INVALIDO'],
    ['1.001', 'IMPORTE_INVALIDO'],
  ])('rejects the non-canonical amount %s', (importe, codigo) => {
    const r = validarAsiento(
      { ...venta, lineas: [linea('5.1', importe, '0.00'), linea('1.1.1', '0.00', '1.00')] },
      plan,
      ejercicio,
    );
    expect(codigos(r)).toContain(codigo);
  });

  it('rejects lines with zero or with both sides', () => {
    const r = validarAsiento(
      {
        ...venta,
        lineas: [linea('5.1', '0.00', '0.00'), linea('5.1', '1.00', '1.00'), linea('1.1.1', '0.00', '0.00')],
      },
      plan,
      ejercicio,
    );
    expect(r.ok ? [] : r.errores).toEqual(
      expect.arrayContaining([
        { codigo: 'LINEA_EN_CERO', linea: 0 },
        { codigo: 'LINEA_CON_DEBE_Y_HABER', linea: 1 },
      ]),
    );
  });

  it('checks date, fiscal year, concept and number of lines', () => {
    expect(codigos(validarAsiento({ ...venta, fecha: '2026-02-30' }, plan, ejercicio))).toEqual([
      'FECHA_INVALIDA',
    ]);
    expect(codigos(validarAsiento({ ...venta, fecha: '2027-01-01' }, plan, ejercicio))).toEqual([
      'FUERA_DEL_EJERCICIO',
    ]);
    expect(codigos(validarAsiento(venta, plan, { ...ejercicio, cerrado: true }))).toEqual([
      'EJERCICIO_CERRADO',
    ]);
    expect(codigos(validarAsiento({ ...venta, concepto: '  ' }, plan, ejercicio))).toEqual([
      'CONCEPTO_VACIO',
    ]);
    expect(codigos(validarAsiento({ ...venta, lineas: [] }, plan, ejercicio))).toEqual([
      'MENOS_DE_DOS_LINEAS',
    ]);
  });
});

describe('contraasiento', () => {
  it('swaps debe and haber and stays balanced', () => {
    const inversas = lineasContraasiento(venta.lineas);
    expect(inversas.at(0)).toEqual(linea('1.1.1', '0.00', '121.00'));
    expect(estaCuadrado(inversas)).toBe(true);
    expect(validarAsiento({ ...venta, lineas: inversas }, plan, ejercicio).ok).toBe(true);
  });
});
