import { describe, expect, it } from 'vitest';
import { validarAsiento } from '../../src/contable/asiento.js';
import { asientoDeComprobante, validarReglas } from '../../src/contable/imputacion.js';
import { PlanDeCuentas } from '../../src/contable/plan-cuentas.js';
import { PLAN_EJEMPLO, REGLAS_EJEMPLO, comprobante, linea } from '../plan-ejemplo.js';

const plan = new PlanDeCuentas(PLAN_EJEMPLO);
const ejercicio = { inicio: '2026-01-01', cierre: '2026-12-31', cerrado: false };

describe('asientoDeComprobante', () => {
  it('books a factura: contrapartida to debe, sales and IVA to haber', () => {
    const r = asientoDeComprobante(comprobante({ puntoVenta: 3, numero: 42 }), REGLAS_EJEMPLO);
    expect(r).toEqual({
      ok: true,
      asiento: {
        fecha: '2026-03-10',
        concepto: 'Factura B 00003-00000042',
        lineas: [
          linea('1.1.1', '121.00', '0.00'),
          linea('4.1', '0.00', '100.00'),
          linea('2.1', '0.00', '21.00'),
        ],
      },
    });
    if (r.ok) expect(validarAsiento(r.asiento, plan, ejercicio).ok).toBe(true);
  });

  it('books a nota de crédito with debe and haber swapped', () => {
    const r = asientoDeComprobante(
      comprobante({
        clase: 'NOTA_CREDITO',
        tipoComprobante: { codigo: 8, descripcion: 'Nota de Crédito B', letra: 'B' },
      }),
      REGLAS_EJEMPLO,
    );
    expect(r.ok && r.asiento.lineas).toEqual([
      linea('1.1.1', '0.00', '121.00'),
      linea('4.1', '100.00', '0.00'),
      linea('2.1', '21.00', '0.00'),
    ]);
  });

  it('books a factura C (no IVA) and several rates, leaving out zero lines', () => {
    const c = asientoDeComprobante(
      comprobante({
        importes: {
          neto: '50.00',
          noGravado: '0.00',
          exento: '0.00',
          iva: [],
          ivaTotal: '0.00',
          tributos: '0.00',
          total: '50.00',
        },
      }),
      REGLAS_EJEMPLO,
    );
    expect(c.ok && c.asiento.lineas).toEqual([
      linea('1.1.1', '50.00', '0.00'),
      linea('4.1', '0.00', '50.00'),
    ]);

    const varias = asientoDeComprobante(
      comprobante({
        importes: {
          neto: '200.00',
          noGravado: '5.00',
          exento: '0.00',
          iva: [
            { alicuota: '21', baseImponible: '100.00', importe: '21.00' },
            { alicuota: '10.5', baseImponible: '100.00', importe: '10.50' },
          ],
          ivaTotal: '31.50',
          tributos: '0.00',
          total: '236.50',
        },
      }),
      REGLAS_EJEMPLO,
    );
    expect(varias.ok && varias.asiento.lineas.map((l) => [l.cuenta, l.debe, l.haber])).toEqual([
      ['1.1.1', '236.50', '0.00'],
      ['4.1', '0.00', '200.00'],
      ['4.1', '0.00', '5.00'],
      ['2.1', '0.00', '21.00'],
      ['2.2', '0.00', '10.50'],
    ]);
  });

  it('refuses what it cannot book without guessing', () => {
    expect(
      asientoDeComprobante(comprobante({ moneda: { codigo: 'DOL', cotizacion: '1000' } }), REGLAS_EJEMPLO),
    ).toEqual({
      ok: false,
      error: { codigo: 'MONEDA_EXTRANJERA_NO_SOPORTADA', moneda: 'DOL' },
    });
    expect(asientoDeComprobante(comprobante(), { ...REGLAS_EJEMPLO, ivaPorAlicuota: {} })).toEqual({
      ok: false,
      error: { codigo: 'ALICUOTA_SIN_CUENTA', alicuota: '21' },
    });
    const c = comprobante();
    expect(
      asientoDeComprobante({ ...c, importes: { ...c.importes, total: '121.01' } }, REGLAS_EJEMPLO),
    ).toEqual({
      ok: false,
      error: { codigo: 'IMPORTES_NO_CIERRAN' },
    });
  });
});

describe('validarReglas', () => {
  it('accepts rules over leaf accounts and names the bad ones', () => {
    expect(validarReglas(REGLAS_EJEMPLO, plan)).toEqual([]);
    expect(validarReglas({ ...REGLAS_EJEMPLO, ventas: '4', ivaPorAlicuota: { '21': '9.9' } }, plan)).toEqual([
      { codigo: 'CUENTA_DE_REGLA_INVALIDA', regla: 'ventas', cuenta: '4' },
      { codigo: 'CUENTA_DE_REGLA_INVALIDA', regla: 'ivaPorAlicuota.21', cuenta: '9.9' },
    ]);
  });
});
