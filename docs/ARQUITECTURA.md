# Arquitectura

## Contexto

`datanova-contable` lleva la contabilidad de partida doble de una o varias empresas. La facturación sigue
en `datanova-fiscal`, que es la única fuente de los comprobantes: la contabilidad los lee una vez
autorizados por ARCA y genera sus asientos.

```
 Sistema de gestión ──▶ datanova-fiscal ──▶ ARCA
                              │
                              └── comprobantes AUTORIZADOS ──▶ datanova-contable ──▶ diario, mayor, balances
```

## Etapas

| Etapa | Incluye                                                                                |
| ----- | -------------------------------------------------------------------------------------- |
| 1     | Empresas, ejercicios, plan de cuentas, asientos, diario, mayor, sumas y saldos (hecho) |
| 2     | Asiento automático por comprobante autorizado en fiscal, subdiario de IVA ventas       |
| 3     | Compras, subdiario de IVA compras, posición mensual de IVA                             |
| 4     | Caja, bancos, cobros y pagos, conciliación                                             |
| 5     | Cierre de ejercicio, refundición, estados contables                                    |

## Capas

| Carpeta         | Responsabilidad                                                            | I/O |
| --------------- | -------------------------------------------------------------------------- | --- |
| `src/contable/` | Importes, plan de cuentas, validación de asientos, diario, mayor, balances | No  |
| `src/db/`       | SQLite, migraciones, repositorio de solo inserción                         | Sí  |

## Reglas del libro

- Un asiento tiene al menos dos líneas; cada línea va a una cuenta **imputable** (hoja del plan) y lleva
  importe en el debe o en el haber, nunca en los dos.
- Debe = haber. Se verifica en el núcleo antes de guardar y otra vez sobre lo guardado, dentro de la misma
  transacción.
- La fecha cae en un ejercicio de la empresa que no esté cerrado. Los ejercicios de una empresa no se
  superponen.
- Número correlativo por ejercicio, en orden de registro.
- Nada se modifica: las tablas rechazan `UPDATE` y `DELETE` con triggers, y un asiento no puede recibir
  líneas después de registrado (`cantidad_lineas`). Un asiento se corrige con un contraasiento (una sola
  vez; un contraasiento no se anula).
- Los asientos con origen `FISCAL` llevan el id del comprobante de fiscal y son idempotentes: el mismo
  comprobante nunca genera dos asientos.

## Saldos

En el mayor el saldo es debe − haber: positivo es saldo deudor, negativo saldo acreedor. El balance de
sumas y saldos muestra las cuentas con movimientos, con las cuentas padre sumando a sus hijas; los totales
se calculan solo sobre las cuentas imputables para no contar dos veces.

## Integración con fiscal (etapa 2)

`datanova-fiscal` expone `GET /v1/autorizados?desde=&limite=`: los comprobantes AUTORIZADOS después de un
cursor, en orden de autorización, y el cursor `siguiente`. El importador (`src/integracion/importador.ts`):

1. Lee las reglas de imputación vigentes de la empresa (tabla `reglas_imputacion`, versionada) y verifica que
   todas sus cuentas existan y sean imputables. Sin reglas válidas no lee nada.
2. Pide a fiscal lo nuevo desde el último cursor guardado (`cursores_fiscal`).
3. Por cada comprobante, en una transacción: arma el asiento (`asientoDeComprobante`), lo registra con origen
   `FISCAL` y guarda el comprobante tal como llegó (`comprobantes_fiscales`), que alimenta el subdiario de IVA
   ventas.
4. Al terminar cada lote guarda el cursor nuevo.

Nada se saltea: ante el primer comprobante que no se puede registrar (sin ejercicio para su fecha, moneda
extranjera, alícuota sin cuenta, importes que no cierran) se detiene, no avanza el cursor y devuelve el motivo.
Volver a correrlo es seguro: un comprobante ya registrado no genera otro asiento.

Asiento de una factura: debe la contrapartida (total); haber ventas (neto), no gravado, exento, IVA débito por
alícuota y otros tributos. La nota de crédito invierte debe y haber. Las cuentas las define el contador
(`docs/CONSULTAS-CONTADOR.md`, punto 2); el código no elige ninguna.
