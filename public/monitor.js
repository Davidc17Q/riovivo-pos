// Monitoreo del POS: se actualiza solo cada 30 segundos mientras la pestaña está a la vista.
const CADA_MS = 30000;
let datos = null;
let recibidoEn = 0;

const RUTAS = {
  'POST /api/ventas': 'Cobrar una venta', 'POST /api/cuentas': 'Abrir una cuenta', 'POST /api/cuentas/:id/items': 'Cargar a una cuenta',
  'PUT /api/cuentas/:id/items/:productoId': 'Cambiar cantidades en una cuenta', 'POST /api/cuentas/:id/cobrar': 'Cobrar una cuenta',
  'PUT /api/cuentas/:id/cliente': 'Anotar un celular', 'POST /api/clientes/buscar': 'Buscar un celular', 'POST /api/cuentas/:id/abonos': 'Registrar un abono',
  'POST /api/cuentas/:id/cancelar': 'Cancelar una cuenta', 'POST /api/caja/abrir': 'Abrir caja', 'POST /api/caja/:id/cerrar': 'Cerrar caja',
  'POST /api/pedidos-mesa/:id/aceptar': 'Aceptar un pedido', 'POST /api/pedidos-mesa/:id/rechazar': 'Rechazar un pedido',
  'POST /api/publico/pedidos': 'Pedido desde la carta', 'POST /api/ventas/:id/anular': 'Anular una venta', 'POST /api/gastos': 'Registrar un gasto',
  'POST /api/inventario/movimientos': 'Mover inventario',
};
const ruta = (r) => RUTAS[r] ?? r ?? '';
const TIPOS = {
  error: ['Falla del servidor', 'rojo'], carta: ['Pedido no recibido', 'rojo'], pantalla: ['Falla en pantalla', 'ambar'], lento: ['Respuesta lenta', 'ambar'],
  corte: ['Corte de internet', 'gris'], reintento: ['Doble cobro evitado', 'gris'], ingreso: ['Ingreso', 'gris'], ingreso_fallido: ['Ingreso fallido', 'gris'],
  arranque: ['Reinicio', 'gris'], copia: ['Copia descargada', 'gris'], inicio: ['Empezó desde cero', 'gris'],
};
const FALLAS = ['error', 'carta', 'pantalla', 'lento'];

const cuantos = (n, uno, varios) => `${n.toLocaleString('es-CO')} ${n === 1 ? uno : varios}`;
function duracion(ms) {
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  if (s < 3600) return `${Math.floor(s / 60)} min`;
  if (s < 48 * 3600) return `${Math.floor(s / 3600)} h ${Math.floor((s % 3600) / 60)} min`;
  return `${Math.floor(s / 86400)} días`;
}
// Contra la hora del servidor: el reloj de este equipo puede estar corrido.
const hace = (iso) => {
  const ms = Math.max(0, new Date(datos.ahora) - new Date(iso));
  return ms < 60000 ? 'hace un momento' : `hace ${duracion(ms)}`;
};
const vacio = (t) => `<li class="vacio">${esc(t)}</li>`;
const fila = (a, b, detalle = '') => `<li><span>${a}${detalle ? `<small>${detalle}</small>` : ''}</span><span>${b}</span></li>`;

function pintarEstado() {
  const graves = datos.alertas.filter((a) => a.nivel === 'grave').length, avisos = datos.alertas.length - graves;
  $('#estado').classList.toggle('grave', graves > 0);
  $('#estado-titulo').textContent = graves ? `${cuantos(graves, 'asunto urgente', 'asuntos urgentes')}`
    : avisos ? `Funciona bien. Hay ${cuantos(avisos, 'cosa por revisar', 'cosas por revisar')}` : 'Todo en orden';
  const ultima = datos.hoy.ultimaVenta ? `La última venta fue ${hace(datos.hoy.ultimaVenta)}.` : 'Hoy todavía no hay ventas.';
  $('#estado-detalle').textContent = `${ultima} El POS lleva ${duracion(new Date(datos.ahora) - new Date(datos.sistema.arrancoEn))} sin reiniciarse.`;
  $('#alertas').innerHTML = datos.alertas.map((a) => `<li>
    <span class="etiqueta ${a.nivel === 'grave' ? 'rojo' : 'ambar'}">${a.nivel === 'grave' ? 'Urgente' : 'Revisar'}</span>
    <div><b>${esc(a.titulo)}</b><p class="tenue chico">${esc(a.detalle)}</p></div>
    ${a.ir ? `<a href="${esc(a.ir.href)}" class="chico">${esc(a.ir.texto)}</a>` : ''}</li>`).join('');
  // Se nota aunque la pestaña esté de fondo.
  document.title = `${graves ? `(${graves}) ` : ''}Monitoreo · Río Vivo POS`;
}

