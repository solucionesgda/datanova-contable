# datanova-contable

Sistema contable de partida doble de Datanova, pensado para integrarse con
[datanova-fiscal](https://github.com/solucionesgda/datanova-fiscal) (facturación electrónica ARCA).

Estado: **etapas 1 y 2** (núcleo contable e integración con fiscal). Todavía no tiene API ni pantallas.

- Empresas, ejercicios y plan de cuentas jerárquico por empresa.
- Asientos de partida doble validados (debe = haber, cuentas imputables, ejercicio abierto).
- Libro diario, mayor por cuenta y balance de sumas y saldos.
- Base SQLite de solo inserción: las correcciones son contraasientos.
- Asiento automático por cada factura y nota de crédito autorizada en fiscal, según reglas de imputación por
  empresa, y subdiario de IVA ventas.

Ver `CLAUDE.md` para las reglas de trabajo y `docs/ARQUITECTURA.md` para el diseño.

```bash
npm install
npm run check
```
