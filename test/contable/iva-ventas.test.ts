import { describe, expect, it } from 'vitest';
import { subdiarioIvaVentas } from '../../src/contable/iva-ventas.js';
import { comprobante } from '../plan-ejemplo.js';

describe('subdiario de IVA ventas', () => {
  it('lists comprobantes by date, notas de crédito in negative, with totals per rate', () => {
    const f1 = comprobante({ fecha: '2026-03-12', puntoVenta: 2, numero: 7 });
    const f2 = comprobante({
      fecha: '2026-03-10',
      importes: {
        neto: '200.00',
        noGravado: '0.00',
        exento: '10.00',
        iva: [
          { alicuota: '21', baseImponible: '100.00', importe: '21.00' },
          { alicuota: '10.5', baseImponible: '100.00', importe: '10.50' },
        ],
        ivaTotal: '31.50',
        tributos: '0.00',
        total: '241.50',
      },
    });
    const nc = comprobante({
      fecha: '2026-03-15',
      clase: 'NOTA_CREDITO',
      tipoComprobante: { codigo: 8, descripcion: 'Nota de Crédito B', letra: 'B' },
    });
    const s = subdiarioIvaVentas([f1, nc, f2]);
    expect(s.filas.map((f) => [f.fecha, f.comprobante, f.total])).toEqual([
      ['2026-03-10', 'Factura B', '241.50'],
      ['2026-03-12', 'Factura B', '121.00'],
      ['2026-03-15', 'Nota de Crédito B', '-121.00'],
    ]);
    expect(s.filas.at(1)?.numero).toBe('00002-00000007');
    expect(s.filas.at(2)?.iva).toEqual({ '21': '-21.00' });
    expect(s.totales).toEqual({
      neto: '200.00',
      noGravado: '0.00',
      exento: '10.00',
      iva: { '21': '21.00', '10.5': '10.50' },
      otrosTributos: '0.00',
      total: '241.50',
    });
  });
});
