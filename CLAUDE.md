# datanova-contable — guía para trabajar en este repo

Sistema contable de partida doble de Datanova. Primero se usa para la contabilidad interna de Datanova; después
se abre como producto para los comercios clientes y su contador, por eso es multiempresa desde el principio.
Recibe los comprobantes autorizados de `datanova-fiscal` y los convierte en asientos.

## Reglas de trabajo (obligatorias)

- Respuestas, comentarios de revisión y documentación en **español**. Código, identificadores y mensajes de
  commit en **inglés**.
- **No inventar datos fiscales ni contables normativos.** Lo que dependa de ARCA o de normas contables sale de
  fuente oficial citada. Si no se puede confirmar: `TODO(confirmar)` en el código y una consulta en
  `docs/CONSULTAS-CONTADOR.md`. Nunca adivinar.
- **Ningún secreto ni dato real en el repo**: CUIT reales, bases de datos y claves van fuera del repo.
- Pasos chicos, con tests, commits claros. Al terminar cada bloque: `npm run check` y mostrar el resultado.
- Los datos contables **nunca se editan ni se borran**: solo se agregan filas. Un asiento registrado se
  corrige con un contraasiento; un ejercicio se cierra agregando una fila de cierre. La base lo impone con
  triggers.
- Dinero: **nunca `number`/float**. Siempre decimal exacto (`src/contable/decimal.ts`). Los importes se
  guardan como texto canónico con 2 decimales.
- Reglas que dependen de condiciones (imputación de comprobantes, plan de cuentas) van como **tablas de
  datos** con su fuente, no como `if/else`.

## Stack

TypeScript (Node 22, ver `.nvmrc`), Fastify, SQLite (better-sqlite3), decimal.js, zod, Vitest, fast-check.
ESLint (typescript-eslint strict) + Prettier. Misma pila que `datanova-fiscal`.

## Cómo correr

```bash
nvm use        # Node 22
npm install
npm test       # tests
npm run check  # typecheck + lint + formato + tests (correr antes de cada commit)
npm run dev    # servidor con recarga (necesita .env, ver .env.example)
```

## Arquitectura

Ver `docs/ARQUITECTURA.md`.

- `src/contable/` — núcleo puro sin I/O: importes, plan de cuentas, validación de asientos, libro diario,
  mayor, balance de sumas y saldos, imputación de ventas y compras, subdiarios de IVA y posición de IVA.
- `src/integracion/` — contrato del comprobante de `datanova-fiscal`, cliente HTTP (`GET /v1/autorizados`) e
  importador que genera los asientos.
- `src/db/` — SQLite, migraciones versionadas (`migrations/`), repositorios de solo inserción.
- `src/api/` — Fastify: API local `/v1` con API key y las pantallas; `src/web/` — pantallas sin build.
- `src/config/` — variables de entorno (zod). El servidor escucha solo en 127.0.0.1 salvo
  `CONTABLE_PERMITIR_RED=true`. Nunca loguear API keys ni cuerpos.
