# Consultas para el contador

Preguntas de criterio contable que no queremos adivinar. Alcanza con responder debajo de cada una.

**Hoy no hay contador.** Para poder empezar, cada punto tiene abajo una **decisión por defecto (sin contador)**:
es un criterio prudente elegido por Datanova, no una respuesta profesional. Todo se puede cambiar después sin
perder datos (cuentas nuevas, nueva versión de reglas, contraasientos). Cuando haya un profesional, alcanza con
revisar la lista del final.

## 1. Plan de cuentas modelo

**Contexto:** el sistema acepta un plan de cuentas jerárquico por empresa (códigos como `1`, `1.1`, `1.1.01`),
con cinco tipos: activo, pasivo, patrimonio neto, resultado positivo y resultado negativo. Solo las cuentas
hoja reciben asientos. No incluimos un plan modelo.

**Preguntas:**

1. ¿Qué plan de cuentas usaría para Datanova? ¿Y uno modelo para comercios (lubricentro, shop, pollería,
   estación de servicio)?
2. ¿Hace falta algún tipo de cuenta más (por ejemplo, cuentas regularizadoras)?

**Decisión por defecto (sin contador):** se carga el plan modelo `monotributo-servicios`
(`src/contable/modelos.ts`, botón "Cargar plan modelo para monotributista" en Configuración). Es un plan simple
de cinco rubros pensado para un monotributista que vende servicios de software. Datanova lo usa para su
contabilidad interna. El modelo para comercios queda para cuando se abra el producto. No se agregan tipos de
cuenta nuevos. **Revisar con un profesional.**

**Respuesta:**

## 2. Cuentas para los asientos de las facturas

**Contexto:** en la etapa 2 cada factura o nota de crédito autorizada por ARCA genera sola su asiento.

**Preguntas:**

1. Para una factura de venta, ¿qué cuentas van al debe y al haber (ventas, IVA débito fiscal por alícuota,
   caja o deudores)? ¿Cambia según sea factura A, B o C?
2. ¿Y para la nota de crédito?
3. ¿Se registra un asiento por comprobante o uno resumen por día?

**Decisión por defecto (sin contador):** un asiento por comprobante. Factura C: debe Deudores por ventas
(1.2.01) / haber Servicios de software y soporte (4.1.01); la nota de crédito, al revés. Los tributos van a Otros
tributos a pagar (2.2.03). El modelo no tiene cuentas de IVA débito fiscal: si llega un comprobante con IVA, la
importación se detiene y avisa en vez de adivinar una cuenta. El cobro se registra después en Tesorería (debe
Banco o Caja / haber Deudores por ventas). **Revisar con un profesional.**

**Respuesta:**

## 3. Numeración y orden del libro diario [TODO(confirmar)]

**Contexto:** hoy los asientos se numeran en orden de registro dentro del ejercicio, y se permite registrar un
asiento con fecha anterior a otros ya registrados. El libro diario se muestra ordenado por fecha y número.

**Preguntas:**

1. ¿Se puede registrar un asiento con fecha anterior al último asiento, o hay que bloquearlo?
2. ¿La numeración tiene que seguir el orden de las fechas?

**Decisión por defecto (sin contador):** queda como está: número correlativo por orden de registro y se
permite una fecha anterior. Es lo más simple para cargar comprobantes atrasados.

**Respuesta:**

## 4. Comprobantes en moneda extranjera [TODO(confirmar)]

**Contexto:** fiscal puede emitir comprobantes en otra moneda con su cotización. Hoy la contabilidad **no** los
registra: el importador se detiene y avisa.

**Pregunta:** ¿se registran en pesos con la cotización del comprobante? ¿Hace falta otra cuenta o tratamiento?

**Decisión por defecto (sin contador):** no se registran. El importador sigue deteniéndose y avisando.
Si hace falta facturar en otra moneda, se decide en ese momento.

**Respuesta:**

## 5. Libro IVA Digital [TODO(confirmar)]

