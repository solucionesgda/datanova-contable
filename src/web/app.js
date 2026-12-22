// Screens of datanova-contable. Plain browser JavaScript, no build step. Every value that comes from the
// API is written with textContent (never innerHTML). Amounts are handled as text: no floats anywhere.

// The key lives in this tab only, unless the person asked to keep it on this PC.
const claveGuardada = () => sessionStorage.getItem('clave') ?? localStorage.getItem('clave') ?? '';
const estado = { clave: claveGuardada(), empresa: '', cuentas: [], tesoreria: [] };
const $ = (id) => document.getElementById(id);

// ---------------------------------------------------------------- helpers

function el(tag, attrs = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === undefined || v === null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (k === 'value') e.value = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  for (const h of hijos.flat())
    if (h !== null && h !== undefined && h !== false) e.append(h instanceof Node ? h : String(h));
  return e;
}

/** "1234.50" → "1.234,50" (text only). */
function verImporte(t) {
  if (t === null || t === undefined || t === '') return '';
  const negativo = t.startsWith('-');
  const [entero, dec = '00'] = (negativo ? t.slice(1) : t).split('.');
  const miles = entero.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${negativo ? '-' : ''}${miles},${dec}`;
}

/** What the user typed ("1.234,5" or "1234.50") → canonical "1234.50", or null. Text only. */
function leerImporte(t) {
  let s = String(t).trim().replace(/\s/g, '');
  if (s === '') return '0.00';
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.');
  // "1.200.000" is how a thousand-separated amount is typed in Argentina.
  else if (/^\d{1,3}(\.\d{3})+$/.test(s)) s = s.replace(/\./g, '');
  const m = /^(\d+)(?:\.(\d{1,2}))?$/.exec(s);
  if (m === null) return null;
  const entero = m[1].replace(/^0+(?=\d)/, '');
  return `${entero}.${(m[2] ?? '').padEnd(2, '0')}`;
}

function avisar(texto, tipo = 'bien') {
  const a = $('aviso');
  a.textContent = texto;
  a.className = tipo;
  a.hidden = false;
  if (tipo === 'bien') setTimeout(() => (a.hidden = true), 4000);
}

// Plain words for the errors a person meets most; the code stays in parentheses for support.
const MENSAJES = {
  EMPRESA_INEXISTENTE: 'Todavía no hay una empresa elegida. Creala con "Nueva empresa".',
  SIN_EJERCICIO_PARA_LA_FECHA: 'No hay un ejercicio abierto para esa fecha. Abrilo en Configuración.',
  EJERCICIOS_SUPERPUESTOS: 'Ese ejercicio se superpone con otro ya abierto.',
  EJERCICIO_YA_CERRADO: 'El ejercicio de esa fecha ya está cerrado.',
  PLAN_YA_CARGADO: 'Esta empresa ya tiene plan de cuentas.',
  SIN_REGLAS: 'Faltan las reglas de imputación. Cargá el plan modelo en Configuración.',
  ALICUOTA_SIN_CUENTA: 'Llegó un comprobante con IVA y las reglas no tienen cuenta para ese IVA.',
  MONEDA_EXTRANJERA_NO_SOPORTADA: 'Todavía no se registran comprobantes en moneda extranjera.',
  FISCAL_NO_CONFIGURADO: 'Falta configurar FISCAL_URL y FISCAL_API_KEY en el archivo .env.',
  FISCAL_NO_DISPONIBLE: 'No se pudo conectar con el servicio fiscal. ¿Está corriendo?',
  FISCAL_CLAVE_RECHAZADA:
    'El servicio fiscal está corriendo, pero la clave FISCAL_API_KEY del archivo .env no es la suya.',
  FISCAL_DESACTUALIZADO: 'Hay que actualizar datanova-fiscal para poder facturar desde acá.',
  FISCAL_CON_PROBLEMAS:
    'El servicio fiscal tiene un problema (certificado, reloj o base). Miralo antes de facturar.',
  EMISOR_DE_OTRO_CUIT: 'El servicio fiscal factura con otro CUIT, no con el de este espacio.',
  EMISOR_NO_SOPORTADO: 'Por ahora desde acá solo se hacen facturas C (monotributo o exento).',
  TOTAL_CON_FRACCION_DE_CENTAVO: 'El total no da justo en centavos: ajustá el precio.',
  FACTURA_YA_PEDIDA: 'Esa factura ya se había mandado. Mirala en la lista de abajo.',
  FACTURA_YA_EMITIDA: 'Esa factura ya está en el servicio fiscal, no se puede descartar.',
  REGLAS_INVALIDAS: 'Las reglas de ventas usan una cuenta que no existe. Revisalas en Ajustes.',
  RECEPTOR_IDENTIFICACION_REQUERIDA: 'Por el monto, hay que identificar al cliente con DNI, CUIT o CUIL.',
  FECHA_FUERA_DE_MARGEN: 'ARCA no acepta esa fecha: está muy lejos de hoy o es anterior a tu última factura.',
  FECHA_VENCIDA_SIN_EMITIR:
    'Pasó demasiado tiempo sin poder emitirla. No salió: hacela de nuevo con fecha de hoy.',
  NO_AUTENTICADO: 'La clave no es correcta.',
  DUPLICADO: 'Eso ya estaba cargado.',
  VALIDACION: 'Hay datos incompletos o con formato incorrecto.',
  CATEGORIA_INVALIDA: 'Elegí en qué gastaste.',
  MEDIO_INVALIDO: 'Elegí con qué pagaste.',
  PDF_ILEGIBLE: 'No se pudo leer el PDF. Si es una foto escaneada no tiene texto: probá copiando las filas.',
  FIJO_YA_PAGADO: 'Ese mes ya estaba pagado.',
  RETIRO_MAYOR_QUE_LO_AHORRADO: 'No podés sacar más de lo que ahorraste para esa meta.',
  SIN_CUENTA_AHORROS: 'Falta la cuenta Ahorros: agregala desde la pantalla Ahorro.',
  ADJUNTO_INVALIDO: 'El ticket tiene que ser una foto (JPG, PNG o WEBP) o un PDF de hasta 8 MB.',
};

function explicar(cuerpo) {
  if (cuerpo === null || typeof cuerpo !== 'object') return 'Error desconocido';
  const clave = [
    cuerpo.codigo,
    cuerpo.motivo?.codigo,
    cuerpo.motivo?.tipo,
    ...(cuerpo.motivo?.errores ?? []).map((x) => x.codigo),
  ].find((c) => MENSAJES[c]);
  if (clave) return `${MENSAJES[clave]} (${clave})`;
  const partes = [cuerpo.codigo];
  const m = cuerpo.motivo;
  if (Array.isArray(m))
    partes.push(m.map((x) => x.codigo + (x.linea !== undefined ? ` (línea ${x.linea + 1})` : '')).join(', '));
  else if (m && typeof m === 'object') {
    partes.push(m.tipo ?? m.codigo ?? '');
    if (Array.isArray(m.errores))
      partes.push(m.errores.map((x) => x.codigo + (x.campo ? ` ${x.campo}` : '')).join(', '));
    if (m.codigo && m.tipo) partes.push(m.codigo);
  }
  if (Array.isArray(cuerpo.errores))
    partes.push(cuerpo.errores.map((x) => `${x.campo}: ${x.mensaje}`).join('; '));
  if (Array.isArray(cuerpo.problemas))
    partes.push(cuerpo.problemas.map((x) => `${x.codigo} ${x.problema}`).join(', '));
  return partes.filter(Boolean).join(' · ');
}

async function api(metodo, ruta, cuerpo) {
  const res = await fetch(`/v1${ruta}`, {
    method: metodo,
    headers: {
      'x-api-key': estado.clave,
      ...(cuerpo === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const datos = res.status === 204 ? null : await res.json();
  if (!res.ok) {
    if (res.status === 401) salir();
    throw new Error(explicar(datos));
  }
  return datos;
}

const deEmpresa = (ruta) => `/empresas/${estado.empresa}${ruta}`;

async function intentar(f, exito) {
  try {
    const r = await f();
    if (exito) avisar(exito);
    return r;
  } catch (e) {
    avisar(e.message, 'mal');
    return undefined;
  }
}

function tabla(columnas, filas, claseFila) {
  return el(
    'table',
    {},
    el(
      'thead',
      {},
      el(
        'tr',
        {},
        columnas.map((c) => el('th', { class: c.num ? 'num' : undefined }, c.titulo)),
      ),
    ),
    el(
      'tbody',
      {},
      filas.map((f) =>
        el(
          'tr',
          { class: claseFila ? claseFila(f) : undefined },
          columnas.map((c) => {
            const v = c.valor(f);
            return el(
              'td',
              { class: c.num ? 'num' : undefined },
              v instanceof Node ? v : c.num ? verImporte(v) : (v ?? ''),
            );
          }),
        ),
      ),
    ),
  );
}

/** Today in the PC's own time zone (toISOString alone is UTC: after 21 h in Argentina it is already tomorrow). */
const hoy = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};
const inicioDeAnio = () => `${hoy().slice(0, 4)}-01-01`;

function periodo(alCambiar) {
  const desde = el('input', { type: 'date', value: inicioDeAnio() });
  const hasta = el('input', { type: 'date', value: hoy() });
  const nodo = el('div', { class: 'fila' }, el('label', {}, 'Desde', desde), el('label', {}, 'Hasta', hasta));
  if (alCambiar) [desde, hasta].forEach((i) => i.addEventListener('change', alCambiar));
  return { nodo, q: () => `desde=${desde.value}&hasta=${hasta.value}` };
}

function selectorCuenta(soloImputables = true, valor = '') {
  return el(
    'select',
    {},
    el('option', { value: '' }, '— cuenta —'),
    estado.cuentas
      .filter((c) => !soloImputables || c.imputable)
      .map((c) => el('option', { value: c.codigo, selected: c.codigo === valor }, `${c.codigo} ${c.nombre}`)),
  );
}

const pantalla = (...hijos) =>
  $('contenido').replaceChildren(...hijos.filter((h) => h !== null && h !== undefined));

// ---------------------------------------------------------------- sesión y empresa

function salir() {
  estado.clave = '';
  sessionStorage.removeItem('clave');
  localStorage.removeItem('clave');
  $('menu').hidden = true;
  $('empresa-barra').hidden = true;
  $('sesion').hidden = false;
  pantalla(el('p', { class: 'ayuda' }, 'Ingresá la clave de acceso (CONTABLE_API_KEY) para empezar.'));
}

async function entrar() {
  estado.clave = $('clave').value || estado.clave;
  const empresas = await intentar(() => api('GET', '/empresas'));
  if (empresas === undefined) return;
  sessionStorage.setItem('clave', estado.clave);
  if ($('recordar').checked) localStorage.setItem('clave', estado.clave);
  $('clave').value = '';
  $('sesion').hidden = true;
  $('empresa-barra').hidden = false;
  $('menu').hidden = false;
  const sel = $('empresa');
  sel.replaceChildren(...empresas.map((e) => el('option', { value: e.id }, `${e.razonSocial} (${e.cuit})`)));
  if (empresas.length === 0) return vistaNuevaEmpresa();
  if (!empresas.some((e) => e.id === estado.empresa)) estado.empresa = empresas[0].id;
  sel.value = estado.empresa;
  await cargarEmpresa();
  mostrar('inicio');
}

async function cargarEmpresa() {
  estado.empresa = $('empresa').value;
  estado.cuentas = (await intentar(() => api('GET', deEmpresa('/cuentas')))) ?? [];
  estado.tesoreria = (await intentar(() => api('GET', deEmpresa('/tesoreria/cuentas')))) ?? [];
}

/** Loads the starter model and opens the current calendar year, so the home screen works right away. */
async function prepararEmpresaNueva() {
  const r = await intentar(() => api('POST', deEmpresa('/modelo'), { modelo: 'monotributo-servicios' }));
  if (!r) return false;
  const anio = hoy().slice(0, 4);
  await intentar(() =>
    api('POST', deEmpresa('/ejercicios'), { inicio: `${anio}-01-01`, cierre: `${anio}-12-31` }),
  );
  return true;
}

function vistaNuevaEmpresa() {
  const cuit = el('input', { placeholder: '11 dígitos', maxlength: 11, inputmode: 'numeric' });
  const razon = el('input', { size: 40, placeholder: 'Tu nombre o el de tu negocio' });
  const primeraVez = $('empresa').options.length === 0;
  pantalla(
    el('h2', { class: 'titulo-grande' }, primeraVez ? '¡Hola! Empecemos' : 'Nuevo espacio'),
    el(
      'p',
      { class: 'ayuda' },
      'Con tu CUIT y tu nombre ya queda todo listo: categorías de gastos (del negocio y personales), efectivo, banco y billetera, y el año abierto.',
    ),
    el(
      'div',
      { class: 'tarjeta' },
      el('div', { class: 'fila' }, el('label', {}, 'CUIT', cuit), el('label', {}, 'Nombre', razon)),
      el(
        'button',
        {
          type: 'button',
          onclick: async () => {
            const r = await intentar(() =>
              api('POST', '/empresas', { cuit: cuit.value.trim(), razonSocial: razon.value }),
            );
            if (!r) return;
            estado.empresa = r.id;
            if (await prepararEmpresaNueva()) avisar('¡Listo! Ya podés cargar tus gastos.');
            await entrar();
          },
        },
        'Empezar',
      ),
    ),
  );
}

// ---------------------------------------------------------------- inicio (gastos)

const MESES = [
  'enero',
  'febrero',
  'marzo',
  'abril',
  'mayo',
  'junio',
  'julio',
  'agosto',
  'septiembre',
  'octubre',
  'noviembre',
  'diciembre',
];
const nombreMes = (m) => `${MESES[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const finDeMes = (m) => {
  const [a, mm] = m.split('-').map(Number);
  return `${m}-${String(new Date(a, mm, 0).getDate()).padStart(2, '0')}`;
};
const moverMes = (m, delta) => {
  const [a, mm] = m.split('-').map(Number);
  const d = new Date(a, mm - 1 + delta, 1);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
};
const centavos = (t) => BigInt(t.replace('-', '').replace('.', '')) * (t.startsWith('-') ? -1n : 1n);
const signoPesos = (t) => `$ ${verImporte(t)}`;

/** Expense categories (leaf expense accounts) grouped by their parent, in chart order. */
function categoriasDeGasto() {
  const grupos = new Map();
  for (const c of estado.cuentas) {
    if (!c.imputable || c.tipo !== 'RESULTADO_NEGATIVO') continue;
    const padre = c.codigo.split('.').slice(0, -1).join('.');
    const grupo = estado.cuentas.find((x) => x.codigo === padre)?.nombre ?? 'Gastos';
    if (!grupos.has(grupo)) grupos.set(grupo, []);
    grupos.get(grupo).push(c);
  }
  // Personal spending first: it is what a person loads most.
  return [...grupos].sort(([a], [b]) => (a === 'Gastos personales' ? -1 : b === 'Gastos personales' ? 1 : 0));
}

/** Ways to pay: cash and bank accounts, plus credit cards (liability accounts named "tarjeta"). */
function mediosDePago() {
  const medios = estado.tesoreria.map((t) => ({ codigo: t.cuentaCodigo, nombre: t.nombre }));
  for (const c of estado.cuentas)
    if (c.imputable && c.tipo === 'PASIVO' && /tarjeta/i.test(c.nombre))
      medios.push({ codigo: c.codigo, nombre: 'Tarjeta de crédito' });
  return medios;
}

/** Row of toggle chips; returns the node and a getter for the chosen value. */
function chips(opciones, alElegir) {
  let elegido = '';
  const botones = opciones.map((o) =>
    el(
      'button',
      {
        type: 'button',
        class: 'chip',
        'aria-pressed': 'false',
        onclick: (ev) => {
          elegido = o.codigo;
          for (const b of botones) b.setAttribute('aria-pressed', String(b === ev.currentTarget));
          alElegir?.(o);
        },
      },
      o.nombre,
    ),
  );
  return {
    nodo: el('div', { class: 'chips' }, botones),
    valor: () => elegido,
    limpiar: () => {
      elegido = '';
      for (const b of botones) b.setAttribute('aria-pressed', 'false');
    },
  };
}

/** Photos are shrunk in the browser (max 1600 px, JPEG) so a phone picture fits easily; PDFs go as they are. */
async function prepararTicket(archivo) {
  let blob = archivo;
  if (archivo.type.startsWith('image/')) {
    const img = await createImageBitmap(archivo);
    const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
    const lienzo = document.createElement('canvas');
    lienzo.width = Math.round(img.width * escala);
    lienzo.height = Math.round(img.height * escala);
    lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
    blob = await new Promise((ok) => lienzo.toBlob(ok, 'image/jpeg', 0.82));
  }
  const datos = await new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).split(',')[1] ?? '');
    lector.onerror = mal;
    lector.readAsDataURL(blob);
  });
  return { nombre: archivo.name || 'ticket', base64: datos };
}

