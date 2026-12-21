import { validarReglasCompras } from '../contable/compras.js';
import { validarReglas } from '../contable/imputacion.js';
import type { ModeloEmpresa } from '../contable/modelos.js';
import type { Db } from './conexion.js';
import type { RepositorioCompras } from './repositorio-compras.js';
import { ErrorContable, type RepositorioContable } from './repositorio-contable.js';
import type { RepositorioIntegracion } from './repositorio-integracion.js';
import type { RepositorioTesoreria } from './repositorio-tesoreria.js';

export interface Repositorios {
  contable: RepositorioContable;
  integracion: RepositorioIntegracion;
  compras: RepositorioCompras;
  tesoreria: RepositorioTesoreria;
}

export class ModeloInvalidoError extends Error {
  constructor(readonly problemas: readonly string[]) {
    super(`model is not consistent: ${problemas.join(', ')}`);
  }
}

/**
 * Loads a starter model into a company that has no accounts yet: chart, sales rules, purchase rules and the
 * cash/bank accounts, all in one transaction (all or nothing). A company that already has a chart is left
 * alone (PLAN_YA_CARGADO): mixing two charts is a decision for a person, not for a button.
 */
export function cargarModelo(db: Db, r: Repositorios, empresaId: string, modelo: ModeloEmpresa): void {
  db.transaction(() => {
    if (r.contable.planDeCuentas(empresaId).cuentas.length > 0) throw new ErrorContable('PLAN_YA_CARGADO');
    r.contable.agregarCuentas(empresaId, modelo.cuentas);
    const plan = r.contable.planDeCuentas(empresaId);
    const problemas = [
      ...validarReglas(modelo.reglasVentas, plan).map((e) => `reglasVentas:${e.codigo}`),
      ...validarReglasCompras(modelo.reglasCompras, plan).map((e) => `reglasCompras.${e.regla}`),
    ];
    if (problemas.length > 0) throw new ModeloInvalidoError(problemas);
    r.integracion.guardarReglas(empresaId, modelo.reglasVentas);
    r.compras.guardarReglas(empresaId, modelo.reglasCompras);
    for (const t of modelo.tesoreria) {
      const creada = r.tesoreria.crearCuenta(empresaId, t);
      if (!creada.ok) throw new ModeloInvalidoError([`tesoreria.${t.nombre}:${creada.rechazo.tipo}`]);
    }
  })();
}
