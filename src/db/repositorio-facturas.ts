import type { DocumentoFiscal } from '../contable/factura.js';
import type { ComprobanteFiscal } from '../integracion/comprobante-fiscal.js';
import type { Db } from './conexion.js';

export interface FacturaPedida {
  id: string;
  fecha: string;
  total: string;
  documento: DocumentoFiscal;
  descarte: { codigo: string; detalle: string } | null;
  /** The comprobante already booked for this request, if any. */
  registrado: ComprobanteFiscal | null;
}

interface Fila {
  id: string;
  fecha: string;
  total: string;
  documento_json: string;
  codigo: string | null;
  detalle: string | null;
  datos_json: string | null;
}

const ahora = (): string => new Date().toISOString();

const SELECT = `SELECT p.id, p.fecha, p.total, p.documento_json, d.codigo, d.detalle, c.datos_json
  FROM facturas_pedidas p
  LEFT JOIN facturas_descartadas d ON d.factura_id = p.id
  LEFT JOIN comprobantes_fiscales c
    ON c.empresa_id = p.empresa_id AND json_extract(c.datos_json, '$.referenciaExterna') = p.id`;

const leer = (f: Fila): FacturaPedida => ({
  id: f.id,
  fecha: f.fecha,
  total: f.total,
  documento: JSON.parse(f.documento_json) as DocumentoFiscal,
  descarte: f.codigo === null ? null : { codigo: f.codigo, detalle: f.detalle ?? '' },
  registrado: f.datos_json === null ? null : (JSON.parse(f.datos_json) as ComprobanteFiscal),
});

/** Invoice requests made from the screens. Insert-only, like the rest of the books. */
export class RepositorioFacturas {
  constructor(private readonly db: Db) {}

  guardar(empresaId: string, documento: DocumentoFiscal, total: string): void {
    this.db
      .prepare(
        `INSERT INTO facturas_pedidas (id, empresa_id, fecha, total, documento_json, pedida_en)
         VALUES (?, ?, ?, ?, ?, ?)`,
      )
      .run(
        documento.referenciaExterna,
        empresaId,
        documento.fecha,
        total,
        JSON.stringify(documento),
        ahora(),
      );
  }

  descartar(id: string, codigo: string, detalle: string): void {
    this.db
      .prepare(
        `INSERT INTO facturas_descartadas (factura_id, codigo, detalle, registrada_en) VALUES (?, ?, ?, ?)
         ON CONFLICT (factura_id) DO NOTHING`,
      )
      .run(id, codigo, detalle, ahora());
  }

  obtener(empresaId: string, id: string): FacturaPedida | undefined {
    const f = this.db.prepare(`${SELECT} WHERE p.empresa_id = ? AND p.id = ?`).get(empresaId, id) as
      Fila | undefined;
    return f === undefined ? undefined : leer(f);
  }

  /** Requests dated in the period, newest first. */
  listar(empresaId: string, desde: string, hasta: string): FacturaPedida[] {
    return (
      this.db
        .prepare(
          `${SELECT} WHERE p.empresa_id = ? AND p.fecha BETWEEN ? AND ? ORDER BY p.fecha DESC, p.rowid DESC`,
        )
        .all(empresaId, desde, hasta) as Fila[]
    ).map(leer);
  }
}
