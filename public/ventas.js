// Área de ventas: armar la venta, registrarla, ver el ticket y las ventas del día.
let productos = [];
const carrito = new Map(); // productoId → cantidad
const precios = new Map(); // productoId → precio cambiado a mano en esta venta
let categoria = 'Todas';
let metodo = 'EFECTIVO';
let dividir = false; // pago repartido entre varios métodos
let cuentaActiva = null; // cuenta abierta que se está atendiendo (null = venta rápida)
let cuentas = [];
let ajustes = null; // enlace de reseñas para el QR del ticket
let yo = null;
let caja = null; // caja abierta de este usuario (null = no puede vender)
let ventaEnTicket = null;

const porId = (id) => productos.find((p) => p.id === id);
/** Reserva que todavía espera a la persona (aún no llega). */
const enEspera = (c) => Boolean(c?.reservaDia && !c.llegadaEn);
const diaReserva = (c) => c.reservaDia.slice(0, 10);
function cuandoViene(c) {
  const dia = diaReserva(c), h = hoyIso();
  const manana = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date(Date.now() + 86400000));
  return dia === h ? 'Viene hoy' : dia === manana ? 'Viene mañana' : dia < h ? `Era para el ${diaLargo(dia)}` : `Viene el ${diaLargo(dia)}`;
}
const precioDe = (id) => precios.get(id) ?? porId(id).precio;

// Campos de dinero con separador de miles: se registran antes que sus demás manejadores.
for (const el of document.querySelectorAll('#recibido, [data-parte], #descuento, #base-inicial, #contado, #monto-abono, #precio-nuevo')) campoPesos(el);

// Orden de las categorías en caja: primero el spa, luego la comida. Las demás, al final.
const PRIORIDAD = ['Experiencias', 'Para dos', 'Catering', 'Restaurante', 'Asados y picadas', 'Heladería', 'Bebidas'];
// Al final de todo, después de cualquier categoría nueva.
const ULTIMAS = ['Domicilios'];
const rango = (c) => (ULTIMAS.includes(c) ? 999 : PRIORIDAD.indexOf(c) + 1 || PRIORIDAD.length + 1);
const categorias = () => [...new Set(productos.map((p) => p.categoria))].sort((a, b) => rango(a) - rango(b) || a.localeCompare(b));

// Color e ícono por categoría: ayudan a encontrar el producto con la vista.
const TONOS = ['--c1', '--c4', '--c6', '--c5', '--c7', '--c3', '--c2'];
const ICONOS = {
  loto: '<path d="M12 20c-4-3-6-8-5-14 3 2 5 6 5 14Z"/><path d="M12 20c4-3 6-8 5-14-3 2-5 6-5 14Z"/><path d="M12 20c-4 0-8-2-10-6 4-1 7 1 10 6Z"/><path d="M12 20c4 0 8-2 10-6-4-1-7 1-10 6Z"/>',
  corazon: '<path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10Z"/>',
  plato: '<path d="M4 3v8a3 3 0 0 0 6 0V3M7 3v18M17 3c-2 2-3 4-3 8h3v10"/>',
  fuego: '<path d="M12 21a6 6 0 0 0 6-6c0-4-3-6-4-10-2 2-2 4-2 5-1-1-2-2-2-4-3 3-4 6-4 9a6 6 0 0 0 6 6Z"/>',
  helado: '<path d="M7 11a5 5 0 0 1 10 0Z"/><path d="m7 11 5 10 5-10"/>',
  vaso: '<path d="M6 3h12l-1.5 17a1 1 0 0 1-1 1h-7a1 1 0 0 1-1-1Z"/><path d="M6.5 9h11"/>',
  chispa: '<path d="M12 3v4M12 17v4M3 12h4M17 12h4M6 6l2.5 2.5M15.5 15.5 18 18M6 18l2.5-2.5M15.5 8.5 18 6"/>',
  bolsa: '<path d="M6 7h12l-1 13H7Z"/><path d="M9 7a3 3 0 0 1 6 0"/>',
};
function estiloCategoria(cat) {
  const c = cat.toLowerCase();
  const icono = /domicil/.test(c) ? 'bolsa' : /experien|spa|masaj|terap/.test(c) ? 'loto' : /dos|hosped|pareja|habita/.test(c) ? 'corazon'
    : /asad|picad|parrill/.test(c) ? 'fuego' : /helad|postre/.test(c) ? 'helado'
    : /bebid|jugo|bar\b/.test(c) ? 'vaso' : /comid|plato|restaur|catering|almuer/.test(c) ? 'plato' : 'chispa';
  const orden = categorias().indexOf(cat);
  return { tono: `var(${TONOS[Math.max(orden, 0) % TONOS.length]})`, icono: ICONOS[icono] };
}

// Figura central de la confirmación según el método de pago: chulito (efectivo),
// tarjeta que se acerca al datáfono o celular que envía la transferencia, ambas con su sello verde.
const SELLO = '<g class="sello"><circle cx="39" cy="38" r="8.5"/><path d="m35.2 38.2 2.6 2.6 5-5.2"/></g>';
const FIGURAS_PAGO = {
  EFECTIVO: '<path class="check" d="m15 27 7 7 15-16"/>',
  TARJETA: '<g class="figura tarjeta"><rect x="11" y="16" width="28" height="19" rx="3.5"/><path d="M11 22.5h28"/><path class="fino" d="M15.5 30h7"/></g>' + SELLO,
  MIXTO: '<path class="check" d="m15 27 7 7 15-16"/>',
  TRANSFERENCIA: '<g class="figura celular"><rect x="16" y="11" width="17" height="29" rx="3.5"/><path class="fino" d="M22.5 35.5h4"/><path class="senal" d="M37 14.5a6 6 0 0 1 0 8M40.5 11.5a10.5 10.5 0 0 1 0 14"/></g>' + SELLO,
};

// Sonido al confirmar: cada caja decide (se recuerda en este navegador).
let sonidoVenta = true;
try { sonidoVenta = localStorage.getItem('ventas.sonido') !== 'no'; } catch { /* sin almacenamiento */ }
// El aviso de pedidos de mesa es aparte: silenciar la campanita no debe esconder un pedido.
let sonidoPedidos = true;
try { sonidoPedidos = localStorage.getItem('ventas.avisoPedidos') !== 'no'; } catch { /* sin almacenamiento */ }
function pintarSonidoPedidos() {
  $('#sonido-pedidos').setAttribute('aria-pressed', sonidoPedidos);
  $('#texto-sonido-pedidos').textContent = sonidoPedidos ? 'Aviso con sonido' : 'Aviso sin sonido';
}
// Tres notas ascendentes (do-mi-sol), cortas y suaves, como una campanita de caja.
const CAMPANITA = [[1047, 0, 0.2], [1319, 0.09, 0.2], [1568, 0.18, 0.34]];
function pintarSonidoVenta() {
  $('#sonido-venta').setAttribute('aria-pressed', sonidoVenta);
  $('#sonido-venta').title = sonidoVenta ? 'Sonido al confirmar: activado (toca para silenciar)' : 'Sonido al confirmar: silenciado (toca para activar)';
  $('#texto-sonido-venta').textContent = sonidoVenta ? 'Sonido activado' : 'Sonido silenciado';
}

/** Confirma la venta con un chulito verde que se dibuja; se va solo o con un toque. */
function celebrar(v) {
  return new Promise((listo) => {
    const capa = document.createElement('div');
    capa.className = 'celebra';
    capa.setAttribute('role', 'status');
    capa.innerHTML = `<div class="celebra-caja">
      <svg class="chulito" viewBox="0 0 52 52" aria-hidden="true">
        <circle class="onda" cx="26" cy="26" r="24"/><circle class="aro" cx="26" cy="26" r="24"/>${FIGURAS_PAGO[v.metodoPago] ?? FIGURAS_PAGO.EFECTIVO}
      </svg>
      <b>Venta registrada</b><span>${cop(v.total)} · ${esc(textoPago(v))}</span>
      ${v.cambio ? `<p class="cambio-celebra">Entregar de cambio <b>${cop(v.cambio)}</b></p>` : ''}
    </div>`;
    document.body.append(capa);
    let hecho = false;
    const cerrar = () => {
      if (hecho) return;
      hecho = true;
      capa.classList.add('sale');
      setTimeout(() => { capa.remove(); listo(); }, 200);
    };
    // Con cambio se deja más tiempo para leerlo.
    const reloj = setTimeout(cerrar, v.cambio ? 3200 : 1400);
    capa.onclick = () => { clearTimeout(reloj); cerrar(); };
  });
}

// La venta rápida en curso se guarda en este equipo: no se pierde si se recarga la página,
// se cierra el navegador o se vence la sesión. (Las cuentas ya viven en el servidor.)
let recuperada = false;
const claveVenta = () => `ventas.enCurso.${yo.id}`;
function guardarVenta() {
  if (!recuperada) return;
  try {
    if (cuentaActiva || !carrito.size) localStorage.removeItem(claveVenta());
    else localStorage.setItem(claveVenta(), JSON.stringify({ items: [...carrito], precios: [...precios], referencia: $('#referencia').value, celular: $('#celular').value, en: Date.now() }));
  } catch { /* sin almacenamiento */ }
}
function recuperarVenta() {
  recuperada = true;
  try {
    const g = JSON.parse(localStorage.getItem(claveVenta()) || 'null');
    if (!g || cuentaActiva || carrito.size || Date.now() - g.en > 12 * 3600 * 1000) return;
    for (const [id, cant] of g.items) if (porId(id)) carrito.set(id, cant);
    for (const [id, precio] of g.precios ?? []) if (carrito.has(id)) precios.set(id, precio);
    $('#referencia').value = g.referencia ?? '';
    $('#celular').value = g.celular ?? '';
    buscarCliente();
    if (carrito.size) aviso('Recuperamos la venta que estaba en curso');
  } catch { /* guardado dañado: se empieza en blanco */ }
}

async function cargarProductos() {
  const orden = new Map();
  productos = await api('GET', '/api/productos');
  // Los domicilios se suman solos en los pedidos de mesa: en la caja van en su propia categoría, al final.
  for (const p of productos) if (/^domicilio/i.test(p.nombre)) p.categoria = 'Domicilios';
  categorias().forEach((c, i) => orden.set(c, i));
  productos.sort((a, b) => orden.get(a.categoria) - orden.get(b.categoria)); // estable: conserva el orden por nombre
  // Si un producto se desactivó mientras estaba en la venta, se retira.
  if (!recuperada) recuperarVenta();
  for (const id of carrito.keys()) if (!porId(id)) { carrito.delete(id); precios.delete(id); }
  pintarCategorias();
  pintarProductos();
  pintarCarrito();
}

function pintarCategorias() {
  const cats = ['Todas', ...categorias()];
  if (!cats.includes(categoria)) categoria = 'Todas';
  $('#categorias').innerHTML = cats
    .map((c) => `<button type="button" data-cat="${esc(c)}" aria-pressed="${c === categoria}" style="--cat:${estiloCategoria(c).tono}">${esc(c)}</button>`)
    .join('');
}

function pintarProductos() {
  const q = $('#buscar').value.trim().toLowerCase();
  const lista = productos.filter(
    (p) => (categoria === 'Todas' || p.categoria === categoria) && (!q || p.nombre.toLowerCase().includes(q)),
  );
  $('#productos').innerHTML = lista.length
    ? lista.map((p) => {
        const agotado = p.controlaStock && p.stock <= 0;
        // La categoría ya la dicen el color y el chip: abajo solo va el stock cuando aplica.
        const nota = agotado ? 'Agotado' : p.controlaStock ? `Quedan ${p.stock}` : '';
        const poco = p.controlaStock && p.stock <= 5 ? 'poco' : 'tenue';
        const cant = carrito.get(p.id);
        const est = estiloCategoria(p.categoria);
        return `<button type="button" class="producto ${cant ? 'elegido' : ''}" data-id="${p.id}" ${agotado ? 'disabled' : ''} style="--cat:${est.tono}">
          ${cant ? `<span class="insignia" aria-label="${cant} en la venta">${cant}</span>` : ''}
          <span class="icono" aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${est.icono}</svg></span>
          <b>${esc(p.nombre)}</b>
          <span class="pie"><span class="${poco} chico">${nota}</span><span class="precio">${cop(p.precio)}</span></span>
        </button>`;
      }).join('')
    : '<p class="vacio">No hay productos que coincidan.</p>';
  pintarFrecuentes();
}

