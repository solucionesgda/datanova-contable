import type { ReglasCompras } from './compras.js';
import type { ReglasImputacion } from './imputacion.js';
import type { Cuenta } from './plan-cuentas.js';

/**
 * Starter models: a chart of accounts plus default posting rules and cash/bank accounts, so a company without
 * an accountant can start. They are DATA, loaded once into an empty company, and every account and rule can be
 * extended later (accounts are never deleted; rules get a new version).
 *
 * FUENTE: propuesta de Datanova, armada con criterio general de contabilidad de partida doble. NO tiene
 * revisión de un profesional. TODO(confirmar): revisar con un contador (docs/CONSULTAS-CONTADOR.md, punto 1).
 */
export interface ModeloEmpresa {
  id: string;
  nombre: string;
  descripcion: string;
  fuente: string;
  cuentas: readonly Cuenta[];
  reglasVentas: ReglasImputacion;
  reglasCompras: ReglasCompras;
  tesoreria: readonly { nombre: string; tipo: 'CAJA' | 'BANCO'; cuentaCodigo: string }[];
}

const c = (codigo: string, nombre: string, tipo: Cuenta['tipo'], imputable = true): Cuenta => ({
  codigo,
  nombre,
  tipo,
  imputable,
});

/**
 * Personal spending categories, for a one-person business where the owner tracks everything in one place.
 * Also the savings account used by savings goals. Categories hang from "5.9 Gastos personales" so the home screen can show them apart from business expenses.
 * TODO(confirmar): un profesional podría preferir registrarlos como retiros del titular (patrimonio neto) en
 * vez de egresos (CONSULTAS-CONTADOR, punto 8).
 */
/** Savings account where money set aside for a goal is kept (metas de ahorro). */
export const CUENTA_AHORROS = '1.1.04';

export const GASTOS_PERSONALES: readonly Cuenta[] = [
  c(CUENTA_AHORROS, 'Ahorros', 'ACTIVO'),
  c('5.9', 'Gastos personales', 'RESULTADO_NEGATIVO', false),
  c('5.9.01', 'Supermercado', 'RESULTADO_NEGATIVO'),
  c('5.9.02', 'Comida afuera y delivery', 'RESULTADO_NEGATIVO'),
  c('5.9.03', 'Casa y servicios', 'RESULTADO_NEGATIVO'),
  c('5.9.04', 'Transporte y combustible', 'RESULTADO_NEGATIVO'),
  c('5.9.05', 'Salud', 'RESULTADO_NEGATIVO'),
  c('5.9.06', 'Salidas y ocio', 'RESULTADO_NEGATIVO'),
  c('5.9.07', 'Ropa', 'RESULTADO_NEGATIVO'),
  c('5.9.08', 'Educación', 'RESULTADO_NEGATIVO'),
  c('5.9.09', 'Otros gastos personales', 'RESULTADO_NEGATIVO'),
];

/**
 * Monotributista that sells services (software, support). Sales come from fiscal as Factura C / Nota de
 * Crédito C, which carry no IVA, so `ivaPorAlicuota` is empty on purpose: a comprobante with IVA stops the
 * import instead of being booked to a guessed account.
 *
 * Purchases: a monotributista does not compute IVA crédito fiscal, so the IVA of a purchase goes to cost
 * (same account as the purchase). TODO(confirmar): criterio con un profesional (CONSULTAS-CONTADOR, punto 6).
 */
