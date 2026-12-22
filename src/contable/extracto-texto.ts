/*
 * Reads a bank, card or wallet statement pasted from Excel (tab separated) or saved as CSV (comma or semicolon).
 * Banks differ in layout, so nothing here assumes one bank: the header row is found by its column names and
 * the person can override which column is which. Amounts are turned into canonical text without floats.
 */

export type Sentido = 'ENTRADA' | 'SALIDA';

export interface Columnas {
  fecha: number;
  descripcion: number;
  /** One signed amount column... */
  importe?: number | undefined;
  /** Second amount column, used when `importe` is empty on a line (e.g. Santander: caja de ahorro / cuenta corriente). */
  importe2?: number | undefined;
  /** ...or separate debit (money out) and credit (money in) columns. */
  debito?: number | undefined;
  credito?: number | undefined;
}

export interface FilaExtracto {
  /** 1-based line in the pasted text, to point at problems. */
  linea: number;
  fecha: string;
  descripcion: string;
  importe: string;
  sentido: Sentido;
}

export interface ResultadoExtracto {
  encabezado: string[];
  columnas: Columnas | null;
  filas: FilaExtracto[];
  errores: { linea: number; motivo: 'FECHA_ILEGIBLE' | 'IMPORTE_ILEGIBLE' | 'SIN_IMPORTE_EN_PESOS' }[];
  /** Known layout recognized by its header, if any. */
  perfil: string | null;
  /** Meaning of positive amounts actually used (from the options, the known layout, or the default). */
  positivos: Sentido;
}

export interface OpcionesExtracto {
  columnas?: Columnas;
  /**
   * What a positive amount means in a single amount column. Bank accounts usually show money out as negative
   * (positivos = ENTRADA); card statements usually list purchases as positive (positivos = SALIDA).
   */
  positivos?: Sentido;
}

const normalizar = (t: string): string =>
  t
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();

/** Splits text into rows of cells. Handles quoted fields ("a, b") in CSV. */
export function leerTabla(texto: string): string[][] {
  const lineas = texto.replace(/\r\n?/g, '\n').split('\n');
  const muestra = lineas.slice(0, 30).join('\n');
  const sep = muestra.includes('\t')
    ? '\t'
    : (muestra.match(/;/g)?.length ?? 0) >= (muestra.match(/,/g)?.length ?? 0) / 2 && muestra.includes(';')
      ? ';'
      : ',';
  return lineas.map((l) => {
    const celdas: string[] = [];
    let actual = '';
    let comillas = false;
    for (let i = 0; i < l.length; i++) {
      const ch = l.charAt(i);
      if (comillas) {
        if (ch === '"' && l.charAt(i + 1) === '"') {
          actual += '"';
          i++;
        } else if (ch === '"') comillas = false;
        else actual += ch;
      } else if (ch === '"' && actual.trim() === '') comillas = true;
      else if (ch === sep) {
        celdas.push(actual.trim());
        actual = '';
      } else actual += ch;
    }
    celdas.push(actual.trim());
    return celdas;
  });
}

/**
 * Known statement layouts, recognized by their header row. Data, not code: add a row per bank.
 * FUENTE: column names as the user's own downloads show them (no official layout is published).
 */
export interface Perfil {
  id: string;
  nombre: string;
  encabezado: readonly string[];
  positivos: Sentido;
  /** Columns, when the names alone are not enough to find them. */
  columnas?: Columnas;
}

export const PERFILES: readonly Perfil[] = [
  {
    // Informado por el usuario el 22/12/2026; lo baja en PDF. Por tener columnas en pesos y en dólares parece el
    // resumen de la tarjeta, donde las compras figuran en positivo. TODO(confirmar) con un archivo real.
    id: 'macro',
    nombre: 'Macro',
    encabezado: ['fecha', 'comprobante', 'detalle de la transaccion', 'pesos', 'dolares'],
    positivos: 'SALIDA',
  },
  {
    // Informado por el usuario el 22/12/2026: movimientos de cuenta (débitos automáticos). Cada línea trae el
    // importe en la columna de la cuenta donde ocurrió; se supone que los débitos figuran en negativo.
    // TODO(confirmar) con un archivo real.
    id: 'santander',
    nombre: 'Santander',
    encabezado: ['fecha', 'descripcion', 'caja de ahorro', 'cuenta corriente', 'saldo total'],
    positivos: 'ENTRADA',
    columnas: { fecha: 0, descripcion: 1, importe: 2, importe2: 3 },
  },
];