async function verTicket(gasto, contenedor) {
  const res = await fetch(`/v1${deEmpresa(`/gastos/${gasto.id}/adjunto`)}`, {
    headers: { 'x-api-key': estado.clave },
  });
  if (!res.ok) return avisar('No se pudo abrir el ticket', 'mal');
  const url = URL.createObjectURL(await res.blob());
  contenedor.replaceChildren(
    el(
      'div',
      { class: 'tarjeta ticket' },
      el(
        'div',
        { class: 'fila' },
        el('strong', {}, gasto.detalle || 'Ticket'),
        el(
          'button',
          {
            type: 'button',
            class: 'secundario',
            onclick: () => {
              URL.revokeObjectURL(url);
              contenedor.replaceChildren();
            },
          },
          'Cerrar',
        ),
      ),
      gasto.adjunto === 'application/pdf'
        ? el('a', { href: url, target: '_blank', rel: 'noopener' }, 'Abrir el PDF')
        : el('img', { src: url, alt: `Ticket: ${gasto.detalle || 'gasto'}` }),
    ),
  );
  contenedor.scrollIntoView({ behavior: 'smooth' });
}

function vistaInicio() {
  let mes = hoy().slice(0, 7);
  const tituloMes = el('h2', { class: 'titulo-grande' });
  const tiles = el('div', { class: 'tiles' });
  const barras = el('div');
  const lista = el('div');
  const visor = el('div');
  const avisos = el('div');

  // ---- quick expense form
  const monto = el('input', {
    class: 'monto',
    inputmode: 'decimal',
    placeholder: '0,00',
    autocomplete: 'off',
  });
  const categorias = categoriasDeGasto();
  let elegirCategoria;
  const gruposNodo = el('div');
  const todas = categorias.flatMap(([, cs]) => cs);
  {
    const c = chips(todas);
    elegirCategoria = c;
    // Same chips, shown under their group names.
    const porCodigo = new Map(todas.map((x, i) => [x.codigo, c.nodo.children[i]]));
    gruposNodo.append(
      ...categorias.map(([grupo, cs]) =>
        el(
          'div',
          { class: 'grupo' },
          el('span', { class: 'grupo-nombre' }, grupo),
          el(
            'div',
            { class: 'chips' },
            cs.map((x) => porCodigo.get(x.codigo)),
          ),
        ),
      ),
    );
  }
  const medios = mediosDePago();
  const medio = chips(medios);
  if (medios.length > 0) medio.nodo.firstChild.click();
  const fecha = el('input', { type: 'date', value: hoy() });
  const detalle = el('input', { size: 30, maxlength: 200, placeholder: 'Ej.: compra semanal' });
  const ticket = el('input', { type: 'file', accept: 'image/*,application/pdf' });
  const guardar = el('button', { type: 'button', class: 'grande' }, 'Guardar gasto');
  guardar.addEventListener('click', async () => {
    const importe = leerImporte(monto.value);
    if (importe === null || importe === '0.00') return avisar('Escribí cuánto gastaste', 'mal');
    if (!elegirCategoria.valor()) return avisar('Elegí en qué gastaste', 'mal');
    if (!medio.valor()) return avisar('Elegí con qué pagaste', 'mal');
    guardar.disabled = true;
    try {
      const archivo = ticket.files?.[0];
      const adjunto = archivo ? await prepararTicket(archivo) : undefined;
      const r = await intentar(
        () =>
          api('POST', deEmpresa('/gastos'), {
            fecha: fecha.value,
            importe,
            categoria: elegirCategoria.valor(),
            medio: medio.valor(),
            detalle: detalle.value,
            ...(adjunto ? { adjunto } : {}),
          }),
        `Gasto de ${signoPesos(importe)} guardado`,
      );
      if (r) {
        monto.value = '';
        detalle.value = '';
        ticket.value = '';
        elegirCategoria.limpiar();
        mes = fecha.value.slice(0, 7);
        void refrescar();
        monto.focus();
      }
    } finally {
      guardar.disabled = false;
    }
  });

  const refrescar = async () => {
    tituloMes.textContent = nombreMes(mes);
    const q = `desde=${mes}-01&hasta=${finDeMes(mes)}`;
    const [resumen, gastos, fijos, presupuestos, comparacion] = await Promise.all([
      intentar(() => api('GET', deEmpresa(`/resumen?${q}`))),
      intentar(() => api('GET', deEmpresa(`/gastos?${q}`))),
      intentar(() => api('GET', deEmpresa(`/fijos?mes=${mes}&hoy=${hoy()}`))),
      intentar(() => api('GET', deEmpresa(`/presupuestos?mes=${mes}`))),
      intentar(() => api('GET', deEmpresa(`/comparacion?mes=${mes}`))),
    ]);
    if (!resumen || !gastos) return;
    avisos.replaceChildren(...avisosDelMes(fijos ?? [], presupuestos ?? [], mes, refrescar));
    const difPorCategoria = new Map((comparacion?.filas ?? []).map((f) => [f.codigo, f.diferencia]));
    const mesAnterior = comparacion ? MESES[Number(comparacion.anterior.slice(5, 7)) - 1] : '';
    const negativa = resumen.diferencia.startsWith('-');
    const sinIngresos = resumen.ingresos === '0.00';
    tiles.replaceChildren(
      el('div', { class: 'tile' }, el('span', {}, 'Entró'), el('strong', {}, signoPesos(resumen.ingresos))),
      el('div', { class: 'tile' }, el('span', {}, 'Gastaste'), el('strong', {}, signoPesos(resumen.gastos))),
      sinIngresos
        ? el(
            'div',
            { class: 'tile' },
            el('span', {}, 'Lo que entra'),
            el(
              'small',
              { class: 'ayuda' },
              'Las facturas que hagas con el botón Facturar se suman acá solas.',
            ),
          )
        : el(
            'div',
            { class: 'tile' },
            el('span', {}, negativa ? 'Gastaste de más' : 'Te queda'),
            el(
              'strong',
              { class: negativa ? 'negativo' : '' },
              signoPesos(resumen.diferencia.replace('-', '')),
            ),
          ),
    );
    // One series, so one color and no legend; each bar is labeled with its name and amount.
    const max = resumen.porCategoria.reduce((m, c) => (centavos(c.total) > m ? centavos(c.total) : m), 0n);
    const total = centavos(resumen.gastos);
    barras.replaceChildren(
      resumen.porCategoria.length === 0
        ? el('p', { class: 'ayuda' }, 'Todavía no hay gastos este mes.')
        : el(
            'ul',
            { class: 'barras' },
            resumen.porCategoria.map((c) => {
              const v = centavos(c.total);
              const ancho = max > 0n && v > 0n ? Number((v * 1000n) / max) / 10 : 0;
              const pct = total > 0n && v > 0n ? Number((v * 1000n) / total) / 10 : 0;
              const barra = el('span', { class: 'barra' });
              barra.style.setProperty('--ancho', `${ancho}%`);
              return el(
                'li',
                {
                  title: `${c.nombre} (${c.grupo}): ${signoPesos(c.total)}, ${String(pct).replace('.', ',')}% del mes`,
                },
                el('span', { class: 'barra-nombre' }, c.nombre),
                el('span', { class: 'barra-pista' }, barra),
                el('span', { class: 'barra-valor' }, signoPesos(c.total)),
                el('span', { class: 'barra-pct' }, `${String(pct).replace('.', ',')}%`),
                textoDiferencia(difPorCategoria.get(c.codigo), mesAnterior),
              );
            }),
          ),
    );
    const nombre = (codigo) =>
      medios.find((m) => m.codigo === codigo)?.nombre ??
      estado.cuentas.find((c) => c.codigo === codigo)?.nombre ??
      codigo;
    lista.replaceChildren(
      gastos.length === 0
        ? el('p', { class: 'ayuda' }, 'Los gastos que cargues van a aparecer acá.')
        : el(
            'ul',
            { class: 'movimientos' },
            gastos.map((g) => {
              const anular = el('button', { type: 'button', class: 'secundario chico' }, 'Anular');
              anular.addEventListener('click', async () => {
                if (anular.dataset.confirmar !== 'si') {
                  anular.dataset.confirmar = 'si';
                  anular.textContent = '¿Seguro? Tocá de nuevo';
                  return;
                }
                if (
                  await intentar(() => api('POST', deEmpresa(`/gastos/${g.id}/anulacion`)), 'Gasto anulado')
                )
                  void refrescar();
              });
              return el(
                'li',
                { class: g.anulado ? 'anulado' : '' },
                el('span', { class: 'mov-fecha' }, `${g.fecha.slice(8, 10)}/${g.fecha.slice(5, 7)}`),
                el(
                  'span',
                  { class: 'mov-texto' },
                  el('strong', {}, g.detalle || nombre(g.categoria)),
                  el('small', {}, `${nombre(g.categoria)} · ${nombre(g.medio)}`),
                ),
                el('span', { class: 'mov-importe' }, signoPesos(g.importe)),
                el(
                  'span',
                  { class: 'mov-acciones' },
                  g.adjunto
                    ? el(
                        'button',
                        { type: 'button', class: 'secundario chico', onclick: () => verTicket(g, visor) },
                        'Ver ticket',
                      )
                    : null,
                  g.anulado ? el('small', {}, 'Anulado') : anular,
                ),
              );
            }),
          ),
    );
  };

  const sinPlan = estado.cuentas.length === 0;
  const sinPersonales = !sinPlan && !estado.cuentas.some((c) => c.codigo === '5.9');
  pantalla(
    el(
      'div',
      { class: 'encabezado-mes' },
      el(
        'button',
        {
          type: 'button',
          class: 'secundario',
          'aria-label': 'Mes anterior',
          onclick: () => {
            mes = moverMes(mes, -1);
            void refrescar();
          },
        },
        '‹',
      ),
      tituloMes,
      el(
        'button',
        {
          type: 'button',
          class: 'secundario',
          'aria-label': 'Mes siguiente',
          onclick: () => {
            mes = moverMes(mes, 1);
            void refrescar();
          },
        },
        '›',
      ),
      el('button', { type: 'button', class: 'facturar', onclick: () => mostrar('facturar') }, 'Facturar'),
    ),
    sinPlan
      ? el(
          'div',
          { class: 'tarjeta' },
          el('p', {}, 'Falta preparar este espacio con las categorías de gastos y las cuentas.'),
          el(
            'button',
            {
              type: 'button',
              onclick: async () => {
                if (await prepararEmpresaNueva()) {
                  await cargarEmpresa();
                  vistaInicio();
                }
              },
            },
            'Preparar todo',
          ),
        )
      : null,
    sinPersonales
      ? el(
          'div',
          { class: 'tarjeta' },
          el('p', {}, '¿Querés anotar también tus gastos personales (súper, comida, salidas…)?'),
          el(
            'button',
            {
              type: 'button',
              class: 'secundario',
              onclick: async () => {
                const r = await intentar(
                  () => api('POST', deEmpresa('/gastos-personales')),
                  'Categorías personales agregadas',
                );
                if (r) {
                  estado.cuentas = r;
                  vistaInicio();
                }
              },
            },
            'Sumar categorías personales',
          ),
        )
      : null,
    tiles,
    avisos,
    visor,
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Anotar un gasto'),
      el('label', { class: 'ancho' }, '¿Cuánto?', monto),
      el('div', { class: 'pregunta' }, '¿En qué?'),
      gruposNodo,
      el('div', { class: 'pregunta' }, '¿Con qué pagaste?'),
      medios.length === 0 ? el('p', { class: 'ayuda' }, 'Agregá efectivo o banco en Ajustes.') : medio.nodo,
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Fecha', fecha),
        el('label', {}, 'Detalle (opcional)', detalle),
        el('label', {}, 'Foto o PDF del ticket (opcional)', ticket),
      ),
      guardar,
    ),
    el('div', { class: 'tarjeta' }, el('h3', {}, 'En qué gastaste'), barras),
    el('div', { class: 'tarjeta' }, el('h3', {}, 'Tus gastos del mes'), lista),
  );
  void refrescar();
  void traerFacturas().then((r) => {
    if (r?.importados > 0 && tiles.isConnected) void refrescar();
  });
  monto.focus();
}