export const MODELO_MONOTRIBUTO_SERVICIOS: ModeloEmpresa = {
  id: 'monotributo-servicios',
  nombre: 'Monotributista que vende servicios',
  descripcion:
    'Plan de cuentas simple para un monotributista que factura servicios con Factura C, con reglas de ventas y compras, una caja y un banco.',
  fuente: 'Propuesta de Datanova, sin revisión profesional. Revisar con un contador cuando sea posible.',
  cuentas: [
    c('1', 'Activo', 'ACTIVO', false),
    c('1.1', 'Caja y bancos', 'ACTIVO', false),
    c('1.1.01', 'Caja', 'ACTIVO'),
    c('1.1.02', 'Banco cuenta corriente', 'ACTIVO'),
    c('1.1.03', 'Billetera virtual', 'ACTIVO'),
    c('1.2', 'Créditos', 'ACTIVO', false),
    c('1.2.01', 'Deudores por ventas', 'ACTIVO'),
    c('1.2.02', 'Percepciones y retenciones sufridas', 'ACTIVO'),
    c('1.3', 'Bienes de uso', 'ACTIVO', false),
    c('1.3.01', 'Equipos de computación', 'ACTIVO'),
    c('1.3.02', 'Muebles y útiles', 'ACTIVO'),
    c('2', 'Pasivo', 'PASIVO', false),
    c('2.1', 'Deudas comerciales', 'PASIVO', false),
    c('2.1.01', 'Proveedores', 'PASIVO'),
    c('2.2', 'Deudas fiscales', 'PASIVO', false),
    c('2.2.01', 'Monotributo a pagar', 'PASIVO'),
    c('2.2.02', 'Ingresos brutos a pagar', 'PASIVO'),
    c('2.2.03', 'Otros tributos a pagar', 'PASIVO'),
    c('2.3', 'Otras deudas', 'PASIVO', false),
    c('2.3.01', 'Tarjetas de crédito a pagar', 'PASIVO'),
    c('3', 'Patrimonio neto', 'PATRIMONIO_NETO', false),
    c('3.1', 'Capital', 'PATRIMONIO_NETO', false),
    c('3.1.01', 'Aportes del titular', 'PATRIMONIO_NETO'),
    c('3.2', 'Resultados', 'PATRIMONIO_NETO', false),
    c('3.2.01', 'Resultados no asignados', 'PATRIMONIO_NETO'),
    c('3.2.02', 'Retiros del titular', 'PATRIMONIO_NETO'),
    c('4', 'Ingresos', 'RESULTADO_POSITIVO', false),
    c('4.1', 'Ventas', 'RESULTADO_POSITIVO', false),
    c('4.1.01', 'Servicios de software y soporte', 'RESULTADO_POSITIVO'),
    c('4.1.02', 'Venta de licencias y sistemas', 'RESULTADO_POSITIVO'),
    c('4.2', 'Otros ingresos', 'RESULTADO_POSITIVO', false),
    c('4.2.01', 'Intereses ganados', 'RESULTADO_POSITIVO'),
    c('5', 'Egresos', 'RESULTADO_NEGATIVO', false),
    c('5.1', 'Costo de los servicios', 'RESULTADO_NEGATIVO', false),
    c('5.1.01', 'Compras y servicios contratados', 'RESULTADO_NEGATIVO'),
    c('5.2', 'Gastos', 'RESULTADO_NEGATIVO', false),
    c('5.2.01', 'Internet, hosting y dominios', 'RESULTADO_NEGATIVO'),
    c('5.2.02', 'Software y suscripciones', 'RESULTADO_NEGATIVO'),
    c('5.2.03', 'Alquileres', 'RESULTADO_NEGATIVO'),
    c('5.2.04', 'Luz, gas, agua y teléfono', 'RESULTADO_NEGATIVO'),
    c('5.2.05', 'Honorarios profesionales', 'RESULTADO_NEGATIVO'),
    c('5.2.06', 'Gastos bancarios', 'RESULTADO_NEGATIVO'),
    c('5.2.07', 'Movilidad y viáticos', 'RESULTADO_NEGATIVO'),
    c('5.2.08', 'Gastos varios', 'RESULTADO_NEGATIVO'),
    c('5.3', 'Impuestos', 'RESULTADO_NEGATIVO', false),
    c('5.3.01', 'Monotributo', 'RESULTADO_NEGATIVO'),
    c('5.3.02', 'Ingresos brutos', 'RESULTADO_NEGATIVO'),
    c('5.3.03', 'Otros impuestos y tasas', 'RESULTADO_NEGATIVO'),
    ...GASTOS_PERSONALES,
  ],
  reglasVentas: {
    contrapartida: '1.2.01',
    ventas: '4.1.01',
    noGravado: '4.1.01',
    exento: '4.1.01',
    ivaPorAlicuota: {},
    tributos: '2.2.03',
  },
  reglasCompras: {
    contrapartida: '2.1.01',
    compras: '5.1.01',
    noGravado: '5.1.01',
    exento: '5.1.01',
    ivaPorAlicuota: { '21': '5.1.01', '10.5': '5.1.01', '27': '5.1.01' },
    percepciones: '1.2.02',
  },
  tesoreria: [
    { nombre: 'Caja', tipo: 'CAJA', cuentaCodigo: '1.1.01' },
    { nombre: 'Banco', tipo: 'BANCO', cuentaCodigo: '1.1.02' },
    { nombre: 'Billetera virtual', tipo: 'BANCO', cuentaCodigo: '1.1.03' },
  ],
};

export const MODELOS: readonly ModeloEmpresa[] = [MODELO_MONOTRIBUTO_SERVICIOS];

export const buscarModelo = (id: string): ModeloEmpresa | undefined => MODELOS.find((m) => m.id === id);