function cambiar(id, delta) {
  const p = porId(id);
  if (!p) return;
  limpiarAvisosPanel();
  const nueva = (carrito.get(id) ?? 0) + delta;
  if (p.controlaStock && nueva > p.stock) return aviso(`Solo quedan ${p.stock} de ${p.nombre}`, true);
  if (cuentaActiva) return cambiarEnCuenta(id, delta);
  if (nueva <= 0) { carrito.delete(id); precios.delete(id); }
  else carrito.set(id, Math.min(nueva, 9999));
  pintarProductos();
  pintarCarrito();
}

function calcular() {
  let subtotal = 0;
  for (const [id, cant] of carrito) subtotal += precioDe(id) * cant;
  const valor = $('#bloque-descuento').hidden ? 0 : (leerPesos($('#descuento')) ?? 0);
  const descuento = $('#tipo-descuento').value === 'porcentaje'
    ? Math.round((subtotal * Math.min(valor, 100)) / 100)
    : Math.min(Math.round(valor), subtotal);
  const total = subtotal - descuento;
  // En una cuenta con abonos solo se cobra el saldo.
  const abonado = cuentaActiva?.abonado ?? 0;
  return { subtotal, descuento, total, abonado, porCobrar: Math.max(0, total - abonado) };
}

/** "Efectivo" o, si es mixto, "Efectivo $20.000 + Tarjeta $35.000". */
function textoPago(v) {
  if (v.metodoPago !== 'MIXTO' || !v.pagos?.length) return METODOS[v.metodoPago];
  return v.pagos.map((p) => `${METODOS[p.metodo]} ${cop(p.monto)}`).join(' + ');
}

const numero = leerPesos;

/** Cómo se paga el total: un método, o el reparto escrito. Incluye la parte en efectivo y el vuelto. */
function estadoPago(total) {
  const pagos = dividir
    ? [...document.querySelectorAll('[data-parte]')].map((el) => ({ metodo: el.dataset.parte, monto: numero(el) ?? 0 })).filter((p) => p.monto > 0)
    : total > 0 ? [{ metodo, monto: total }] : [];
  const pagado = pagos.reduce((s, p) => s + p.monto, 0);
  const enEfectivo = pagos.find((p) => p.metodo === 'EFECTIVO')?.monto ?? 0;
  const recibido = enEfectivo > 0 ? numero($('#recibido')) : null;
  return { pagos, falta: total - pagado, enEfectivo, recibido, cambio: recibido === null ? null : recibido - enEfectivo };
}

function pintarPago(t) {
  const e = estadoPago(t.porCobrar);
  // Cuenta ya pagada del todo con abonos: no hay método que elegir.
  const nadaQueCobrar = t.abonado > 0 && t.porCobrar === 0;
  $('.cabecera-pago').hidden = nadaQueCobrar;
  if (nadaQueCobrar) { $('#metodos').hidden = $('#reparto').hidden = $('#efectivo').hidden = true; return e; }
  $('#metodos').hidden = dividir;
  $('#reparto').hidden = !dividir;
  $('#dividir').setAttribute('aria-pressed', dividir);
  $('#dividir').textContent = dividir ? 'Pagar con un solo método' : 'Dividir pago';
  const est = $('#estado-pago');
  est.className = `estado-pago ${e.falta === 0 ? 'ok' : e.falta < 0 ? 'mal' : ''}`;
  est.textContent = !t.porCobrar ? '' : e.falta > 0 ? `Falta asignar ${cop(e.falta)}` : e.falta < 0 ? `Sobran ${cop(-e.falta)}: ajusta los valores` : 'Pago completo';
  for (const b of document.querySelectorAll('[data-resto]')) b.hidden = e.falta <= 0;

  $('#efectivo').hidden = !carrito.size || e.enEfectivo === 0;
  $('#efectivo-a-cobrar').textContent = dividir ? `· efectivo ${cop(e.enEfectivo)}` : '';
  // Valores rápidos: exacto y los billetes o redondeos más probables por encima del valor.
  const sugeridos = [...new Set([10000, 50000, 100000].map((m) => Math.ceil((e.enEfectivo + 1) / m) * m))]
    .filter((v) => v > e.enEfectivo).sort((a, b) => a - b).slice(0, 3);
  $('#billetes').innerHTML = [['exacto', e.enEfectivo, 'Exacto'], ...sugeridos.map((v) => [v, v, cop(v)])]
    .map(([k, v, t]) => `<button type="button" data-billete="${k}" aria-pressed="${e.recibido !== null && e.recibido === v}">${t}</button>`).join('');
  const vuelto = $('#vuelto');
  vuelto.className = 'vuelto';
  if (e.recibido === null) vuelto.innerHTML = '<span class="tenue">Escribe con cuánto paga para calcular el cambio.</span>';
  else if (e.cambio < 0) { vuelto.classList.add('falta'); vuelto.innerHTML = `<span>Faltan</span><b>${cop(-e.cambio)}</b>`; }
  else vuelto.innerHTML = `<span>Cambio a entregar</span><b>${cop(e.cambio)}</b>`;
  return e;
}

function pintarCarrito() {
  guardarVenta();
  $('#lineas').innerHTML = carrito.size
    ? [...carrito].map(([id, cant]) => {
        const p = porId(id);
        return `<div class="linea">
          <b>${esc(p.nombre)}</b><span class="num">${cop(precioDe(id) * cant)}</span>
          <span class="cant">
            <button type="button" data-id="${id}" data-delta="-1" aria-label="Quitar uno de ${esc(p.nombre)}">−</button>
            <span>${cant}</span>
            <button type="button" data-id="${id}" data-delta="1" aria-label="Agregar uno de ${esc(p.nombre)}">+</button>
            <button type="button" class="precio-linea" data-precio="${id}" aria-label="Cambiar el precio de ${esc(p.nombre)}, ahora ${cop(precioDe(id))}">× ${cop(precioDe(id))}
              <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M4 20h4L19 9l-4-4L4 16Z"/></svg></button>
          </span>
          <button type="button" class="texto-btn" data-id="${id}" data-delta="-9999" aria-label="Quitar ${esc(p.nombre)} de la venta">Quitar</button>
          ${precioDe(id) === p.precio ? '' : `<span class="precio-normal tenue chico">Precio normal: ${cop(p.precio)}</span>`}
          ${abonadoA(id) ? `<span class="abonado-linea">Abonado ${cop(abonadoA(id))} · ${saldoLinea(id) > 0 ? `falta ${cop(saldoLinea(id))}` : saldoLinea(id) === 0 ? 'pagado' : `a favor ${cop(-saldoLinea(id))}`}</span>` : ''}
        </div>`;
      }).join('')
    : '<p class="vacio">Toca un producto para agregarlo.</p>';
  const t = calcular();
  const unidades = [...carrito.values()].reduce((s, c) => s + c, 0);
  $('#subtotal').textContent = cop(t.subtotal);
  $('#valor-descuento').textContent = t.descuento ? `− ${cop(t.descuento)}` : cop(0);
  $('#total').textContent = cop(t.total);
  $('#fila-abonado').hidden = $('#fila-por-cobrar').hidden = !t.abonado;
  $('#valor-abonado').textContent = `− ${cop(t.abonado)}`;
  $('#valor-por-cobrar').textContent = cop(t.porCobrar);
  pintarAbonos();
  $('#sin-caja').hidden = Boolean(caja);
  // Caja que se quedó abierta de otro día: mezclaría dos turnos en un solo cierre.
  $('#caja-vieja').hidden = !caja || new Date(caja.abiertaEn).toLocaleDateString('en-CA', { timeZone: ZONA }) === hoyIso();
  const e = pintarPago(t);
  const pagoListo = (!dividir || e.falta === 0) && !(e.cambio !== null && e.cambio < 0);
  // Sin caja el botón no se apaga: lleva a abrirla.
  $('#cobrar').disabled = Boolean(caja) && (carrito.size === 0 || !pagoListo);
  $('#cobrar').classList.toggle('abrir-caja', !caja);
  $('#cobrar').textContent = !caja ? 'Abrir caja para cobrar'
    : !carrito.size ? 'Agrega productos para cobrar'
    : dividir && e.falta > 0 ? `Falta asignar ${cop(e.falta)}`
    : cuentaActiva && t.abonado && !t.porCobrar ? 'Cerrar cuenta (pagada con abonos)'
    : cuentaActiva ? `Cobrar cuenta ${cop(t.porCobrar)}`
    : `Cobrar ${cop(t.total)}`;
  $('#vaciar').hidden = carrito.size === 0 || Boolean(cuentaActiva);
  $('#precuenta').hidden = !cuentaActiva || carrito.size === 0;
  const max = ajustes?.descuentoMaxVendedor ?? 10;
  $('#tope-descuento').textContent = yo?.rol === 'ADMIN' ? '' : `Puedes dar hasta ${max} % sin administrador.`;
  $('#tope-descuento').hidden = yo?.rol === 'ADMIN';
  $('#modo-cuenta').hidden = !cuentaActiva;
  const reserva = enEspera(cuentaActiva);
  $('#tipo-cuenta').textContent = reserva ? 'Reserva' : 'Cuenta abierta';
  $('#detalle-reserva').hidden = !reserva;
  if (reserva) $('#detalle-reserva').textContent = [cuandoViene(cuentaActiva), cuentaActiva.reservaNota].filter(Boolean).join(' · ');
  $('#llego').hidden = $('#cambiar-reserva').hidden = !reserva;
  $('#nombre-cuenta').textContent = cuentaActiva?.nombre ?? '';
  $('#titulo-venta').textContent = cuentaActiva ? 'Consumos' : 'Venta en curso';
  $('#referencia').parentElement.hidden = Boolean(cuentaActiva);
  // Cargar a cuenta no necesita caja abierta: solo se cobra con caja.
  $('#a-cuenta').hidden = Boolean(cuentaActiva) || carrito.size === 0;
  $('#cancelar-cuenta').hidden = !cuentaActiva || carrito.size > 0;
  $('#barra-movil').hidden = carrito.size === 0 || document.body.dataset.vista !== 'nueva';
  $('#movil-resumen').textContent = `${unidades} ${unidades === 1 ? 'ítem' : 'ítems'} · ${cop(t.porCobrar)}`;
  for (const b of document.querySelectorAll('#metodos button')) b.setAttribute('aria-pressed', b.dataset.metodo === metodo);
}

let cobrando = false;
async function cobrar() {
  if (!caja) return $('[data-vista=caja]').click();
  if (cobrando) return;
  cobrando = true;
  try {
    const visto = calcular().porCobrar;
    await enCurso; // lo que se acaba de tocar en la cuenta termina de guardarse antes de cobrar
    if (calcular().porCobrar !== visto) return mostrarErrorCobro('El total acaba de cambiar. Revísalo y cobra de nuevo.');
    await registrarCobro();
  } finally {
    cobrando = false;
  }
}

