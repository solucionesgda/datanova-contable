# datanova-contable

Sistema contable de partida doble de Datanova, pensado para integrarse con
[datanova-fiscal](https://github.com/solucionesgda/datanova-fiscal) (facturación electrónica ARCA).

Estado: **etapa 1** (núcleo contable). Todavía no tiene API ni pantallas.

- Empresas, ejercicios y plan de cuentas jerárquico por empresa.
- Asientos de partida doble validados (debe = haber, cuentas imputables, ejercicio abierto).
- Libro diario, mayor por cuenta y balance de sumas y saldos.
- Base SQLite de solo inserción: las correcciones son contraasientos.

Ver `CLAUDE.md` para las reglas de trabajo y `docs/ARQUITECTURA.md` para el diseño.

```bash
npm install
npm run check
```