function pintarKpis() {
  const h = datos.hoy;
  const comparar = (ahora, antes, formato) => {
    if (!antes) return 'Ayer a esta hora no había';
    const pct = Math.round(((ahora - antes) / antes) * 100);
    return `${formato(antes)} ayer a esta hora${pct ? ` (${pct > 0 ? '+' : ''}${pct} %)` : ''}`;
  };
  const kpi = (titulo, valor, nota) => `<div class="kpi"><span>${titulo}</span><b>${valor}</b><small class="delta">${esc(nota)}</small></div>`;
  $('#kpis').innerHTML = [
    kpi('Vendido hoy', cop(h.total), comparar(h.total, h.ayer.total, cop)),
    kpi('Ventas hoy', h.ventas, comparar(h.ventas, h.ayer.ventas, String)),
    kpi('Pedidos por atender', h.pedidosPendientes, h.pedidosPendientes ? 'Deben atenderse en 10 minutos' : 'Ninguno esperando'),
    kpi('Cuentas abiertas', h.cuentas, h.abonos.n ? `${cop(h.abonos.total)} en abonos hoy` : 'Sin abonos hoy'),
    kpi('Descuentos hoy', cop(h.descuentos.total), h.descuentos.n ? cuantos(h.descuentos.n, 'venta', 'ventas') : 'Ninguna venta con descuento'),
  ].join('');
}

function pintarHoras() {
  const por = new Map(datos.hoy.porHora.map((x) => [x.h, x]));
  if (!por.size) { $('#horas').innerHTML = '<p class="tenue">Las barras aparecen con la primera venta del día.</p>'; return; }
  const desde = Math.min(8, ...por.keys()), hasta = Math.max(20, ...por.keys());
  const tope = Math.max(...datos.hoy.porHora.map((x) => x.total), 1);
  let html = '';
  for (let h = desde; h <= hasta; h++) {
    const x = por.get(h) ?? { n: 0, total: 0 };
    const nombre = `${h % 12 || 12} ${h < 12 ? 'a. m.' : 'p. m.'}`;
    const nota = `${nombre}: ${cop(x.total)} en ${cuantos(x.n, 'venta', 'ventas')}`;
    html += `<div tabindex="0" role="img" aria-label="${nota}" data-nota="${nota}"><span class="barra-hora"><i style="height:${x.total ? Math.max(3, Math.round((x.total / tope) * 100)) : 0}%"></i></span><small>${(h - desde) % 3 ? '' : `${h % 12 || 12}${h < 12 ? 'a' : 'p'}`}</small></div>`;
  }
  $('#horas').innerHTML = `<div class="horas">${html}</div>`;
}

function pintarListas() {
  const ahora = new Date(datos.ahora).getTime();
  $('#personas').innerHTML = datos.personas.map((p) => {
    const conectado = ahora - p.en < 2 * 60000;
    return fila(`<b>${esc(p.nombre)}</b>`, conectado ? '<span class="etiqueta">Conectado</span>' : `<span class="tenue">${hace(new Date(p.en))}</span>`,
      `${esc(p.equipo)} · ${p.accionEn ? `última acción ${hace(new Date(p.accionEn))}` : 'solo mirando'}`);
  }).join('') || vacio('Nadie ha entrado desde el último reinicio.');

  $('#cajas').innerHTML = datos.cajas.map((c) => fila(`<b>${esc(c.usuario)}</b>`, `<b>${cop(c.total)}</b>`,
    `Caja N.º ${c.id} · desde ${esc(fechaHora(c.abiertaEn))} · ${cuantos(c.ventas, 'venta', 'ventas')} · debe haber ${cop(c.efectivoEsperado)} en efectivo`)).join('')
    || vacio('No hay cajas abiertas: en este momento no se puede cobrar.');
  $('#cierres').innerHTML = datos.cajasCerradas.slice(0, 6).map((c) => fila(`${esc(c.usuario.nombre)}`,
    `<span class="${c.diferencia < 0 ? 'falta' : ''}">${textoDiferencia(c.diferencia ?? 0)}</span>`,
    `Caja N.º ${c.id} · ${esc(fechaHora(c.cerradaEn))}${c.nota ? ` · ${esc(c.nota)}` : ''}`)).join('') || vacio('Todavía no se ha cerrado ninguna caja.');

  $('#dias').innerHTML = datos.dias.map((d) => `<tr><td>${esc(diaLargo(d.dia))}</td><td class="num">${d.ventas}</td><td class="num"><b>${cop(d.total)}</b></td>
    <td class="num">${d.pedidos}${d.rechazados ? ` <span class="tenue chico">(${cuantos(d.rechazados, 'rechazado', 'rechazados')})</span>` : ''}</td>
    <td class="num">${d.atencionSeg === null ? '<span class="tenue">Sin pedidos</span>' : duracion(d.atencionSeg * 1000)}</td>
    <td class="num ${d.fallas ? 'falta' : ''}">${d.fallas}</td></tr>`).join('');

  $('#ventas').innerHTML = datos.ultimasVentas.map((v) => `<tr class="${v.estado === 'ANULADA' ? 'anulada' : ''}">
    <td>N.º ${v.id}<br><span class="tenue chico">${esc(fechaHora(v.creadaEn))}</span></td>
    <td>${esc(v.usuario.nombre)}${v.referencia ? `<br><span class="tenue chico">${esc(v.referencia)}</span>` : ''}</td>
    <td class="num"><b class="tachado">${cop(v.total)}</b><br><span class="tenue chico">${v.estado === 'ANULADA' ? 'Anulada' : METODOS[v.metodoPago]}</span></td></tr>`).join('')
    || '<tr><td colspan="3" class="vacio">Aún no hay ventas.</td></tr>';

  $('#rechazos').innerHTML = datos.rechazos.map((r) => fila(esc(r.mensaje ?? 'Acción no permitida'), cuantos(r.n, 'vez', 'veces'), `${esc(ruta(r.ruta))} · ${hace(r.ultima)}`)).join('')
    || vacio('Ninguno en 7 días.');
  $('#anuladas').innerHTML = datos.hoy.anuladas.map((v) => fila(`Venta N.º ${v.id}`, cop(v.total), `${esc(v.anuladaPor?.nombre)} · ${esc(v.motivoAnulacion)}`)).join('') || vacio('Ninguna.');
  pintarEventos();
}