/** "+ $ 8.000,00 vs noviembre" (more spending) or "− $ 2.000,00 vs noviembre" (less). */
function textoDiferencia(diferencia, mesAnterior) {
  if (diferencia === undefined || diferencia === '0.00' || !mesAnterior)
    return el('span', { class: 'barra-dif' }, '');
  const menos = diferencia.startsWith('-');
  return el(
    'span',
    { class: `barra-dif ${menos ? 'menos' : 'mas'}` },
    `${menos ? '▼' : '▲'} ${signoPesos(diferencia.replace('-', ''))} vs ${mesAnterior}`,
  );
}

/** Warnings for the month: fixed expenses late or due soon (with a Pay button) and budgets near or over. */
function avisosDelMes(fijos, presupuestos, mes, alCambiar) {
  const nombre = (codigo) => estado.cuentas.find((c) => c.codigo === codigo)?.nombre ?? codigo;
  const items = [];
  for (const f of fijos) {
    if (f.estado !== 'VENCIDO' && f.estado !== 'VENCE_PRONTO') continue;
    const cuando = `${f.vencimiento.slice(8, 10)}/${f.vencimiento.slice(5, 7)}`;
    items.push(
      el(
        'li',
        { class: f.estado === 'VENCIDO' ? 'aviso-mal' : 'aviso-atencion' },
        el(
          'span',
          {},
          `${f.estado === 'VENCIDO' ? 'Venció' : 'Vence'} el ${cuando}: ${f.fijo.nombre}${f.cuota ? ` (cuota ${f.cuota}/${f.fijo.cuotas})` : ''}, ${signoPesos(f.fijo.importe)}`,
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'secundario chico',
            onclick: async () => {
              if (
                await intentar(
                  () => api('POST', deEmpresa(`/fijos/${f.fijo.id}/pago`), { mes, fecha: hoy() }),
                  `${f.fijo.nombre}: pagado`,
                )
              )
                void alCambiar();
            },
          },
          'Ya lo pagué',
        ),
      ),
    );
  }
  for (const p of presupuestos) {
    if (p.estado === 'OK') continue;
    items.push(
      el(
        'li',
        { class: p.estado === 'EXCEDIDO' ? 'aviso-mal' : 'aviso-atencion' },
        el(
          'span',
          {},
          p.estado === 'EXCEDIDO'
            ? `Te pasaste del presupuesto de ${nombre(p.categoria)}: ${signoPesos(p.gastado)} de ${signoPesos(p.tope)}`
            : `Llevás el ${p.porcentaje}% del presupuesto de ${nombre(p.categoria)}: te quedan ${signoPesos(p.restante)}`,
        ),
      ),
    );
  }
  return items.length === 0
    ? []
    : [
        el(
          'div',
          { class: 'tarjeta' },
          el('h3', {}, 'Para tener en cuenta'),
          el('ul', { class: 'avisos' }, items),
        ),
      ];
}

/** Select with the expense categories grouped as on the home screen. */
function selectorCategoria(valor = '') {
  return el(
    'select',
    {},
    el('option', { value: '' }, '— elegí —'),
    categoriasDeGasto().map(([grupo, cs]) =>
      el(
        'optgroup',
        { label: grupo },
        cs.map((c) => el('option', { value: c.codigo, selected: c.codigo === valor }, c.nombre)),
      ),
    ),
  );
}

function selectorMedio(valor = '') {
  const medios = mediosDePago();
  return el(
    'select',
    {},
    medios.map((m, i) =>
      el('option', { value: m.codigo, selected: valor ? m.codigo === valor : i === 0 }, m.nombre),
    ),
  );
}

/** Progress bar (one series, one color) with its label; `estado` colors the fill only for near/over budget. */
function barraProgreso(porcentaje, estadoBarra = '') {
  const barra = el('span', { class: `barra ${estadoBarra}` });
  barra.style.setProperty('--ancho', `${Math.min(100, Number(porcentaje))}%`);
  return el('span', { class: 'barra-pista ancha' }, barra);
}

const mesActual = () => hoy().slice(0, 7);

// ---------------------------------------------------------------- facturar

const CONDICIONES_CLIENTE = [
  { codigo: 'CONSUMIDOR_FINAL', nombre: 'Consumidor final' },
  { codigo: 'MONOTRIBUTO', nombre: 'Monotributista' },
  { codigo: 'RESPONSABLE_INSCRIPTO', nombre: 'Responsable inscripto' },
  { codigo: 'EXENTO', nombre: 'Exento de IVA' },
];
const CONCEPTOS_FACTURA = [
  { codigo: 'SERVICIOS', nombre: 'Un servicio' },
  { codigo: 'PRODUCTOS', nombre: 'Un producto' },
  { codigo: 'PRODUCTOS_Y_SERVICIOS', nombre: 'Las dos cosas' },
];
const ESTADOS_FACTURA = {
  AUTORIZADO: { nombre: 'Emitida', clase: 'pagado' },
  PENDIENTE: { nombre: 'Esperando a ARCA', clase: 'cerca' },
  EN_DUDA: { nombre: 'Confirmando con ARCA', clase: 'cerca' },
  RECHAZADO: { nombre: 'Rechazada', clase: 'vencido' },
  CONFLICTO: { nombre: 'Hay que revisarla', clase: 'vencido' },
  SIN_ENVIAR: { nombre: 'No se envió', clase: 'vencido' },
  DESCONOCIDO: { nombre: 'Sin confirmar', clase: 'cerca' },
  DESCARTADA: { nombre: 'No se emitió', clase: '' },
};
const EXPLICACION_FACTURA = {
  PENDIENTE: 'ARCA todavía no respondió. Se sigue intentando sola: no la hagas de nuevo.',
  EN_DUDA: 'ARCA no contestó a tiempo. Se está averiguando si salió: no la hagas de nuevo.',
  CONFLICTO: 'ARCA tiene ese número con otros datos. No la hagas de nuevo sin revisarla.',
  SIN_ENVIAR: 'No llegó al servicio de facturación. Podés reintentar sin riesgo de que salga dos veces.',
  DESCONOCIDO: 'El servicio de facturación no contesta, así que no se sabe si salió. No la hagas de nuevo.',
};