async function registrarCobro() {
  const t = calcular();
  const e = estadoPago(t.porCobrar);
  if (t.descuento > 0 && !$('#motivo-descuento').value.trim()) {
    mostrarErrorCobro('Escribe el motivo del descuento.');
    return $('#motivo-descuento').focus();
  }
  limpiarAvisosPanel();
  $('#cobrar').disabled = true; // evita doble registro por doble toque
  const deCuenta = cuentaActiva?.id;
  const pago = {
    totalEsperado: t.porCobrar,
    ...($('#celular').value.trim() ? { celular: $('#celular').value.trim() } : {}),
    descuento: t.descuento,
    ...(t.descuento > 0 ? { motivoDescuento: $('#motivo-descuento').value.trim() } : {}),
    ...(dividir ? { pagos: e.pagos } : { metodoPago: metodo }),
    ...(e.recibido !== null ? { recibido: e.recibido } : {}),
  };
  try {
    // Una cuenta se cobra con lo que tiene guardado en el servidor; la venta rápida, con el carrito.
    const venta = cuentaActiva
      ? await api('POST', `/api/cuentas/${cuentaActiva.id}/cobrar`, pago)
      : await api('POST', '/api/ventas', {
          ...pago,
          items: itemsCarrito(),
          referencia: $('#referencia').value.trim(),
        });
    contarFrecuentes(venta);
    limpiarVenta();
    if (venta.repetida) aviso(`La venta N.º ${venta.id} ya había quedado registrada. No se cobró dos veces.`);
    if (sonidoVenta) tocar(CAMPANITA, 0.22);
    // Confirmación animada y luego el ticket, como en cada venta. La franja del panel queda
    // de respaldo para volver a ver o imprimir el ticket después de cerrarlo.
    await celebrar(venta);
    mostrarVentaLista(venta);
    mostrarTicket(venta);
  } catch (err) {
    // Si la cuenta cambió desde otro equipo, se muestra como está ahora.
    if (deCuenta) {
      await api('GET', `/api/cuentas/${deCuenta}`).then((c) => {
        if (cuentaActiva?.id !== deCuenta) return;
        if (c.estado === 'ABIERTA') usarCuenta(c);
        else limpiarVenta();
      }).catch(() => {});
    }
    mostrarErrorCobro(err.message);
    pintarCarrito();
  }
  // Se refresca también la caja: pudo cerrarla un administrador mientras tanto.
  await Promise.all([cargarProductos(), cargarCaja(), cargarCuentas()]).catch(() => {});
}

function mostrarErrorCobro(texto) {
  $('#error-cobro').textContent = texto;
  $('#error-cobro').hidden = false;
}
let relojVentaLista;
/** Confirmación que se queda unos segundos en el panel, con el ticket como opción. */
function mostrarVentaLista(v) {
  const el = $('#venta-lista');
  el.innerHTML = `<span><b>Venta N.º ${v.id} registrada</b> · ${cop(v.total)} · ${esc(textoPago(v))}</span>
    <span class="acciones"><button type="button" class="texto-btn" data-ticket="ver">Ver ticket</button><a class="texto-btn" href="${esc(enlaceWhatsapp(v))}" target="_blank" rel="noopener">WhatsApp</a><button type="button" class="texto-btn" data-ticket="imprimir">Imprimir</button></span>`;
  el.hidden = false;
  el.onclick = (e) => {
    const b = e.target.closest('[data-ticket]');
    if (!b) return;
    mostrarTicket(v);
    if (b.dataset.ticket === 'imprimir') requestAnimationFrame(() => window.print());
  };
  clearTimeout(relojVentaLista);
  relojVentaLista = setTimeout(() => { el.hidden = true; }, 12000);
}
function limpiarAvisosPanel() {
  $('#error-cobro').hidden = true;
  $('#venta-lista').hidden = true;
}

// ---------- Productos frecuentes (se recuerdan en este equipo) ----------
let frecuentes = {};
try { frecuentes = JSON.parse(localStorage.getItem('ventas.frecuentes') || '{}'); } catch { frecuentes = {}; }
function contarFrecuentes(v) {
  for (const i of v.items ?? []) frecuentes[i.productoId] = (frecuentes[i.productoId] ?? 0) + i.cantidad;
  try { localStorage.setItem('ventas.frecuentes', JSON.stringify(frecuentes)); } catch { /* sin almacenamiento */ }
}
function pintarFrecuentes() {
  const top = Object.entries(frecuentes)
    .map(([id, n]) => [porId(Number(id)), n])
    .filter(([p]) => p && !(p.controlaStock && p.stock <= 0))
    .sort((a, b) => b[1] - a[1]).slice(0, 6);
  const visible = top.length > 0 && categoria === 'Todas' && !$('#buscar').value.trim();
  $('#frecuentes').hidden = !visible;
  if (!visible) return;
  $('#lista-frecuentes').innerHTML = top
    .map(([p]) => `<button type="button" data-id="${p.id}" style="--cat:${estiloCategoria(p.categoria).tono}">${esc(p.nombre)} <span>${cop(p.precio)}</span></button>`).join('');
}

// ---------- Cuentas abiertas ----------
const itemsCarrito = () => [...carrito].map(([productoId, cantidad]) => ({ productoId, cantidad, ...(precios.has(productoId) ? { precio: precios.get(productoId) } : {}) }));

/** Pone la cuenta en el panel de venta: sus consumos se ven como el carrito. */
function usarCuenta(c) {
  // El celular no se pisa mientras lo escriben (la cuenta se refresca con cada consumo).
  if (cuentaActiva?.id !== c.id || document.activeElement !== $('#celular')) {
    $('#celular').value = celularLegible(c.cliente?.celular);
    $('#pista-celular').hidden = true;
  }
  cuentaActiva = c;
  carrito.clear();
  precios.clear();
  for (const i of c.items) {
    // Producto creado o con precio cambiado después de abrir esta página.
    const p = porId(i.productoId);
    if (p) p.precio = i.producto.precio;
    else productos.push({ ...i.producto, id: i.productoId, controlaStock: false, stock: 0 });
    carrito.set(i.productoId, i.cantidad);
    if (i.precio !== null) precios.set(i.productoId, i.precio);
  }
  pintarProductos();
  pintarCarrito();
}

let enCurso = Promise.resolve();
/** Cada toque en modo cuenta se guarda en el servidor, en orden. */
function cambiarEnCuenta(productoId, delta) {
  const id = cuentaActiva.id;
  enCurso = enCurso.then(async () => {
    if (cuentaActiva?.id !== id) return;
    // La cantidad se calcula al llegar el turno: dos toques rápidos suman dos.
    const cantidad = Math.max(0, (carrito.get(productoId) ?? 0) + delta);
    try {
      const c = carrito.has(productoId)
        ? await api('PUT', `/api/cuentas/${id}/items/${productoId}`, { cantidad })
        : await api('POST', `/api/cuentas/${id}/items`, { items: [{ productoId, cantidad }] });
      if (cuentaActiva?.id === id) usarCuenta(c);
    } catch (err) {
      aviso(err.message, true);
      if (/cobró|cancelada/.test(err.message)) salirDeCuenta();
    }
  });
}

// ---------- Cambiar el precio de un producto solo en esta venta o cuenta ----------
let precioId = null;
function dialogoPrecio(id) {
  const p = porId(id);
  precioId = id;
  $('#producto-precio').textContent = p.nombre;
  $('#precio-catalogo').textContent = cop(p.precio);
  ponerPesos($('#precio-nuevo'), precioDe(id));
  $('#precio-original').hidden = precioDe(id) === p.precio;
  const max = ajustes?.descuentoMaxVendedor ?? 10;
  $('#tope-precio').hidden = yo.rol === 'ADMIN';
  $('#tope-precio').textContent = `Puedes bajarlo hasta ${max} % sin administrador.`;
  $('#error-precio').hidden = true;
  $('#ok-precio').disabled = false;
  $('#dlg-precio').showModal();
  $('#precio-nuevo').select();
}
/** Deja el precio en la venta, o en la cuenta guardada en el servidor. */
async function guardarPrecio(nuevo) {
  const id = precioId, p = porId(id);
  const fallo = (texto) => { $('#error-precio').textContent = texto; $('#error-precio').hidden = false; $('#precio-nuevo').focus(); };
  if (nuevo === null) return fallo('Escribe el precio.');
  const max = ajustes?.descuentoMaxVendedor ?? 10;
  if (yo.rol !== 'ADMIN' && (p.precio - nuevo) * 100 > p.precio * max) {
    return fallo(`Lo mínimo que puedes cobrar es ${cop(Math.ceil((p.precio * (100 - max)) / 100))}. Para bajarlo más, pide a un administrador.`);
  }
  if (cuentaActiva) {
    const cuenta = cuentaActiva.id;
    $('#ok-precio').disabled = true;
    try {
      await enCurso; // primero se guardan las cantidades que se estén cambiando
      const c = await api('PUT', `/api/cuentas/${cuenta}/items/${id}`, { precio: nuevo === p.precio ? null : nuevo });
      if (cuentaActiva?.id === cuenta) usarCuenta(c);
    } catch (err) {
      return fallo(err.message);
    } finally {
      $('#ok-precio').disabled = false;
    }
  } else {
    if (nuevo === p.precio) precios.delete(id);
    else precios.set(id, nuevo);
    pintarCarrito();
  }
  $('#dlg-precio').close();
}
$('#form-precio').onsubmit = (e) => { e.preventDefault(); guardarPrecio(leerPesos($('#precio-nuevo'))); };
$('#precio-original').onclick = () => guardarPrecio(porId(precioId).precio);
$('#cancelar-precio').onclick = () => $('#dlg-precio').close();

// ---------- Celular del cliente ----------
let relojCliente;
/** Si el número ya está guardado, se reconoce a la persona y se completa su nombre. */
async function buscarCliente() {
  clearTimeout(relojCliente);
  const pista = $('#pista-celular');
  pista.hidden = true;
  const celular = $('#celular').value.trim();
  if (celular.replace(/\D/g, '').length < 10) return;
  relojCliente = setTimeout(async () => {
    try {
      const { cliente } = await api('POST', '/api/clientes/buscar', { celular });
      if ($('#celular').value.trim() !== celular) return; // ya escribieron otra cosa
      if (cliente?.nombre && !cuentaActiva && !$('#referencia').value.trim()) {
        $('#referencia').value = cliente.nombre;
        guardarVenta();
      }
      pista.textContent = !cliente ? 'Cliente nuevo. Pídele permiso para guardar su número.'
        : `${cliente.nombre ?? 'Cliente conocido'} · ${cliente.compras ? `ha comprado ${cliente.compras} ${cliente.compras === 1 ? 'vez' : 'veces'}` : 'sin compras todavía'}`;
      pista.hidden = false;
    } catch { /* número a medias o sin conexión: al cobrar se valida */ }
  }, 350);
}
$('#celular').oninput = () => { buscarCliente(); guardarVenta(); };
$('#celular').onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); e.target.blur(); } };
// En una cuenta se guarda de una vez, aunque se cobre más tarde.
$('#celular').onchange = async () => {
  const c = cuentaActiva;
  const celular = $('#celular').value.trim();
  if (!c || celular === celularLegible(c.cliente?.celular)) return;
  try {
    const nueva = await api('PUT', `/api/cuentas/${c.id}/cliente`, { celular });
    if (cuentaActiva?.id === c.id) cuentaActiva.cliente = nueva.cliente;
    aviso(celular ? 'Celular guardado en la cuenta' : 'Celular quitado de la cuenta');
  } catch (err) {
    aviso(err.message, true);
  }
};

/** Enlace de WhatsApp con el comprobante escrito. Sin celular, WhatsApp pregunta a quién enviarlo. */
function enlaceWhatsapp(v) {
  const lineas = [
    '*Río Vivo Spa*', 'Comprobante de venta',
    `N.º ${v.id} · ${fechaHora(v.creadaEn)}`, '',
    ...v.items.map((i) => `${i.cantidad} × ${i.nombre}: ${cop(i.totalLinea)}`), '',
    ...(v.descuento ? [`Subtotal: ${cop(v.subtotal)}`, `Descuento: − ${cop(v.descuento)}`] : []),
    `*Total: ${cop(v.total)}*`,
    ...pagosDe(v).map((p) => `${METODOS[p.metodo]}: ${cop(p.monto)}`), '',
    '¡Gracias por tu visita!',
    ...(ajustes?.resenaUrl ? [`Cuéntanos cómo te fue: ${ajustes.resenaUrl}`] : []),
  ];
  return `https://wa.me/${v.cliente?.celular ?? ''}?text=${encodeURIComponent(lineas.join('\n'))}`;
}