/** Columns of a header row: a known layout first, then by column names. */
export function columnasDeEncabezado(
  celdas: readonly string[],
): { columnas: Columnas; perfil: Perfil | null } | null {
  const normal = celdas.map(normalizar);
  while (normal.length > 0 && normal.at(-1) === '') normal.pop();
  const perfil = PERFILES.find(
    (p) => p.encabezado.length === normal.length && p.encabezado.every((t, i) => normal[i] === t),
  );
  const columnas = perfil?.columnas ?? detectarColumnas(celdas);
  return columnas === null ? null : { columnas, perfil: perfil ?? null };
}

const PATRONES: [keyof Columnas, RegExp][] = [
  ['fecha', /^fecha/],
  ['descripcion', /descrip|concepto|detalle|movimiento|operacion|comercio/],
  ['debito', /debito|^debe$|egreso|salida|retiro/],
  ['credito', /credito|^haber$|ingreso|entrada|deposito/],
  ['importe', /importe|monto|valor|^pesos|\$/],
];

/** Finds the columns by their names. Returns null when there is no date and no amount column. */
export function detectarColumnas(encabezado: readonly string[]): Columnas | null {
  const encontrado: Partial<Record<keyof Columnas, number>> = {};
  encabezado.forEach((titulo, i) => {
    const t = normalizar(titulo);
    if (t === '' || /saldo/.test(t)) return;
    const hit = PATRONES.find(([clave, re]) => encontrado[clave] === undefined && re.test(t));
    if (hit !== undefined) encontrado[hit[0]] = i;
  });
  const { fecha, descripcion, importe, debito, credito } = encontrado;
  if (fecha === undefined || descripcion === undefined) return null;
  if (importe === undefined && debito === undefined && credito === undefined) return null;
  return {
    fecha,
    descripcion,
    ...(importe !== undefined && debito === undefined && credito === undefined ? { importe } : {}),
    ...(debito !== undefined ? { debito } : {}),
    ...(credito !== undefined ? { credito } : {}),
  };
}

