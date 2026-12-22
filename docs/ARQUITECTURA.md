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

## Facturar desde la pantalla

El botón **Facturar** crea la factura en `datanova-fiscal` y registra el ingreso (`src/integracion/facturacion.ts`).
Rutas: `GET /facturacion` (¿se puede facturar?, ¿es real?), `GET` y `POST /facturas`, `POST /facturas/:id/reenvio` y
`POST /facturas/:id/descarte`.

- **Antes de emitir** se verifica lo que después no se puede arreglar: que fiscal facture con el CUIT de esta
  empresa (`emisor` en `GET /v1/salud`), que el total sea el que la persona confirmó, que haya un ejercicio abierto
  para la fecha y que las reglas de ventas sean válidas. Solo Factura C (emisor monotributista o exento).
- **Sin duplicados:** el pedido se guarda (`facturas_pedidas`, migración 007) antes de enviarlo y su id es la
  `Idempotency-Key` y la `referenciaExterna`. Si se corta la respuesta, la lista la busca por referencia, y
  reintentar manda el mismo pedido con la misma clave. Solo se descarta si fiscal confirma que no la tiene.
- **El estado es de fiscal** y no se copia. Una factura AUTORIZADA se registra con el importador de siempre, en el
  momento y también al entrar a Inicio o a Facturar.
- **Las facturas de prueba** (homologación o mock) no se registran solas: no son ingresos.

## Uso diario en Windows

`scripts/windows/instalar.ps1` instala y actualiza `datanova-contable` y `datanova-fiscal` (carpetas vecinas): baja la
última versión, compila y crea los accesos directos. `scripts/windows/iniciar.ps1` arranca los dos en segundo plano,
sin ventanas, desde el ícono del escritorio o al iniciar sesión en Windows; si ya corren, no hace nada. Los registros
quedan en `datanova-contable-datos\registros`. La configuración de producción de fiscal se lee de
`datanova-produccion\produccion.env`. No hace falta ser administrador.

## Compras e IVA (etapa 3)

Los comprobantes de compra se cargan a mano (`RepositorioCompras.registrar`) con los importes impresos en el
comprobante. Se valida que las partes sumen el total, al centavo; el IVA no se recalcula. En una sola
transacción se guarda el comprobante (`comprobantes_recibidos`) y su asiento: debe compras (o la cuenta
indicada en `cuentaNeto`), no gravado, exento, percepciones e IVA crédito por alícuota; haber la contrapartida
(proveedores o caja). La nota de crédito invierte el asiento. Las cuentas salen de `reglas_compras`, versionadas
por empresa, como en ventas.

- El mismo comprobante (proveedor, clase, letra, punto de venta y número) no se carga dos veces.
- Una compra cargada por error se anula con un contraasiento (`compras_anuladas`): sale del subdiario y el
  número se puede volver a cargar.
- El asiento de una compra queda con origen `MANUAL` (el `CHECK` de `asientos` no se puede ampliar sin rehacer
  la tabla); `comprobantes_recibidos.asiento_id` lo vincula.

Reportes: subdiario de IVA compras (`iva-compras.ts`, misma estructura que ventas, con percepciones en
`otrosTributos`) y posición mensual de IVA (`posicion-iva.ts`): débito de ventas menos crédito de compras, por
mes y alícuota. Es informativa: no incluye saldos a favor anteriores, percepciones, retenciones ni otros
conceptos de la declaración jurada.

## Tesorería (etapa 4)

- Una cuenta de tesorería (`cuentas_tesoreria`) marca una cuenta hoja de activo del plan como CAJA o BANCO.
- Cobros, pagos y transferencias generan su asiento: el cobro debita la caja o banco, el pago la acredita y la
  transferencia pasa de una cuenta de tesorería a otra.
- Conciliación bancaria: el extracto se carga por líneas (fecha, descripción, entrada o salida, importe). Si el
  banco da una referencia por línea, la misma línea no se carga dos veces. Cada línea del extracto se concilia
  con **una línea del libro** de la cuenta bancaria, venga del asiento que venga (un pago, una compra pagada por
  banco, un asiento manual), con el mismo sentido e importe.
- El sistema sugiere pares (mismo sentido e importe, fechas a 5 días o menos, la más cercana primero) y la
  persona confirma cada uno. Una conciliación se deshace agregando una fila en `conciliaciones_anuladas`.
