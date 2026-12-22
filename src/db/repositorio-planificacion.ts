import { createHash, randomUUID } from 'node:crypto';
import { exigirImporte } from '../contable/decimal.js';
import { esCategoriaDeGasto, esMedioDePago } from '../contable/gastos.js';
import { CUENTA_AHORROS } from '../contable/modelos.js';
import {
  type AvanceMeta,
  type FijoDelMes,
  type GastoFijo,
  avanceMeta,
  fijosDelMes,
} from '../contable/planificacion.js';
import type { FilaExtracto } from '../contable/extracto-texto.js';
import type { Db } from './conexion.js';
import { type CodigoErrorContable, ErrorContable, type RepositorioContable } from './repositorio-contable.js';
import type { RepositorioGastos } from './repositorio-gastos.js';

const ahora = (): string => new Date().toISOString();

export type RechazoPlan =
  | { tipo: 'CATEGORIA_INVALIDA' }
  | { tipo: 'MEDIO_INVALIDO' }
  | { tipo: 'FIJO_INEXISTENTE' }
  | { tipo: 'FIJO_NO_CORRESPONDE_AL_MES' }
  | { tipo: 'FIJO_YA_PAGADO' }
  | { tipo: 'META_INEXISTENTE' }
  | { tipo: 'SIN_CUENTA_AHORROS' }
  | { tipo: 'RETIRO_MAYOR_QUE_LO_AHORRADO' }
  | { tipo: 'ASIENTO_INVALIDO' }
  | { tipo: 'CONTABLE'; codigo: CodigoErrorContable };

export type ResultadoPlan<T> = { ok: true; valor: T } | { ok: false; rechazo: RechazoPlan };

const rechazo = <T>(r: RechazoPlan): ResultadoPlan<T> => ({ ok: false, rechazo: r });

/** Business errors raised deep inside a transaction come back as a rejection; the transaction is rolled back. */
class Rechazado extends Error {
  constructor(readonly rechazo: RechazoPlan) {
    super(rechazo.tipo);
  }
}

export interface Meta {
  id: string;
  nombre: string;
  objetivo: string;
  fechaLimite: string | null;
  avance: AvanceMeta;
}

export interface LineaAImportar extends FilaExtracto {
  /** Category (expense account for SALIDA, income account for ENTRADA). */
  categoria: string;
  /** When the line is the payment of a fixed expense (automatic debit), its id. */
  fijoId?: string | undefined;
}

export interface LineaVistaPrevia extends FilaExtracto {
  huella: string;
  yaImportada: boolean;
  categoriaSugerida: string | null;
  fijoSugerido: string | null;
}

const normalizar = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();

/**
 * Fingerprint of a statement line. Two identical lines on the same day (two equal coffees) are told apart by
 * their order among identical lines, so pasting the same statement twice imports each line once.
 */
export function huellas(medio: string, filas: readonly FilaExtracto[]): string[] {
  const vistas = new Map<string, number>();
  return filas.map((f) => {
    const base = [medio, f.fecha, f.importe, f.sentido, normalizar(f.descripcion)].join('|');
    const n = (vistas.get(base) ?? 0) + 1;
    vistas.set(base, n);
    return createHash('sha256')
      .update(`${base}|${String(n)}`)
      .digest('hex');
  });
}

/** Budgets, fixed expenses, savings goals and statement import. Everything is added, nothing edited. */
export class RepositorioPlanificacion {
  constructor(
    private readonly db: Db,
    private readonly contable: RepositorioContable,
    private readonly gastos: RepositorioGastos,
  ) {}

  // ---------------------------------------------------------------- presupuestos

  fijarPresupuesto(empresaId: string, categoria: string, tope: string): ResultadoPlan<null> {
    if (!esCategoriaDeGasto(this.contable.planDeCuentas(empresaId).buscar(categoria)))
      return rechazo({ tipo: 'CATEGORIA_INVALIDA' });
    this.db.transaction(() => {
      const { version } = this.db
        .prepare(
          'SELECT COALESCE(MAX(version), 0) + 1 AS version FROM presupuestos WHERE empresa_id = ? AND categoria = ?',
        )
        .get(empresaId, categoria) as { version: number };
      this.db
        .prepare(
          'INSERT INTO presupuestos (empresa_id, categoria, version, tope, creado_en) VALUES (?, ?, ?, ?, ?)',
        )
        .run(empresaId, categoria, version, tope, ahora());
    })();
    return { ok: true, valor: null };
  }

