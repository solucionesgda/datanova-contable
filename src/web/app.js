// Screens of datanova-contable. Plain browser JavaScript, no build step. Every value that comes from the
// API is written with textContent (never innerHTML). Amounts are handled as text: no floats anywhere.

const estado = { clave: sessionStorage.getItem('clave') ?? '', empresa: '', cuentas: [], tesoreria: [] };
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
  NO_AUTENTICADO: 'La clave no es correcta.',
  DUPLICADO: 'Eso ya estaba cargado.',
  VALIDACION: 'Hay datos incompletos o con formato incorrecto.',
};

function explicar(cuerpo) {
  if (cuerpo === null || typeof cuerpo !== 'object') return 'Error desconocido';
  const clave = [cuerpo.codigo, cuerpo.motivo?.codigo, cuerpo.motivo?.tipo].find((c) => MENSAJES[c]);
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

const hoy = () => new Date().toISOString().slice(0, 10);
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

const pantalla = (...hijos) => $('contenido').replaceChildren(...hijos);

// ---------------------------------------------------------------- sesión y empresa

function salir() {
  estado.clave = '';
  sessionStorage.removeItem('clave');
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
  $('sesion').hidden = true;
  $('empresa-barra').hidden = false;
  $('menu').hidden = false;
  const sel = $('empresa');
  sel.replaceChildren(...empresas.map((e) => el('option', { value: e.id }, `${e.razonSocial} (${e.cuit})`)));
  if (empresas.length === 0) return vistaNuevaEmpresa();
  if (!empresas.some((e) => e.id === estado.empresa)) estado.empresa = empresas[0].id;
  sel.value = estado.empresa;
  await cargarEmpresa();
  mostrar('libros');
}

async function cargarEmpresa() {
  estado.empresa = $('empresa').value;
  estado.cuentas = (await intentar(() => api('GET', deEmpresa('/cuentas')))) ?? [];
  estado.tesoreria = (await intentar(() => api('GET', deEmpresa('/tesoreria/cuentas')))) ?? [];
}

function vistaNuevaEmpresa() {
  const cuit = el('input', { placeholder: '11 dígitos', maxlength: 11 });
  const razon = el('input', { size: 40 });
  const primeraVez = $('empresa').options.length === 0;
  pantalla(
    el('h2', {}, primeraVez ? 'Bienvenido: empecemos por tu empresa' : 'Nueva empresa'),
    ...(primeraVez
      ? [
          el(
            'p',
            { class: 'ayuda' },
            'Son tres pasos: 1) completá el CUIT y la razón social y tocá Crear; 2) en Configuración, tocá "Cargar plan modelo para monotributista"; 3) ahí mismo, abrí el ejercicio del año.',
          ),
        ]
      : []),
    el(
      'div',
      { class: 'tarjeta' },
      el('div', { class: 'fila' }, el('label', {}, 'CUIT', cuit), el('label', {}, 'Razón social', razon)),
      el(
        'button',
        {
          type: 'button',
          onclick: async () => {
            const r = await intentar(
              () => api('POST', '/empresas', { cuit: cuit.value.trim(), razonSocial: razon.value }),
              'Empresa creada',
            );
            if (r) {
              estado.empresa = r.id;
              await entrar();
              mostrar('configuracion');
            }
          },
        },
        'Crear',
      ),
    ),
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
    el('h2', {}, 'Configuración'),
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
  libros: vistaLibros,
  asiento: vistaAsiento,
  ventas: vistaVentas,
  compras: vistaCompras,
  iva: vistaIva,
  tesoreria: vistaTesoreria,
  configuracion: vistaConfiguracion,
};

function mostrar(nombre) {
  for (const b of document.querySelectorAll('nav button'))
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
    mostrar('libros');
  });
  for (const b of document.querySelectorAll('nav button'))
    b.addEventListener('click', () => mostrar(b.dataset.vista));
  if (estado.clave) void entrar();
});