const fechaCorta = (f) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`;

/** Quantity as typed ("2,5") → "2.5", or null. */
function leerCantidad(t) {
  const s = t.trim().replace(',', '.');
  return /^\d{1,9}(\.\d{1,6})?$/.test(s) && /[1-9]/.test(s) ? s : null;
}

/** Exact total of the lines in canonical text; null when it is not a whole number of cents. */
function totalDeLineas(lineas) {
  let millonesimos = 0n;
  for (const l of lineas) {
    const [entero, dec = ''] = l.cantidad.split('.');
    millonesimos += BigInt(entero + dec.padEnd(6, '0')) * centavos(l.precioUnitario);
  }
  if (millonesimos % 1000000n !== 0n) return null;
  const t = String(millonesimos / 1000000n).padStart(3, '0');
  return `${t.slice(0, -2)}.${t.slice(-2)}`;
}

/**
 * Brings authorized invoices into the books without asking. Only when fiscal issues real ones for this
 * company: test invoices must not count as income. Quiet when fiscal is off: Inicio works without it.
 */
async function traerFacturas() {
  try {
    const { real } = await api('GET', deEmpresa('/facturacion'));
    return real ? await api('POST', deEmpresa('/importaciones-fiscal')) : null;
  } catch {
    return null;
  }
}

const motivoDetencion = (d) =>
  explicar({ codigo: d.motivo.tipo, motivo: { codigo: d.motivo.codigo ?? d.motivo.error?.codigo } });

function vistaFacturar() {
  const cartel = el('div');
  const formulario = el('div', { class: 'tarjeta' });
  const revision = el('div');
  const lista = el('div', {}, el('p', { class: 'ayuda' }, 'Cargando…'));
  let real = false;

  // ---- form
  const condicion = chips(CONDICIONES_CLIENTE, () => ajustar());
  const tipoDoc = el(
    'select',
    {},
    ['DNI', 'CUIT', 'CUIL'].map((t) => el('option', { value: t }, t)),
  );
  const documento = el('input', { inputmode: 'numeric', size: 14, maxlength: 13 });
  const etiquetaDoc = el('span');
  const nombre = el('input', { size: 28, maxlength: 200 });
  const domicilio = el('input', { size: 28, maxlength: 300 });
  const concepto = chips(CONCEPTOS_FACTURA, () => ajustar());
  const fecha = el('input', { type: 'date', value: hoy() });
  const desde = el('input', { type: 'date', value: `${mesActual()}-01` });
  const hasta = el('input', { type: 'date', value: hoy() });
  const vence = el('input', { type: 'date', value: hoy() });
  const servicio = el(
    'div',
    {},
    el('div', { class: 'pregunta' }, '¿De qué fechas es el servicio y hasta cuándo te pueden pagar?'),
    el(
      'div',
      { class: 'fila' },
      el('label', {}, 'Desde', desde),
      el('label', {}, 'Hasta', hasta),
      el('label', {}, 'Vence el pago', vence),
    ),
  );
  const filas = el('div');
  const total = el('strong', { class: 'total-factura' }, signoPesos('0.00'));

  const agregarLinea = () => {
    const f = {
      descripcion: el('input', {
        size: 32,
        maxlength: 200,
        placeholder: 'Ej.: Soporte técnico de diciembre',
      }),
      cantidad: el('input', { inputmode: 'decimal', size: 5, value: '1' }),
      precio: el('input', { inputmode: 'decimal', size: 14, placeholder: '0,00' }),
    };
    const quitar = el('button', { type: 'button', class: 'secundario chico' }, 'Quitar');
    const nodo = el(
      'div',
      { class: 'fila linea-factura' },
      el('label', {}, 'Descripción', f.descripcion),
      el('label', {}, 'Cantidad', f.cantidad),
      el('label', {}, 'Precio de cada uno', f.precio),
      quitar,
    );
    nodo.campos = f;
    quitar.addEventListener('click', () => {
      if (filas.children.length > 1) nodo.remove();
      sumar();
    });
    for (const i of [f.cantidad, f.precio]) i.addEventListener('input', () => sumar());
    filas.append(nodo);
  };

  /** Lines as the API wants them, or the text of the first problem. */
  const leerLineas = () => {
    const lineas = [];
    for (const { campos: c } of filas.children) {
      const cantidad = leerCantidad(c.cantidad.value);
      const precioUnitario = leerImporte(c.precio.value);
      if (!c.descripcion.value.trim()) return 'Escribí qué estás facturando';
      if (cantidad === null) return 'Revisá la cantidad';
      if (precioUnitario === null || precioUnitario === '0.00') return 'Escribí el precio';
      lineas.push({ descripcion: c.descripcion.value.trim(), cantidad, precioUnitario });
    }
    return lineas;
  };
  const sumar = () => {
    const validas = [...filas.children]
      .map(({ campos: c }) => ({
        cantidad: leerCantidad(c.cantidad.value),
        precioUnitario: leerImporte(c.precio.value),
      }))
      .filter((l) => l.cantidad !== null && l.precioUnitario !== null);
    const t = totalDeLineas(validas);
    total.textContent = t === null ? 'no da justo en centavos' : signoPesos(t);
  };

  const ajustar = () => {
    const consumidor = condicion.valor() === 'CONSUMIDOR_FINAL';
    tipoDoc.disabled = !consumidor;
    if (!consumidor) tipoDoc.value = 'CUIT';
    etiquetaDoc.textContent = consumidor ? 'Número (opcional)' : 'CUIT del cliente';
    servicio.hidden = concepto.valor() === 'PRODUCTOS';
  };

  /** The request, or the text of the first problem. */
  const leerPedido = () => {
    const condicionIva = condicion.valor();
    const numero = documento.value.replace(/[\s.-]/g, '');
    const receptor = { condicionIva, documentoTipo: 'SIN_IDENTIFICAR' };
    if (numero !== '') {
      const largo = tipoDoc.value === 'DNI' ? /^\d{7,8}$/ : /^\d{11}$/;
      if (!largo.test(numero)) return `Revisá el ${tipoDoc.value} del cliente`;
      receptor.documentoTipo = tipoDoc.value;
      receptor.documentoNumero = numero;
    } else if (condicionIva !== 'CONSUMIDOR_FINAL') return 'Falta el CUIT del cliente';
    if (nombre.value.trim()) receptor.razonSocial = nombre.value.trim();
    if (domicilio.value.trim()) receptor.domicilio = domicilio.value.trim();
    const lineas = leerLineas();
    if (typeof lineas === 'string') return lineas;
    if (!fecha.value) return 'Falta la fecha';
    const pedido = { fecha: fecha.value, concepto: concepto.valor(), receptor, lineas };
    if (pedido.concepto !== 'PRODUCTOS') {
      if (!desde.value || !hasta.value || !vence.value) return 'Faltan las fechas del servicio';
      if (hasta.value < desde.value) return 'El servicio no puede terminar antes de empezar';
      if (vence.value < fecha.value) return 'El vencimiento del pago no puede ser anterior a la factura';
      pedido.periodoServicio = { desde: desde.value, hasta: hasta.value };
      pedido.vencimientoPago = vence.value;
    }
    return pedido;
  };

  // ---- review and issue: the last stop before something that cannot be deleted
  const revisar = () => {
    const pedido = leerPedido();
    if (typeof pedido === 'string') return avisar(pedido, 'mal');
    const importe = totalDeLineas(pedido.lineas);
    if (importe === null) return avisar('El total no da justo en centavos: ajustá el precio', 'mal');
    // One id per reviewed invoice: pressing the button twice cannot issue two.
    const id = crypto.randomUUID();
    const r = pedido.receptor;
    const dato = (titulo, valor) => [el('dt', {}, titulo), el('dd', {}, valor)];
    const emitir = el(
      'button',
      { type: 'button', class: 'grande' },
      `${real ? 'Emitir factura' : 'Emitir factura de prueba'} por ${signoPesos(importe)}`,
    );
    const corregir = el('button', { type: 'button', class: 'secundario grande' }, 'Corregir');
    corregir.addEventListener('click', () => {
      revision.replaceChildren();
      formulario.hidden = false;
    });
    emitir.addEventListener('click', async () => {
      emitir.disabled = corregir.disabled = true;
      emitir.textContent = 'Enviando a ARCA…';
      const res = await intentar(() => api('POST', deEmpresa('/facturas'), { id, total: importe, pedido }));
      if (res) mostrarResultado(res);
      else {
        // The reason is on screen. The invoice, if it was stored at all, is in the list below.
        revision.replaceChildren();
        formulario.hidden = false;
      }
      void refrescar();
    });
    formulario.hidden = true;
    revision.replaceChildren(
      el(
        'div',
        { class: 'tarjeta' },
        el('h3', {}, 'Revisá antes de emitir'),
        el(
          'dl',
          { class: 'datos' },
          dato(
            'Cliente',
            [
              r.razonSocial,
              CONDICIONES_CLIENTE.find((c) => c.codigo === r.condicionIva).nombre,
              r.documentoNumero ? `${r.documentoTipo} ${r.documentoNumero}` : 'sin identificar',
              r.domicilio,
            ]
              .filter(Boolean)
              .join(' · '),
          ),
          pedido.lineas.flatMap((l, i) =>
            dato(
              i === 0 ? 'Detalle' : '',
              `${l.descripcion}: ${l.cantidad.replace('.', ',')} × ${signoPesos(l.precioUnitario)}`,
            ),
          ),
          dato('Fecha', fechaCorta(pedido.fecha)),
          pedido.periodoServicio
            ? [
                ...dato(
                  'Servicio',
                  `del ${fechaCorta(pedido.periodoServicio.desde)} al ${fechaCorta(pedido.periodoServicio.hasta)}`,
                ),
                ...dato('Vence el pago', fechaCorta(pedido.vencimientoPago)),
              ]
            : [],
          dato('Total', el('strong', {}, signoPesos(importe))),
        ),
        el(
          'p',
          { class: real ? 'recuadro atencion' : 'recuadro' },
          real
            ? 'Es una factura real ante ARCA. Una vez emitida no se puede borrar ni cambiar.'
            : 'El servicio está en modo de prueba: esta factura no tiene validez y no se suma a tus ingresos.',
        ),
        el('div', { class: 'acciones' }, emitir, corregir),
      ),
    );
    revision.scrollIntoView({ block: 'nearest' });
  };

  // Invoice whose result is on screen, to refresh it if ARCA answers later.
  let mostrada = null;
  const mostrarResultado = ({ factura: f, registro }) => {
    mostrada = f;
    const emitida = f.estado === 'AUTORIZADO';
    const c = f.comprobante;
    revision.replaceChildren(
      el(
        'div',
        { class: 'tarjeta' },
        el('h3', {}, emitida ? '¡Factura emitida!' : ESTADOS_FACTURA[f.estado].nombre),
        emitida
          ? el('p', {}, `${c.tipo} ${c.numero} por ${signoPesos(f.total)}. CAE ${c.cae}.`)
          : el('p', {}, textoProblema(f)),
        emitida && real
          ? el(
              'p',
              { class: f.registrada ? 'ayuda' : 'recuadro atencion' },
              f.registrada
                ? 'Ya está sumada a lo que entró este mes.'
                : `Salió bien, pero todavía no se sumó a tus ingresos. ${registro?.detenido ? motivoDetencion(registro.detenido) : 'Se suma sola la próxima vez que entres.'}`,
            )
          : null,
        el(
          'div',
          { class: 'acciones' },
          emitida && c.qr
            ? el('a', { href: c.qr, target: '_blank', rel: 'noopener noreferrer' }, 'Verla en ARCA')
            : null,
          el(
            'button',
            {
              type: 'button',
              class: 'secundario',
              onclick: () => (corregible(f) ? volver() : vistaFacturar()),
            },
            corregible(f) ? 'Corregir y probar de nuevo' : 'Hacer otra factura',
          ),
        ),
      ),
    );
  };
  // Nothing was issued, so the same data can be corrected and sent as a new invoice.
  const corregible = (f) => ['DESCARTADA', 'RECHAZADO'].includes(f.estado);
  const volver = () => {
    mostrada = null;
    revision.replaceChildren();
    formulario.hidden = false;
  };

  const textoProblema = (f) => {
    if (f.problema?.codigo === 'DESCARTADA') return 'La descartaste antes de enviarla.';
    if (f.problema && ['DESCARTADA', 'RECHAZADO'].includes(f.estado))
      return MENSAJES[f.problema.codigo] ?? f.problema.detalle;
    return EXPLICACION_FACTURA[f.estado] ?? '';
  };

  // ---- list
  const accion = (texto, ruta, exito) =>
    el(
      'button',
      {
        type: 'button',
        class: 'secundario chico',
        onclick: async (ev) => {
          ev.currentTarget.disabled = true;
          const r = await intentar(() => api('POST', deEmpresa(ruta)), exito);
          if (r?.factura) mostrarResultado(r);
          void refrescar();
        },
      },
      texto,
    );
  const refrescar = async () => {
    const facturas = await intentar(() =>
      api(
        'GET',
        deEmpresa(
          `/facturas?desde=${moverMes(mesActual(), -3)}-01&hasta=${finDeMes(moverMes(mesActual(), 1))}`,
        ),
      ),
    );
    if (!facturas) return;
    const actual = facturas.find((f) => f.id === mostrada?.id);
    if (actual && (actual.estado !== mostrada.estado || actual.registrada !== mostrada.registrada))
      mostrarResultado({ factura: actual, registro: null });
    lista.replaceChildren(
      facturas.length === 0
        ? el('p', { class: 'ayuda' }, 'Las facturas que hagas desde acá van a aparecer en esta lista.')
        : el(
            'ul',
            { class: 'movimientos' },
            facturas.map((f) => {
              const e = ESTADOS_FACTURA[f.estado];
              return el(
                'li',
                {},
                el('span', { class: 'mov-fecha' }, `${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}`),
                el(
                  'span',
                  { class: 'mov-texto' },
                  el('strong', {}, f.cliente),
                  el(
                    'small',
                    {},
                    f.comprobante
                      ? `${f.comprobante.tipo} ${f.comprobante.numero} · CAE ${f.comprobante.cae} · ${f.detalle}`
                      : f.detalle,
                  ),
                  f.estado === 'AUTORIZADO' ? null : el('small', {}, textoProblema(f)),
                ),
                el('span', { class: 'mov-importe' }, signoPesos(f.total)),
                el(
                  'span',
                  { class: 'mov-acciones' },
                  el('span', { class: `estado-chip ${e.clase}` }, e.nombre),
                  f.comprobante?.qr
                    ? el(
                        'a',
                        { href: f.comprobante.qr, target: '_blank', rel: 'noopener noreferrer' },
                        'Ver en ARCA',
                      )
                    : null,
                  f.estado === 'SIN_ENVIAR'
                    ? [
                        accion('Reintentar', `/facturas/${f.id}/reenvio`),
                        accion('Descartar', `/facturas/${f.id}/descarte`, 'Factura descartada'),
                      ]
                    : null,
                ),
              );
            }),
          ),
    );
    // Something is still being settled with ARCA: look again while this screen is open.
    if (facturas.some((f) => ['PENDIENTE', 'EN_DUDA'].includes(f.estado)))
      setTimeout(() => {
        if (lista.isConnected) void sincronizar();
      }, 10000);
  };
  const sincronizar = async () => {
    const r = await traerFacturas();
    if (r?.detenido && lista.isConnected)
      avisar(
        `Hay facturas sin sumar a tus ingresos. ${r.detenido.comprobante ?? ''} ${motivoDetencion(r.detenido)}`,
        'mal',
      );
    await refrescar();
  };

  const comprobarServicio = async () => {
    cartel.replaceChildren();
    try {
      ({ real } = await api('GET', deEmpresa('/facturacion')));
      if (!real)
        cartel.replaceChildren(
          el(
            'p',
            { class: 'recuadro' },
            'Modo de prueba: lo que emitas no tiene validez y no se suma a tus ingresos.',
          ),
        );
      seguir.disabled = false;
    } catch (e) {
      seguir.disabled = true;
      cartel.replaceChildren(
        el(
          'div',
          { class: 'recuadro atencion' },
          el('p', {}, `Ahora no se puede facturar. ${e.message}`),
          el(
            'button',
            { type: 'button', class: 'secundario', onclick: comprobarServicio },
            'Probar de nuevo',
          ),
        ),
      );
    }
  };

  const seguir = el(
    'button',
    { type: 'button', class: 'grande', disabled: true, onclick: revisar },
    'Revisar factura',
  );
  condicion.nodo.firstChild.click();
  concepto.nodo.firstChild.click();
  agregarLinea();
  formulario.append(
    el('div', { class: 'pregunta' }, '¿A quién le facturás?'),
    condicion.nodo,
    el(
      'div',
      { class: 'fila' },
      el('label', {}, 'Documento', tipoDoc),
      el('label', {}, etiquetaDoc, documento),
      el('label', {}, 'Nombre o razón social', nombre),
      el('label', {}, 'Domicilio (opcional)', domicilio),
    ),
    el('div', { class: 'pregunta' }, '¿Qué vendiste?'),
    concepto.nodo,
    servicio,
    el('div', { class: 'pregunta' }, 'Detalle'),
    filas,
    el(
      'button',
      { type: 'button', class: 'secundario chico', onclick: agregarLinea },
      '+ Agregar otra línea',
    ),
    el('div', { class: 'fila' }, el('label', {}, 'Fecha de la factura', fecha)),
    el('p', {}, 'Total: ', total),
    seguir,
  );
  pantalla(
    el('h2', { class: 'titulo-grande titulo-facturar' }, 'Hacer una factura'),
    cartel,
    formulario,
    revision,
    el('div', { class: 'tarjeta' }, el('h3', {}, 'Tus facturas'), lista),
  );
  void comprobarServicio();
  void sincronizar();
}

// ---------------------------------------------------------------- presupuesto

function vistaPresupuesto() {
  const contenido = el('div');
  const categoria = selectorCategoria();
  const tope = el('input', { inputmode: 'decimal', placeholder: '0,00', size: 12 });
  const refrescar = async () => {
    const filas = (await intentar(() => api('GET', deEmpresa(`/presupuestos?mes=${mesActual()}`)))) ?? [];
    const nombre = (codigo) => estado.cuentas.find((c) => c.codigo === codigo)?.nombre ?? codigo;
    contenido.replaceChildren(
      filas.length === 0
        ? el(
            'p',
            { class: 'ayuda' },
            'Todavía no pusiste ningún tope. Elegí una categoría y cuánto querés gastar por mes como máximo.',
          )
        : el(
            'ul',
            { class: 'presupuestos' },
            filas.map((p) =>
              el(
                'li',
                {},
                el('span', { class: 'barra-nombre' }, nombre(p.categoria)),
                barraProgreso(
                  p.porcentaje,
                  p.estado === 'EXCEDIDO' ? 'excedido' : p.estado === 'CERCA' ? 'cerca' : '',
                ),
                el('span', { class: 'barra-valor' }, `${signoPesos(p.gastado)} de ${signoPesos(p.tope)}`),
                el(
                  'span',
                  { class: `estado-chip ${p.estado.toLowerCase()}` },
                  p.estado === 'EXCEDIDO'
                    ? `Te pasaste ${signoPesos(p.restante.replace('-', ''))}`
                    : p.estado === 'CERCA'
                      ? `Quedan ${signoPesos(p.restante)}`
                      : `Quedan ${signoPesos(p.restante)}`,
                ),
                el(
                  'button',
                  {
                    type: 'button',
                    class: 'secundario chico',
                    onclick: async () => {
                      if (
                        await intentar(
                          () =>
                            api('POST', deEmpresa('/presupuestos'), { categoria: p.categoria, tope: '0.00' }),
                          'Tope quitado',
                        )
                      )
                        void refrescar();
                    },
                  },
                  'Quitar',
                ),
              ),
            ),
          ),
    );
  };
  pantalla(
    el('h2', { class: 'titulo-grande' }, `Presupuesto de ${nombreMes(mesActual())}`),
    el(
      'p',
      { class: 'ayuda' },
      'Un tope por mes para cada categoría. En Inicio te avisa cuando llegás al 80 % y cuando te pasás.',
    ),
    el('div', { class: 'tarjeta' }, contenido),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Poner o cambiar un tope'),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Categoría', categoria),
        el('label', {}, 'Tope por mes', tope),
        el(
          'button',
          {
            type: 'button',
            onclick: async () => {
              const importe = leerImporte(tope.value);
              if (!categoria.value) return avisar('Elegí la categoría', 'mal');
              if (importe === null || importe === '0.00') return avisar('Escribí el tope', 'mal');
              if (
                await intentar(
                  () =>
                    api('POST', deEmpresa('/presupuestos'), { categoria: categoria.value, tope: importe }),
                  'Tope guardado',
                )
              ) {
                tope.value = '';
                void refrescar();
              }
            },
          },
          'Guardar',
        ),
      ),
    ),
  );
  void refrescar();
}

// ---------------------------------------------------------------- fijos y cuotas

const ESTADOS_FIJO = {
  PAGADO: 'Pagado',
  VENCIDO: 'Vencido',
  VENCE_PRONTO: 'Vence pronto',
  PENDIENTE: 'Pendiente',
};

function vistaFijos() {
  let mes = mesActual();
  const titulo = el('h2', { class: 'titulo-grande' });
  const contenido = el('div');
  const f = {
    nombre: el('input', { size: 20, placeholder: 'Ej.: Alquiler, Netflix, Edenor' }),
    importe: el('input', { inputmode: 'decimal', placeholder: '0,00', size: 12 }),
    dia: el('input', { type: 'number', min: 1, max: 28, value: 10, size: 3 }),
    categoria: selectorCategoria(),
    medio: selectorMedio(),
    cuotas: el('input', { type: 'number', min: 1, max: 120, size: 4, placeholder: 'Sin fin' }),
    desde: el('input', { type: 'month', value: mesActual() }),
  };
  const refrescar = async () => {
    titulo.textContent = `Gastos fijos y cuotas · ${nombreMes(mes)}`;
    const filas = (await intentar(() => api('GET', deEmpresa(`/fijos?mes=${mes}&hoy=${hoy()}`)))) ?? [];
    contenido.replaceChildren(
      filas.length === 0
        ? el('p', { class: 'ayuda' }, 'No hay gastos fijos ni cuotas para este mes.')
        : el(
            'ul',
            { class: 'movimientos' },
            filas.map((x) =>
              el(
                'li',
                {},
                el(
                  'span',
                  { class: 'mov-fecha' },
                  `${x.vencimiento.slice(8, 10)}/${x.vencimiento.slice(5, 7)}`,
                ),
                el(
                  'span',
                  { class: 'mov-texto' },
                  el('strong', {}, x.fijo.nombre),
                  el('small', {}, x.cuota ? `Cuota ${x.cuota} de ${x.fijo.cuotas}` : 'Todos los meses'),
                ),
                el('span', { class: 'mov-importe' }, signoPesos(x.fijo.importe)),
                el(
                  'span',
                  { class: 'mov-acciones' },
                  el('span', { class: `estado-chip ${x.estado.toLowerCase()}` }, ESTADOS_FIJO[x.estado]),
                  x.estado === 'PAGADO'
                    ? null
                    : el(
                        'button',
                        {
                          type: 'button',
                          class: 'secundario chico',
                          onclick: async () => {
                            const fecha = mes === mesActual() ? hoy() : x.vencimiento;
                            if (
                              await intentar(
                                () => api('POST', deEmpresa(`/fijos/${x.fijo.id}/pago`), { mes, fecha }),
                                'Pagado',
                              )
                            )
                              void refrescar();
                          },
                        },
                        'Ya lo pagué',
                      ),
                  el(
                    'button',
                    {
                      type: 'button',
                      class: 'secundario chico',
                      onclick: async () => {
                        if (
                          await intentar(
                            () =>
                              api('POST', deEmpresa(`/fijos/${x.fijo.id}/baja`), { desde: moverMes(mes, 1) }),
                            'Listo, deja de aparecer desde el mes que viene',
                          )
                        )
                          void refrescar();
                      },
                    },
                    'Dar de baja',
                  ),
                ),
              ),
            ),
          ),
    );
  };
  pantalla(
    el(
      'div',
      { class: 'encabezado-mes' },
      el(
        'button',
        {
          type: 'button',
          class: 'secundario',
          'aria-label': 'Mes anterior',
          onclick: () => {
            mes = moverMes(mes, -1);
            void refrescar();
          },
        },
        '‹',
      ),
      titulo,
      el(
        'button',
        {
          type: 'button',
          class: 'secundario',
          'aria-label': 'Mes siguiente',
          onclick: () => {
            mes = moverMes(mes, 1);
            void refrescar();
          },
        },
        '›',
      ),
    ),
    el(
      'p',
      { class: 'ayuda' },
      'Alquiler, servicios, suscripciones y compras en cuotas. Te avisa en Inicio 3 días antes del vencimiento. Si se debitan solos, al importar el resumen se marcan como pagados.',
    ),
    el('div', { class: 'tarjeta' }, contenido),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Agregar un gasto fijo o una compra en cuotas'),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Nombre', f.nombre),
        el('label', {}, 'Monto por mes', f.importe),
        el('label', {}, 'Vence el día', f.dia),
        el('label', {}, 'Categoría', f.categoria),
        el('label', {}, 'Se paga con', f.medio),
        el('label', {}, 'Cuotas (vacío = todos los meses)', f.cuotas),
        el('label', {}, 'Desde', f.desde),
      ),
      el(
        'button',
        {
          type: 'button',
          onclick: async () => {
            const importe = leerImporte(f.importe.value);
            if (importe === null || importe === '0.00') return avisar('Escribí el monto', 'mal');
            const r = await intentar(
              () =>
                api('POST', deEmpresa('/fijos'), {
                  nombre: f.nombre.value,
                  importe,
                  dia: Number(f.dia.value),
                  categoria: f.categoria.value,
                  medio: f.medio.value,
                  desde: f.desde.value,
                  cuotas: f.cuotas.value ? Number(f.cuotas.value) : null,
                }),
              'Gasto fijo agregado',
            );
            if (r) {
              f.nombre.value = '';
              f.importe.value = '';
              f.cuotas.value = '';
              void refrescar();
            }
          },
        },
        'Agregar',
      ),
    ),
  );
  void refrescar();
}

// ---------------------------------------------------------------- ahorro

function vistaAhorro() {
  const contenido = el('div');
  const m = {
    nombre: el('input', { size: 20, placeholder: 'Ej.: Vacaciones' }),
    objetivo: el('input', { inputmode: 'decimal', placeholder: '0,00', size: 12 }),
    fecha: el('input', { type: 'date' }),
  };
  const sinCuenta = !estado.cuentas.some((c) => c.codigo === '1.1.04');
  const refrescar = async () => {
    const metas = (await intentar(() => api('GET', deEmpresa(`/metas?hoy=${hoy()}`)))) ?? [];
    contenido.replaceChildren(
      ...(metas.length === 0
        ? [el('p', { class: 'ayuda' }, 'Todavía no tenés metas. Creá una abajo.')]
        : metas.map((meta) => {
            const monto = el('input', { inputmode: 'decimal', placeholder: '0,00', size: 10 });
            const medio = selectorMedio();
            const mover = (tipo) => async () => {
              const importe = leerImporte(monto.value);
              if (importe === null || importe === '0.00') return avisar('Escribí el monto', 'mal');
              if (
                await intentar(
                  () =>
                    api('POST', deEmpresa(`/metas/${meta.id}/movimientos`), {
                      tipo,
                      importe,
                      fecha: hoy(),
                      medio: medio.value,
                    }),
                  tipo === 'APORTE' ? '¡Bien! Sumado a la meta' : 'Retiro registrado',
                )
              )
                void refrescar();
            };
            const a = meta.avance;
            return el(
              'div',
              { class: 'tarjeta meta' },
              el(
                'div',
                { class: 'fila meta-titulo' },
                el('h3', {}, meta.nombre),
                a.cumplida ? el('span', { class: 'estado-chip pagado' }, '¡Meta cumplida!') : null,
              ),
              barraProgreso(a.porcentaje),
              el(
                'p',
                {},
                `Llevás ${signoPesos(a.ahorrado)} de ${signoPesos(meta.objetivo)} (${a.porcentaje}%).`,
                a.cumplida ? '' : ` Te faltan ${signoPesos(a.falta)}.`,
                a.porMes
                  ? ` Para llegar al ${meta.fechaLimite.slice(8, 10)}/${meta.fechaLimite.slice(5, 7)}/${meta.fechaLimite.slice(0, 4)}, separá ${signoPesos(a.porMes)} por mes.`
                  : '',
              ),
              el(
                'div',
                { class: 'fila' },
                el('label', {}, 'Monto', monto),
                el('label', {}, 'Desde / hacia', medio),
                el('button', { type: 'button', onclick: mover('APORTE') }, 'Ahorré'),
                el('button', { type: 'button', class: 'secundario', onclick: mover('RETIRO') }, 'Saqué'),
              ),
            );
          })),
    );
  };
  pantalla(
    el('h2', { class: 'titulo-grande' }, 'Metas de ahorro'),
    el(
      'p',
      { class: 'ayuda' },
      'Cuando ahorrás, la plata pasa de tu banco o efectivo a la cuenta Ahorros. Así se ve cuánto llevás y cuánto te falta.',
    ),
    sinCuenta
      ? el(
          'div',
          { class: 'tarjeta' },
          el('p', {}, 'Para usar metas hace falta la cuenta Ahorros.'),
          el(
            'button',
            {
              type: 'button',
              onclick: async () => {
                const r = await intentar(
                  () => api('POST', deEmpresa('/gastos-personales')),
                  'Cuenta Ahorros agregada',
                );
                if (r) {
                  estado.cuentas = r;
                  vistaAhorro();
                }
              },
            },
            'Agregarla',
          ),
        )
      : null,
    contenido,
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Nueva meta'),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, '¿Para qué?', m.nombre),
        el('label', {}, '¿Cuánto querés juntar?', m.objetivo),
        el('label', {}, '¿Para cuándo? (opcional)', m.fecha),
        el(
          'button',
          {
            type: 'button',
            onclick: async () => {
              const objetivo = leerImporte(m.objetivo.value);
              if (objetivo === null || objetivo === '0.00')
                return avisar('Escribí cuánto querés juntar', 'mal');
              if (
                await intentar(
                  () =>
                    api('POST', deEmpresa('/metas'), {
                      nombre: m.nombre.value,
                      objetivo,
                      fechaLimite: m.fecha.value || null,
                    }),
                  'Meta creada',
                )
              ) {
                m.nombre.value = '';
                m.objetivo.value = '';
                m.fecha.value = '';
                void refrescar();
              }
            },
          },
          'Crear meta',
        ),
      ),
    ),
  );
  void refrescar();
}

// ---------------------------------------------------------------- importar resúmenes

const leerArchivoBase64 = (archivo) =>
  new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result).split(',')[1] ?? '');
    lector.onerror = mal;
    lector.readAsDataURL(archivo);
  });
const leerArchivoTexto = (archivo) =>
  new Promise((ok, mal) => {
    const lector = new FileReader();
    lector.onload = () => ok(String(lector.result));
    lector.onerror = mal;
    lector.readAsText(archivo);
  });

const MOTIVOS_LINEA = {
  FECHA_ILEGIBLE: 'no se entiende la fecha',
  IMPORTE_ILEGIBLE: 'no se entiende el importe',
  SIN_IMPORTE_EN_PESOS: 'solo tiene importe en dólares',
};

function vistaImportar() {
  const medio = selectorMedio();
  const archivo = el('input', { type: 'file', accept: '.pdf,.csv,.txt,application/pdf,text/csv' });
  const texto = el('textarea', {
    rows: 6,
    placeholder: 'O pegá acá las filas copiadas del resumen, con la fila de títulos.',
  });
  const invertir = el('input', { type: 'checkbox' });
  const resultado = el('div');
  // Sign meaning the server detected on the first preview; the checkbox flips it.
  let automatico = null;

  const fijosPorId = new Map();
  const vistaPrevia = async (positivos) => {
    if (!positivos) {
      automatico = null;
      invertir.checked = false;
    }
    let cuerpo;
    const f = archivo.files?.[0];
    if (f && /\.pdf$/i.test(f.name)) cuerpo = { pdf: await leerArchivoBase64(f) };
    else if (f) cuerpo = { texto: await leerArchivoTexto(f) };
    else if (texto.value.trim()) cuerpo = { texto: texto.value };
    else return avisar('Elegí el archivo o pegá las filas', 'mal');
    const r = await intentar(() =>
      api('POST', deEmpresa('/importaciones/vista-previa'), {
        medio: medio.value,
        ...cuerpo,
        ...(positivos ? { positivos } : {}),
      }),
    );
    if (!r) return;
    automatico ??= r.positivos;
    const fijos =
      (await intentar(() => api('GET', deEmpresa(`/fijos?mes=${mesActual()}&hoy=${hoy()}`)))) ?? [];
    for (const x of fijos) fijosPorId.set(x.fijo.id, x.fijo.nombre);
    mostrar_(r);
  };

  const mostrar_ = (r) => {
    if (!r.columnas) {
      resultado.replaceChildren(
        el(
          'div',
          { class: 'tarjeta' },
          el(
            'p',
            {},
            'No encontré la fila de títulos (Fecha, Descripción, Importe…). Copiá también esa fila, o mandame cómo se llaman las columnas.',
          ),
        ),
      );
      return;
    }
    const ingresos = estado.cuentas.filter((c) => c.imputable && c.tipo === 'RESULTADO_POSITIVO');
    const filas = r.filas.map((f) => {
      const usar = el('input', { type: 'checkbox', checked: !f.yaImportada, disabled: f.yaImportada });
      const cat =
        f.sentido === 'SALIDA'
          ? selectorCategoria(f.categoriaSugerida ?? '')
          : el(
              'select',
              {},
              el('option', { value: '' }, '— elegí —'),
              ingresos.map((c) =>
                el('option', { value: c.codigo, selected: c.codigo === f.categoriaSugerida }, c.nombre),
              ),
            );
      return { f, usar, cat };
    });
    const nuevas = filas.filter((x) => !x.f.yaImportada).length;
    resultado.replaceChildren(
      el(
        'div',
        { class: 'tarjeta' },
        el(
          'p',
          {},
          `${r.perfil ? `Reconocí el formato de ${r.perfil === 'macro' ? 'Macro' : 'Santander'}. ` : ''}Encontré ${r.filas.length} movimientos; ${nuevas} son nuevos.`,
          r.errores.length
            ? ` ${r.errores.length === 1 ? '1 línea no se puede importar' : `${r.errores.length} líneas no se pueden importar`} (${[...new Set(r.errores.map((e) => MOTIVOS_LINEA[e.motivo]))].join(', ')}).`
            : '',
        ),
        el(
          'label',
          { class: 'en-linea' },
          invertir,
          automatico === 'SALIDA'
            ? 'En este archivo los gastos figuran en negativo'
            : 'En este archivo los gastos figuran en positivo (resumen de tarjeta)',
        ),
        el(
          'table',
          {},
          el(
            'thead',
            {},
            el(
              'tr',
              {},
              ['', 'Fecha', 'Detalle', 'Importe', 'Categoría', ''].map((t) => el('th', {}, t)),
            ),
          ),
          el(
            'tbody',
            {},
            filas.map(({ f, usar, cat }) =>
              el(
                'tr',
                { class: f.yaImportada ? 'anulado' : '' },
                el('td', {}, usar),
                el('td', {}, `${f.fecha.slice(8, 10)}/${f.fecha.slice(5, 7)}`),
                el('td', {}, f.descripcion),
                el(
                  'td',
                  { class: `num ${f.sentido === 'ENTRADA' ? 'entrada' : ''}` },
                  `${f.sentido === 'ENTRADA' ? '+' : '−'} ${signoPesos(f.importe)}`,
                ),
                el('td', {}, f.yaImportada ? 'Ya importado' : cat),
                el(
                  'td',
                  {},
                  f.fijoSugerido
                    ? el(
                        'span',
                        { class: 'estado-chip pagado' },
                        `Paga: ${fijosPorId.get(f.fijoSugerido) ?? 'gasto fijo'}`,
                      )
                    : '',
                ),
              ),
            ),
          ),
        ),
        el(
          'button',
          {
            type: 'button',
            class: 'grande',
            onclick: async () => {
              const elegidas = filas.filter((x) => x.usar.checked && !x.f.yaImportada);
              const sinCategoria = elegidas.filter((x) => !x.cat.value).length;
              if (elegidas.length === 0) return avisar('No hay movimientos elegidos', 'mal');
              if (sinCategoria > 0)
                return avisar(`Falta la categoría en ${sinCategoria} movimientos (o destildalos)`, 'mal');
              const r2 = await intentar(() =>
                api('POST', deEmpresa('/importaciones'), {
                  medio: medio.value,
                  lineas: elegidas.map(({ f, cat }) => ({
                    linea: f.linea,
                    fecha: f.fecha,
                    descripcion: f.descripcion,
                    importe: f.importe,
                    sentido: f.sentido,
                    categoria: cat.value,
                    ...(f.fijoSugerido ? { fijoId: f.fijoSugerido } : {}),
                  })),
                }),
              );
              if (r2) {
                avisar(
                  `Listo: ${r2.valor.importadas} movimientos importados${r2.valor.yaEstaban ? `, ${r2.valor.yaEstaban} ya estaban` : ''}.`,
                );
                archivo.value = '';
                texto.value = '';
                resultado.replaceChildren();
              }
            },
          },
          'Importar los elegidos',
        ),
      ),
    );
  };
  invertir.addEventListener('change', () => {
    if (!automatico) return;
    void vistaPrevia(invertir.checked ? (automatico === 'SALIDA' ? 'ENTRADA' : 'SALIDA') : automatico);
  });

  pantalla(
    el('h2', { class: 'titulo-grande' }, 'Importar un resumen'),
    el(
      'p',
      { class: 'ayuda' },
      'Subí el PDF (Macro) o el CSV, o copiá las filas desde Excel o desde la pantalla (Santander, Mercado Pago) y pegalas abajo. Antes de guardar ves todo y elegís la categoría; la próxima vez se acuerda. Importar dos veces el mismo resumen no duplica nada.',
    ),
    el(
      'div',
      { class: 'tarjeta' },
      el(
        'div',
        { class: 'fila' },
        el('label', {}, '¿De qué cuenta es?', medio),
        el('label', {}, 'Archivo (PDF o CSV)', archivo),
      ),
      texto,
      el('button', { type: 'button', onclick: () => vistaPrevia() }, 'Ver movimientos'),
    ),
    resultado,
  );
}

// ---------------------------------------------------------------- libros

function vistaLibros() {
  const resultado = el('div');
  const cuenta = selectorCuenta(false);
  const p = periodo();
  const diario = async () => {
    const d = await intentar(() => api('GET', deEmpresa(`/diario?${p.q()}`)));
    if (!d) return;
    const filas = d.asientos.flatMap((a) =>
      a.lineas.map((l, i) => ({
        ...l,
        n: i === 0 ? a.numero : '',
        fecha: i === 0 ? a.fecha : '',
        concepto: i === 0 ? a.concepto : '',
      })),
    );
    resultado.replaceChildren(
      el('h3', {}, 'Libro diario'),
      tabla(
        [
          { titulo: 'N.º', valor: (f) => f.n },
          { titulo: 'Fecha', valor: (f) => f.fecha },
          { titulo: 'Concepto', valor: (f) => f.concepto },
          { titulo: 'Cuenta', valor: (f) => nombreCuenta(f.cuenta) },
          { titulo: 'Debe', num: true, valor: (f) => (f.debe === '0.00' ? '' : f.debe) },
          { titulo: 'Haber', num: true, valor: (f) => (f.haber === '0.00' ? '' : f.haber) },
        ],
        [
          ...filas,
          {
            n: '',
            fecha: '',
            concepto: 'Totales',
            cuenta: '',
            debe: d.totalDebe,
            haber: d.totalHaber,
            esTotal: true,
          },
        ],
        (f) => (f.esTotal ? 'total' : undefined),
      ),
    );
  };
  const verMayor = async () => {
    if (!cuenta.value) return avisar('Elegí una cuenta', 'mal');
    const m = await intentar(() =>
      api('GET', deEmpresa(`/mayor?${p.q()}&cuenta=${encodeURIComponent(cuenta.value)}`)),
    );
    if (!m) return;
    resultado.replaceChildren(
      el('h3', {}, `Mayor de ${nombreCuenta(m.cuenta)}`),
      tabla(
        [
          { titulo: 'Fecha', valor: (f) => f.fecha },
          { titulo: 'N.º', valor: (f) => f.numero },
          { titulo: 'Concepto', valor: (f) => f.concepto },
          { titulo: 'Debe', num: true, valor: (f) => f.debe },
          { titulo: 'Haber', num: true, valor: (f) => f.haber },
          { titulo: 'Saldo', num: true, valor: (f) => f.saldo },
        ],
        [
          ...m.movimientos,
          {
            fecha: '',
            numero: '',
            concepto: 'Totales',
            debe: m.totalDebe,
            haber: m.totalHaber,
            saldo: m.saldo,
            esTotal: true,
          },
        ],
        (f) => (f.esTotal ? 'total' : undefined),
      ),
    );
  };
  const sumas = async () => {
    const s = await intentar(() => api('GET', deEmpresa(`/sumas-y-saldos?${p.q()}`)));
    if (!s) return;
    const t = s.totales;
    const cuadra = t.debe === t.haber && t.saldoDeudor === t.saldoAcreedor;
    resultado.replaceChildren(
      el(
        'h3',
        {},
        'Balance de sumas y saldos ',
        el('span', { class: cuadra ? 'cuadra' : 'no-cuadra' }, cuadra ? '(cuadra)' : '(NO cuadra)'),
      ),
      tabla(
        [
          { titulo: 'Código', valor: (f) => f.codigo },
          { titulo: 'Cuenta', valor: (f) => f.nombre },
          { titulo: 'Debe', num: true, valor: (f) => f.debe },
          { titulo: 'Haber', num: true, valor: (f) => f.haber },
          { titulo: 'Saldo deudor', num: true, valor: (f) => f.saldoDeudor },
          { titulo: 'Saldo acreedor', num: true, valor: (f) => f.saldoAcreedor },
        ],
        [
          ...s.filas,
          {
            codigo: '',
            nombre: 'Totales',
            debe: t.debe,
            haber: t.haber,
            saldoDeudor: t.saldoDeudor,
            saldoAcreedor: t.saldoAcreedor,
            esTotal: true,
          },
        ],
        (f) => (f.esTotal ? 'total' : f.nivel === 1 ? 'nivel-1' : undefined),
      ),
    );
  };
  pantalla(
    el('h2', {}, 'Libros'),
    el(
      'div',
      { class: 'tarjeta' },
      p.nodo,
      el(
        'div',
        { class: 'fila' },
        el('button', { type: 'button', onclick: diario }, 'Libro diario'),
        el('span', {}, '\u00a0'),
        el('button', { type: 'button', onclick: sumas }, 'Sumas y saldos'),
        el('span', {}, '\u00a0\u00a0'),
        el('label', {}, 'Cuenta', cuenta),
        el('button', { type: 'button', onclick: verMayor }, 'Mayor'),
      ),
    ),
    resultado,
  );
  void diario();
}

const nombreCuenta = (codigo) => {
  const c = estado.cuentas.find((x) => x.codigo === codigo);
  return c ? `${c.codigo} ${c.nombre}` : codigo;
};

// ---------------------------------------------------------------- asiento manual

function vistaAsiento() {
  const fecha = el('input', { type: 'date', value: hoy() });
  const concepto = el('input', { size: 50 });
  const cuerpo = el('tbody');
  const totales = el('p', { class: 'ayuda' });
  const lineas = [];
  const recalcular = () => {
    // Totals in cents as BigInt: exact, no floats.
    const cent = (t) => {
      const c = leerImporte(t);
      return c === null ? null : BigInt(c.replace('.', ''));
    };
    let d = 0n,
      h = 0n,
      ok = true;
    for (const l of lineas) {
      const x = cent(l.debe.value),
        y = cent(l.haber.value);
      if (x === null || y === null) ok = false;
      else {
        d += x;
        h += y;
      }
    }
    const texto = (c) => verImporte(`${c / 100n}.${String(c % 100n).padStart(2, '0')}`);
    totales.textContent = ok
      ? `Debe ${texto(d)} · Haber ${texto(h)} · ${d === h && d > 0n ? 'cuadra' : 'no cuadra'}`
      : 'Hay importes mal escritos';
    totales.className = ok && d === h && d > 0n ? 'cuadra' : 'no-cuadra';
  };
  const agregar = () => {
    const l = {
      cuenta: selectorCuenta(),
      debe: el('input', { class: 'importe', oninput: recalcular }),
      haber: el('input', { class: 'importe', oninput: recalcular }),
    };
    lineas.push(l);
    cuerpo.append(
      el(
        'tr',
        {},
        el('td', {}, l.cuenta),
        el('td', { class: 'num' }, l.debe),
        el('td', { class: 'num' }, l.haber),
      ),
    );
  };
  agregar();
  agregar();
  const registrar = async () => {
    const datos = lineas
      .map((l) => ({
        cuenta: l.cuenta.value,
        debe: leerImporte(l.debe.value),
        haber: leerImporte(l.haber.value),
      }))
      .filter((l) => l.cuenta !== '' || l.debe !== '0.00' || l.haber !== '0.00');
    if (datos.some((l) => l.debe === null || l.haber === null))
      return avisar('Hay importes mal escritos', 'mal');
    const r = await intentar(
      () =>
        api('POST', deEmpresa('/asientos'), { fecha: fecha.value, concepto: concepto.value, lineas: datos }),
      'Asiento registrado',
    );
    if (r) vistaAsiento();
  };
  pantalla(
    el('h2', {}, 'Asiento manual'),
    el(
      'div',
      { class: 'tarjeta' },
      el('div', { class: 'fila' }, el('label', {}, 'Fecha', fecha), el('label', {}, 'Concepto', concepto)),
      el(
        'table',
        {},
        el(
          'thead',
          {},
          el(
            'tr',
            {},
            el('th', {}, 'Cuenta'),
            el('th', { class: 'num' }, 'Debe'),
            el('th', { class: 'num' }, 'Haber'),
          ),
        ),
        cuerpo,
      ),
      totales,
      el(
        'div',
        { class: 'fila' },
        el('button', { type: 'button', class: 'secundario', onclick: agregar }, 'Agregar línea'),
        el('span', {}, '\u00a0'),
        el('button', { type: 'button', onclick: registrar }, 'Registrar'),
      ),
      el(
        'p',
        { class: 'ayuda' },
        'Un asiento registrado no se modifica: para corregirlo se anula con un contraasiento.',
      ),
    ),
  );
  recalcular();
}

// ---------------------------------------------------------------- IVA (tablas compartidas)

function tablaIva(s, contraparte) {
  const alicuotas = Object.keys(s.totales.iva).sort((a, b) => Number(a) - Number(b));
  return tabla(
    [
      { titulo: 'Fecha', valor: (f) => f.fecha },
      { titulo: 'Comprobante', valor: (f) => f.comprobante },
      { titulo: 'Número', valor: (f) => f.numero },
      {
        titulo: contraparte,
        valor: (f) =>
          f.contraparte?.razonSocial ?? f.contraparte?.documentoNumero ?? f.contraparte?.documentoTipo ?? '',
      },
      { titulo: 'Neto', num: true, valor: (f) => f.neto },
      { titulo: 'No grav.', num: true, valor: (f) => f.noGravado },
      { titulo: 'Exento', num: true, valor: (f) => f.exento },
      ...alicuotas.map((a) => ({
        titulo: `IVA ${a.replace('.', ',')}%`,
        num: true,
        valor: (f) => f.iva[a] ?? '',
      })),
      { titulo: 'Otros trib.', num: true, valor: (f) => f.otrosTributos },
      { titulo: 'Total', num: true, valor: (f) => f.total },
    ],
    [
      ...s.filas,
      { ...s.totales, fecha: '', comprobante: 'Totales', numero: '', contraparte: null, esTotal: true },
    ],
    (f) => (f.esTotal ? 'total' : undefined),
  );
}

// ---------------------------------------------------------------- ventas

function vistaVentas() {
  const resultado = el('div');
  const p = periodo();
  const importar = async () => {
    const r = await intentar(() => api('POST', deEmpresa('/importaciones-fiscal')));
    if (!r) return;
    if (r.detenido) {
      const m = r.detenido.motivo;
      avisar(
        `Se importaron ${r.importados}. Se detuvo en ${r.detenido.comprobante ?? 'la configuración'}: ${explicar({ codigo: m.tipo, motivo: { codigo: m.codigo ?? m.error?.codigo } })}`,
        'mal',
      );
    } else avisar(`Listo: ${r.importados} comprobantes nuevos.`);
    void ver();
  };
  const ver = async () => {
    const s = await intentar(() => api('GET', deEmpresa(`/iva-ventas?${p.q()}`)));
    if (s) resultado.replaceChildren(el('h3', {}, 'Subdiario de IVA ventas'), tablaIva(s, 'Cliente'));
  };
  pantalla(
    el('h2', {}, 'Ventas'),
    el(
      'div',
      { class: 'tarjeta' },
      el(
        'p',
        { class: 'ayuda' },
        'Las facturas y notas de crédito autorizadas en datanova-fiscal se importan y generan su asiento solas. Nada se saltea: si una no se puede registrar, se detiene y avisa.',
      ),
      el('button', { type: 'button', onclick: importar }, 'Importar desde fiscal'),
    ),
    el(
      'div',
      { class: 'tarjeta' },
      p.nodo,
      el('button', { type: 'button', class: 'secundario', onclick: ver }, 'Ver subdiario'),
    ),
    resultado,
  );
  void ver();
}

// ---------------------------------------------------------------- compras

function vistaCompras() {
  const resultado = el('div');
  const p = periodo();
  const f = {
    cuit: el('input', { maxlength: 11, placeholder: '11 dígitos' }),
    razon: el('input', { size: 30 }),
    clase: el(
      'select',
      {},
      el('option', { value: 'FACTURA' }, 'Factura'),
      el('option', { value: 'NOTA_CREDITO' }, 'Nota de crédito'),
    ),
    letra: el(
      'select',
      {},
      ['A', 'B', 'C'].map((l) => el('option', { value: l }, l)),
    ),
    pv: el('input', { type: 'number', min: 1, value: 1 }),
    numero: el('input', { type: 'number', min: 1 }),
    fecha: el('input', { type: 'date', value: hoy() }),
    neto: el('input', { class: 'importe' }),
    noGravado: el('input', { class: 'importe' }),
    exento: el('input', { class: 'importe' }),
    base21: el('input', { class: 'importe' }),
    base105: el('input', { class: 'importe' }),
    base27: el('input', { class: 'importe' }),
    iva21: el('input', { class: 'importe' }),
    iva105: el('input', { class: 'importe' }),
    iva27: el('input', { class: 'importe' }),
    percepciones: el('input', { class: 'importe' }),
    total: el('input', { class: 'importe' }),
    cuentaNeto: selectorCuenta(),
  };
  const cargar = async () => {
    const imp = (i) => leerImporte(i.value);
    const valores = [
      f.neto,
      f.noGravado,
      f.exento,
      f.iva21,
      f.iva105,
      f.iva27,
      f.percepciones,
      f.total,
      f.base21,
      f.base105,
      f.base27,
    ].map(imp);
    if (valores.includes(null)) return avisar('Hay importes mal escritos', 'mal');
    const [neto, noGravado, exento, i21, i105, i27, percepciones, total, b21, b105, b27] = valores;
    const iva = [
      ['21', b21, i21],
      ['10.5', b105, i105],
      ['27', b27, i27],
    ]
      .filter(([, base, importe]) => base !== '0.00' || importe !== '0.00')
      .map(([alicuota, baseImponible, importe]) => ({ alicuota, baseImponible, importe }));
    const datos = {
      proveedor: { cuit: f.cuit.value.trim(), razonSocial: f.razon.value },
      clase: f.clase.value,
      letra: f.letra.value,
      puntoVenta: Number(f.pv.value),
      numero: Number(f.numero.value),
      fecha: f.fecha.value,
      importes: { neto, noGravado, exento, iva, percepciones, total },
      ...(f.cuentaNeto.value ? { cuentaNeto: f.cuentaNeto.value } : {}),
    };
    const r = await intentar(
      () => api('POST', deEmpresa('/compras'), datos),
      'Compra registrada con su asiento',
    );
    if (r) vistaCompras();
  };
  const ver = async () => {
    const s = await intentar(() => api('GET', deEmpresa(`/iva-compras?${p.q()}`)));
    if (s) resultado.replaceChildren(el('h3', {}, 'Subdiario de IVA compras'), tablaIva(s, 'Proveedor'));
  };
  pantalla(
    el('h2', {}, 'Compras'),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Cargar comprobante de proveedor'),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'CUIT proveedor', f.cuit),
        el('label', {}, 'Razón social', f.razon),
        el('label', {}, 'Fecha', f.fecha),
      ),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Tipo', f.clase),
        el('label', {}, 'Letra', f.letra),
        el('label', {}, 'Punto de venta', f.pv),
        el('label', {}, 'Número', f.numero),
      ),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Neto gravado', f.neto),
        el('label', {}, 'No gravado', f.noGravado),
        el('label', {}, 'Exento', f.exento),
      ),
      el(
        'div',
        { class: 'fila' },
        el(
          'div',
          { class: 'fila' },
          el('label', {}, 'Base 21%', f.base21),
          el('label', {}, 'IVA 21%', f.iva21),
          el('label', {}, 'Base 10,5%', f.base105),
          el('label', {}, 'IVA 10,5%', f.iva105),
          el('label', {}, 'Base 27%', f.base27),
          el('label', {}, 'IVA 27%', f.iva27),
        ),
        el(
          'div',
          { class: 'fila' },
          el('label', {}, 'Percepciones', f.percepciones),
          el('label', {}, 'Total', f.total),
        ),
        el('label', {}, 'IVA 10,5%', f.iva105),
        el('label', {}, 'IVA 27%', f.iva27),
        el('label', {}, 'Percepciones', f.percepciones),
        el('label', {}, 'Total', f.total),
      ),
      el('div', { class: 'fila' }, el('label', {}, 'Cuenta del neto (si no es la de compras)', f.cuentaNeto)),
      el('button', { type: 'button', onclick: cargar }, 'Registrar compra'),
      el(
        'p',
        { class: 'ayuda' },
        'Los importes tienen que sumar el total al centavo. El mismo comprobante no se puede cargar dos veces.',
      ),
    ),
    el(
      'div',
      { class: 'tarjeta' },
      p.nodo,
      el('button', { type: 'button', class: 'secundario', onclick: ver }, 'Ver subdiario'),
    ),
    resultado,
  );
  void ver();
}

// ---------------------------------------------------------------- posición de IVA

function vistaIva() {
  const resultado = el('div');
  const p = periodo();
  const ver = async () => {
    const meses = await intentar(() => api('GET', deEmpresa(`/posicion-iva?${p.q()}`)));
    if (!meses) return;
    resultado.replaceChildren(
      tabla(
        [
          { titulo: 'Mes', valor: (f) => f.mes },
          { titulo: 'Débito fiscal', num: true, valor: (f) => f.debito },
          { titulo: 'Crédito fiscal', num: true, valor: (f) => f.credito },
          { titulo: 'Saldo (+ a pagar / − a favor)', num: true, valor: (f) => f.saldo },
        ],
        meses,
      ),
    );
  };
  pantalla(
    el('h2', {}, 'Posición mensual de IVA'),
    el(
      'p',
      { class: 'ayuda' },
      'Informativa: débito de ventas menos crédito de compras. No incluye saldos a favor anteriores, percepciones ni retenciones.',
    ),
    el('div', { class: 'tarjeta' }, p.nodo, el('button', { type: 'button', onclick: ver }, 'Ver')),
    resultado,
  );
  void ver();
}

// ---------------------------------------------------------------- tesorería

function vistaTesoreria() {
  const opcionesTesoreria = () =>
    estado.tesoreria.map((t) => el('option', { value: t.id }, `${t.nombre} (${t.cuentaCodigo})`));
  const m = {
    tipo: el(
      'select',
      {},
      el('option', { value: 'COBRO' }, 'Cobro'),
      el('option', { value: 'PAGO' }, 'Pago'),
      el('option', { value: 'TRANSFERENCIA' }, 'Transferencia'),
    ),
    cuenta: el('select', {}, opcionesTesoreria()),
    contrapartida: selectorCuenta(),
    destino: el('select', {}, opcionesTesoreria()),
    fecha: el('input', { type: 'date', value: hoy() }),
    importe: el('input', { class: 'importe' }),
    concepto: el('input', { size: 40 }),
  };
  const destinoLabel = el('label', { hidden: true }, 'Destino', m.destino);
  const contraLabel = el('label', {}, 'Contrapartida', m.contrapartida);
  m.tipo.addEventListener('change', () => {
    const t = m.tipo.value === 'TRANSFERENCIA';
    destinoLabel.hidden = !t;
    contraLabel.hidden = t;
  });
  const registrar = async () => {
    const importe = leerImporte(m.importe.value);
    if (importe === null || importe === '0.00') return avisar('Importe mal escrito', 'mal');
    const r = await intentar(
      () =>
        api('POST', deEmpresa('/tesoreria/movimientos'), {
          tipo: m.tipo.value,
          fecha: m.fecha.value,
          importe,
          cuentaTesoreriaId: m.cuenta.value,
          contrapartida: m.tipo.value === 'TRANSFERENCIA' ? m.destino.value : m.contrapartida.value,
          concepto: m.concepto.value,
        }),
      'Movimiento registrado',
    );
    if (r) vistaTesoreria();
  };

  // Conciliación
  const conc = el('div');
  const cuentaConc = el('select', {}, opcionesTesoreria());
  const hasta = el('input', { type: 'date', value: hoy() });
  const extracto = el('textarea', {
    placeholder:
      'fecha;descripción;importe (negativo = salida);referencia opcional\n2026-03-02;Depósito;1000,00;R1\n2026-03-05;Comisión;-12,00',
  });
  const cargarExtracto = async () => {
    const lineas = [];
    for (const [i, crudo] of extracto.value.split('\n').entries()) {
      if (crudo.trim() === '') continue;
      const [fecha, descripcion, importe, referenciaBanco] = crudo.split(';').map((x) => x?.trim());
      const neg = (importe ?? '').startsWith('-');
      const canon = leerImporte(neg ? importe.slice(1) : (importe ?? ''));
      if (!fecha || !descripcion || canon === null) return avisar(`Línea ${i + 1} mal escrita`, 'mal');
      lineas.push({
        fecha,
        descripcion,
        sentido: neg ? 'SALIDA' : 'ENTRADA',
        importe: canon,
        ...(referenciaBanco ? { referenciaBanco } : {}),
      });
    }
    const r = await intentar(() =>
      api('POST', deEmpresa(`/tesoreria/cuentas/${cuentaConc.value}/extracto`), lineas),
    );
    if (r) {
      avisar(`Extracto cargado: ${r.valor.cargadas} líneas nuevas, ${r.valor.repetidas} ya estaban.`);
      extracto.value = '';
      void verConciliacion();
    }
  };
  const conciliar = async (extractoLineaId, clave) => {
    const [asientoId, orden] = clave.split('#');
    const r = await intentar(
      () =>
        api('POST', deEmpresa('/tesoreria/conciliaciones'), {
          extractoLineaId,
          asientoId,
          orden: Number(orden),
        }),
      'Conciliado',
    );
    if (r) void verConciliacion();
  };
  const verConciliacion = async () => {
    if (!cuentaConc.value) return;
    const r = await intentar(() =>
      api('GET', deEmpresa(`/tesoreria/cuentas/${cuentaConc.value}/conciliacion?hasta=${hasta.value}`)),
    );
    if (!r) return;
    const e = r.valor;
    const extractoPorId = new Map(e.extractoPendiente.map((x) => [x.id, x]));
    const libroPorClave = new Map(e.libroPendiente.map((x) => [`${x.asientoId}#${x.orden}`, x]));
    const firmado = (x) => (x.sentido === 'SALIDA' ? `-${x.importe}` : x.importe);
    conc.replaceChildren(
      tabla(
        [
          { titulo: 'Saldo según libros', num: true, valor: (f) => f.saldoLibros },
          { titulo: 'Saldo según extracto', num: true, valor: (f) => f.saldoExtracto },
          { titulo: 'Diferencia', num: true, valor: (f) => f.diferencia },
        ],
        [e],
      ),
      el('h3', {}, 'Sugerencias'),
      e.sugerencias.length === 0
        ? el('p', { class: 'ayuda' }, 'Sin sugerencias.')
        : tabla(
            [
              {
                titulo: 'Extracto',
                valor: (s) =>
                  `${extractoPorId.get(s.extractoId)?.fecha} ${extractoPorId.get(s.extractoId)?.descripcion}`,
              },
              {
                titulo: 'Libro',
                valor: (s) => `${libroPorClave.get(s.libro)?.fecha} ${libroPorClave.get(s.libro)?.concepto}`,
              },
              { titulo: 'Importe', num: true, valor: (s) => firmado(extractoPorId.get(s.extractoId)) },
              {
                titulo: '',
                valor: (s) =>
                  el(
                    'button',
                    { type: 'button', class: 'secundario', onclick: () => conciliar(s.extractoId, s.libro) },
                    'Conciliar',
                  ),
              },
            ],
            e.sugerencias,
          ),
      el('h3', {}, 'Pendiente en el extracto'),
      tabla(
        [
          { titulo: 'Fecha', valor: (x) => x.fecha },
          { titulo: 'Descripción', valor: (x) => x.descripcion },
          { titulo: 'Importe', num: true, valor: firmado },
        ],
        e.extractoPendiente,
      ),
      el('h3', {}, 'Pendiente en libros'),
      tabla(
        [
          { titulo: 'Fecha', valor: (x) => x.fecha },
          { titulo: 'Concepto', valor: (x) => x.concepto },
          { titulo: 'Importe', num: true, valor: firmado },
        ],
        e.libroPendiente,
      ),
    );
  };

  pantalla(
    el('h2', {}, 'Tesorería'),
    estado.tesoreria.length === 0
      ? el('p', { class: 'ayuda' }, 'Todavía no hay cajas ni bancos. Agregalos en Configuración.')
      : el(
          'div',
          { class: 'tarjeta' },
          el('h3', {}, 'Cobro, pago o transferencia'),
          el(
            'div',
            { class: 'fila' },
            el('label', {}, 'Tipo', m.tipo),
            el('label', {}, 'Caja o banco', m.cuenta),
            contraLabel,
            destinoLabel,
          ),
          el(
            'div',
            { class: 'fila' },
            el('label', {}, 'Fecha', m.fecha),
            el('label', {}, 'Importe', m.importe),
            el('label', {}, 'Concepto', m.concepto),
          ),
          el('button', { type: 'button', onclick: registrar }, 'Registrar'),
        ),
    estado.tesoreria.length === 0
      ? ''
      : el(
          'div',
          { class: 'tarjeta' },
          el('h3', {}, 'Conciliación bancaria'),
          el(
            'div',
            { class: 'fila' },
            el('label', {}, 'Cuenta', cuentaConc),
            el('label', {}, 'Hasta', hasta),
            el('button', { type: 'button', class: 'secundario', onclick: verConciliacion }, 'Ver'),
          ),
          el('label', { class: 'bloque' }, 'Pegar extracto', extracto),
          el('button', { type: 'button', class: 'secundario', onclick: cargarExtracto }, 'Cargar extracto'),
          conc,
        ),
  );
  void verConciliacion();
}

