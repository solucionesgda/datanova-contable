/** Calendar dates as ISO text (YYYY-MM-DD). ISO text compares correctly as strings. */
const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;

export function esFecha(texto: string): boolean {
  const m = FECHA.exec(texto);
  if (m === null) return false;
  const [anio, mes, dia] = [Number(m[1]), Number(m[2]), Number(m[3])];
  const d = new Date(Date.UTC(anio, mes - 1, dia));
  return d.getUTCFullYear() === anio && d.getUTCMonth() === mes - 1 && d.getUTCDate() === dia;
}
