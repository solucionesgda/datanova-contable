import { describe, expect, it } from 'vitest';
import { interpretarExtracto } from '../../src/contable/extracto-texto.js';
import { PdfIlegibleError, textoDePdf } from '../../src/importacion/pdf.js';
import { pdfConTexto } from './pdf-ejemplo.js';

// Columns like the Macro statement: Fecha | Comprobante | Detalle | Pesos | Dólares.
const fila = (y: number, celdas: [string, string, string, string, string]) =>
  [40, 110, 190, 420, 500].map((x, i) => ({ x, y, texto: celdas[i] ?? '' })).filter((p) => p.texto !== '');

describe('textoDePdf', () => {
  it('rebuilds the table of a statement PDF, keeping empty cells in their column', async () => {
    const pdf = pdfConTexto([
      { x: 40, y: 760, texto: 'Resumen de tarjeta' },
      ...fila(700, ['Fecha', 'Comprobante', 'Detalle de la transacción', 'Pesos', 'Dólares']),
      ...fila(680, ['03/12/26', '000123', 'SUPERMERCADO EL SOL', '45.320,50', '']),
      ...fila(665, ['05/12/26', '000124', 'NETFLIX.COM', '', '9,99']),
    ]);
    const texto = await textoDePdf(pdf);
    const r = interpretarExtracto(texto);
    expect(r.perfil).toBe('macro');
    expect(r.filas).toEqual([
      {
        linea: 3,
        fecha: '2026-12-03',
        descripcion: 'SUPERMERCADO EL SOL',
        importe: '45320.50',
        sentido: 'SALIDA',
      },
    ]);
    expect(r.errores).toEqual([{ linea: 4, motivo: 'SIN_IMPORTE_EN_PESOS' }]);
  });

  it('refuses something that is not a PDF', async () => {
    await expect(textoDePdf(new Uint8Array(Buffer.from('hola')))).rejects.toBeInstanceOf(PdfIlegibleError);
  });
});