// ---------------------------------------------------------------- configuración

function vistaConfiguracion() {
  const ejercicios = el('div');
  const verEjercicios = async () => {
    const lista = (await intentar(() => api('GET', deEmpresa('/ejercicios')))) ?? [];
    ejercicios.replaceChildren(
      tabla(
        [
          { titulo: 'Inicio', valor: (e) => e.inicio },
          { titulo: 'Cierre', valor: (e) => e.cierre },
          { titulo: 'Estado', valor: (e) => (e.cerrado ? 'Cerrado' : 'Abierto') },
        ],
        lista,
      ),
    );
  };
  const inicio = el('input', { type: 'date', value: inicioDeAnio() });
  const cierre = el('input', { type: 'date', value: `${hoy().slice(0, 4)}-12-31` });

  const nueva = {
    codigo: el('input', { size: 10, placeholder: '1.1.01' }),
    nombre: el('input', { size: 30 }),
    tipo: el(
      'select',
      {},
      ['ACTIVO', 'PASIVO', 'PATRIMONIO_NETO', 'RESULTADO_POSITIVO', 'RESULTADO_NEGATIVO'].map((t) =>
        el('option', { value: t }, t.replace('_', ' ').toLowerCase()),
      ),
    ),
    imputable: el('input', { type: 'checkbox', checked: true }),
  };
  const agregarCuenta = async () => {
    const r = await intentar(
      () =>
        api('POST', deEmpresa('/cuentas'), [
          {
            codigo: nueva.codigo.value.trim(),
            nombre: nueva.nombre.value,
            tipo: nueva.tipo.value,
            imputable: nueva.imputable.checked,
          },
        ]),
      'Cuenta agregada',
    );
    if (r) {
      estado.cuentas = r;
      vistaConfiguracion();
    }
  };

  const json = (valor) => el('textarea', { rows: 9 }, valor === null ? '' : JSON.stringify(valor, null, 2));
  const reglasVentas = el('div');
  const reglasCompras = el('div');
  const editorReglas = async (contenedor, ruta, ejemplo) => {
    const actual = await intentar(() => api('GET', deEmpresa(ruta)));
    const area = json(actual ?? ejemplo);
    contenedor.replaceChildren(
      area,
      el(
        'button',
        {
          type: 'button',
          class: 'secundario',
          onclick: async () => {
            let datos;
            try {
              datos = JSON.parse(area.value);
            } catch {
              return avisar('El texto no es JSON válido', 'mal');
            }
            await intentar(() => api('POST', deEmpresa(ruta), datos), 'Reglas guardadas (nueva versión)');
          },
        },
        'Guardar reglas',
      ),
    );
  };

  const tes = {
    nombre: el('input', { size: 20 }),
    tipo: el(
      'select',
      {},
      el('option', { value: 'BANCO' }, 'Banco'),
      el('option', { value: 'CAJA' }, 'Caja'),
    ),
    cuenta: selectorCuenta(),
  };
  const agregarTesoreria = async () => {
    const r = await intentar(
      () =>
        api('POST', deEmpresa('/tesoreria/cuentas'), {
          nombre: tes.nombre.value,
          tipo: tes.tipo.value,
          cuentaCodigo: tes.cuenta.value,
        }),
      'Caja o banco agregado',
    );
    if (r) {
      await cargarEmpresa();
      vistaConfiguracion();
    }
  };

  const cargarModelo = async () => {
    const r = await intentar(
      () => api('POST', deEmpresa('/modelo'), { modelo: 'monotributo-servicios' }),
      'Plan modelo cargado: plan de cuentas, reglas, caja y banco',
    );
    if (r) {
      await cargarEmpresa();
      vistaConfiguracion();
    }
  };
  const modelo =
    estado.cuentas.length > 0
      ? null
      : el(
          'div',
          { class: 'tarjeta' },
          el('h3', {}, 'Empezar rápido'),
          el(
            'p',
            { class: 'ayuda' },
            'Carga de una vez un plan de cuentas para monotributista que vende servicios, las reglas de ventas y compras, una caja y un banco. Es una propuesta de Datanova sin revisión de un contador: después podés agregar cuentas y cambiar las reglas.',
          ),
          el('button', { type: 'button', onclick: cargarModelo }, 'Cargar plan modelo para monotributista'),
        );

  pantalla(
    el('h2', {}, 'Ajustes'),
    ...(modelo === null ? [] : [modelo]),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Ejercicios'),
      ejercicios,
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Inicio', inicio),
        el('label', {}, 'Cierre', cierre),
        el(
          'button',
          {
            type: 'button',
            class: 'secundario',
            onclick: async () => {
              if (
                await intentar(
                  () => api('POST', deEmpresa('/ejercicios'), { inicio: inicio.value, cierre: cierre.value }),
                  'Ejercicio abierto',
                )
              )
                void verEjercicios();
            },
          },
          'Abrir ejercicio',
        ),
      ),
    ),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Plan de cuentas'),
      el(
        'p',
        { class: 'ayuda' },
        'Las cuentas no se borran ni se renombran. Solo las imputables reciben asientos.',
      ),
      tabla(
        [
          { titulo: 'Código', valor: (c) => c.codigo },
          { titulo: 'Nombre', valor: (c) => c.nombre },
          { titulo: 'Tipo', valor: (c) => c.tipo.replace('_', ' ').toLowerCase() },
          { titulo: 'Imputable', valor: (c) => (c.imputable ? 'sí' : 'no') },
        ],
        estado.cuentas,
        (c) => (c.codigo.includes('.') ? undefined : 'nivel-1'),
      ),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Código', nueva.codigo),
        el('label', {}, 'Nombre', nueva.nombre),
        el('label', {}, 'Tipo', nueva.tipo),
        el('label', {}, 'Imputable', nueva.imputable),
        el('button', { type: 'button', class: 'secundario', onclick: agregarCuenta }, 'Agregar cuenta'),
      ),
    ),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Cajas y bancos'),
      tabla(
        [
          { titulo: 'Nombre', valor: (t) => t.nombre },
          { titulo: 'Tipo', valor: (t) => t.tipo },
          { titulo: 'Cuenta', valor: (t) => nombreCuenta(t.cuentaCodigo) },
        ],
        estado.tesoreria,
      ),
      el(
        'div',
        { class: 'fila' },
        el('label', {}, 'Nombre', tes.nombre),
        el('label', {}, 'Tipo', tes.tipo),
        el('label', {}, 'Cuenta del plan', tes.cuenta),
        el('button', { type: 'button', class: 'secundario', onclick: agregarTesoreria }, 'Agregar'),
      ),
    ),
    el(
      'div',
      { class: 'tarjeta' },
      el('h3', {}, 'Reglas de imputación de ventas'),
      el(
        'p',
        { class: 'ayuda' },
        'Qué cuenta usa cada importe de las facturas que llegan de fiscal. El plan modelo trae unas por defecto.',
      ),
      reglasVentas,
    ),
    el('div', { class: 'tarjeta' }, el('h3', {}, 'Reglas de imputación de compras'), reglasCompras),
  );
  void verEjercicios();
  void editorReglas(reglasVentas, '/reglas-ventas', {
    contrapartida: '',
    ventas: '',
    noGravado: '',
    exento: '',
    ivaPorAlicuota: { 21: '' },
    tributos: '',
  });
  void editorReglas(reglasCompras, '/reglas-compras', {
    contrapartida: '',
    compras: '',
    noGravado: '',
    exento: '',
    ivaPorAlicuota: { 21: '' },
    percepciones: '',
  });
}

