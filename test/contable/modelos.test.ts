import { describe, expect, it } from 'vitest';
import { validarReglasCompras } from '../../src/contable/compras.js';
import { asientoDeComprobante, validarReglas } from '../../src/contable/imputacion.js';
import { MODELOS } from '../../src/contable/modelos.js';
import { PlanDeCuentas, validarPlan } from '../../src/contable/plan-cuentas.js';
import type { ComprobanteFiscal } from '../../src/integracion/comprobante-fiscal.js';
import { comprobante } from '../plan-ejemplo.js';

const FACTURA_C: Partial<ComprobanteFiscal> = {
  tipoComprobante: { codigo: 11, descripcion: 'Factura C', letra: 'C' },
  importes: {
    neto: '1000.00',
    noGravado: '0.00',
    exento: '0.00',
    iva: [],
    ivaTotal: '0.00',
    tributos: '0.00',
    total: '1000.00',
  },
};

describe.each(MODELOS)('modelo $id', (m) => {
  const plan = new PlanDeCuentas(m.cuentas);

  it('has a valid chart and rules that only name leaf accounts', () => {
    expect(validarPlan(m.cuentas)).toEqual([]);
    expect(validarReglas(m.reglasVentas, plan)).toEqual([]);
    expect(validarReglasCompras(m.reglasCompras, plan)).toEqual([]);
    for (const t of m.tesoreria)
      expect(plan.buscar(t.cuentaCodigo)).toMatchObject({ tipo: 'ACTIVO', imputable: true });
  });

  it('says where it comes from', () => {
    expect(m.fuente).toMatch(/sin revisión profesional/);
  });
});

describe('modelo monotributo-servicios', () => {
  const m = MODELOS[0];
  if (m === undefined) throw new Error('setup');

  it('books a Factura C as deudores por ventas against servicios', () => {
    const r = asientoDeComprobante(comprobante(FACTURA_C), m.reglasVentas);
    if (!r.ok) throw new Error(r.error.codigo);
    expect(r.asiento.lineas).toEqual([
      expect.objectContaining({ cuenta: '1.2.01', debe: '1000.00', haber: '0.00' }),
      expect.objectContaining({ cuenta: '4.1.01', debe: '0.00', haber: '1000.00' }),
    ]);
  });

  it('stops on a comprobante with IVA instead of guessing an account', () => {
    const r = asientoDeComprobante(comprobante(), m.reglasVentas);
    expect(r).toEqual({ ok: false, error: { codigo: 'ALICUOTA_SIN_CUENTA', alicuota: '21' } });
  });
});
