import { mkdirSync } from 'node:fs';
import { dirname } from 'node:path';
import Database from 'better-sqlite3';

export type Db = Database.Database;

/**
 * Opens the service database with the settings accounting data needs:
 * - WAL journal: readers do not block the writer and online backups can run while the service works.
 * - synchronous=FULL: a committed transaction survives a power cut (WAL with NORMAL may lose the last
 *   transactions; for registered asientos that is not acceptable).
 * - foreign_keys=ON and a busy timeout for the backup process or a second connection.
 */
export function abrirBase(ruta: string): Db {
  if (ruta !== ':memory:') mkdirSync(dirname(ruta), { recursive: true, mode: 0o700 });
  const db = new Database(ruta);
  db.pragma('journal_mode = WAL');
  db.pragma('synchronous = FULL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  return db;
}