// ---------- Abonos ----------
const puedeAbonar = () => Boolean(yo?.puedeAbonar);
/** Lo abonado a un consumo de la cuenta activa, y lo que le falta. */
const abonadoA = (id) => (cuentaActiva?.abonos ?? []).filter((a) => a.productoId === id).reduce((s, a) => s + a.monto, 0);
const saldoLinea = (id) => precioDe(id) * (carrito.get(id) ?? 0) - abonadoA(id);
/** "a Plan Alma" o "a la cuenta": el consumo ya pudo salir de la cuenta, pero el abono sigue. */
const destinoDe = (a) => (a.productoId ? `a ${a.producto?.nombre ?? 'un consumo'}` : 'a la cuenta');

// Quien lo registró lo puede quitar en los primeros minutos (el servidor lo confirma); después, un administrador.
const MINUTOS_PARA_QUITAR = 10;
const puedeQuitar = (a) => yo?.rol === 'ADMIN' || (a.usuarioId === yo?.id && Date.now() - new Date(a.creadoEn).getTime() < MINUTOS_PARA_QUITAR * 60_000);
let relojAbonos;

function pintarAbonos() {
  // Al vencer la ventana, el botón se va solo.
  clearTimeout(relojAbonos);
  const propios = (cuentaActiva?.abonos ?? []).filter((a) => yo?.rol !== 'ADMIN' && a.usuarioId === yo?.id)
    .map((a) => new Date(a.creadoEn).getTime() + MINUTOS_PARA_QUITAR * 60_000 - Date.now()).filter((ms) => ms > 0);
  if (propios.length) relojAbonos = setTimeout(pintarAbonos, Math.min(...propios) + 500);
  const c = cuentaActiva;
  const abonos = c?.abonos ?? [];
  $('#abonos-cuenta').hidden = !c || (!abonos.length && !puedeAbonar());
  if (!c) return;
  $('#registrar-abono').hidden = !puedeAbonar();
  $('#lista-abonos').innerHTML = abonos.length
    ? abonos.map((a) => `<div class="abono">
        <span>${pildora(a.metodo)} <span class="tenue chico"><b class="destino-abono">${esc(destinoDe(a))}</b> · ${diaHora(a.creadoEn)} · ${esc(a.usuario.nombre)}${a.nota ? ` · ${esc(a.nota)}` : ''}</span></span>
        <b>${cop(a.monto)}</b>
        ${puedeQuitar(a) ? `<button type="button" class="texto-btn quitar-abono" data-anular-abono="${a.id}" aria-label="Eliminar abono de ${cop(a.monto)}">Eliminar abono</button>` : ''}
      </div>`).join('')
    : '<p class="tenue chico" style="margin:0">Sin abonos todavía.</p>';
}

