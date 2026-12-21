import { beforeEach, describe, expect, it } from 'vitest';
import { subdiarioIvaCompras } from '../../src/contable/iva-compras.js';
import { mayor } from '../../src/contable/reportes.js';
import { abrirBase, type Db } from '../../src/db/conexion.js';
import { migrar } from '../../src/db/migrador.js';
import { RepositorioCompras } from '../../src/db/repositorio-compras.js';
import { RepositorioContable } from '../../src/db/repositorio-contable.js';
import { PLAN_EJEMPLO, REGLAS_COMPRAS_EJEMPLO, compra } from '../plan-ejemplo.js';

let db: Db;
let contable: RepositorioContable;
let compras: RepositorioCompras;
let empresaId: string;
const asientos = () => contable.asientos(empresaId, '2026-01-01', '2026-12-31');

beforeEach(() => {
  db = abrirBase(':memory:');
  migrar(db);
  contable = new RepositorioContable(db);
  compras = new RepositorioCompras(db, contable);
  empresaId = contable.crearEmpresa({ cuit: '20000000001', razonSocial: 'Empresa de prueba' });
  contable.abrirEjercicio(empresaId, { inicio: '2026-01-01', cierre: '2026-12-31' });
  contable.agregarCuentas(empresaId, PLAN_EJEMPLO);
  compras.guardarReglas(empresaId, REGLAS_COMPRAS_EJEMPLO);
});

describe('RepositorioCompras', () => {
  it('loads a purchase with its entry and lists it in the IVA compras subdiario', () => {
    const r = compras.registrar(empresaId, compra());
    expect(r.ok).toBe(true);
    expect(mayor(asientos(), '2.3').saldo).toBe('-1240.00');
    expect(mayor(asientos(), '1.3').saldo).toBe('210.00');
    const s = subdiarioIvaCompras(compras.vigentes(empresaId, '2026-01-01', '2026-12-31'));
    expect(s.totales).toMatchObject({ neto: '1000.00', iva: { '21': '210.00' }, otrosTributos: '30.00' });
  });

  it('rejects the same comprobante twice, but accepts it again after reversing the first one', () => {
    const c = compra();
    const primera = compras.registrar(empresaId, c);
    if (!primera.ok) throw new Error('setup');
    expect(compras.registrar(empresaId, c)).toEqual({
      ok: false,
      motivo: { tipo: 'DUPLICADO', existente: primera.id },
    });
    expect(compras.registrar(empresaId, { ...c, letra: 'B' }).ok).toBe(true);

    expect(compras.anular(empresaId, primera.id, '2026-03-06').ok).toBe(true);
    expect(compras.vigentes(empresaId, '2026-01-01', '2026-12-31')).toHaveLength(1);
    expect(compras.registrar(empresaId, c).ok).toBe(true);
    expect(asientos()).toHaveLength(4);
  });

  it('needs valid rules and a valid comprobante, and stores nothing otherwise', () => {
    const otra = contable.crearEmpresa({ cuit: '20000000002', razonSocial: 'Sin reglas' });
    expect(compras.registrar(otra, compra())).toEqual({ ok: false, motivo: { tipo: 'SIN_REGLAS' } });
    const c = compra();
    expect(compras.registrar(empresaId, { ...c, importes: { ...c.importes, total: '1.00' } })).toMatchObject({
      ok: false,
      motivo: { tipo: 'COMPROBANTE_INVALIDO' },
    });
    expect(compras.registrar(empresaId, compra({ fecha: '2027-02-01' }))).toEqual({
      ok: false,
      motivo: { tipo: 'CONTABLE', codigo: 'SIN_EJERCICIO_PARA_LA_FECHA' },
    });
    expect(compras.registrar(empresaId, compra({ cuentaNeto: '9.9' }))).toMatchObject({
      ok: false,
      motivo: { tipo: 'ASIENTO_INVALIDO' },
    });
    compras.guardarReglas(empresaId, { ...REGLAS_COMPRAS_EJEMPLO, compras: '5' });
    expect(compras.registrar(empresaId, compra())).toMatchObject({
      ok: false,
      motivo: { tipo: 'REGLAS_INVALIDAS' },
    });
    expect(asientos()).toHaveLength(0);
    expect(db.prepare('SELECT count(*) AS n FROM comprobantes_recibidos').get()).toEqual({ n: 0 });
  });

  it('keeps purchases append-only', () => {
    const r = compras.registrar(empresaId, compra());
    if (!r.ok) throw new Error('setup');
    expect(() => db.prepare('DELETE FROM comprobantes_recibidos WHERE id = ?').run(r.id)).toThrow(
      /append-only/,
    );
  });
});
