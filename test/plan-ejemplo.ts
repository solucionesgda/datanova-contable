import type { Cuenta } from '../src/contable/plan-cuentas.js';

/** Test-only chart of accounts. It is NOT a model chart: the real one comes from the accountant. */
export const PLAN_EJEMPLO: Cuenta[] = [
  { codigo: '1', nombre: 'Activo', tipo: 'ACTIVO', imputable: false },
  { codigo: '1.1', nombre: 'Caja y bancos', tipo: 'ACTIVO', imputable: false },
  { codigo: '1.1.1', nombre: 'Caja', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.1.2', nombre: 'Banco cuenta corriente', tipo: 'ACTIVO', imputable: true },
  { codigo: '1.2', nombre: 'Deudores por ventas', tipo: 'ACTIVO', imputable: true },
  { codigo: '2', nombre: 'Pasivo', tipo: 'PASIVO', imputable: false },
  { codigo: '2.1', nombre: 'IVA debito fiscal', tipo: 'PASIVO', imputable: true },
  { codigo: '3', nombre: 'Patrimonio neto', tipo: 'PATRIMONIO_NETO', imputable: false },
  { codigo: '3.1', nombre: 'Capital', tipo: 'PATRIMONIO_NETO', imputable: true },
  { codigo: '4', nombre: 'Ingresos', tipo: 'RESULTADO_POSITIVO', imputable: false },
  { codigo: '4.1', nombre: 'Ventas', tipo: 'RESULTADO_POSITIVO', imputable: true },
  { codigo: '5', nombre: 'Egresos', tipo: 'RESULTADO_NEGATIVO', imputable: false },
  { codigo: '5.1', nombre: 'Gastos generales', tipo: 'RESULTADO_NEGATIVO', imputable: true },
];

export const linea = (cuenta: string, debe: string, haber: string) => ({ cuenta, debe, haber });
