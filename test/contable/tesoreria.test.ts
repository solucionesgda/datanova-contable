import { describe, expect, it } from 'vitest';
import {
  type LineaExtracto,
  type LineaLibro,
  asientoDeMovimiento,
  estadoConciliacion,
  sugerirConciliacion,
} from '../../src/contable/tesoreria.js';
import { linea } from '../plan-ejemplo.js';

const mov = {
  fecha: '2026-03-01',
  importe: '500.00',
  cuentaTesoreria: '1.1.2',
  contrapartida: '1.2',
  concepto: 'x',
};

describe('asientoDeMovimiento', () => {
  it('COBRO: debe the bank, haber the other side; PAGO and TRANSFERENCIA: the reverse', () => {
    expect(asientoDeMovimiento({ ...mov, tipo: 'COBRO' }).lineas).toEqual([
      linea('1.1.2', '500.00', '0.00'),
      linea('1.2', '0.00', '500.00'),
    ]);
    expect(asientoDeMovimiento({ ...mov, tipo: 'PAGO', contrapartida: '2.3' }).lineas).toEqual([
      linea('2.3', '500.00', '0.00'),
      linea('1.1.2', '0.00', '500.00'),
    ]);
    expect(asientoDeMovimiento({ ...mov, tipo: 'TRANSFERENCIA', contrapartida: '1.1.3' }).lineas).toEqual([
      linea('1.1.3', '500.00', '0.00'),
      linea('1.1.2', '0.00', '500.00'),
    ]);
  });
});

const libro = (
  asientoId: string,
  fecha: string,
  sentido: 'ENTRADA' | 'SALIDA',
  importe: string,
): LineaLibro => ({
  asientoId,
  orden: 0,
  fecha,
  concepto: asientoId,
  sentido,
  importe,
});
const ext = (id: string, fecha: string, sentido: 'ENTRADA' | 'SALIDA', importe: string): LineaExtracto => ({
  id,
  fecha,
  descripcion: id,
  sentido,
  importe,
});

describe('sugerirConciliacion', () => {
  it('pairs same direction and amount within the tolerance, closest date first, each line once', () => {
    const s = sugerirConciliacion(
      [
        ext('e1', '2026-03-03', 'ENTRADA', '100.00'),
        ext('e2', '2026-03-04', 'ENTRADA', '100.00'),
        ext('e3', '2026-03-04', 'SALIDA', '50.00'),
      ],
      [
        libro('a', '2026-03-01', 'ENTRADA', '100.00'),
        libro('b', '2026-03-04', 'ENTRADA', '100.00'),
        libro('c', '2026-03-04', 'ENTRADA', '50.00'),
        libro('d', '2026-02-01', 'SALIDA', '50.00'),
      ],
      5,
    );
    expect(s).toEqual([
      { extractoId: 'e1', libro: 'b#0', diferenciaDias: 1 },
      { extractoId: 'e2', libro: 'a#0', diferenciaDias: 3 },
    ]);
  });
});

describe('estadoConciliacion', () => {
  it('explains the difference between books and statement with the pending lines', () => {
    const l = [libro('a', '2026-03-01', 'ENTRADA', '1000.00'), libro('b', '2026-03-02', 'SALIDA', '200.00')];
    const e = [ext('e1', '2026-03-01', 'ENTRADA', '1000.00'), ext('e2', '2026-03-05', 'SALIDA', '15.00')];
    const s = estadoConciliacion(l, e, { libro: new Set(['a#0']), extracto: new Set(['e1']) });
    expect(s).toMatchObject({ saldoLibros: '800.00', saldoExtracto: '985.00', diferencia: '-185.00' });
    expect(s.libroPendiente.map((x) => x.asientoId)).toEqual(['b']);
    expect(s.extractoPendiente.map((x) => x.id)).toEqual(['e2']);
  });
});