function pintarEventos() {
  const solo = $('#solo-fallas').checked;
  const lista = datos.eventos.filter((e) => !solo || FALLAS.includes(e.tipo));
  $('#eventos').innerHTML = lista.map((e) => {
    const [nombre, color] = TIPOS[e.tipo] ?? [e.tipo, 'gris'];
    const extra = [e.usuario, ruta(e.ruta), e.tipo === 'corte' && e.ms ? `duró ${duracion(e.ms)}` : '', e.tipo === 'lento' ? `tardó ${duracion(e.ms)}` : ''].filter(Boolean).map(esc).join(' · ');
    return `<li><span><span class="etiqueta ${color}">${nombre}</span> ${esc(e.mensaje ?? '')}${extra ? `<small>${extra}</small>` : ''}</span><span class="tenue">${esc(fechaHora(e.creadoEn))}</span></li>`;
  }).join('') || vacio(solo ? 'Sin fallas en los registros recientes.' : 'Aún no hay registros.');
}
$('#solo-fallas').onchange = () => datos && pintarEventos();

function pintarSistema() {
  const s = datos.sistema;
  const dato = (a, b) => `<dt>${a}</dt><dd>${esc(b)}</dd>`;
  $('#sistema').innerHTML = [
    dato('Velocidad de respuesta', s.p95Ms === null ? 'Aún sin medir' : s.p95Ms < 1000 ? `Buena (${s.p95Ms} ms)` : `Lenta (${duracion(s.p95Ms)})`),
    dato('Respuestas lentas, 24 h', s.lentas),
    dato('Cortes de internet, 24 h', s.cortes),
    dato('Dobles cobros evitados, 24 h', s.reintentos),
    dato('Última copia', s.copiaEn ? hace(s.copiaEn) : 'Ninguna'),
    dato('Tamaño de la base', `${(s.tamano / 1048576).toLocaleString('es-CO', { maximumFractionDigits: 1 })} MB`),
    dato('Último reinicio', fechaHora(s.arrancoEn)),
    ...(s.version ? [dato('Versión', s.version)] : []),
  ].join('');
}

function pintarReloj(error) {
  const el = $('#actualizado');
  el.classList.toggle('vieja', Boolean(error));
  if (error) el.textContent = recibidoEn ? `Sin respuesta. Datos de hace ${duracion(Date.now() - recibidoEn)}` : 'El POS no responde';
  else if (recibidoEn) el.textContent = `Actualizado a las ${hora(new Date(recibidoEn).toISOString())}`;
}

let cargando = false;
async function cargar() {
  if (cargando) return;
  cargando = true;
  try {
    const r = await fetch('/api/monitor', { signal: AbortSignal.timeout(15000) });
    if (r.status === 401 || r.status === 404) { location.href = '/login?vencida=1&ir=monitor'; return; }
    if (!r.ok) throw new Error();
    datos = await r.json();
    recibidoEn = Date.now();
    pintarEstado();
    pintarKpis();
    pintarHoras();
    pintarSistema();
    pintarListas();
    pintarReloj(false);
  } catch {
    // Lo último que se supo queda a la vista, pero ya no puede decir "todo en orden".
    pintarReloj(true);
    $('#estado').classList.add('grave');
    $('#estado-titulo').textContent = 'El POS no responde';
    $('#estado-detalle').textContent = 'Puede ser tu internet o el servidor. Se vuelve a intentar cada 30 segundos.';
    document.title = '(!) Monitoreo · Río Vivo POS';
  } finally {
    cargando = false;
  }
}
$('#actualizar').onclick = cargar;
setInterval(() => { if (!document.hidden) cargar(); }, CADA_MS);
document.addEventListener('visibilitychange', () => { if (!document.hidden) cargar(); });
cargar();