- El estado muestra saldo según libros, saldo según extracto, diferencia y las partidas pendientes de cada lado.

## API y pantallas

- `src/main.ts` valida el entorno, migra la base y levanta Fastify en `CONTABLE_HOST:CONTABLE_PORT` (por defecto
  `127.0.0.1:8790`). Otra interfaz exige `CONTABLE_PERMITIR_RED=true`, como en fiscal.
- Todas las rutas `/v1` piden `X-API-Key` (comparación en tiempo constante). No se loguean cuerpos, claves ni
  query strings.
- Las rutas de datos cuelgan de `/v1/empresas/:empresaId/…`: ejercicios, cuentas, asientos (y su anulación),
  diario, mayor, sumas y saldos, reglas de ventas y compras, importación desde fiscal, IVA ventas y compras,
  posición de IVA, compras y tesorería (cuentas, movimientos, extracto, conciliación).
- Modelos de arranque (`src/contable/modelos.ts`): `GET /v1/modelos` los lista y
  `POST /v1/empresas/:empresaId/modelo {modelo}` carga en una sola transacción el plan de cuentas, las reglas de
  ventas y compras y las cajas y bancos del modelo. Solo en una empresa sin cuentas (si no, `409 PLAN_YA_CARGADO`).
  Hoy hay uno, `monotributo-servicios`, sin revisión profesional (ver `CONSULTAS-CONTADOR.md`).
- Pantalla de inicio (gastos): `POST /gastos` anota un gasto (debe categoría / haber efectivo, banco o
  tarjeta) con el ticket opcional en base64, que se valida por su contenido (JPG, PNG, WEBP o PDF, hasta 8 MB)
  y se guarda en `adjuntos_gasto` (migración 005). `GET /gastos/:id/adjunto` lo devuelve con
  `Content-Security-Policy: sandbox`. `GET /resumen` da ingresos, gastos y totales por categoría y por mes
  (`src/contable/gastos.ts`). `POST /gastos/:id/anulacion` lo anula con un contraasiento en su misma fecha.
  `POST /gastos-personales` suma el grupo 5.9 a un plan existente. Las pantallas contables quedan detrás de
  "Modo contador".
- Planificación (`src/contable/planificacion.ts`, `RepositorioPlanificacion`, migración 006): presupuestos por
  categoría (versionados; tope 0 = sin tope), gastos fijos y cuotas (con baja y pagos ligados a un gasto),
  metas de ahorro (asiento entre la cuenta Ahorros 1.1.04 y el medio usado) y comparación con el mes anterior.
  Rutas `/presupuestos`, `/fijos`, `/metas`, `/comparacion`.
- Importación de resúmenes: `src/contable/extracto-texto.ts` lee texto pegado o CSV (encuentra la fila de títulos
  por nombre o por un perfil conocido de `PERFILES`, convierte importes sin floats) y `src/importacion/pdf.ts`
  reconstruye la tabla de un PDF con texto (pdf.js, `isEvalSupported: false`). `POST /importaciones/vista-previa`
  marca lo ya importado (huella por línea), sugiere categoría y el gasto fijo que paga; `POST /importaciones`
  guarda todo o nada. Los perfiles de Macro y Santander salen de los títulos que informó el usuario; el signo
  de los importes está marcado `TODO(confirmar)` hasta ver un archivo real.
- Errores: `400 VALIDACION`, `401 NO_AUTENTICADO`, `404` (`EMPRESA_INEXISTENTE`, `NO_ENCONTRADO`…), `409 DUPLICADO`,
  `422 RECHAZADO` con el `motivo` del dominio, `502 FISCAL_NO_DISPONIBLE` o
  `502 FISCAL_CLAVE_RECHAZADA` (fiscal responde 401: `FISCAL_API_KEY` no es la suya).
- Las pantallas son archivos estáticos sin datos adentro; piden la clave y la guardan solo en la pestaña
  (`sessionStorage`), salvo que la persona tilde "Recordarme en esta PC" (`localStorage`; "Salir" la borra). Escriben todo con `textContent` y se sirven con `Content-Security-Policy: default-src 'self'`.
  Los importes se manejan como texto: los totales del asiento manual se suman en centavos enteros (`BigInt`).
