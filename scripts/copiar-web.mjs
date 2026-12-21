// Copies the static screens next to the compiled server (dist/web), where it looks for them.
import { cpSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
cpSync(join(raiz, 'src', 'web'), join(raiz, 'dist', 'web'), { recursive: true });
