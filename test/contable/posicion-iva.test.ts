import { describe, expect, it } from 'vitest';
import { subdiarioIvaCompras } from '../../src/contable/iva-compras.js';
import { subdiarioIvaVentas } from '../../src/contable/iva-ventas.js';
import { posicionIva } from '../../src/contable/posicion-iva.js';
import { compra, comprobante } from '../plan-ejemplo.js';

describe('posición mensual de IVA', () => {
  it('subtracts crédito from débito per month and per rate', () => {
    const ventas = subdiarioIvaVentas([
      comprobante({ fecha: '2026-03-10' }),
      comprobante({ fecha: '2026-03-20' }),
      comprobante({ fecha: '2026-04-02', clase: 'NOTA_CREDITO' }),
    ]);
    const compras = subdiarioIvaCompras([
      { id: 'a', comprobante: compra({ fecha: '2026-03-05' }) },
      {
        id: 'b',
        comprobante: compra({
          fecha: '2026-04-15',
          importes: {
            neto: '100.00',
            noGravado: '0.00',
            exento: '0.00',
            iva: [{ alicuota: '10.5', baseImponible: '100.00', importe: '10.50' }],
            percepciones: '0.00',
            total: '110.50',
          },
        }),
      },
    ]);
    expect(posicionIva(ventas, compras)).toEqual([
      {
        mes: '2026-03',
        debitoPorAlicuota: { '21': '42.00' },
        creditoPorAlicuota: { '21': '210.00' },
        debito: '42.00',
        credito: '210.00',
        saldo: '-168.00',
      },
      {
        mes: '2026-04',
        debitoPorAlicuota: { '21': '-21.00' },
        creditoPorAlicuota: { '10.5': '10.50' },
        debito: '-21.00',
        credito: '10.50',
        saldo: '-31.50',
      },
    ]);
  });

  it('is empty without comprobantes', () => {
    expect(posicionIva(subdiarioIvaVentas([]), subdiarioIvaCompras([]))).toEqual([]);
  });
});