/** Fecha corta con hora: "12 dic · 3:05 p. m.". */
function diaHora(iso) {
  return new Date(iso).toLocaleString('es-CO', { timeZone: 'America/Bogota', day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
}

let metodoAbono = 'TRANSFERENCIA';
function pintarDialogoAbono() {
  const c = cuentaActiva;
  const destino = Number($('#destino-abono').value) || null;
  // Lo que se muestra es el consumo elegido; o la cuenta, si el abono es general.
  const total = destino ? precioDe(destino) * (carrito.get(destino) ?? 0) : c.total;
  const abonado = destino ? abonadoA(destino) : c.abonado;
  const saldo = Math.max(0, total - abonado);
  $('#resumen-abono').innerHTML = `
    <div><span>${destino ? `Total de ${esc(porId(destino).nombre)}` : 'Total de la cuenta'}</span><span class="num">${cop(total)}</span></div>
    ${abonado ? `<div><span>Ya abonado</span><span class="num">− ${cop(abonado)}</span></div>` : ''}
    <div class="total"><span>Falta</span><span class="num">${cop(saldo)}</span></div>
    ${destino && c.abonado > abonado ? `<div class="tenue chico"><span>Toda la cuenta: falta ${cop(Math.max(0, c.saldo))}</span></div>` : ''}`;
  const mitad = Math.round(total / 2);
  const rapidos = [];
  if (total && mitad > abonado) rapidos.push(['La mitad', mitad - abonado]);
  if (saldo) rapidos.push(['Todo el saldo', saldo]);
  const monto = leerPesos($('#monto-abono'));
  $('#rapidos-abono').innerHTML = rapidos
    .map(([t, v]) => `<button type="button" data-rapido="${v}" aria-pressed="${monto === v}">${t} · ${cop(v)}</button>`).join('');
  const metodos = ['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'].filter(habilitado);
  if (!metodos.includes(metodoAbono)) metodoAbono = metodos.includes('TRANSFERENCIA') ? 'TRANSFERENCIA' : metodos[0];
  $('#metodos-abono').style.gridTemplateColumns = `repeat(${metodos.length}, 1fr)`;
  $('#metodos-abono').innerHTML = metodos
    .map((m) => `<button type="button" data-metodo-abono="${m}" aria-pressed="${m === metodoAbono}">${METODOS[m]}</button>`).join('');
}

function dialogoAbono() {
  if (!cuentaActiva) return;
  $('#titulo-abono').textContent = `Abono a ${cuentaActiva.nombre}`;
  $('#monto-abono').value = '';
  $('#nota-abono').value = '';
  // Por defecto, el consumo más caro que aún debe algo (suele ser el plan que se reserva).
  const lineas = [...carrito.keys()].map((id) => ({ id, total: precioDe(id) * carrito.get(id) }));
  const sugerido = lineas.filter((l) => saldoLinea(l.id) > 0).sort((a, b) => b.total - a.total)[0];
  $('#destino-abono').innerHTML = lineas.map((l) => `<option value="${l.id}">${esc(porId(l.id).nombre)} · ${cop(l.total)}</option>`).join('')
    + '<option value="">Toda la cuenta, sin consumo específico</option>';
  $('#destino-abono').value = sugerido ? String(sugerido.id) : '';
  $('#error-abono').hidden = true;
  $('#ok-abono').disabled = false;
  pintarDialogoAbono();
  $('#dlg-abono').showModal();
  $('#monto-abono').focus();
}

function salirDeCuenta() {
  limpiarVenta();
  cargarCuentas().catch(() => {});
}

async function cargarCuentas() {
  cuentas = await api('GET', '/api/cuentas');
  const abiertas = cuentas.filter((c) => !enEspera(c)), reservas = cuentas.filter(enEspera);
  // El contador avisa lo que hay que atender hoy: cuentas abiertas y reservas de hoy (o atrasadas).
  const atender = abiertas.length + reservas.filter((c) => diaReserva(c) <= hoyIso()).length;
  $('#n-cuentas').hidden = atender === 0;
  $('#n-cuentas').textContent = atender;
  $('#lista-reservas').innerHTML = reservas.length
    ? reservas.map((c) => `<button type="button" class="cuenta" data-cuenta="${c.id}">
        <span class="nombre">${esc(c.nombre)}</span>
        <span class="cuando-reserva ${diaReserva(c) < hoyIso() ? 'pasada' : ''}">${esc(cuandoViene(c))}</span>
        ${c.reservaNota ? `<span class="tenue chico">${esc(c.reservaNota)}</span>` : ''}
        <b class="valor">${cop(c.abonado ? Math.max(0, c.saldo) : c.total)}</b>
        ${c.abonado ? `<span class="abono-tarjeta">Abonó ${cop(c.abonado)} de ${cop(c.total)}${c.saldo <= 0 ? ' · pagada' : ' · falta lo de arriba'}</span>` : '<span class="tenue chico">Sin abono todavía</span>'}
      </button>`).join('')
    : '<p class="vacio">No hay reservas en espera. Cuando alguien abone por WhatsApp antes de venir, créala con "Nueva reserva".</p>';
  $('#lista-cuentas').innerHTML = abiertas.length
    ? abiertas.map((c) => `<button type="button" class="cuenta" data-cuenta="${c.id}">
        <span class="nombre">${esc(c.nombre)}</span>
        <b class="valor">${cop(c.abonado ? Math.max(0, c.saldo) : c.total)}</b>
        ${c.abonado ? `<span class="abono-tarjeta">Abonó ${cop(c.abonado)} de ${cop(c.total)}${c.saldo < 0 ? ` · a favor ${cop(-c.saldo)}` : c.saldo === 0 ? ' · pagada' : ' · falta lo de arriba'}</span>` : ''}
        <span class="tenue chico">${c.unidades} ${c.unidades === 1 ? 'consumo' : 'consumos'} · desde ${hora(c.abiertaEn)} · ${esc(c.abiertaPor.nombre)}</span>
      </button>`).join('')
    : '<p class="vacio">No hay cuentas abiertas. Abre una para la habitación, mesa o cliente que pagará al final.</p>';
}

async function abrirCuenta(c) {
  if (!cuentaActiva && carrito.size) {
    if (!(await confirmar(`Hay productos en la venta en curso. ¿Cargarlos a "${c.nombre}"?`, 'Cargar a la cuenta'))) return;
    c = await api('POST', `/api/cuentas/${c.id}/items`, { items: itemsCarrito() });
  }
  usarCuenta(c);
  $('[data-vista=nueva]').click();
}

// Diálogo: "Cargar a una cuenta" (desde la venta rápida) o "Nueva cuenta" (desde la pestaña Cuentas).
let modoDlgCuenta = 'cargar';
let cuentaElegida = null;
function pintarElegirCuenta() {
  $('#lbl-celular-cuenta').hidden = cuentaElegida !== null; // una cuenta abierta ya tiene el suyo
  $('#elegir-cuenta').innerHTML = cuentas
    .map((c) => `<button type="button" data-elegir="${c.id}" aria-pressed="${c.id === cuentaElegida}"><span>${esc(c.nombre)}</span><span class="tenue">${cop(c.total)}</span></button>`)
    .join('');
}
async function dialogoCuenta(modo) {
  modoDlgCuenta = modo;
  cuentaElegida = null;
  await cargarCuentas().catch(() => {});
  const cargar = modo === 'cargar';
  const reserva = modo === 'reserva' || modo === 'editar-reserva';
  $('#campos-reserva').hidden = !reserva;
  $('#lbl-nombre-cuenta').parentElement.hidden = modo === 'editar-reserva';
  const manana = new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date(Date.now() + 86400000));
  $('#dia-reserva').min = hoyIso();
  $('#dia-reserva').value = modo === 'editar-reserva' ? diaReserva(cuentaActiva) : manana;
  $('#nota-reserva').value = modo === 'editar-reserva' ? cuentaActiva.reservaNota ?? '' : '';
  $('#elegir-cuenta').hidden = !cargar || cuentas.length === 0;
  $('#lbl-nombre-cuenta').textContent = cargar && cuentas.length ? 'O abre una cuenta nueva' : 'Nombre de la cuenta';
  $('#ok-cuenta').textContent = cargar ? 'Cargar' : modo === 'reserva' ? 'Crear reserva' : modo === 'editar-reserva' ? 'Guardar' : 'Abrir cuenta';
  $('#titulo-dlg-cuenta').textContent = cargar ? `Cargar ${cop(calcular().subtotal)} a una cuenta`
    : modo === 'reserva' ? 'Nueva reserva' : modo === 'editar-reserva' ? `Reserva de ${cuentaActiva.nombre}` : 'Nueva cuenta';
  if (reserva) $('#lbl-nombre-cuenta').textContent = 'Nombre de quien reserva';
  $('#lbl-celular-cuenta').hidden ||= modo === 'editar-reserva';
  // Lo que ya se anotó en la venta en curso no se vuelve a escribir.
  $('#nombre-nueva-cuenta').value = cargar ? $('#referencia').value.trim() : '';
  $('#celular-nueva-cuenta').value = cargar ? $('#celular').value.trim() : '';
  $('#error-cuenta').hidden = true;
  pintarElegirCuenta();
  $('#dlg-cuenta').showModal();
  if (modo === 'editar-reserva') $('#dia-reserva').focus();
  else if (!cargar || !cuentas.length) $('#nombre-nueva-cuenta').focus();
}

/** Deja la venta en curso en blanco, lista para el siguiente cliente. */
function limpiarVenta() {
  carrito.clear();
  precios.clear();
  cuentaActiva = null;
  dividir = false;
  for (const id of ['#descuento', '#referencia', '#celular', '#recibido', '#motivo-descuento']) $(id).value = '';
  for (const el of document.querySelectorAll('[data-parte]')) el.value = '';
  $('#bloque-descuento').hidden = true;
  $('#agregar-descuento').hidden = false;
  $('#pista-celular').hidden = true;
  limpiarAvisosPanel();
  pintarProductos();
  pintarCarrito();
}

// ---------- Caja ----------
async function cargarCaja() {
  caja = (await api('GET', '/api/caja/actual')).caja;
  pintarCarrito();
}

let cajas = [];
async function cargarVistaCaja() {
  [, cajas] = await Promise.all([cargarCaja(), api('GET', '/api/cajas')]);
  $('#caja-cerrada').hidden = Boolean(caja);
  $('#caja-abierta').hidden = !caja;
  if (caja) {
    const q = caja.cuadre;
    $('#titulo-caja').textContent = `Caja N.º ${caja.id} · abierta ${fechaHora(caja.abiertaEn)}`;
    $('#caja-base').textContent = cop(q.base);
    $('#caja-ventas').textContent = q.ventas;
    $('.ciego-nota').hidden = !q.ciego;
    $('#diferencia-viva').hidden = Boolean(q.ciego);
    if (!q.ciego) {
      $('#caja-efectivo').textContent = cop(q.efectivo);
      $('#caja-esperado').textContent = cop(q.efectivoEsperado);
      $('#caja-tarjeta').textContent = cop(q.tarjeta);
      $('#caja-transferencia').textContent = cop(q.transferencia);
      pintarDiferencia();
    }
  }
  $('#titulo-cajas').textContent = yo.rol === 'ADMIN' ? 'Cajas recientes (todas)' : 'Mis cajas';
  $('#vista-caja thead th:last-child').textContent = yo.rol === 'ADMIN' ? 'Diferencia' : 'Estado';
  $('#tabla-cajas').innerHTML = filasCajas(cajas);
}

function pintarDiferencia() {
  const el = $('#diferencia-viva');
  const valor = leerPesos($('#contado'));
  if (caja?.cuadre.ciego) return;
  el.className = 'tenue';
  if (valor === null || !caja) return (el.textContent = 'Escribe lo que contaste para ver la diferencia.');
  const dif = valor - caja.cuadre.efectivoEsperado;
  el.textContent = `Esperado ${cop(caja.cuadre.efectivoEsperado)} · ${textoDiferencia(dif)}`;
  if (dif < 0) el.className = 'falta';
}

function mostrarCuadre(c) {
  $('#enviar-whatsapp').hidden = true;
  ventaEnTicket = null;
  $('#anular').hidden = true;
  $('#ticket').innerHTML = htmlCuadre(c);
  $('#dlg-ticket').showModal();
}

$('#form-abrir').onsubmit = async (e) => {
  e.preventDefault();
  const baseInicial = leerPesos($('#base-inicial')) ?? NaN;
  if (!Number.isInteger(baseInicial) || baseInicial < 0) return aviso('La base debe ser un número entero, sin decimales.', true);
  try {
    await api('POST', '/api/caja/abrir', { baseInicial });
    $('#base-inicial').value = '';
    aviso('Caja abierta');
  } catch (err) {
    aviso(err.message, true);
  }
  await cargarVistaCaja();
};
$('#contado').oninput = pintarDiferencia;
$('#form-cerrar').onsubmit = async (e) => {
  e.preventDefault();
  const efectivoContado = leerPesos($('#contado')) ?? NaN;
  if (!Number.isInteger(efectivoContado) || efectivoContado < 0) return aviso('El efectivo contado debe ser un número entero.', true);
  if (!(await confirmar(`¿Cerrar la caja con ${cop(efectivoContado)} contados? Después no podrás registrar ventas hasta abrir otra.`, 'Cerrar caja'))) return;
  try {
    const cerrada = await api('POST', `/api/caja/${caja.id}/cerrar`, { efectivoContado, nota: $('#nota-cierre').value.trim() });
    $('#form-cerrar').reset();
    mostrarCuadre(cerrada);
  } catch (err) {
    aviso(err.message, true);
  }
  await cargarVistaCaja();
};
$('#recargar-caja').onclick = () => cargarVistaCaja().catch((err) => aviso(err.message, true));
function abrirCaja(e) {
  const tr = e.target.closest('tr[data-caja]');
  const c = tr && cajas.find((x) => x.id === Number(tr.dataset.caja));
  if (c) mostrarCuadre(c);
}
$('#tabla-cajas').onclick = abrirCaja;
// Con bloque: un manejador on* que devuelve false cancela la tecla.
$('#tabla-cajas').onkeydown = (e) => { if (e.key === 'Enter') abrirCaja(e); };
$('#ir-caja').onclick = $('#ir-cerrar-caja').onclick = () => $('[data-vista=caja]').click();

/** Precuenta: lo que lleva la cuenta, sus abonos y lo que falta. No es un comprobante de pago. */
function mostrarPrecuenta() {
  const c = cuentaActiva;
  if (!c) return;
  ventaEnTicket = null;
  $('#anular').hidden = true;
  const lineas = [...carrito].map(([id, cant]) => ({ id, cant, nombre: porId(id).nombre, precio: precioDe(id), total: precioDe(id) * cant, abonado: abonadoA(id) }));
  const reserva = enEspera(c);
  const titulo = reserva ? `Reserva de ${c.nombre}` : `Precuenta de ${c.nombre}`;
  const cuando = reserva ? [diaLargo(diaReserva(c)), c.reservaNota].filter(Boolean).join(' · ') : '';
  const texto = [
    '*Río Vivo Spa*', titulo, ...(reserva ? [`Para el ${cuando}`] : [fechaHora(new Date().toISOString())]), '',
    ...lineas.map((l) => `${l.cant} × ${l.nombre}: ${cop(l.total)}${l.abonado ? ` (abonado ${cop(l.abonado)})` : ''}`), '',
    `Total consumos: ${cop(c.total)}`,
    ...(c.abonado ? [`Abonos: − ${cop(c.abonado)}`] : []),
    `*${c.saldo < 0 ? `A favor: ${cop(-c.saldo)}` : `Por pagar: ${cop(c.saldo)}`}*`, '',
    reserva ? (c.abonado ? '¡Tu reserva quedó confirmada! Te esperamos.' : 'La reserva se confirma con el abono.') : 'Este no es un comprobante de pago.',
  ];
  $('#enviar-whatsapp').hidden = false;
  $('#enviar-whatsapp').href = `https://wa.me/${c.cliente?.celular ?? ''}?text=${encodeURIComponent(texto.join('\n'))}`;
  $('#ticket').innerHTML = `
    <h3>Río Vivo Spa</h3>
    <p class="centro"><b>${reserva ? 'RESERVA' : 'PRECUENTA'}</b><br><span class="tenue chico">No es un comprobante de pago</span></p>
    <p class="centro tenue chico">Santa Fe de Antioquia<br>${esc(fechaHora(new Date().toISOString()))}<br>${reserva ? 'Reserva' : 'Cuenta'}: <b>${esc(c.nombre)}</b>${reserva ? `<br>Para el <b>${esc(cuando)}</b>` : ''}</p>
    <table>
      <thead><tr><th>Cant.</th><th>Detalle</th><th class="num">Valor</th></tr></thead>
      <tbody>${lineas.map((l) => `<tr><td>${l.cant}</td><td>${esc(l.nombre)}<br><span class="tenue chico">${cop(l.precio)} c/u${l.abonado ? ` · abonado ${cop(l.abonado)}` : ''}</span></td><td class="num">${cop(l.total)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="totales">
      <div><span>Total consumos</span><span>${cop(c.total)}</span></div>
      ${c.abonos.map((a) => `<div><span>Abono ${esc(destinoDe(a))} <span class="tenue chico">(${METODOS[a.metodo].toLowerCase()}, ${esc(diaHora(a.creadoEn))})</span></span><span>− ${cop(a.monto)}</span></div>`).join('')}
      <div class="total"><span>${c.saldo < 0 ? 'A favor' : 'Por pagar'}</span><span>${cop(Math.abs(c.saldo))}</span></div>
    </div>`;
  $('#dlg-ticket').showModal();
}

function mostrarTicket(v) {
  ventaEnTicket = v;
  const anulada = v.estado === 'ANULADA';
  // Regla: solo un administrador anula.
  $('#anular').hidden = anulada || yo.rol !== 'ADMIN';
  $('#enviar-whatsapp').hidden = anulada;
  $('#enviar-whatsapp').href = enlaceWhatsapp(v);
  $('#ticket').innerHTML = `
    ${anulada ? `<p class="error"><b>VENTA ANULADA</b> · ${esc(fechaHora(v.anuladaEn))} · ${esc(v.anuladaPor?.nombre)}<br>Motivo: ${esc(v.motivoAnulacion)}</p>` : ''}
    <h3>Río Vivo Spa</h3>
    <p class="centro tenue chico">Santa Fe de Antioquia<br>Venta N.º ${v.id} · ${esc(fechaHora(v.creadaEn))}<br>Atendió: ${esc(v.usuario.nombre)}${v.referencia ? `<br>Para: <b>${esc(v.referencia)}</b>` : ''}</p>
    <table>
      <thead><tr><th>Cant.</th><th>Detalle</th><th class="num">Valor</th></tr></thead>
      <tbody>${v.items.map((i) => `<tr><td>${i.cantidad}</td><td>${esc(i.nombre)}<br><span class="tenue chico">${cop(i.precioUnitario)} c/u${i.precioNormal === null ? '' : `<span class="no-imprimir"> · precio normal ${cop(i.precioNormal)}</span>`}</span></td><td class="num">${cop(i.totalLinea)}</td></tr>`).join('')}</tbody>
    </table>
    <div class="totales">
      <div><span>Subtotal</span><span>${cop(v.subtotal)}</span></div>
      ${v.descuento ? `<div><span>Descuento${v.motivoDescuento ? ` <span class="tenue chico">(${esc(v.motivoDescuento)})</span>` : ''}</span><span>− ${cop(v.descuento)}</span></div>` : ''}
      <div class="total"><span>Total</span><span>${cop(v.total)}</span></div>
      ${v.metodoPago === 'MIXTO' && v.pagos?.length
        ? v.pagos.map((p) => `<div><span>Pago ${METODOS[p.metodo].toLowerCase()}</span><span>${cop(p.monto)}</span></div>`).join('')
        : `<div><span>Pago</span><span>${METODOS[v.metodoPago]}</span></div>`}
      ${v.recibido !== null && v.recibido !== undefined ? `<div><span>Efectivo recibido</span><span>${cop(v.recibido)}</span></div><div><span>Cambio</span><span>${cop(v.cambio ?? 0)}</span></div>` : ''}
    </div>
    ${anulada ? '' : htmlResena(ajustes)}`;
  $('#dlg-ticket').showModal();
}

let ventasHoy = [];
let filtroVentas = 'TODAS';
const BASICOS = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'];
// Pagos de una venta (las anteriores al pago mixto traen uno solo).
const pagosDe = (v) => (v.pagos?.length ? v.pagos : [{ metodo: v.metodoPago, monto: v.total }]);
const conMetodo = (m) => (v) => v.estado === 'ACTIVA' && pagosDe(v).some((p) => p.metodo === m);
const FILTROS = {
  TODAS: { nombre: 'Todas', cumple: () => true },
  EFECTIVO: { nombre: 'Efectivo', cumple: conMetodo('EFECTIVO') },
  TARJETA: { nombre: 'Tarjeta', cumple: conMetodo('TARJETA') },
  TRANSFERENCIA: { nombre: 'Transferencia', cumple: conMetodo('TRANSFERENCIA') },
  MIXTO: { nombre: 'Mixto', cumple: (v) => v.estado === 'ACTIVA' && v.metodoPago === 'MIXTO' },
  ANULADAS: { nombre: 'Anuladas', cumple: (v) => v.estado === 'ANULADA' },
};
const ICONO_ACCION = {
  ver: '<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  imprimir: '<path d="M6 9V3h12v6M6 18H4a2 2 0 0 1-2-2v-5a2 2 0 0 1 2-2h16a2 2 0 0 1 2 2v5a2 2 0 0 1-2 2h-2"/><path d="M6 14h12v7H6Z"/>',
  anular: '<circle cx="12" cy="12" r="9"/><path d="m5.7 5.7 12.6 12.6"/>',
};
const pildora = (m, titulo) => `<span class="pago-pill p-${m.toLowerCase()}"${titulo ? ` title="${esc(titulo)}"` : ''}>${METODOS[m]}</span>`;
const accion = (tipo, nombre, v) => `<button type="button" class="accion ${tipo}" data-accion="${tipo}" aria-label="${nombre} venta N.º ${v.id}" title="${nombre}"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${ICONO_ACCION[tipo]}</svg></button>`;

async function cargarHoy() {
  if (!$('#fecha-ventas').value) $('#fecha-ventas').value = hoyIso();
  const d = await api('GET', `/api/ventas?fecha=${$('#fecha-ventas').value}`);
  ventasHoy = d.ventas;
  // Las anuladas se muestran, pero no cuentan en ningún total.
  const activas = d.ventas.filter((v) => v.estado === 'ACTIVA');
  $('#titulo-hoy').textContent = `Ventas del día · ${diaLargo(d.fecha)}`;
  if (!d.ciego) $('#hoy-total').textContent = cop(d.total);
  $('#hoy-cantidad').textContent = activas.length;
  // Total por método: es lo que se cuadra contra el cajón, el datáfono y el banco.
  for (const m of BASICOS) {
    const monto = activas.flatMap(pagosDe).filter((p) => p.metodo === m).reduce((s, p) => s + p.monto, 0);
    $(`#hoy-${m}`).textContent = cop(monto);
    // Un método apagado hoy aparece si ese día tuvo ventas con él: así los totales cuadran.
    $(`#hoy-${m}`).closest('.kpi').hidden = !habilitado(m) && monto === 0;
  }
  const ultima = activas[0];
  $('#hoy-ultima').textContent = ultima ? hora(ultima.creadaEn) : '—';
  pintarHoy();
}

function pintarHoy() {
  // Filtros con su conteo; Mixto y Anuladas solo aparecen si hay alguna.
  $('#filtro-ventas').innerHTML = Object.entries(FILTROS)
    .map(([k, f]) => [k, f, ventasHoy.filter(f.cumple).length])
    .filter(([k, , n]) => n > 0 || k === filtroVentas || (!['MIXTO', 'ANULADAS'].includes(k) && (k === 'TODAS' || habilitado(k))))
    .map(([k, f, n]) => `<button type="button" data-filtro="${k}" aria-pressed="${k === filtroVentas}">${f.nombre} <span class="n-filtro">${n}</span></button>`)
    .join('');
  const q = $('#buscar-ventas').value.trim().toLowerCase();
  const lista = ventasHoy.filter((v) => FILTROS[filtroVentas].cumple(v) && (!q || [
    String(v.id), v.referencia, v.cliente?.nombre, celularLegible(v.cliente?.celular), v.cliente?.celular, v.usuario.nombre, ...v.items.map((i) => i.nombre),
  ].some((t) => t && t.toLowerCase().includes(q))));
  const esAdmin = yo.rol === 'ADMIN';
  $('#tabla-hoy').innerHTML = lista.length
    ? lista.map((v) => {
        const anulada = v.estado === 'ANULADA';
        const pago = anulada ? '<span class="pago-pill p-anulada">Anulada</span>'
          : pagosDe(v).map((p) => pildora(p.metodo, v.metodoPago === 'MIXTO' ? cop(p.monto) : '')).join('');
        return `<tr class="clic ${anulada ? 'anulada' : ''}" data-id="${v.id}" tabindex="0">
        <td>${v.id}</td><td>${hora(v.creadaEn)}</td><td>${esc(v.usuario.nombre)}</td>
        <td>${v.referencia ? `<span class="ref-venta">${esc(v.referencia)}</span>` : ''}${esc(v.items.map((i) => `${i.cantidad} × ${i.nombre}`).join(', '))}</td>
        <td><span class="pills">${pago}</span></td><td class="num"><b class="tachado">${cop(v.total)}</b></td>
        <td class="acciones">${accion('ver', 'Ver', v)}${accion('imprimir', 'Reimprimir', v)}${esAdmin && !anulada ? accion('anular', 'Anular', v) : ''}</td></tr>`;
      }).join('')
    : `<tr><td colspan="7" class="vacio">${ventasHoy.length ? 'Ninguna venta coincide con la búsqueda.' : 'No hay ventas este día.'}</td></tr>`;
}

function pedirAnulacion(v) {
  ventaEnTicket = v;
  $('#titulo-anular').textContent = `Anular venta N.º ${v.id} · ${cop(v.total)}`;
  $('#motivo-anular').value = '';
  $('#error-anular').hidden = true;
  $('#dlg-anular').showModal();
}

// Eventos
$('#categorias').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  categoria = b.dataset.cat;
  pintarCategorias();
  pintarProductos();
};
$('#buscar').oninput = () => { pintarProductos(); pintarFrecuentes(); };
$('#lista-frecuentes').onclick = (e) => {
  const b = e.target.closest('[data-id]');
  if (b) cambiar(Number(b.dataset.id), 1);
};
// Enter agrega el primer producto de la búsqueda; Esc la limpia.
$('#buscar').onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    const primero = $('#productos .producto:not([disabled])');
    if (primero) {
      cambiar(Number(primero.dataset.id), 1);
      $('#buscar').value = '';
      pintarProductos();
      pintarFrecuentes();
    }
  } else if (e.key === 'Escape') {
    $('#buscar').value = '';
    pintarProductos();
    pintarFrecuentes();
  }
};
// Atajos de la caja (computador): "/" busca, Ctrl+Enter cobra.
document.addEventListener('keydown', (e) => {
  if (document.body.dataset.vista !== 'nueva' || document.querySelector('dialog[open]')) return;
  const escribiendo = e.target.matches('input, select, textarea');
  if (e.key === '/' && !escribiendo) {
    e.preventDefault();
    $('#buscar').focus();
  } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
    e.preventDefault();
    if (!$('#cobrar').disabled) cobrar();
  }
});
$('#agregar-descuento').onclick = () => {
  $('#bloque-descuento').hidden = false;
  $('#agregar-descuento').hidden = true;
  $('#descuento').focus();
};
$('#quitar-descuento').onclick = () => {
  $('#descuento').value = '';
  $('#motivo-descuento').value = '';
  $('#bloque-descuento').hidden = true;
  $('#agregar-descuento').hidden = false;
  pintarCarrito();
};
$('#sonido-pedidos').onclick = () => {
  sonidoPedidos = !sonidoPedidos;
  try { localStorage.setItem('ventas.avisoPedidos', sonidoPedidos ? 'si' : 'no'); } catch { /* sin almacenamiento */ }
  pintarSonidoPedidos();
  if (sonidoPedidos) tocar(TIMBRE, 0.25);
};
$('#banda-pedidos').onclick = () => $('[data-vista=pedidos]').click();
$('#productos').onclick = (e) => {
  const b = e.target.closest('.producto');
  if (b) cambiar(Number(b.dataset.id), 1);
};
$('#lineas').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  limpiarAvisosPanel();
  if (b.dataset.precio) dialogoPrecio(Number(b.dataset.precio));
  else cambiar(Number(b.dataset.id), Number(b.dataset.delta));
};
$('#descuento').oninput = pintarCarrito;
$('#tipo-descuento').onchange = pintarCarrito;
$('#sonido-venta').onclick = () => {
  sonidoVenta = !sonidoVenta;
  try { localStorage.setItem('ventas.sonido', sonidoVenta ? 'si' : 'no'); } catch { /* sin almacenamiento */ }
  pintarSonidoVenta();
  if (sonidoVenta) tocar(CAMPANITA, 0.22); // muestra cómo suena
};
$('#a-cuenta').onclick = () => dialogoCuenta('cargar');
$('#registrar-abono').onclick = dialogoAbono;
$('#cancelar-abono').onclick = () => $('#dlg-abono').close();
$('#monto-abono').addEventListener('input', pintarDialogoAbono);
$('#destino-abono').onchange = () => { $('#monto-abono').value = ''; pintarDialogoAbono(); };
$('#rapidos-abono').onclick = (e) => {
  const b = e.target.closest('[data-rapido]');
  if (!b) return;
  ponerPesos($('#monto-abono'), Number(b.dataset.rapido));
  pintarDialogoAbono();
};
$('#metodos-abono').onclick = (e) => {
  const b = e.target.closest('[data-metodo-abono]');
  if (!b) return;
  metodoAbono = b.dataset.metodoAbono;
  pintarDialogoAbono();
};
$('#form-abono').onsubmit = async (e) => {
  e.preventDefault();
  const monto = leerPesos($('#monto-abono')) ?? 0;
  const error = (m) => { $('#error-abono').textContent = m; $('#error-abono').hidden = false; };
  if (monto <= 0) return error('Escribe el valor del abono.');
  $('#ok-abono').disabled = true;
  try {
    const id = cuentaActiva.id;
    const nota = $('#nota-abono').value.trim();
    const productoId = Number($('#destino-abono').value) || null;
    await api('POST', `/api/cuentas/${id}/abonos`, { monto, metodo: metodoAbono, productoId, ...(nota ? { nota } : {}) });
    $('#dlg-abono').close();
    aviso(`Abono de ${cop(monto)} registrado`);
    if (cuentaActiva?.id === id) usarCuenta(await api('GET', `/api/cuentas/${id}`));
    cargarCuentas().catch(() => {});
  } catch (err) {
    error(err.message);
    $('#ok-abono').disabled = false;
  }
};
$('#lista-abonos').onclick = async (e) => {
  const b = e.target.closest('[data-anular-abono]');
  if (!b) return;
  const a = cuentaActiva.abonos.find((x) => x.id === Number(b.dataset.anularAbono));
  if (!a) return;
  const texto = `¿Eliminar el abono de ${cop(a.monto)} (${METODOS[a.metodo].toLowerCase()}) ${destinoDe(a)}? Deja de contar en la cuenta y en la caja, y queda anotado que lo eliminaste tú.`
    + (a.metodo === 'EFECTIVO' ? ' Si el efectivo ya entró al cajón, sácalo o devuélvelo.' : ' Si la persona ya pagó, devuélvele el dinero.');
  if (!(await confirmar(texto, 'Eliminar abono'))) return;
  try {
    const id = cuentaActiva.id;
    await api('POST', `/api/abonos/${a.id}/anular`);
    aviso('Abono eliminado');
    if (cuentaActiva?.id === id) usarCuenta(await api('GET', `/api/cuentas/${id}`));
    cargarCuentas().catch(() => {});
  } catch (err) {
    aviso(err.message, true);
  }
};
$('#nueva-cuenta').onclick = () => dialogoCuenta('nueva');
$('#nueva-reserva').onclick = () => dialogoCuenta('reserva');
$('#cambiar-reserva').onclick = () => dialogoCuenta('editar-reserva');
$('#llego').onclick = async () => {
  const id = cuentaActiva?.id;
  try {
    const c = await api('POST', `/api/cuentas/${id}/llegada`);
    if (cuentaActiva?.id === id) usarCuenta(c);
    aviso(`${c.nombre} ya llegó: ahora es una cuenta abierta`);
    cargarCuentas().catch(() => {});
  } catch (err) {
    aviso(err.message, true);
  }
};
$('#salir-cuenta').onclick = salirDeCuenta;
$('#cancelar-cuenta').onclick = async () => {
  if (!(await confirmar(`¿Cancelar la cuenta "${cuentaActiva.nombre}"? No tiene consumos.`, 'Cancelar cuenta'))) return;
  try {
    await api('POST', `/api/cuentas/${cuentaActiva.id}/cancelar`);
    aviso('Cuenta cancelada');
  } catch (err) {
    aviso(err.message, true);
  }
  salirDeCuenta();
};
$('#lista-cuentas').onclick = $('#lista-reservas').onclick = (e) => {
  const b = e.target.closest('[data-cuenta]');
  const c = b && cuentas.find((x) => x.id === Number(b.dataset.cuenta));
  if (c) abrirCuenta(c).catch((err) => aviso(err.message, true));
};
$('#elegir-cuenta').onclick = (e) => {
  const b = e.target.closest('[data-elegir]');
  if (!b) return;
  cuentaElegida = Number(b.dataset.elegir);
  $('#nombre-nueva-cuenta').value = '';
  pintarElegirCuenta();
};
$('#nombre-nueva-cuenta').oninput = () => {
  if (cuentaElegida === null) return;
  cuentaElegida = null;
  pintarElegirCuenta();
};
$('#cancelar-dlg-cuenta').onclick = () => $('#dlg-cuenta').close();
$('#form-cuenta').onsubmit = async (e) => {
  e.preventDefault();
  const nombre = $('#nombre-nueva-cuenta').value.trim();
  const error = (m) => { $('#error-cuenta').textContent = m; $('#error-cuenta').hidden = false; };
  const reserva = { dia: $('#dia-reserva').value, nota: $('#nota-reserva').value.trim() };
  if (modoDlgCuenta === 'editar-reserva') {
    try {
      usarCuenta(await api('PUT', `/api/cuentas/${cuentaActiva.id}/reserva`, reserva));
      $('#dlg-cuenta').close();
      aviso('Reserva actualizada');
      cargarCuentas().catch(() => {});
    } catch (err) {
      error(err.message);
    }
    return;
  }
  if (cuentaElegida === null && !nombre) return error('Elige una cuenta o escribe el nombre de una nueva.');
  if (modoDlgCuenta === 'reserva' && !reserva.dia) return error('Elige el día en que viene.');
  $('#ok-cuenta').disabled = true;
  try {
    const items = modoDlgCuenta === 'cargar' ? itemsCarrito() : undefined;
    const c = cuentaElegida !== null
      ? await api('POST', `/api/cuentas/${cuentaElegida}/items`, { items })
      : await api('POST', '/api/cuentas', { nombre, celular: $('#celular-nueva-cuenta').value.trim(), ...(items ? { items } : {}),
          ...(modoDlgCuenta === 'reserva' ? { reserva } : {}) });
    $('#dlg-cuenta').close();
    if (modoDlgCuenta === 'cargar') {
      limpiarVenta();
      aviso(`Cargado a ${c.nombre} · total ${cop(c.total)}`);
      await cargarCuentas();
    } else {
      usarCuenta(c);
      $('[data-vista=nueva]').click();
      if (modoDlgCuenta === 'reserva') aviso('Reserva creada. Agrega el plan y registra el abono.');
    }
  } catch (err) {
    error(err.message);
  }
  $('#ok-cuenta').disabled = false;
};
// Con bloque: si devolviera false (cualquier tecla que no sea Enter), el navegador cancelaría la escritura.
$('#referencia').onkeydown = (e) => { if (e.key === 'Enter') e.preventDefault(); };
$('#dividir').onclick = () => {
  dividir = !dividir;
  // Al dividir se parte del método elegido con todo el total; el cajero ajusta desde ahí.
  for (const el of document.querySelectorAll('[data-parte]')) el.value = '';
  if (dividir && carrito.size) ponerPesos($(`[data-parte=${metodo}]`), calcular().porCobrar);
  $('#recibido').value = '';
  pintarCarrito();
  if (dividir) $(`[data-parte=${metodo}]`).select();
};
$('#reparto').oninput = pintarCarrito;
$('#reparto').onclick = (e) => {
  const b = e.target.closest('[data-resto]');
  if (!b) return;
  const el = $(`[data-parte=${b.dataset.resto}]`);
  ponerPesos(el, (numero(el) ?? 0) + Math.max(0, estadoPago(calcular().porCobrar).falta));
  pintarCarrito();
};
$('#recibido').oninput = pintarCarrito;
$('#billetes').onclick = (e) => {
  const b = e.target.closest('[data-billete]');
  if (!b || b.disabled) return;
  ponerPesos($('#recibido'), b.dataset.billete === 'exacto' ? estadoPago(calcular().porCobrar).enEfectivo : Number(b.dataset.billete));
  pintarCarrito();
};
$('#metodos').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  metodo = b.dataset.metodo;
  pintarCarrito();
};
$('#cobrar').onclick = cobrar;
$('#vaciar').onclick = () => {
  const antes = { items: [...carrito], precios: [...precios], referencia: $('#referencia').value, celular: $('#celular').value };
  limpiarVenta();
  aviso('Venta vaciada', false, {
    texto: 'Deshacer',
    fn: () => {
      for (const [id, cant] of antes.items) if (porId(id)) carrito.set(id, cant);
      for (const [id, precio] of antes.precios) if (carrito.has(id)) precios.set(id, precio);
      $('#referencia').value = antes.referencia;
      $('#celular').value = antes.celular;
      pintarProductos();
      pintarCarrito();
    },
  });
};
$('#barra-movil').onclick = () => $('.carrito').scrollIntoView({ behavior: 'smooth' });
$('#recargar').onclick = () => cargarHoy().catch((err) => aviso(err.message, true));
function abrirFila(e) {
  const tr = e.target.closest('tr[data-id]');
  const v = tr && ventasHoy.find((x) => x.id === Number(tr.dataset.id));
  if (!v) return;
  const b = e.target.closest('[data-accion]');
  if (b?.dataset.accion === 'anular') return pedirAnulacion(v);
  mostrarTicket(v);
  if (b?.dataset.accion === 'imprimir') requestAnimationFrame(() => window.print());
}
$('#buscar-ventas').oninput = pintarHoy;
$('#filtro-ventas').onclick = (e) => {
  const b = e.target.closest('[data-filtro]');
  if (!b) return;
  filtroVentas = b.dataset.filtro;
  pintarHoy();
};
$('#tabla-hoy').onclick = abrirFila;
$('#tabla-hoy').onkeydown = (e) => { if (e.key === 'Enter' && e.target.matches('tr')) abrirFila(e); };
$('#fecha-ventas').onchange = () => cargarHoy().catch((err) => aviso(err.message, true));
$('#anular').onclick = () => pedirAnulacion(ventaEnTicket);
$('#cancelar-anular').onclick = () => $('#dlg-anular').close();
$('#form-anular').onsubmit = async (e) => {
  e.preventDefault();
  const boton = $('#form-anular .rojo');
  boton.disabled = true;
  try {
    const anulada = await api('POST', `/api/ventas/${ventaEnTicket.id}/anular`, { motivo: $('#motivo-anular').value });
    $('#dlg-anular').close();
    mostrarTicket(anulada);
    aviso('Venta anulada');
    await Promise.all([cargarHoy(), cargarProductos(), cargarCaja()]);
  } catch (err) {
    $('#error-anular').textContent = err.message;
    $('#error-anular').hidden = false;
  }
  boton.disabled = false;
};
$('#imprimir').onclick = () => window.print();
$('#precuenta').onclick = mostrarPrecuenta;
$('#cerrar-ticket').onclick = () => $('#dlg-ticket').close();

