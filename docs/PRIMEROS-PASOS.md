# Primeros pasos (sin contador)

Guía para empezar a usar el sistema con el plan modelo para monotributista. Las decisiones que tomamos por
defecto, y lo que conviene revisar con un profesional cuando haya uno, están en `CONSULTAS-CONTADOR.md`.

## 1. Instalar y arrancar (una sola vez)

En la PC donde va a quedar el sistema (la misma donde corre `datanova-fiscal`, si se van a importar las facturas):

```bash
nvm use                 # Node 22
npm install
cp .env.example .env
```

Completar `.env`:

- `CONTABLE_API_KEY`: una clave de al menos 32 caracteres (por ejemplo `openssl rand -hex 32`). Es la que se
  escribe en la pantalla para entrar. Guardarla en un lugar seguro; no va al repo.
- `CONTABLE_DATA_DIR`: carpeta donde queda la base (`contable.sqlite`). Conviene que entre en el backup.
- `FISCAL_URL` y `FISCAL_API_KEY`: la dirección y una clave del servicio fiscal de esta PC, para traer las
  facturas autorizadas. Se pueden dejar vacías al principio.

Después:

```bash
npm run build
npm start
```

y abrir `http://127.0.0.1:8790` en el navegador de esa misma PC.

## 2. Preparar la empresa (una sola vez)

1. Escribir la clave y crear la empresa con su CUIT y razón social.
2. En **Configuración**, tocar **Cargar plan modelo para monotributista**. Carga de una vez el plan de cuentas,
   las reglas para las facturas de venta y para las compras, una caja y un banco.
3. En **Configuración → Ejercicios**, abrir el ejercicio del año (por ejemplo del 1/1 al 31/12).
4. Opcional: registrar en **Asiento manual** el saldo inicial, por ejemplo lo que hay en el banco (debe Banco
   cuenta corriente / haber Aportes del titular).

## 3. El día a día

- **Ventas**: tocar **Importar desde fiscal**. Cada factura y nota de crédito C autorizada genera sola su asiento
  (Deudores por ventas contra Servicios). Se puede tocar las veces que se quiera: nunca duplica.
- **Cobros**: en **Tesorería**, registrar el cobro (Banco o Caja contra Deudores por ventas).
- **Compras y gastos**: en **Compras**, cargar la factura del proveedor con sus importes. Si es un gasto puntual,
  elegir la cuenta (por ejemplo Internet, hosting y dominios). Después registrar el pago en **Tesorería**.
- **Monotributo y otros impuestos**: un pago en **Tesorería** contra la cuenta Monotributo (5.3.01).
- **Banco**: una vez por mes, pegar el extracto en **Tesorería** y conciliar con las sugerencias.
- **Ver cómo vamos**: en **Libros**, el balance de sumas y saldos muestra cuánto se facturó, cuánto se gastó y
  cuánto hay en caja y bancos.

## 4. Si algo se cargó mal

Nada se borra. Un asiento equivocado se **anula** (el sistema agrega el contraasiento) y se carga de nuevo bien.
Una compra mal cargada se anula desde **Compras**.

## 5. Qué no hace todavía

- No registra facturas en moneda extranjera: la importación se detiene y avisa.
- No calcula amortizaciones ni el cierre del ejercicio: se hacen con asientos manuales.
- No presenta nada ante ARCA.

Si corresponde o no llevar libros contables formales siendo monotributista es algo para confirmar con un
profesional. Mientras tanto, este sistema sirve para tener los números ordenados y al día.
