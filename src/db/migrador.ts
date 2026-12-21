import { createHash } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Db } from './conexion.js';

/**
 * Versioned migrations: migrations/NNN_name.sql, applied in order, each in its own transaction, recorded
 * with a SHA-256 checksum.
 *
 * Backward compatibility rule (so update.sh can roll back the image without restoring the database):
 * migrations are ADDITIVE only (new tables, new nullable columns, new indexes/triggers). Never drop or
 * rename. Consequently an older version of the service may start on a database migrated by a newer one:
 * unknown higher versions are tolerated and reported, not rejected.
 */

const sha256 = (texto: string): string => createHash('sha256').update(texto).digest('hex');

export const DIRECTORIO_MIGRACIONES = fileURLToPath(new URL('../../migrations/', import.meta.url));

export interface Migracion {
  version: number;
  nombre: string;
  sql: string;
  checksum: string;
  /**
   * Other checksums of the same text that are accepted for an applied migration: the CRLF form, recorded by
   * databases created from a Windows checkout with core.autocrlf=true before .gitattributes fixed LF.
   */
  checksumsEquivalentes?: string[];
}

export interface ResultadoMigracion {
  aplicadas: number[];
  versionActual: number;
  /** Versions present in the database that this code does not know (newer service ran before). */
  desconocidas: number[];
}

export class MigracionError extends Error {
  override readonly name = 'MigracionError';
}

export function leerMigraciones(directorio = DIRECTORIO_MIGRACIONES): Migracion[] {
  const archivos = readdirSync(directorio)
    .filter((f) => /^\d{3}_[a-z0-9_]+\.sql$/.test(f))
    .sort();
  const migraciones = archivos.map((f) => {
    // Line endings are not part of the migration: hash the LF form so a CRLF checkout is the same migration.
    const sql = readFileSync(join(directorio, f), 'utf8').replace(/\r\n/g, '\n');
    return {
      version: Number(f.slice(0, 3)),
      nombre: f.slice(4, -4),
      sql,
      checksum: sha256(sql),
      checksumsEquivalentes: [sha256(sql.replace(/\n/g, '\r\n'))],
    };
  });
  migraciones.forEach((m, i) => {
    if (m.version !== i + 1)
      throw new MigracionError(
        `Migrations must be consecutive from 001; found ${String(m.version)} at position ${String(i + 1)}`,
      );
  });
  return migraciones;
}

export function migrar(db: Db, migraciones: Migracion[] = leerMigraciones()): ResultadoMigracion {
  db.exec(
    `CREATE TABLE IF NOT EXISTS schema_migraciones (
       version INTEGER PRIMARY KEY,
       nombre TEXT NOT NULL,
       checksum TEXT NOT NULL,
       aplicada_en TEXT NOT NULL
     ) STRICT`,
  );
  const aplicadas = new Map(
    (
      db.prepare('SELECT version, checksum FROM schema_migraciones').all() as {
        version: number;
        checksum: string;
      }[]
    ).map((r) => [r.version, r.checksum]),
  );

  for (const m of migraciones) {
    const previo = aplicadas.get(m.version);
    if (previo !== undefined && previo !== m.checksum && !(m.checksumsEquivalentes ?? []).includes(previo)) {
      throw new MigracionError(
        `Migration ${String(m.version)}_${m.nombre} was modified after being applied (checksum mismatch)`,
      );
    }
  }

  const nuevas: number[] = [];
  const registrar = db.prepare(
    'INSERT INTO schema_migraciones (version, nombre, checksum, aplicada_en) VALUES (?, ?, ?, ?)',
  );
  for (const m of migraciones) {
    if (aplicadas.has(m.version)) continue;
    db.transaction(() => {
      db.exec(m.sql);
      registrar.run(m.version, m.nombre, m.checksum, new Date().toISOString());
    })();
    nuevas.push(m.version);
  }

  const conocidas = new Set(migraciones.map((m) => m.version));
  const todas = (
    db.prepare('SELECT version FROM schema_migraciones ORDER BY version').all() as { version: number }[]
  ).map((r) => r.version);
  return {
    aplicadas: nuevas,
    versionActual: Math.max(0, ...todas),
    desconocidas: todas.filter((v) => !conocidas.has(v)),
  };
}
