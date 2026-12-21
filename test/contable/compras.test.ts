import { describe, expect, it } from 'vitest';
import { validarAsiento } from '../../src/contable/asiento.js';
import {
  asientoDeCompra,
  validarComprobanteRecibido,
  validarReglasCompras,
} from '../../src/contable/compras.js';
import { PlanDeCuentas } from '../../src/contable/plan-cuentas.js';
import { PLAN_EJEMPLO, REGLAS_COMPRAS_EJEMPLO, compra, linea } from '../plan-ejemplo.js';

const plan = new PlanDeCuentas(PLAN_EJEMPLO);
const ejercicio = { inicio: '2026-01-01', cierre: '2026-12-31', cerrado: false };
const codigos = (c: ReturnType<typeof compra>) => validarComprobanteRecibido(c).map((e) => e.codigo);

describe('validarComprobanteRecibido', () => {
  it('accepts a comprobante whose parts add up to the total', () => {
    expect(validarComprobanteRecibido(compra())).toEqual([]);
  });

  it('rejects amounts that do not add up, even by one cent, without recalculating IVA', () => {
    const c = compra();
    expect(codigos({ ...c, importes: { ...c.importes, total: '1240.01' } })).toEqual(['IMPORTES_NO_CIERRAN']);
  });

  it('checks supplier, numbering, date, amounts and rates', () => {
    const c = compra();
    expect(
      codigos({
        ...c,
        proveedor: { cuit: '30-0000', razonSocial: ' ' },
        puntoVenta: 0,
        fecha: '2026-13-01',
        importes: {
          ...c.importes,
          neto: '1000',
          iva: [
            { alicuota: '21%', baseImponible: '1.00', importe: '1.00' },
            { alicuota: '21%', baseImponible: '1.00', importe: '1.00' },
          ],
        },
      }),
    ).toEqual(
      expect.arrayContaining([
        'CUIT_INVALIDO',
        'RAZON_SOCIAL_VACIA',
        'NUMERACION_INVALIDA',
        'FECHA_INVALIDA',
        'IMPORTE_INVALIDO',
        'ALICUOTA_INVALIDA',
        'ALICUOTA_REPETIDA',
      ]),
    );
    expect(
      codigos({
        ...c,
        importes: {
          neto: '0.00',
          noGravado: '0.00',
          exento: '0.00',
          iva: [],
          percepciones: '0.00',
          total: '0.00',
        },
      }),
    ).toEqual(['TOTAL_EN_CERO']);
  });
});

describe('asientoDeCompra', () => {
  it('books a factura: net, IVA and percepciones to debe, supplier to haber', () => {
    const r = asientoDeCompra(compra({ puntoVenta: 4, numero: 99 }), REGLAS_COMPRAS_EJEMPLO);
    expect(r).toEqual({
      ok: true,
      asiento: {
        fecha: '2026-03-05',
        concepto: 'Factura A 00004-00000099 Proveedor de prueba SA',
        lineas: [
          linea('5.2', '1000.00', '0.00'),
          linea('1.4', '30.00', '0.00'),
          linea('1.3', '210.00', '0.00'),
          linea('2.3', '0.00', '1240.00'),
        ],
      },
    });
    if (r.ok) expect(validarAsiento(r.asiento, plan, ejercicio).ok).toBe(true);
  });

  it('books a nota de crédito reversed, and uses a specific account for the net when given', () => {
    const r = asientoDeCompra(compra({ clase: 'NOTA_CREDITO', cuentaNeto: '5.1' }), REGLAS_COMPRAS_EJEMPLO);
    expect(r.ok && r.asiento.lineas.map((l) => [l.cuenta, l.debe, l.haber])).toEqual([
      ['5.1', '0.00', '1000.00'],
      ['1.4', '0.00', '30.00'],
      ['1.3', '0.00', '210.00'],
      ['2.3', '1240.00', '0.00'],
    ]);
  });

  it('refuses a rate with no account', () => {
    expect(asientoDeCompra(compra(), { ...REGLAS_COMPRAS_EJEMPLO, ivaPorAlicuota: {} })).toEqual({
      ok: false,
      alicuotaSinCuenta: '21',
    });
  });

  it('validates the rules against the chart', () => {
    expect(validarReglasCompras(REGLAS_COMPRAS_EJEMPLO, plan)).toEqual([]);
    expect(validarReglasCompras({ ...REGLAS_COMPRAS_EJEMPLO, contrapartida: '2' }, plan)).toEqual([
      { regla: 'contrapartida', cuenta: '2' },
    ]);
  });
});
