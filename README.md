# datanova-contable

Sistema contable de partida doble de Datanova, pensado para integrarse con
[datanova-fiscal](https://github.com/solucionesgda/datanova-fiscal) (facturación electrónica ARCA).

Estado: **etapas 1 a 3** (núcleo contable, integración con fiscal, compras e IVA). Todavía no tiene API ni
pantallas.

- Empresas, ejercicios y plan de cuentas jerárquico por empresa.
- Asientos de partida doble validados (debe = haber, cuentas imputables, ejercicio abierto).
- Libro diario, mayor por cuenta y balance de sumas y saldos.
- Base SQLite de solo inserción: las correcciones son contraasientos.
- Asiento automático por cada factura y nota de crédito autorizada en fiscal, según reglas de imputación por
  empresa, y subdiario de IVA ventas.
- Carga de comprobantes de compra con su asiento, sin duplicados, subdiario de IVA compras y posición mensual de
  IVA (débito menos crédito).

Ver `CLAUDE.md` para las reglas de trabajo y `docs/ARQUITECTURA.md` para el diseño.

```bash
npm install
npm run check
```
