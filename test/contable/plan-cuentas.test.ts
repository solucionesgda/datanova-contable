import { describe, expect, it } from 'vitest';
import {
  PlanDeCuentas,
  PlanInvalidoError,
  codigoPadre,
  compararCodigos,
  perteneceA,
  validarPlan,
} from '../../src/contable/plan-cuentas.js';
import { PLAN_EJEMPLO } from '../plan-ejemplo.js';

describe('plan de cuentas', () => {
  it('accepts a consistent chart and sorts it by code', () => {
    const plan = new PlanDeCuentas([...PLAN_EJEMPLO].reverse());
    expect(plan.cuentas.map((c) => c.codigo).slice(0, 4)).toEqual(['1', '1.1', '1.1.1', '1.1.2']);
    expect(plan.buscar('4.1')?.nombre).toBe('Ventas');
  });

  it('compares codes numerically by segment', () => {
    expect(compararCodigos('1.9', '1.10')).toBeLessThan(0);
    expect(compararCodigos('1', '1.1')).toBeLessThan(0);
    expect(compararCodigos('2', '1.9')).toBeGreaterThan(0);
  });

  it('derives parents and descendants from the code', () => {
    expect(codigoPadre('1.1.2')).toBe('1.1');
    expect(codigoPadre('1')).toBeNull();
    expect(perteneceA('1.1.2', '1.1')).toBe(true);
    expect(perteneceA('1.10', '1.1')).toBe(false);
  });

  it('reports every structural problem', () => {
    const problemas = validarPlan([
      { codigo: '1', nombre: 'Activo', tipo: 'ACTIVO', imputable: true },
      { codigo: '1.1', nombre: 'Caja', tipo: 'PASIVO', imputable: true },
      { codigo: '1.1', nombre: 'Otra', tipo: 'ACTIVO', imputable: true },
      { codigo: '2.1', nombre: 'Huerfana', tipo: 'PASIVO', imputable: true },
      { codigo: 'x', nombre: ' ', tipo: 'ACTIVO', imputable: true },
    ]);
    expect(problemas).toEqual(
      expect.arrayContaining([
        { codigo: '1.1', problema: 'PADRE_IMPUTABLE' },
        { codigo: '1.1', problema: 'TIPO_DISTINTO_DEL_PADRE' },
        { codigo: '1.1', problema: 'CODIGO_DUPLICADO' },
        { codigo: '2.1', problema: 'PADRE_INEXISTENTE' },
        { codigo: 'x', problema: 'CODIGO_INVALIDO' },
        { codigo: 'x', problema: 'NOMBRE_VACIO' },
      ]),
    );
    expect(
      () => new PlanDeCuentas([{ codigo: '1.1', nombre: 'Caja', tipo: 'ACTIVO', imputable: true }]),
    ).toThrow(PlanInvalidoError);
  });
});