// ---------------------------------------------------------------- navegación

const VISTAS = {
  inicio: vistaInicio,
  facturar: vistaFacturar,
  presupuesto: vistaPresupuesto,
  fijos: vistaFijos,
  ahorro: vistaAhorro,
  importar: vistaImportar,
  libros: vistaLibros,
  asiento: vistaAsiento,
  ventas: vistaVentas,
  compras: vistaCompras,
  iva: vistaIva,
  tesoreria: vistaTesoreria,
  configuracion: vistaConfiguracion,
};

function mostrar(nombre) {
  for (const b of document.querySelectorAll('nav button[data-vista]'))
    b.classList.toggle('activo', b.dataset.vista === nombre);
  $('aviso').hidden = true;
  // No company yet: every screen needs one, so guide to creating it instead of showing an error.
  if (!estado.empresa) return vistaNuevaEmpresa();
  VISTAS[nombre]();
}

document.addEventListener('DOMContentLoaded', () => {
  $('entrar').addEventListener('click', () => void entrar());
  $('clave').addEventListener('keydown', (e) => {
    if (e.key === 'Enter') void entrar();
  });
  $('salir').addEventListener('click', salir);
  $('nueva-empresa').addEventListener('click', vistaNuevaEmpresa);
  $('empresa').addEventListener('change', async () => {
    await cargarEmpresa();
    mostrar('inicio');
  });
  // Accounting screens stay available, one click away, for whoever wants them (or a future accountant).
  const contador = (on) => {
    for (const b of document.querySelectorAll('nav [data-contador]')) b.hidden = !on;
    $('modo-contador').setAttribute('aria-pressed', String(on));
    localStorage.setItem('modoContador', on ? 'si' : 'no');
  };
  contador(localStorage.getItem('modoContador') === 'si');
  $('modo-contador').addEventListener('click', () => {
    const on = $('modo-contador').getAttribute('aria-pressed') !== 'true';
    contador(on);
    if (!on) mostrar('inicio');
  });
  for (const b of document.querySelectorAll('nav button[data-vista]'))
    b.addEventListener('click', () => mostrar(b.dataset.vista));
  if (estado.clave) void entrar();
});