// ---------- Pedidos de las mesas (carta → POS) ----------
let pedidos = [];
let pendientesVistos = null;
const eleccion = new Map(); // líneaId → productoId elegido por recepción (sobrevive a las actualizaciones)
const sinDomicilio = new Set(); // "pedido:índice" de los domicilios que recepción desmarcó
const cuentaPedido = new Map(); // pedidoId → id de cuenta abierta elegida, o "nueva"
const sinTildes = (t) => t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim();
/** "hace 5 min", "hace 2 h", "hace 3 días". */
function haceCuanto(fecha) {
  const min = Math.max(0, Math.floor((Date.now() - new Date(fecha)) / 60000));
  if (min < 60) return `hace ${min} min`;
  if (min < 48 * 60) return `hace ${Math.floor(min / 60)} h`;
  return `hace ${Math.floor(min / 1440)} días`;
}

/** Quién pidió: el nombre (pedidos nuevos) o la mesa (pedidos anteriores). */
const quienPide = (p) => p.cliente ?? (/^\d+$/.test(p.mesa ?? '') ? `Mesa ${p.mesa}` : p.mesa ?? 'Sin nombre');
/** Cuenta propuesta: la elegida, o una abierta con el mismo nombre, o una nueva. */
function cuentaDe(p) {
  const elegida = cuentaPedido.get(p.id);
  if (elegida === 'nueva') return null;
  const porId = elegida && cuentas.find((c) => c.id === elegida);
  if (porId) return porId;
  return cuentas.find((c) => sinTildes(c.nombre) === sinTildes(quienPide(p))) ?? null;
}
const TIMBRE = [[784, 0, 0.14], [988, 0.13, 0.14], [784, 0.3, 0.14], [988, 0.43, 0.22]];

