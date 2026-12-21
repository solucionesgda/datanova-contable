# Consultas para el contador

Preguntas de criterio contable que no queremos adivinar. Alcanza con responder debajo de cada una.

## 1. Plan de cuentas modelo

**Contexto:** el sistema acepta un plan de cuentas jerárquico por empresa (códigos como `1`, `1.1`, `1.1.01`),
con cinco tipos: activo, pasivo, patrimonio neto, resultado positivo y resultado negativo. Solo las cuentas
hoja reciben asientos. No incluimos un plan modelo.

**Preguntas:**

1. ¿Qué plan de cuentas usaría para Datanova? ¿Y uno modelo para comercios (lubricentro, shop, pollería,
   estación de servicio)?
2. ¿Hace falta algún tipo de cuenta más (por ejemplo, cuentas regularizadoras)?

**Respuesta:**

## 2. Cuentas para los asientos de las facturas

**Contexto:** en la etapa 2 cada factura o nota de crédito autorizada por ARCA genera sola su asiento.

**Preguntas:**

1. Para una factura de venta, ¿qué cuentas van al debe y al haber (ventas, IVA débito fiscal por alícuota,
   caja o deudores)? ¿Cambia según sea factura A, B o C?
2. ¿Y para la nota de crédito?
3. ¿Se registra un asiento por comprobante o uno resumen por día?

**Respuesta:**

## 3. Numeración y orden del libro diario [TODO(confirmar)]

**Contexto:** hoy los asientos se numeran en orden de registro dentro del ejercicio, y se permite registrar un
asiento con fecha anterior a otros ya registrados. El libro diario se muestra ordenado por fecha y número.

**Preguntas:**

1. ¿Se puede registrar un asiento con fecha anterior al último asiento, o hay que bloquearlo?
2. ¿La numeración tiene que seguir el orden de las fechas?

**Respuesta:**

## 4. Comprobantes en moneda extranjera [TODO(confirmar)]

**Contexto:** fiscal puede emitir comprobantes en otra moneda con su cotización. Hoy la contabilidad **no** los
registra: el importador se detiene y avisa.

**Pregunta:** ¿se registran en pesos con la cotización del comprobante? ¿Hace falta otra cuenta o tratamiento?

**Respuesta:**

## 5. Libro IVA Digital [TODO(confirmar)]

**Contexto:** el sistema arma un subdiario de IVA ventas interno (por comprobante, notas de crédito en negativo,
totales por alícuota). No genera el archivo del Libro IVA Digital.

**Pregunta:** ¿lo presenta usted desde su sistema o conviene que lo genere este? En ese caso necesitamos el
diseño de registro oficial vigente de ARCA para citarlo.

**Respuesta:**
