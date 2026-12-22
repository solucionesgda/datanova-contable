import { describe, expect, it } from 'vitest';
import {
  detectarColumnas,
  interpretarExtracto,
  leerFecha,
  leerMonto,
} from '../../src/contable/extracto-texto.js';

describe('leerMonto', () => {
  it.each([
    ['1.234,56', false, '1234.56'],
    ['-1.234,56', true, '1234.56'],
    ['$ 1.234,5', false, '1234.50'],
    ['1,234.56', false, '1234.56'],
    ['(500,00)', true, '500.00'],
    ['500-', true, '500.00'],
    ['1.000', false, '1000.00'],
    ['1000', false, '1000.00'],
    ['12,5', false, '12.50'],
    ['0,99', false, '0.99'],
  ])('%s', (texto, negativo, importe) => {
    expect(leerMonto(texto)).toEqual({ negativo, importe });
  });

  it.each(['', 'abc', '1,2,3,4', '12.345,678', '1.23.4'])('rejects %j', (texto) => {
    expect(leerMonto(texto)).toBeNull();
  });
});

describe('leerFecha', () => {
  it.each([
    ['05/12/2026', '2026-12-05'],
    ['5/12/26', '2026-12-05'],
    ['2026-12-05', '2026-12-05'],
    ['05-12-2026 14:30', '2026-12-05'],
  ])('%s', (t, f) => {
    expect(leerFecha(t)).toBe(f);
  });
  it('rejects impossible dates', () => {
    expect(leerFecha('31/02/2026')).toBeNull();
    expect(leerFecha('Total')).toBeNull();
  });
});

describe('interpretarExtracto', () => {
  it('reads the Macro layout pasted from Excel, purchases positive, skipping dollar-only lines', () => {
    const texto = [
      'Resumen de cuenta',
      '',
      'Fecha\tComprobante\tDetalle de la transacción\tPesos\tDólares',
      '03/12/2026\t000123\tSUPERMERCADO EL SOL\t45.320,50\t',
      '05/12/2026\t000124\tNETFLIX.COM\t\t9,99',
      '07/12/2026\t000125\tSU PAGO EN PESOS\t-120.000,00\t',
      '\t\tTotal\t-74.679,50\t',
    ].join('\n');
    const r = interpretarExtracto(texto);
    expect(r.perfil).toBe('macro');
    expect(r.positivos).toBe('SALIDA');
    expect(r.filas).toEqual([
      {
        linea: 4,
        fecha: '2026-12-03',
        descripcion: 'SUPERMERCADO EL SOL',
        importe: '45320.50',
        sentido: 'SALIDA',
      },
      {
        linea: 6,
        fecha: '2026-12-07',
        descripcion: 'SU PAGO EN PESOS',
        importe: '120000.00',
        sentido: 'ENTRADA',
      },
    ]);
    expect(r.errores).toEqual([{ linea: 5, motivo: 'SIN_IMPORTE_EN_PESOS' }]);
  });

  it('reads a bank CSV with debit and credit columns and quoted fields', () => {
    const texto = [
      'Fecha;Concepto;Débito;Crédito;Saldo',
      '01/12/2026;"DEBITO AUTOMATICO; EDENOR";15.200,00;;100.000,00',
      '02/12/2026;TRANSFERENCIA RECIBIDA;;250.000,00;350.000,00',
    ].join('\n');
    const r = interpretarExtracto(texto);
    expect(r.columnas).toEqual({ fecha: 0, descripcion: 1, debito: 2, credito: 3 });
    expect(r.filas.map((f) => [f.descripcion, f.importe, f.sentido])).toEqual([
      ['DEBITO AUTOMATICO; EDENOR', '15200.00', 'SALIDA'],
      ['TRANSFERENCIA RECIBIDA', '250000.00', 'ENTRADA'],
    ]);
  });

  it('reads the Santander account layout, taking the amount from whichever account column has it', () => {
    const texto = [
      'Fecha\tDescripción\tCaja de ahorro\tCuenta corriente\tSaldo total\t',
      '01/12/2026\tDEBITO AUTOMATICO EDENOR\t-15.200,00\t\t84.800,00',
      '02/12/2026\tCOMISION MANTENIMIENTO\t\t-3.500,00\t81.300,00',
      '03/12/2026\tTRANSFERENCIA RECIBIDA\t250.000,00\t\t331.300,00',
    ].join('\n');
    const r = interpretarExtracto(texto);
    expect(r.perfil).toBe('santander');
    expect(r.filas.map((f) => [f.importe, f.sentido])).toEqual([
      ['15200.00', 'SALIDA'],
      ['3500.00', 'SALIDA'],
      ['250000.00', 'ENTRADA'],
    ]);
  });

  it('uses the columns and sign the person chose', () => {
    const texto = 'a,b,c\n10/12/2026,CAFE,1500\n';
    const r = interpretarExtracto(texto, {
      columnas: { fecha: 0, descripcion: 1, importe: 2 },
      positivos: 'SALIDA',
    });
    expect(r.filas).toEqual([
      { linea: 2, fecha: '2026-12-10', descripcion: 'CAFE', importe: '1500.00', sentido: 'SALIDA' },
    ]);
  });

  it('finds nothing without a recognizable header', () => {
    expect(detectarColumnas(['x', 'y'])).toBeNull();
    expect(interpretarExtracto('x\ty\n1\t2').columnas).toBeNull();
  });
});