function opcionesProductos(elegido) {
  const porCat = new Map();
  for (const p of productos) porCat.set(p.categoria, [...(porCat.get(p.categoria) ?? []), p]);
  return `<option value="">Elige el producto…</option>` + [...porCat].map(([cat, lista]) =>
    `<optgroup label="${esc(cat)}">${lista.map((p) => `<option value="${p.id}" ${p.id === elegido ? 'selected' : ''}>${esc(p.nombre)} · ${cop(p.precio)}</option>`).join('')}</optgroup>`).join('');
}

function pintarPedidos() {
  const pendientes = pedidos.filter((p) => p.estado === 'PENDIENTE');
  const atendidos = pedidos.filter((p) => p.estado !== 'PENDIENTE').reverse();
  $('#n-pedidos').hidden = pendientes.length === 0;
  $('#n-pedidos').textContent = pendientes.length;
  // La banda se queda mientras haya pedidos sin atender y no se esté mirando la pestaña.
  const enPedidos = !$('#vista-pedidos').hidden;
  $('#banda-pedidos').hidden = enPedidos || pendientes.length === 0;
  if (pendientes.length) {
    const mesas = [...new Set(pendientes.map(quienPide))];
    $('#banda-texto').textContent = pendientes.length === 1
      ? `Nuevo pedido de ${mesas[0]} esperando respuesta`
      : `${pendientes.length} pedidos esperando respuesta (${mesas.join(', ')})`;
  }
  if (!enPedidos) return;
  $('#lista-pedidos').innerHTML = pendientes.length
    ? pendientes.map((p) => {
        let total = 0;
        const lineas = p.lineas.map((l) => {
          const elegido = eleccion.get(l.id) ?? l.productoId;
          const prod = porId(elegido);
          if (prod) total += prod.precio * l.cantidad;
          const marca = eleccion.has(l.id) ? '' : l.origen === 'aprendido' ? '<span class="pago-pill p-efectivo">Conocido</span>' : l.origen === 'sugerido' ? '<span class="pago-pill p-mixto">Revisa</span>' : '';
          return `<div class="linea-pedido">
            <div><b>${l.cantidad} ×</b> ${esc(l.nombre)}${l.detalle ? ` <b class="detalle-carta">${esc(l.detalle)}</b>` : ''} <span class="tenue chico">· ${esc(l.grupo)}${l.restaurante ? ` · ${esc(l.restaurante)}` : ''} · ${cop(l.precioCarta)} en la carta</span> ${marca}</div>
            <select data-linea="${l.id}" aria-label="Producto del POS para ${esc(l.nombre)}">${opcionesProductos(elegido)}</select>
          </div>`;
        }).join('');
        const domicilios = (p.domicilios ?? []).map((d, i) => {
          const marcado = !sinDomicilio.has(`${p.id}:${i}`);
          if (marcado) total += d.precio;
          return `<label class="domicilio-pedido"><input type="checkbox" data-domicilio="${p.id}:${i}" ${marcado ? 'checked' : ''}>
            <span>${esc(d.nombre)} <span class="tenue chico">· ${esc(d.restaurante)}</span></span><b>${cop(d.precio)}</b></label>`;
        }).join('');
        const completo = p.lineas.every((l) => porId(eleccion.get(l.id) ?? l.productoId));
        const quien = quienPide(p);
        const destino = cuentaDe(p);
        const nombreCuenta = destino ? destino.nombre : quien;
        const opciones = `<option value="nueva" ${destino ? '' : 'selected'}>Cuenta nueva: ${esc(quien)}</option>`
          + cuentas.map((c) => `<option value="${c.id}" ${destino?.id === c.id ? 'selected' : ''}>${esc(c.nombre)} · ${cop(c.total)}</option>`).join('');
        return `<article class="pedido" data-pedido="${p.id}">
          <header><span><b>${esc(quien)}</b>${p.cliente && p.mesa ? `<span class="donde"> · ${esc(p.mesa)}</span>` : ''}</span><span class="tenue">${hora(p.creadoEn)} · ${haceCuanto(p.creadoEn)}</span></header>
          ${p.nota ? `<p class="nota-pedido">“${esc(p.nota)}”</p>` : ''}
          ${lineas}
          ${domicilios ? `<div class="domicilios"><span class="tenue chico">Domicilio (lo paga el cliente; desmarca si no aplica)</span>${domicilios}</div>` : ''}
          <label class="cuenta-pedido">Cargar a
            <select data-cuenta-pedido="${p.id}" aria-label="Cuenta para el pedido de ${esc(quien)}">${opciones}</select>
          </label>
          <footer>
            <span>Total con precios del POS: <b>${cop(total)}</b></span>
            <span class="acciones">
              <button type="button" class="btn" data-rechazar="${p.id}">Rechazar</button>
              <button type="button" class="btn primario" data-aceptar="${p.id}" ${completo ? '' : 'disabled'}>Aceptar y cargar a ${esc(nombreCuenta)}</button>
            </span>
          </footer>
        </article>`;
      }).join('')
    : '<p class="vacio">No hay pedidos por atender. Cuando alguien pida desde la carta, aparecerá aquí con un timbre.</p>';
  $('#titulo-atendidos').hidden = $('#panel-atendidos').hidden = atendidos.length === 0;
  $('#tabla-atendidos').innerHTML = atendidos.map((p) => `<tr>
    <td>${hora(p.creadoEn)}</td><td>${esc(quienPide(p))}${p.cliente && p.mesa ? ` <span class="tenue chico">· ${esc(p.mesa)}</span>` : ''}</td>
    <td>${esc(p.lineas.map((l) => `${l.cantidad} × ${l.nombre}${l.detalle ? ` (${l.detalle})` : ''}`).join(', '))}</td>
    <td>${p.estado === 'ACEPTADO' ? '<span class="pago-pill p-efectivo">Cargado a la cuenta</span>' : '<span class="pago-pill p-anulada">Rechazado</span>'}</td></tr>`).join('');
}

