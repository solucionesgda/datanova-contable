import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { columnasDeEncabezado } from '../contable/extracto-texto.js';

/*
 * Turns a statement PDF (one with real text, not a scanned image) into tab-separated text that
 * interpretarExtracto can read. PDFs have no table structure, only words at positions: words on the same line
 * are joined into cells by their gaps, and once a header row is found every later cell goes to the header
 * column closest to it, so an empty cell (e.g. no amount in pesos) does not shift the others.
 */

interface Palabra {
  texto: string;
  x: number;
  fin: number;
  y: number;
}

interface Celda {
  texto: string;
  centro: number;
}

const MAXIMO_PAGINAS = 50;

export class PdfIlegibleError extends Error {}

export async function textoDePdf(datos: Uint8Array): Promise<string> {
  let documento;
  try {
    documento = await getDocument({
      // pdf.js refuses a Node Buffer even though it is a Uint8Array subclass: pass a plain copy.
      data: new Uint8Array(datos),
      isEvalSupported: false,
      useSystemFonts: false,
      disableFontFace: true,
      verbosity: 0,
    }).promise;
  } catch {
    throw new PdfIlegibleError('not a readable PDF');
  }
  const lineas: Celda[][] = [];
  for (let n = 1; n <= Math.min(documento.numPages, MAXIMO_PAGINAS); n++) {
    const pagina = await documento.getPage(n);
    const contenido = await pagina.getTextContent();
    const palabras: Palabra[] = [];
    for (const item of contenido.items) {
      if (!('str' in item) || item.str.trim() === '') continue;
      const x = item.transform[4] as number;
      palabras.push({ texto: item.str, x, fin: x + item.width, y: item.transform[5] as number });
    }
    // Top to bottom (PDF y grows upwards), then left to right; words within 2 points share a line.
    palabras.sort((a, b) => b.y - a.y || a.x - b.x);
    let actual: Palabra[] = [];
    const cerrar = (): void => {
      if (actual.length === 0) return;
      actual.sort((a, b) => a.x - b.x);
      const celdas: { texto: string; x: number; fin: number }[] = [];
      for (const p of actual) {
        const ultima = celdas.at(-1);
        // A gap wider than about one space starts a new cell.
        if (ultima !== undefined && p.x - ultima.fin < 4) {
          ultima.texto += (p.x - ultima.fin > 0.5 ? ' ' : '') + p.texto;
          ultima.fin = p.fin;
        } else celdas.push({ texto: p.texto, x: p.x, fin: p.fin });
      }
      lineas.push(celdas.map((c) => ({ texto: c.texto.trim(), centro: (c.x + c.fin) / 2 })));
      actual = [];
    };
    for (const p of palabras) {
      const primera = actual[0];
      if (primera !== undefined && Math.abs(primera.y - p.y) > 2) cerrar();
      actual.push(p);
    }
    cerrar();
  }
  await documento.destroy();

  const salida: string[] = [];
  let encabezado: Celda[] | null = null;
  for (const linea of lineas) {
    const textos = linea.map((c) => c.texto);
    if (columnasDeEncabezado(textos) !== null) {
      // The header repeats on every page; keep only the first one in the output.
      if (encabezado === null) salida.push(textos.join('\t'));
      encabezado = linea;
      continue;
    }
    if (encabezado === null) {
      salida.push(textos.join('\t'));
      continue;
    }
    const columnas = encabezado;
    const fila: string[] = columnas.map(() => '');
    for (const c of linea) {
      let mejor = 0;
      columnas.forEach((h, i) => {
        const actualMejor = columnas[mejor];
        if (
          actualMejor !== undefined &&
          Math.abs(h.centro - c.centro) < Math.abs(actualMejor.centro - c.centro)
        )
          mejor = i;
      });
      fila[mejor] = fila[mejor] === '' ? c.texto : `${fila[mejor] ?? ''} ${c.texto}`;
    }
    salida.push(fila.join('\t'));
  }
  return salida.join('\n');
}
