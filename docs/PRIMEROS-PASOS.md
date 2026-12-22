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

### En Windows: ícono en el escritorio

Con el `.env` listo, un solo comando deja todo andando:

```
cd $HOME\datanova-contable; powershell -ExecutionPolicy Bypass -File scripts\windows\instalar.ps1
```

Crea en el escritorio **Mis cuentas** (abre la app) y **Actualizar Mis cuentas** (instala la última versión), y hace
que los servicios arranquen solos al prender la PC. Al entrar podés tildar "Recordarme en esta PC" para no escribir
la clave cada vez; hacelo solo si nadie más usa tu usuario de Windows.

## 2. Empezar (una sola vez)

Escribí la clave, poné tu CUIT y tu nombre, y tocá **Empezar**. Queda todo listo: categorías de gastos del
negocio y personales, efectivo, banco, billetera virtual y tarjeta, y el año abierto.

Si ya tenías un espacio creado de antes, en **Inicio** aparece un botón para sumar las categorías personales.

## 3. El día a día

- **Anotar un gasto** (pantalla **Inicio**): cuánto, en qué, con qué pagaste y, si querés, la foto o el PDF del
  ticket. Las fotos se achican solas antes de guardarse.
- **Ver en qué gastaste**: en la misma pantalla, el total del mes y una barra por categoría. Con las flechas
  cambiás de mes.
- **Importar un resumen** (pantalla **Importar**): elegís de qué cuenta es (Banco, Tarjeta, Billetera), subís el
  PDF de Macro o el CSV, o pegás las filas copiadas (Santander, Mercado Pago) con la fila de títulos. Ves cada
  movimiento antes de guardarlo, elegís la categoría (la próxima vez la sugiere sola) y los débitos automáticos
  de tus gastos fijos quedan marcados como pagados. Importar dos veces el mismo resumen no duplica nada.
- **Presupuesto**: un tope por mes para cada categoría. En Inicio aparece un aviso al llegar al 80 % y al pasarte.
- **Fijos y cuotas**: alquiler, servicios, suscripciones y compras en cuotas, con el día de vencimiento. En Inicio
  te avisa 3 días antes y cuando venció, con un botón "Ya lo pagué".
- **Ahorro**: metas con cuánto querés juntar y para cuándo. "Ahorré" pasa la plata del banco a la cuenta Ahorros
  y te dice cuánto separar por mes.
- **Comparar meses**: en "En qué gastaste" cada categoría muestra cuánto más o menos que el mes anterior.
- **Facturar** (botón en **Inicio**): cliente, qué vendiste y precio. Ves un resumen antes de emitir, porque una
  factura real no se puede borrar. Cuando ARCA la autoriza se suma sola a lo que entró. `datanova-fiscal` tiene que
  estar corriendo. Si dice "Esperando" o "Confirmando", no la hagas de nuevo: se resuelve sola.
- **Modo contador**: el botón de la derecha muestra las pantallas contables (libros, compras con IVA, tesorería,
  conciliación). Todo lo que anotás en Inicio también está ahí, como asientos.

## 4. Si algo se cargó mal

Nada se borra. Un gasto mal anotado se **anula** desde la lista de Inicio (queda tachado) y se anota de nuevo bien. Por
detrás, el sistema agrega un contraasiento.

## 5. Qué no hace todavía

- No registra facturas en moneda extranjera: la importación se detiene y avisa.
- No calcula amortizaciones ni el cierre del ejercicio: se hacen con asientos manuales.
- No arma el PDF de la factura ni hace notas de crédito desde la pantalla.
- No presenta declaraciones ante ARCA. Lo único que envía son las facturas que emitís.

Si corresponde o no llevar libros contables formales siendo monotributista es algo para confirmar con un
profesional. Mientras tanto, este sistema sirve para tener los números ordenados y al día.