/** "05/12/2026", "5/12/26", "2026-12-05", "05-12-2026", with or without time → "2026-12-05", or null. */
export function leerFecha(texto: string): string | null {
  const t = texto.trim().split(/[\sT]/)[0] ?? '';
  let a: number, m: number, d: number;
  let r = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(t);
  if (r !== null) [a, m, d] = [Number(r[1]), Number(r[2]), Number(r[3])];
  else {
    r = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/.exec(t);
    if (r === null) return null;
    [d, m, a] = [Number(r[1]), Number(r[2]), Number(r[3])];
    if (a < 100) a += 2000;
  }
  const fecha = new Date(Date.UTC(a, m - 1, d));
  if (fecha.getUTCFullYear() !== a || fecha.getUTCMonth() !== m - 1 || fecha.getUTCDate() !== d) return null;
  return `${String(a)}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

/**
 * "$ -1.234,56", "1,234.56", "(500,00)", "500-", "1.000" → { negativo, importe: "1234.56" }, or null.
 * Works on the text only. When both "." and "," appear, the last one is the decimal separator; a lone
 * separator followed by exactly 3 digits groups thousands ("1.000" is one thousand).
 */
export function leerMonto(texto: string): { negativo: boolean; importe: string } | null {
  let t = texto.replace(/\s|\$|ars/gi, '');
  if (t === '') return null;
  let negativo = false;
  if (/^\(.*\)$/.test(t)) {
    negativo = true;
    t = t.slice(1, -1);
  }
  if (t.startsWith('-')) {
    negativo = !negativo;
    t = t.slice(1);
  } else if (t.endsWith('-')) {
    negativo = !negativo;
    t = t.slice(0, -1);
  } else if (t.startsWith('+')) t = t.slice(1);
  if (!/^[\d.,]+$/.test(t)) return null;
  const ultimoPunto = t.lastIndexOf('.');
  const ultimaComa = t.lastIndexOf(',');
  let entero = '';
  let decimales = '';
  const dividir = (pos: number, miles: string): boolean => {
    entero = t.slice(0, pos);
    decimales = t.slice(pos + 1);
    if (!new RegExp(`^\\d{1,3}(\\${miles}\\d{3})*$|^\\d+$`).test(entero)) return false;
    entero = entero.split(miles).join('');
    return /^\d{1,2}$/.test(decimales);
  };
  if (ultimoPunto >= 0 && ultimaComa >= 0) {
    const ok = ultimoPunto > ultimaComa ? dividir(ultimoPunto, ',') : dividir(ultimaComa, '.');
    if (!ok) return null;
  } else if (ultimoPunto >= 0 || ultimaComa >= 0) {
    const sep = ultimoPunto >= 0 ? '.' : ',';
    if (new RegExp(`^\\d{1,3}(\\${sep}\\d{3})+$`).test(t)) entero = t.split(sep).join('');
    else {
      const pos = t.lastIndexOf(sep);
      entero = t.slice(0, pos);
      decimales = t.slice(pos + 1);
      if (!/^\d+$/.test(entero) || !/^\d{1,2}$/.test(decimales)) return null;
    }
  } else entero = t;
  entero = entero.replace(/^0+(?=\d)/, '');
  if (entero.length > 15) return null;
  return { negativo, importe: `${entero}.${decimales.padEnd(2, '0')}` };
}

/** Reads the whole statement: finds the header (or uses the given columns) and turns each line into a row. */
export function interpretarExtracto(texto: string, opciones: OpcionesExtracto = {}): ResultadoExtracto {
  const tabla = leerTabla(texto);
  let inicio = -1;
  let columnas: Columnas | null = opciones.columnas ?? null;
  let perfil: Perfil | null = null;
  for (let i = 0; i < Math.min(tabla.length, 25) && inicio < 0; i++) {
    const hallado = columnasDeEncabezado(tabla[i] ?? []);
    if (hallado !== null) {
      inicio = i;
      columnas ??= hallado.columnas;
      perfil = hallado.perfil;
    }
  }
  const encabezado = inicio >= 0 ? (tabla[inicio] ?? []) : [];
  const positivos = opciones.positivos ?? perfil?.positivos ?? 'ENTRADA';
  const resultado: ResultadoExtracto = {
    encabezado,
    columnas,
    filas: [],
    errores: [],
    perfil: perfil?.id ?? null,
    positivos,
  };
  if (columnas === null) return resultado;
  for (let i = inicio + 1; i < tabla.length; i++) {
    const celdas = tabla[i] ?? [];
    if (celdas.every((c) => c === '')) continue;
    const linea = i + 1;
    const textoFecha = celdas[columnas.fecha] ?? '';
    const fecha = leerFecha(textoFecha);
    if (fecha === null) {
      // Subtotal or footer lines have no date: skipped quietly when the date cell is empty.
      if (textoFecha !== '') resultado.errores.push({ linea, motivo: 'FECHA_ILEGIBLE' });
      continue;
    }
    let monto: { negativo: boolean; importe: string } | null = null;
    let sentido: Sentido = 'SALIDA';
    if (columnas.importe !== undefined) {
      const primera = celdas[columnas.importe] ?? '';
      const celda =
        primera === '' && columnas.importe2 !== undefined ? (celdas[columnas.importe2] ?? '') : primera;
      if (celda === '') {
        // E.g. a card purchase in dollars only: nothing in pesos to book.
        resultado.errores.push({ linea, motivo: 'SIN_IMPORTE_EN_PESOS' });
        continue;
      }
      monto = leerMonto(celda);
      if (monto !== null) {
        const positivo = !monto.negativo;
        sentido = positivo === (positivos === 'ENTRADA') ? 'ENTRADA' : 'SALIDA';
      }
    } else {
      const debito = columnas.debito === undefined ? null : leerMonto(celdas[columnas.debito] ?? '');
      const credito = columnas.credito === undefined ? null : leerMonto(celdas[columnas.credito] ?? '');
      if (debito !== null && debito.importe !== '0.00') [monto, sentido] = [debito, 'SALIDA'];
      else if (credito !== null && credito.importe !== '0.00') [monto, sentido] = [credito, 'ENTRADA'];
      else if (debito !== null || credito !== null) continue;
    }
    if (monto === null) {
      resultado.errores.push({ linea, motivo: 'IMPORTE_ILEGIBLE' });
      continue;
    }
    if (monto.importe === '0.00') continue;
    resultado.filas.push({
      linea,
      fecha,
      descripcion: (celdas[columnas.descripcion] ?? '').replace(/\s+/g, ' ').slice(0, 200) || 'Sin detalle',
      importe: monto.importe,
      sentido,
    });
  }
  return resultado;
}