  /** Current budget per category (latest version); "0.00" ones are removed budgets and left out. */
  presupuestos(empresaId: string): Map<string, string> {
    const filas = this.db
      .prepare(
        `SELECT p.categoria, p.tope FROM presupuestos p
          WHERE p.empresa_id = ? AND p.version = (
            SELECT MAX(version) FROM presupuestos x WHERE x.empresa_id = p.empresa_id AND x.categoria = p.categoria)`,
      )
      .all(empresaId) as { categoria: string; tope: string }[];
    return new Map(filas.filter((f) => f.tope !== '0.00').map((f) => [f.categoria, f.tope]));
  }

  // ---------------------------------------------------------------- gastos fijos y cuotas

  crearFijo(empresaId: string, f: Omit<GastoFijo, 'id' | 'bajaDesde'>): ResultadoPlan<GastoFijo> {
    const plan = this.contable.planDeCuentas(empresaId);
    if (!esCategoriaDeGasto(plan.buscar(f.categoria))) return rechazo({ tipo: 'CATEGORIA_INVALIDA' });
    if (!esMedioDePago(plan.buscar(f.medio))) return rechazo({ tipo: 'MEDIO_INVALIDO' });
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO gastos_fijos (id, empresa_id, nombre, categoria, medio, importe, dia, desde, cuotas, creado_en) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)',
      )
      .run(
        id,
        empresaId,
        f.nombre.trim(),
        f.categoria,
        f.medio,
        f.importe,
        f.dia,
        f.desde,
        f.cuotas,
        ahora(),
      );
    return { ok: true, valor: { ...f, nombre: f.nombre.trim(), id, bajaDesde: null } };
  }

  darDeBajaFijo(empresaId: string, id: string, desde: string): ResultadoPlan<null> {
    if (this.fijo(empresaId, id) === undefined) return rechazo({ tipo: 'FIJO_INEXISTENTE' });
    this.db
      .prepare('INSERT OR IGNORE INTO gastos_fijos_bajas (gasto_fijo_id, desde, creada_en) VALUES (?, ?, ?)')
      .run(id, desde, ahora());
    return { ok: true, valor: null };
  }

  fijos(empresaId: string): GastoFijo[] {
    return this.db
      .prepare(
        `SELECT f.id, f.nombre, f.categoria, f.medio, f.importe, f.dia, f.desde, f.cuotas, b.desde AS bajaDesde
           FROM gastos_fijos f LEFT JOIN gastos_fijos_bajas b ON b.gasto_fijo_id = f.id
          WHERE f.empresa_id = ? ORDER BY f.dia, f.nombre`,
      )
      .all(empresaId) as GastoFijo[];
  }

  private fijo(empresaId: string, id: string): GastoFijo | undefined {
    return this.fijos(empresaId).find((f) => f.id === id);
  }

  /** Fixed expenses that apply in the month. A month counts as paid only while its expense is not reversed. */
  fijosDelMes(empresaId: string, mes: string, hoy: string): (FijoDelMes & { gastoId: string | null })[] {
    const pagos = new Map(
      (
        this.db
          .prepare(
            `SELECT p.gasto_fijo_id AS fijo, p.gasto_id AS gasto FROM gastos_fijos_pagos p JOIN gastos g ON g.id = p.gasto_id
              WHERE g.empresa_id = ? AND p.mes = ?
                AND NOT EXISTS (SELECT 1 FROM asientos x WHERE x.anula_asiento_id = g.asiento_id)`,
          )
          .all(empresaId, mes) as { fijo: string; gasto: string }[]
      ).map((p) => [p.fijo, p.gasto]),
    );
    return fijosDelMes(this.fijos(empresaId), mes, hoy, new Set(pagos.keys())).map((f) => ({
      ...f,
      gastoId: pagos.get(f.fijo.id) ?? null,
    }));
  }

  /** Pays a month of a fixed expense: an ordinary expense with its data, tied to that month. */
  pagarFijo(
    empresaId: string,
    id: string,
    mes: string,
    datos: { fecha: string; importe?: string; detalle?: string },
  ): ResultadoPlan<{ gastoId: string }> {
    return this.capturar(() => this.pagarFijoEnTransaccion(empresaId, id, mes, datos));
  }

  private pagarFijoEnTransaccion(
    empresaId: string,
    id: string,
    mes: string,
    datos: { fecha: string; importe?: string; detalle?: string },
  ): { gastoId: string } {
    const f = this.fijo(empresaId, id);
    if (f === undefined) throw new Rechazado({ tipo: 'FIJO_INEXISTENTE' });
    const delMes = this.fijosDelMes(empresaId, mes, datos.fecha).find((x) => x.fijo.id === id);
    if (delMes === undefined) throw new Rechazado({ tipo: 'FIJO_NO_CORRESPONDE_AL_MES' });
    if (delMes.estado === 'PAGADO') throw new Rechazado({ tipo: 'FIJO_YA_PAGADO' });
    const cuota = delMes.cuota === null ? '' : ` (cuota ${String(delMes.cuota)}/${String(f.cuotas)})`;
    const r = this.gastos.registrar(empresaId, {
      fecha: datos.fecha,
      importe: datos.importe ?? f.importe,
      categoria: f.categoria,
      medio: f.medio,
      detalle: (datos.detalle ?? `${f.nombre}${cuota}`).slice(0, 200),
    });
    if (!r.ok) {
      if (r.rechazo.tipo === 'CONTABLE') throw new Rechazado(r.rechazo);
      throw new Rechazado({ tipo: 'ASIENTO_INVALIDO' });
    }
    this.db
      .prepare('INSERT INTO gastos_fijos_pagos (gasto_id, gasto_fijo_id, mes, creado_en) VALUES (?, ?, ?, ?)')
      .run(r.valor.id, id, mes, ahora());
    return { gastoId: r.valor.id };
  }

  // ---------------------------------------------------------------- metas de ahorro

  crearMeta(
    empresaId: string,
    m: { nombre: string; objetivo: string; fechaLimite: string | null },
  ): ResultadoPlan<string> {
    const id = randomUUID();
    this.db
      .prepare(
        'INSERT INTO metas_ahorro (id, empresa_id, nombre, objetivo, fecha_limite, creada_en) VALUES (?, ?, ?, ?, ?, ?)',
      )
      .run(id, empresaId, m.nombre.trim(), m.objetivo, m.fechaLimite, ahora());
    return { ok: true, valor: id };
  }

  metas(empresaId: string, hoy: string): Meta[] {
    const metas = this.db
      .prepare(
        'SELECT id, nombre, objetivo, fecha_limite AS fechaLimite FROM metas_ahorro WHERE empresa_id = ? ORDER BY creada_en',
      )
      .all(empresaId) as Omit<Meta, 'avance'>[];
    const movimientos = this.db.prepare('SELECT tipo, importe FROM movimientos_meta WHERE meta_id = ?');
    return metas.map((m) => ({
      ...m,
      avance: avanceMeta(
        m.objetivo,
        movimientos.all(m.id) as { tipo: 'APORTE' | 'RETIRO'; importe: string }[],
        hoy,
        m.fechaLimite,
      ),
    }));
  }

  /** Sets money aside for a goal (debe Ahorros / haber the cash or bank used), or takes it back. */
  moverMeta(
    empresaId: string,
    metaId: string,
    mov: { tipo: 'APORTE' | 'RETIRO'; importe: string; fecha: string; medio: string },
  ): ResultadoPlan<null> {
    return this.capturar(() => {
      const meta = this.metas(empresaId, mov.fecha).find((m) => m.id === metaId);
      if (meta === undefined) throw new Rechazado({ tipo: 'META_INEXISTENTE' });
      const plan = this.contable.planDeCuentas(empresaId);
      if (plan.buscar(CUENTA_AHORROS)?.imputable !== true)
        throw new Rechazado({ tipo: 'SIN_CUENTA_AHORROS' });
      const medio = plan.buscar(mov.medio);
      if (!esMedioDePago(medio) || mov.medio === CUENTA_AHORROS)
        throw new Rechazado({ tipo: 'MEDIO_INVALIDO' });
      if (mov.tipo === 'RETIRO' && exigirImporte(mov.importe).gt(exigirImporte(meta.avance.ahorrado)))
        throw new Rechazado({ tipo: 'RETIRO_MAYOR_QUE_LO_AHORRADO' });
      const [debe, haber] = mov.tipo === 'APORTE' ? [CUENTA_AHORROS, mov.medio] : [mov.medio, CUENTA_AHORROS];
      const r = this.contable.registrarAsiento(
        empresaId,
        {
          fecha: mov.fecha,
          concepto: `${mov.tipo === 'APORTE' ? 'Ahorro para' : 'Retiro de'} ${meta.nombre}`,
          lineas: [
            { cuenta: debe, debe: mov.importe, haber: '0.00' },
            { cuenta: haber, debe: '0.00', haber: mov.importe },
          ],
        },
        { tipo: 'MANUAL' },
      );
      if (!r.ok) throw new Rechazado({ tipo: 'ASIENTO_INVALIDO' });
      this.db
        .prepare(
          'INSERT INTO movimientos_meta (id, meta_id, tipo, importe, asiento_id, creado_en) VALUES (?, ?, ?, ?, ?, ?)',
        )
        .run(randomUUID(), metaId, mov.tipo, mov.importe, r.asiento.id, ahora());
      return null;
    });
  }

  // ---------------------------------------------------------------- importar resúmenes

  /**
   * Marks which lines were already imported and suggests a category (the one used last time for the same
   * description) and, for money out, the fixed expense it pays (same amount, or its name in the description).
   */
  vistaPrevia(empresaId: string, medio: string, filas: readonly FilaExtracto[]): LineaVistaPrevia[] {
    const h = huellas(medio, filas);
    const importada = this.db.prepare('SELECT 1 FROM lineas_importadas WHERE empresa_id = ? AND huella = ?');
    const anterior = this.db.prepare(
      `SELECT categoria FROM lineas_importadas WHERE empresa_id = ? AND descripcion = ? AND sentido = ?
        ORDER BY importada_en DESC LIMIT 1`,
    );
    const pendientesPorMes = new Map<string, FijoDelMes[]>();
    const pendientes = (mes: string, hoy: string): FijoDelMes[] => {
      if (!pendientesPorMes.has(mes))
        pendientesPorMes.set(
          mes,
          this.fijosDelMes(empresaId, mes, hoy).filter(
            (f) => f.estado !== 'PAGADO' && f.fijo.medio === medio,
          ),
        );
      return pendientesPorMes.get(mes) ?? [];
    };
    const usados = new Set<string>();
    return filas.map((f, i) => {
      const huella = h[i] ?? '';
      const ya = importada.get(empresaId, huella) !== undefined;
      let fijo: FijoDelMes | undefined;
      if (!ya && f.sentido === 'SALIDA') {
        const candidatos = pendientes(f.fecha.slice(0, 7), f.fecha).filter(
          (p) => !usados.has(`${f.fecha.slice(0, 7)}|${p.fijo.id}`),
        );
        const desc = normalizar(f.descripcion);
        fijo =
          candidatos.find((p) => desc.includes(normalizar(p.fijo.nombre))) ??
          candidatos.find((p) => p.fijo.importe === f.importe);
        if (fijo !== undefined) usados.add(`${f.fecha.slice(0, 7)}|${fijo.fijo.id}`);
      }
      const previa = anterior.get(empresaId, f.descripcion, f.sentido) as { categoria: string } | undefined;
      return {
        ...f,
        huella,
        yaImportada: ya,
        categoriaSugerida: fijo?.fijo.categoria ?? previa?.categoria ?? null,
        fijoSugerido: fijo?.fijo.id ?? null,
      };
    });
  }

  /**
   * Imports the chosen lines in one transaction. Money out becomes an expense (or the payment of a fixed
   * expense); money in becomes income (debe the account / haber the income category). Lines already imported
   * are skipped, so importing the same statement again is harmless.
   */
  importar(
    empresaId: string,
    medio: string,
    lineas: readonly LineaAImportar[],
  ): ResultadoPlan<{ importadas: number; yaEstaban: number }> {
    return this.capturar(() => {
      const plan = this.contable.planDeCuentas(empresaId);
      if (!esMedioDePago(plan.buscar(medio))) throw new Rechazado({ tipo: 'MEDIO_INVALIDO' });
      const h = huellas(medio, lineas);
      let importadas = 0;
      let yaEstaban = 0;
      lineas.forEach((l, i) => {
        const huella = h[i] ?? '';
        if (
          this.db
            .prepare('SELECT 1 FROM lineas_importadas WHERE empresa_id = ? AND huella = ?')
            .get(empresaId, huella)
        ) {
          yaEstaban++;
          return;
        }
        const cuenta = plan.buscar(l.categoria);
        let asientoId: string;
        if (l.sentido === 'SALIDA') {
          if (!esCategoriaDeGasto(cuenta)) throw new Rechazado({ tipo: 'CATEGORIA_INVALIDA' });
          if (l.fijoId !== undefined) {
            const pago = this.pagarFijoEnTransaccion(empresaId, l.fijoId, l.fecha.slice(0, 7), {
              fecha: l.fecha,
              importe: l.importe,
              detalle: l.descripcion,
            });
            asientoId = this.asientoDeGasto(pago.gastoId);
          } else {
            const r = this.gastos.registrar(empresaId, {
              fecha: l.fecha,
              importe: l.importe,
              categoria: l.categoria,
              medio,
              detalle: l.descripcion,
            });
            if (!r.ok)
              throw new Rechazado(r.rechazo.tipo === 'CONTABLE' ? r.rechazo : { tipo: 'ASIENTO_INVALIDO' });
            asientoId = r.valor.asientoId;
          }
        } else {
          if (cuenta?.imputable !== true || cuenta.tipo !== 'RESULTADO_POSITIVO')
            throw new Rechazado({ tipo: 'CATEGORIA_INVALIDA' });
          const r = this.contable.registrarAsiento(
            empresaId,
            {
              fecha: l.fecha,
              concepto: l.descripcion,
              lineas: [
                { cuenta: medio, debe: l.importe, haber: '0.00' },
                { cuenta: l.categoria, debe: '0.00', haber: l.importe },
              ],
            },
            { tipo: 'MANUAL' },
          );
          if (!r.ok) throw new Rechazado({ tipo: 'ASIENTO_INVALIDO' });
          asientoId = r.asiento.id;
        }
        this.db
          .prepare(
            `INSERT INTO lineas_importadas (empresa_id, huella, medio, fecha, descripcion, importe, sentido, categoria, asiento_id, importada_en)
             VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          )
          .run(
            empresaId,
            huella,
            medio,
            l.fecha,
            l.descripcion,
            l.importe,
            l.sentido,
            l.categoria,
            asientoId,
            ahora(),
          );
        importadas++;
      });
      return { importadas, yaEstaban };
    });
  }

  private asientoDeGasto(gastoId: string): string {
    return (this.db.prepare('SELECT asiento_id AS a FROM gastos WHERE id = ?').get(gastoId) as { a: string })
      .a;
  }

  /** Runs `f` in a transaction and turns business errors into a rejection (rolling everything back). */
  private capturar<T>(f: () => T): ResultadoPlan<T> {
    try {
      return { ok: true, valor: this.db.transaction(f)() };
    } catch (e) {
      if (e instanceof Rechazado) return rechazo(e.rechazo);
      if (e instanceof ErrorContable) return rechazo({ tipo: 'CONTABLE', codigo: e.codigo });
      throw e;
    }
  }
}
