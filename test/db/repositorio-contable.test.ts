import { beforeEach, describe, expect, it } from 'vitest';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { ErrorContable, RepositorioContable } from '../../src/db/repositorio-contable.js';
import { sumasYSaldos } from '../../src/contable/reportes.js';
import { PLAN_EJEMPLO, linea } from '../plan-ejemplo.js';

let db: Db;
let repo: RepositorioContable;
let empresa: string;
let ejercicio: string;

const venta = {
  fecha: '2026-03-10',
  concepto: 'Factura B 0001-00000001',
  lineas: [linea('1.1.1', '121.00', '0.00'), linea('4.1', '0.00', '100.00'), linea('2.1', '0.00', '21.00')],
};

const codigoError = (f: () => unknown): string | undefined => {
  try {
    f();
  } catch (e) {
    return e instanceof ErrorContable ? e.codigo : String(e);
  }
  return undefined;
};

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  repo = new RepositorioContable(db);
  empresa = repo.crearEmpresa({ cuit: '20000000001', razonSocial: 'Empresa de prueba' });
  ejercicio = repo.abrirEjercicio(empresa, { inicio: '2026-01-01', cierre: '2026-12-31' });
  repo.agregarCuentas(empresa, PLAN_EJEMPLO);
});

describe('RepositorioContable', () => {
  it('registers entries with correlative numbers per fiscal year', () => {
    const a = repo.registrarAsiento(empresa, venta, { tipo: 'MANUAL' });
    const b = repo.registrarAsiento(empresa, { ...venta, fecha: '2026-03-11' }, { tipo: 'MANUAL' });
    expect(a.ok && a.asiento.numero).toBe(1);
    expect(b.ok && b.asiento.numero).toBe(2);
    expect(repo.asientos(empresa, '2026-01-01', '2026-12-31')).toHaveLength(2);
  });

  it('returns validation errors without storing anything', () => {
    const r = repo.registrarAsiento(
      empresa,
      { ...venta, lineas: [linea('1.1.1', '1.00', '0.00'), linea('4.1', '0.00', '2.00')] },
      { tipo: 'MANUAL' },
    );
    expect(r).toEqual({ ok: false, errores: [{ codigo: 'DESCUADRADO' }] });
    expect(repo.asientos(empresa, '2026-01-01', '2026-12-31')).toHaveLength(0);
  });

  it('is idempotent for entries coming from fiscal', () => {
    const origen = { tipo: 'FISCAL', referencia: '6f1c2b1e-0000-4000-8000-000000000001' } as const;
    const a = repo.registrarAsiento(empresa, venta, origen);
    const b = repo.registrarAsiento(empresa, venta, origen);
    expect(a.ok && b.ok && b.yaExistia && b.asiento.id === a.asiento.id).toBe(true);
    expect(repo.asientos(empresa, '2026-01-01', '2026-12-31')).toHaveLength(1);
  });

  it('requires an open fiscal year for the date', () => {
    expect(
      codigoError(() =>
        repo.registrarAsiento(empresa, { ...venta, fecha: '2027-01-05' }, { tipo: 'MANUAL' }),
      ),
    ).toBe('SIN_EJERCICIO_PARA_LA_FECHA');
    repo.cerrarEjercicio(ejercicio);
    expect(repo.registrarAsiento(empresa, venta, { tipo: 'MANUAL' })).toEqual({
      ok: false,
      errores: [{ codigo: 'EJERCICIO_CERRADO' }],
    });
    expect(
      codigoError(() => {
        repo.cerrarEjercicio(ejercicio);
      }),
    ).toBe('EJERCICIO_YA_CERRADO');
  });

  it('rejects overlapping fiscal years', () => {
    expect(
      codigoError(() => repo.abrirEjercicio(empresa, { inicio: '2026-07-01', cierre: '2027-06-30' })),
    ).toBe('EJERCICIOS_SUPERPUESTOS');
    expect(repo.abrirEjercicio(empresa, { inicio: '2027-01-01', cierre: '2027-12-31' })).toHaveLength(36);
  });

  it('reverses an entry once, leaving every balance at zero', () => {
    const a = repo.registrarAsiento(empresa, venta, { tipo: 'MANUAL' });
    if (!a.ok) throw new Error('setup');
    const c = repo.anularAsiento(empresa, a.asiento.id, '2026-03-12', 'Anula asiento 1');
    expect(c.ok && c.asiento.numero).toBe(2);
    const b = sumasYSaldos(repo.planDeCuentas(empresa), repo.asientos(empresa, '2026-01-01', '2026-12-31'));
    expect(b.filas.every((f) => f.saldoDeudor === '0.00' && f.saldoAcreedor === '0.00')).toBe(true);
    expect(codigoError(() => repo.anularAsiento(empresa, a.asiento.id, '2026-03-12', 'otra vez'))).toBe(
      'ASIENTO_YA_ANULADO',
    );
    if (!c.ok) throw new Error('setup');
    expect(codigoError(() => repo.anularAsiento(empresa, c.asiento.id, '2026-03-12', 'x'))).toBe(
      'CONTRAASIENTO_NO_SE_ANULA',
    );
  });

  it('validates the chart including the accounts already stored', () => {
    expect(() => {
      repo.agregarCuentas(empresa, [{ codigo: '1.1.1.1', nombre: 'Sub', tipo: 'ACTIVO', imputable: true }]);
    }).toThrow(/PADRE_IMPUTABLE/);
  });

  it('keeps the ledger append-only at the database level', () => {
    const a = repo.registrarAsiento(empresa, venta, { tipo: 'MANUAL' });
    if (!a.ok) throw new Error('setup');
    for (const sql of [
      'UPDATE asientos SET concepto = ? WHERE id = ?',
      'UPDATE lineas_asiento SET debe = ? WHERE asiento_id = ?',
      'DELETE FROM asientos WHERE concepto <> ? AND id = ?',
      'DELETE FROM lineas_asiento WHERE debe <> ? AND asiento_id = ?',
    ]) {
      expect(() => db.prepare(sql).run('x', a.asiento.id)).toThrow(/append-only/);
    }
    expect(() => db.prepare('UPDATE cuentas SET nombre = ? WHERE empresa_id = ?').run('x', empresa)).toThrow(
      /append-only/,
    );
  });

  it('does not let a stored entry grow extra lines', () => {
    const a = repo.registrarAsiento(empresa, venta, { tipo: 'MANUAL' });
    if (!a.ok) throw new Error('setup');
    expect(() =>
      db
        .prepare(
          'INSERT INTO lineas_asiento (asiento_id, orden, empresa_id, cuenta_codigo, debe, haber) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(a.asiento.id, 3, empresa, '5.1', '1.00', '0.00'),
    ).toThrow(/line outside its entry/);
  });

  it('rejects an invalid CUIT', () => {
    expect(codigoError(() => repo.crearEmpresa({ cuit: '20-00000000-1', razonSocial: 'X' }))).toBe(
      'CUIT_INVALIDO',
    );
  });
});