**Contexto:** el sistema arma un subdiario de IVA ventas interno (por comprobante, notas de crédito en negativo,
totales por alícuota). No genera el archivo del Libro IVA Digital.

**Pregunta:** ¿lo presenta usted desde su sistema o conviene que lo genere este? En ese caso necesitamos el
diseño de registro oficial vigente de ARCA para citarlo.

**Decisión por defecto (sin contador):** no se genera ningún archivo. El modelo monotributista no registra
IVA en ventas; el subdiario interno queda como consulta.

**Respuesta:**

## 6. Compras: crédito fiscal y cuentas [TODO(confirmar)]

**Contexto:** las compras se cargan con los importes del comprobante. El sistema no decide qué IVA se computa
como crédito fiscal: manda cada importe a la cuenta que diga la regla de la empresa.

**Preguntas:**

1. ¿Qué cuentas usamos para compras, IVA crédito fiscal por alícuota, percepciones y proveedores?
2. En facturas B y C de proveedores, ¿el IVA va al costo? ¿Hay que impedir cargar IVA discriminado en ellas?
3. ¿Las percepciones se separan por tipo (IVA, Ingresos Brutos) en cuentas distintas?

**Decisión por defecto (sin contador):** compras contra Proveedores (2.1.01), el neto y **el IVA al costo**
en Compras y servicios contratados (5.1.01), porque el modelo supone que la empresa no computa crédito fiscal.
Percepciones juntas en Percepciones y retenciones sufridas (1.2.02). Al cargar una compra se puede elegir otra
cuenta de gasto (por ejemplo 5.2.01 Internet, hosting y dominios). No se impide cargar IVA discriminado.
**Revisar con un profesional.**

**Respuesta:**

## 7. Posición mensual de IVA [TODO(confirmar)]

**Contexto:** el sistema calcula, por mes y alícuota, el débito fiscal de ventas menos el crédito fiscal de
compras. No incluye saldo a favor del mes anterior, percepciones, retenciones ni otros conceptos.

**Pregunta:** ¿qué conceptos de la declaración jurada mensual conviene agregar, y con qué fuente oficial?

**Decisión por defecto (sin contador):** queda como cálculo informativo. Con el modelo monotributista no
tiene uso.

**Respuesta:**

## 8. Gastos personales en la misma contabilidad [TODO(confirmar)]

**Contexto:** la pantalla de inicio permite anotar gastos personales (súper, comida, salidas…) junto a los del
negocio, para ver en un solo lugar en qué se va la plata.

**Pregunta:** ¿conviene registrarlos como retiros del titular (patrimonio neto) en vez de egresos, para que el
resultado del negocio no los incluya?

**Decisión por defecto (sin contador):** se registran como egresos en un grupo aparte, "5.9 Gastos personales",
así la pantalla los muestra separados de los del negocio. **Revisar con un profesional.**

**Respuesta:**

## Para revisar con un profesional

Ordenado por importancia. Nada de esto impide usar el sistema hoy.

1. **Si corresponde llevar contabilidad de partida doble y libros formales** siendo monotributista, y qué
   conservar. Este sistema ordena los números; no reemplaza esa respuesta.
2. **IVA de las compras al costo** (punto 6): confirmar que es el criterio correcto para la situación fiscal de
   la empresa.
3. **Plan de cuentas modelo** (punto 1): si sobra o falta alguna cuenta, sobre todo bienes de uso y su
   amortización, que el sistema no calcula.
4. **Cierre del ejercicio**: cómo pasar el resultado del año a Resultados no asignados (3.2.01) y los retiros del
   titular (3.2.02). Hoy se hace con un asiento manual.
5. **Gastos personales** (punto 8): si conviene pasarlos a retiros del titular.
6. **Si la empresa cambia al régimen general (responsable inscripto)**: harán falta cuentas de IVA débito y
   crédito fiscal y una nueva versión de las reglas, y retomar los puntos 5 y 7.
