# datanova-contable

Sistema contable de partida doble de Datanova, pensado para integrarse con
[datanova-fiscal](https://github.com/solucionesgda/datanova-fiscal) (facturación electrónica ARCA).

Estado: **etapas 1 a 4** (núcleo contable, integración con fiscal, compras e IVA, tesorería), con API local y
pantallas web.

- Empresas, ejercicios y plan de cuentas jerárquico por empresa.
- Asientos de partida doble validados (debe = haber, cuentas imputables, ejercicio abierto).
- Libro diario, mayor por cuenta y balance de sumas y saldos.
- Base SQLite de solo inserción: las correcciones son contraasientos.
- Asiento automático por cada factura y nota de crédito autorizada en fiscal, según reglas de imputación por
  empresa, y subdiario de IVA ventas.
- Carga de comprobantes de compra con su asiento, sin duplicados, subdiario de IVA compras y posición mensual de
  IVA (débito menos crédito).
- Cajas y bancos, cobros, pagos y transferencias, y conciliación bancaria con sugerencias.

Ver `CLAUDE.md` para las reglas de trabajo y `docs/ARQUITECTURA.md` para el diseño.

## Cómo usarlo

```bash
npm install
cp .env.example .env   # completar CONTABLE_API_KEY (32+ caracteres) y, si hay fiscal, FISCAL_URL y FISCAL_API_KEY
npm run build
npm start              # http://127.0.0.1:8790
```

Abrir `http://127.0.0.1:8790` en el navegador de la misma PC e ingresar la clave (`CONTABLE_API_KEY`). Orden sugerido
la primera vez: crear la empresa, abrir el ejercicio, cargar el plan de cuentas y las reglas de imputación que
indique el contador (Configuración), y agregar las cajas y bancos.

La base queda en `CONTABLE_DATA_DIR/contable.sqlite`, fuera del repo. El servidor escucha solo en 127.0.0.1;
para otra interfaz hace falta `CONTABLE_PERMITIR_RED=true`.

## Desarrollo

```bash
npm install
npm run check
```
