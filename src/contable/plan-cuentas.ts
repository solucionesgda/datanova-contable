/**
 * Chart of accounts. Codes are hierarchical, dot-separated numbers ("1", "1.1", "1.1.01"): the parent of
 * an account is its code without the last segment. Only leaf accounts marked `imputable` take entries;
 * parent accounts aggregate their children in the reports.
 *
 * The chart itself is data per company (loaded by the accountant), not code. No model chart is shipped
 * until the accountant provides one: see docs/CONSULTAS-CONTADOR.md.
 */

export const TIPOS_CUENTA = [
  'ACTIVO',
  'PASIVO',
  'PATRIMONIO_NETO',
  'RESULTADO_POSITIVO',
  'RESULTADO_NEGATIVO',
] as const;
export type TipoCuenta = (typeof TIPOS_CUENTA)[number];

export interface Cuenta {
  codigo: string;
  nombre: string;
  tipo: TipoCuenta;
  imputable: boolean;
}

const CODIGO = /^\d{1,6}(\.\d{1,6}){0,7}$/;

export const esCodigoCuenta = (codigo: string): boolean => CODIGO.test(codigo);

/** Parent code, or null for a top-level account. */
export const codigoPadre = (codigo: string): string | null => {
  const i = codigo.lastIndexOf('.');
  return i === -1 ? null : codigo.slice(0, i);
};

/** True when `codigo` is `ancestro` itself or one of its descendants. */
export const perteneceA = (codigo: string, ancestro: string): boolean =>
  codigo === ancestro || codigo.startsWith(`${ancestro}.`);

/** Compares codes segment by segment as numbers, so "1.10" comes after "1.9". */
export const compararCodigos = (a: string, b: string): number => {
  const sa = a.split('.').map(Number);
  const sb = b.split('.').map(Number);
  for (let i = 0; i < Math.min(sa.length, sb.length); i++) {
    const d = (sa.at(i) ?? 0) - (sb.at(i) ?? 0);
    if (d !== 0) return d;
  }
  return sa.length - sb.length;
};

export interface ProblemaPlan {
  codigo: string;
  problema:
    | 'CODIGO_INVALIDO'
    | 'CODIGO_DUPLICADO'
    | 'NOMBRE_VACIO'
    | 'PADRE_INEXISTENTE'
    | 'PADRE_IMPUTABLE'
    | 'TIPO_DISTINTO_DEL_PADRE';
}

export function validarPlan(cuentas: readonly Cuenta[]): ProblemaPlan[] {
  const problemas: ProblemaPlan[] = [];
  const porCodigo = new Map<string, Cuenta>();
  for (const c of cuentas) {
    if (!esCodigoCuenta(c.codigo)) problemas.push({ codigo: c.codigo, problema: 'CODIGO_INVALIDO' });
    else if (porCodigo.has(c.codigo)) problemas.push({ codigo: c.codigo, problema: 'CODIGO_DUPLICADO' });
    else porCodigo.set(c.codigo, c);
    if (c.nombre.trim() === '') problemas.push({ codigo: c.codigo, problema: 'NOMBRE_VACIO' });
  }
  for (const c of porCodigo.values()) {
    const p = codigoPadre(c.codigo);
    if (p === null) continue;
    const padre = porCodigo.get(p);
    if (padre === undefined) problemas.push({ codigo: c.codigo, problema: 'PADRE_INEXISTENTE' });
    else {
      if (padre.imputable) problemas.push({ codigo: c.codigo, problema: 'PADRE_IMPUTABLE' });
      if (padre.tipo !== c.tipo) problemas.push({ codigo: c.codigo, problema: 'TIPO_DISTINTO_DEL_PADRE' });
    }
  }
  return problemas;
}

export class PlanInvalidoError extends Error {
  override readonly name = 'PlanInvalidoError';
  constructor(readonly problemas: ProblemaPlan[]) {
    super(`Invalid chart of accounts: ${problemas.map((p) => `${p.codigo} ${p.problema}`).join(', ')}`);
  }
}

/** A validated chart of accounts, sorted by code. */
export class PlanDeCuentas {
  private readonly porCodigo: ReadonlyMap<string, Cuenta>;
  readonly cuentas: readonly Cuenta[];

  constructor(cuentas: readonly Cuenta[]) {
    const problemas = validarPlan(cuentas);
    if (problemas.length > 0) throw new PlanInvalidoError(problemas);
    this.cuentas = [...cuentas].sort((a, b) => compararCodigos(a.codigo, b.codigo));
    this.porCodigo = new Map(this.cuentas.map((c) => [c.codigo, c]));
  }

  buscar(codigo: string): Cuenta | undefined {
    return this.porCodigo.get(codigo);
  }

  /** Depth of an account: 1 for top-level ones. */
  static nivel(codigo: string): number {
    return codigo.split('.').length;
  }
}