async function vigilarPedidos() {
  try {
    pedidos = await api('GET', '/api/pedidos-mesa');
    const pendientes = pedidos.filter((p) => p.estado === 'PENDIENTE');
    if (pendientesVistos) {
      const nuevos = pendientes.filter((p) => !pendientesVistos.has(p.id));
      if (nuevos.length) {
        const nombres = nuevos.map(quienPide);
        if (sonidoPedidos) {
          tocar(TIMBRE, 0.25);
          // Los nombres no están grabados: la voz dice "Nuevo pedido" y el nombre se ve en pantalla.
          setTimeout(() => (nuevos.length === 1
            ? anunciar(nuevos[0].cliente ? ['nuevo-pedido'] : [`pedido-${claveVoz(nombres[0])}`, 'nuevo-pedido'], nuevos[0].cliente ? 'Nuevo pedido' : `Nuevo pedido, ${nombres[0]}`)
            : anunciar(['pedidos-nuevos'], `${nuevos.length} pedidos nuevos`)), 750);
        }
      }
    }
    pendientesVistos = new Set(pendientes.map((p) => p.id));
    // No se repinta mientras alguien elige un producto en una lista (la banda sí se actualiza).
    if (!document.activeElement?.matches('#lista-pedidos select')) pintarPedidos();
    else $('#banda-pedidos').hidden = !$('#vista-pedidos').hidden || pendientes.length === 0;
  } catch { /* sin conexión: se reintenta */ }
}

$('#lista-pedidos').onchange = (e) => {
  const cp = e.target.closest('[data-cuenta-pedido]');
  if (cp) {
    cuentaPedido.set(Number(cp.dataset.cuentaPedido), cp.value === 'nueva' ? 'nueva' : Number(cp.value));
    return pintarPedidos();
  }
  const d = e.target.closest('[data-domicilio]');
  if (d) {
    if (d.checked) sinDomicilio.delete(d.dataset.domicilio);
    else sinDomicilio.add(d.dataset.domicilio);
    return pintarPedidos();
  }
  const s = e.target.closest('[data-linea]');
  if (!s) return;
  if (s.value) eleccion.set(Number(s.dataset.linea), Number(s.value));
  else eleccion.delete(Number(s.dataset.linea));
  pintarPedidos();
};
$('#lista-pedidos').onclick = async (e) => {
  const aceptar = e.target.closest('[data-aceptar]');
  const rechazar = e.target.closest('[data-rechazar]');
  const id = Number((aceptar ?? rechazar)?.dataset.aceptar ?? (aceptar ?? rechazar)?.dataset.rechazar);
  const p = pedidos.find((x) => x.id === id);
  if (!p) return;
  try {
    if (rechazar) {
      if (!(await confirmar(`¿Rechazar el pedido de ${quienPide(p)}? No se carga a ninguna cuenta.`, 'Rechazar'))) return;
      await api('POST', `/api/pedidos-mesa/${id}/rechazar`);
      aviso('Pedido rechazado');
    } else {
      aceptar.disabled = true;
      const r = await api('POST', `/api/pedidos-mesa/${id}/aceptar`, {
        lineas: p.lineas.map((l) => ({ id: l.id, productoId: eleccion.get(l.id) ?? l.productoId })),
        domicilios: (p.domicilios ?? []).filter((_, i) => !sinDomicilio.has(`${p.id}:${i}`)).map((d) => d.productoId),
        ...(cuentaDe(p) ? { cuentaId: cuentaDe(p).id } : { cuentaNombre: quienPide(p) }),
      });
      for (const l of p.lineas) eleccion.delete(l.id);
      cuentaPedido.delete(p.id);
      if (sonidoPedidos) tocar(CAMPANITA, 0.18);
      aviso(`Cargado a ${r.cuenta}`);
      cargarCuentas().catch(() => {});
    }
  } catch (err) {
    aviso(err.message, true);
  }
  await vigilarPedidos();
};

// ---------- Lo que el negocio tiene habilitado (Administración → Ajustes) ----------
const habilitado = (m) => !ajustes?.metodosPago || ajustes.metodosPago.includes(m);
function aplicarAjustes() {
  const metodos = ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'].filter(habilitado);
  for (const b of document.querySelectorAll('#metodos [data-metodo]')) b.hidden = !habilitado(b.dataset.metodo);
  $('#metodos').style.gridTemplateColumns = `repeat(${metodos.length}, 1fr)`;
  for (const el of document.querySelectorAll('[data-parte]')) el.closest('label').hidden = !habilitado(el.dataset.parte);
  // Con un solo método no hay nada que dividir.
  $('#dividir').hidden = metodos.length < 2;
  if (!habilitado(metodo)) metodo = metodos[0];
  for (const [m, ids] of [['EFECTIVO', ['#hoy-EFECTIVO']], ['TARJETA', ['#hoy-TARJETA', '#caja-tarjeta']], ['TRANSFERENCIA', ['#hoy-TRANSFERENCIA', '#caja-transferencia']]]) {
    for (const id of ids) $(id).closest('.kpi').hidden = !habilitado(m);
  }
  $('a.cambiar-area[href="/cocina"]').hidden = ajustes?.comandas === false;
  pintarCarrito();
}

// ---------- Avisos de cocina ----------
// Cada pocos segundos se mira el tablero: cuando un pedido queda listo, la caja se entera.
let listasVistas = null;
async function vigilarComandas() {
  try {
    const listas = (await api('GET', '/api/comandas?estacion=TODAS')).filter((c) => c.estado === 'LISTA');
    $('#n-listas').hidden = listas.length === 0;
    $('#n-listas').textContent = listas.length;
    if (listasVistas) {
      const nuevas = listas.filter((c) => !listasVistas.has(c.id));
      if (nuevas.length) {
        const nombres = nuevas.map((c) => `${c.referencia || `Venta N.º ${c.ventaId}`} (${c.estacion === 'BAR' ? 'bar' : 'cocina'})`);
        aviso(`Listo para entregar: ${nombres.join(', ')}`);
      }
    }
    listasVistas = new Set(listas.map((c) => c.id));
  } catch { /* sin conexión: se reintenta en la próxima vuelta */ }
}

(async () => {
  yo = await iniciarSesionUi();
  // Permiso de abonar cambiado en Administración: se toma sin volver a entrar.
  document.addEventListener('sesion-actualizada', () => pintarAbonos());
  // Cierre ciego: el vendedor no ve totales en dinero de la caja ni del día.
  document.body.classList.toggle('vendedor', yo.rol !== 'ADMIN');
  await Promise.all([cargarCaja(), cargarCuentas(), api('GET', '/api/ajustes').then((a) => { ajustes = a; }).catch(() => {})]);
  $('#ir-admin').hidden = yo.rol !== 'ADMIN';
  pintarSonidoVenta();
  pintarSonidoPedidos();
  aplicarAjustes();
  // Pantalla de cocina: solo si el negocio la usa.
  if (ajustes?.comandas !== false) {
    vigilarComandas();
    setInterval(vigilarComandas, 10000);
  }
  vigilarPedidos();
  setInterval(vigilarPedidos, 8000);
  iniciarPestanas((vista) => {
    pintarCarrito();
    if (pedidos.length) pintarPedidos();
    const cargar = { nueva: () => Promise.all([cargarProductos(), cargarCaja()]).then(pintarFrecuentes), pedidos: async () => { if (!productos.length) await cargarProductos(); pintarPedidos(); await vigilarPedidos(); }, cuentas: cargarCuentas, hoy: cargarHoy, caja: cargarVistaCaja };
    cargar[vista]().catch((err) => aviso(err.message, true));
  });
})();
