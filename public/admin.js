// Área de administración: productos, inventario, usuarios y reportes.
let yo = null;
let productos = [];
let usuarios = [];
let editandoId = null; // producto en edición (null = nuevo)
let movimientoDe = null; // producto del movimiento de inventario

const TIPOS = { ENTRADA: 'Entrada', SALIDA: 'Salida', AJUSTE: 'Ajuste', VENTA: 'Venta', ANULACION: 'Anulación' };
const ESTACIONES = { COCINA: 'Cocina', BAR: 'Bar' };

/** Envía un formulario de diálogo: muestra el error dentro o cierra al terminar. */
function alEnviar(dlg, accion) {
  const error = $('.error', dlg);
  $('form', dlg).onsubmit = async (e) => {
    e.preventDefault();
    const boton = e.submitter;
    if (boton) boton.disabled = true;
    error.hidden = true;
    try {
      await accion();
      dlg.close();
    } catch (err) {
      error.textContent = err.message;
      error.hidden = false;
    }
    if (boton) boton.disabled = false;
  };
}
function abrir(dlg) {
  $('.error', dlg).hidden = true;
  dlg.showModal();
}
for (const b of document.querySelectorAll('[data-cerrar]')) b.onclick = () => b.closest('dialog').close();

// ---------- Productos ----------
async function cargarProductos() {
  productos = await api('GET', '/api/productos?todos=1');
  pintarProductos();
  $('#lista-categorias').innerHTML = [...new Set(productos.map((p) => p.categoria))]
    .map((c) => `<option value="${esc(c)}">`).join('');
}

function pintarProductos() {
  const q = $('#buscar-producto').value.trim().toLowerCase();
  const lista = productos.filter((p) => !q || `${p.nombre} ${p.categoria}`.toLowerCase().includes(q));
  $('#tabla-productos').innerHTML = lista.length
    ? lista.map((p) => `<tr>
        <td><b>${esc(p.nombre)}</b>${p.seVende ? '' : ' <span class="etiqueta gris">Insumo</span>'}${ajustesAdmin?.comandas !== false && ESTACIONES[p.estacion] ? ` <span class="etiqueta">${ESTACIONES[p.estacion]}</span>` : ''}</td>
        <td>${esc(p.categoria)}</td>
        <td class="num">${cop(p.precio)}</td>
        <td>${p.controlaStock ? `${p.stock} und.` : '<span class="tenue">No lleva</span>'}</td>
        <td><span class="etiqueta ${p.activo ? '' : 'gris'}">${p.activo ? 'Activo' : 'Inactivo'}</span></td>
        <td class="acciones">
          <button class="btn mini" data-editar="${p.id}">Editar</button>
        </td></tr>`).join('')
    : `<tr><td colspan="6" class="vacio">${productos.length ? 'Ningún producto coincide con la búsqueda.' : 'Aún no hay productos. Crea el primero.'}</td></tr>`;
}
$('#buscar-producto').oninput = pintarProductos;

function abrirProducto(p) {
  editandoId = p?.id ?? null;
  $('#borrar-producto').hidden = !p;
  $('#titulo-producto').textContent = p ? 'Editar producto' : 'Nuevo producto';
  $('#p-nombre').value = p?.nombre ?? '';
  $('#p-categoria').value = p?.categoria ?? '';
  $('#p-precio').value = p?.precio ?? '';
  $('#p-vende').checked = p?.seVende ?? true;
  $('#p-stock').checked = p?.controlaStock ?? false;
  $('#p-estacion').value = p?.estacion ?? 'NINGUNA';
  $('#p-activo').checked = p?.activo ?? true;
  abrir($('#dlg-producto'));
}

$('#nuevo-producto').onclick = () => abrirProducto(null);
$('#tabla-productos').onclick = (e) => {
  const b = e.target.closest('[data-editar]');
  if (b) abrirProducto(productos.find((p) => p.id === Number(b.dataset.editar)));
};
// Borrar solo desde el diálogo: para sacar un producto de la caja basta con desactivarlo.
$('#borrar-producto').onclick = async () => {
  const p = productos.find((x) => x.id === editandoId);
  if (!p || !(await confirmar(`¿Borrar "${p.nombre}"? Esta acción no se puede deshacer. Si ya tiene ventas, mejor desactívalo.`, 'Borrar'))) return;
  try {
    await api('DELETE', `/api/productos/${p.id}`);
    $('#dlg-producto').close();
    aviso('Producto borrado');
    await cargarProductos();
  } catch (err) {
    aviso(err.message, true);
  }
};
alEnviar($('#dlg-producto'), async () => {
  const precio = Number($('#p-precio').value);
  if (!Number.isInteger(precio) || precio < 0) throw new Error('El precio debe ser un número entero, sin decimales.');
  const datos = {
    nombre: $('#p-nombre').value,
    categoria: $('#p-categoria').value,
    precio,
    seVende: $('#p-vende').checked,
    controlaStock: $('#p-stock').checked,
    estacion: $('#p-estacion').value,
    activo: $('#p-activo').checked,
  };
  if (editandoId) await api('PUT', `/api/productos/${editandoId}`, datos);
  else await api('POST', '/api/productos', datos);
  aviso('Producto guardado');
  await cargarProductos();
});

// ---------- Inventario ----------
async function cargarInventario() {
  const [, movimientos] = await Promise.all([cargarProductos(), api('GET', '/api/inventario/movimientos')]);
  const conStock = productos.filter((p) => p.controlaStock);
  $('#tabla-stock').innerHTML = conStock.length
    ? conStock.map((p) => `<tr>
        <td><b>${esc(p.nombre)}</b><br><span class="tenue chico">${esc(p.categoria)}${p.activo ? '' : ' · Inactivo'}</span></td>
        <td class="num"><b>${p.stock}</b>${p.stock <= 0 ? ' <span class="etiqueta rojo">Agotado</span>' : ''}</td>
        <td class="acciones"><button class="btn mini" data-mover="${p.id}">Registrar movimiento</button></td></tr>`).join('')
    : '<tr><td colspan="3" class="vacio">Ningún producto lleva inventario. Actívalo al editar el producto.</td></tr>';
  $('#tabla-movimientos').innerHTML = movimientos.length
    ? movimientos.map((m) => `<tr>
        <td class="chico">${esc(fechaHora(m.creadoEn))}<br><span class="tenue">${esc(m.usuario.nombre)}</span></td>
        <td>${esc(m.producto.nombre)}${m.nota ? `<br><span class="tenue chico">${esc(m.nota)}</span>` : ''}${m.ventaId ? `<br><span class="tenue chico">Venta N.º ${m.ventaId}</span>` : ''}</td>
        <td>${TIPOS[m.tipo]}</td>
        <td class="num">${m.cantidad > 0 ? '+' : ''}${m.cantidad}</td>
        <td class="num">${m.stockResultante}</td></tr>`).join('')
    : '<tr><td colspan="5" class="vacio">Sin movimientos todavía.</td></tr>';
}

function etiquetaCantidad() {
  $('#m-etiqueta').textContent = $('#m-tipo').value === 'AJUSTE' ? 'Stock real contado' : 'Unidades';
}
$('#m-tipo').onchange = etiquetaCantidad;
$('#tabla-stock').onclick = (e) => {
  const b = e.target.closest('button[data-mover]');
  if (!b) return;
  movimientoDe = productos.find((p) => p.id === Number(b.dataset.mover));
  $('#titulo-movimiento').textContent = `${movimientoDe.nombre} · stock ${movimientoDe.stock}`;
  $('#m-tipo').value = 'ENTRADA';
  $('#m-cantidad').value = '';
  $('#m-nota').value = '';
  etiquetaCantidad();
  abrir($('#dlg-movimiento'));
};
alEnviar($('#dlg-movimiento'), async () => {
  const cantidad = Number($('#m-cantidad').value);
  if (!Number.isInteger(cantidad)) throw new Error('La cantidad debe ser un número entero.');
  await api('POST', '/api/inventario/movimientos', {
    productoId: movimientoDe.id,
    tipo: $('#m-tipo').value,
    cantidad,
    nota: $('#m-nota').value.trim(),
  });
  aviso('Movimiento registrado');
  await cargarInventario();
});

// ---------- Cajas ----------
let cajas = [];
let cajaACerrar = null;
async function cargarCajas() {
  cajas = await api('GET', '/api/cajas');
  $('#tabla-cajas').innerHTML = filasCajas(cajas, true);
}
$('#tabla-cajas').onclick = (e) => {
  const cerrar = e.target.closest('[data-cerrar-caja]');
  const fila = e.target.closest('tr[data-caja]');
  const c = fila && cajas.find((x) => x.id === Number(fila.dataset.caja));
  if (!c) return;
  if (!cerrar) {
    $('#ticket').innerHTML = htmlCuadre(c);
    return $('#dlg-ticket').showModal();
  }
  cajaACerrar = c;
  $('#titulo-cierre').textContent = `Cerrar caja N.º ${c.id} · ${c.usuario.nombre}`;
  $('#esperado-cierre').textContent = `Efectivo esperado: ${cop(c.cuadre.efectivoEsperado)} (base ${cop(c.cuadre.base)} + ventas en efectivo ${cop(c.cuadre.efectivo)}).`;
  $('#form-cierre').reset();
  abrir($('#dlg-cierre'));
};
$('#imprimir').onclick = () => window.print();
alEnviar($('#dlg-cierre'), async () => {
  const efectivoContado = leerPesos($('#c-contado')) ?? NaN;
  if (!Number.isInteger(efectivoContado) || efectivoContado < 0) throw new Error('El efectivo contado debe ser un número entero.');
  const cerrada = await api('POST', `/api/caja/${cajaACerrar.id}/cerrar`, { efectivoContado, nota: $('#c-nota').value.trim() });
  await cargarCajas();
  $('#ticket').innerHTML = htmlCuadre(cerrada);
  $('#dlg-ticket').showModal();
});

// ---------- Usuarios ----------
async function cargarUsuarios() {
  usuarios = await api('GET', '/api/usuarios');
  $('#tabla-usuarios').innerHTML = usuarios.map((u) => `<tr>
      <td><b>${esc(u.nombre)}</b></td><td>${esc(u.usuario)}</td><td>${ROLES[u.rol]}</td>
      <td>${u.rol === 'ADMIN' ? '<span class="tenue chico">Siempre</span>'
        : u.rol === 'COCINA' ? '<span class="tenue chico">—</span>'
        : `<label class="check chico"><input type="checkbox" data-abonar="${u.id}" ${u.puedeAbonar ? 'checked' : ''}> Puede abonar</label>`}</td>
      <td><span class="etiqueta ${u.activo ? '' : 'gris'}">${u.activo ? 'Activo' : 'Inactivo'}</span></td>
      <td class="acciones"><button class="btn mini" data-clave="${u.id}">Contraseña</button> ${u.id === yo.id
        ? '<span class="tenue chico">Tu usuario</span>'
        : `<button class="btn mini" data-usuario="${u.id}">${u.activo ? 'Desactivar' : 'Activar'}</button>`}</td></tr>`).join('');
}
$('#nuevo-usuario').onclick = () => {
  $('#form-usuario').reset();
  abrir($('#dlg-usuario'));
};
$('#tabla-usuarios').onchange = async (e) => {
  const c = e.target.closest('[data-abonar]');
  if (!c) return;
  try {
    await api('PUT', `/api/usuarios/${c.dataset.abonar}`, { puedeAbonar: c.checked });
    aviso(c.checked ? 'Ahora puede registrar abonos' : 'Ya no puede registrar abonos');
    await cargarUsuarios();
  } catch (err) {
    c.checked = !c.checked;
    aviso(err.message, true);
  }
};
let usuarioClave = null;
alEnviar($('#dlg-clave'), async () => {
  if ($('#c-clave').value !== $('#c-clave2').value) throw new Error('Las dos contraseñas no coinciden');
  await api('PUT', `/api/usuarios/${usuarioClave.id}`, { clave: $('#c-clave').value });
  if (usuarioClave.id === yo.id) { location.href = '/login'; return; }
  aviso(`Contraseña de ${usuarioClave.nombre} cambiada`);
});
$('#tabla-usuarios').onclick = async (e) => {
  const c = e.target.closest('[data-clave]');
  if (c) {
    usuarioClave = usuarios.find((x) => x.id === Number(c.dataset.clave));
    $('#form-clave').reset();
    $('#titulo-clave').textContent = `Contraseña de ${usuarioClave.nombre}`;
    $('#nota-clave').textContent = usuarioClave.id === yo.id ? 'Después tendrás que ingresar de nuevo.' : 'Si tiene el POS abierto, tendrá que ingresar de nuevo.';
    return abrir($('#dlg-clave'));
  }
  const b = e.target.closest('button[data-usuario]');
  const u = b && usuarios.find((x) => x.id === Number(b.dataset.usuario));
  if (!u) return;
  if (u.activo && !(await confirmar(`¿Desactivar a ${u.nombre}? No podrá ingresar hasta que lo actives de nuevo.`, 'Desactivar'))) return;
  try {
    await api('PUT', `/api/usuarios/${u.id}`, { activo: !u.activo });
    await cargarUsuarios();
  } catch (err) {
    aviso(err.message, true);
  }
};
alEnviar($('#dlg-usuario'), async () => {
  await api('POST', '/api/usuarios', {
    nombre: $('#u-nombre').value,
    usuario: $('#u-usuario').value,
    clave: $('#u-clave').value,
    rol: $('#u-rol').value,
    puedeAbonar: $('#u-abonar').checked,
  });
  aviso('Usuario creado');
  await cargarUsuarios();
});

// ---------- Reportes ----------
async function cargarReporte() {
  const rango = `desde=${$('#desde').value}&hasta=${$('#hasta').value}`;
  const [r, cl] = await Promise.all([api('GET', `/api/reportes?${rango}`), api('GET', `/api/clientes?${rango}`)]);
  $('#exportar-clientes').href = `/api/clientes/exportar?${rango}`;
  pintarClientes(cl);
  // La exportación usa exactamente el rango que se está viendo.
  $('#exportar-resumen').href = `/api/reportes/exportar?tipo=resumen&${rango}`;
  $('#exportar-detalle').href = `/api/reportes/exportar?tipo=detalle&${rango}`;
  $('#exportar-gastos').href = `/api/reportes/exportar?tipo=gastos&${rango}`;
  $('#rep-total').textContent = cop(r.total);
  $('#rep-ventas').textContent = r.ventas;
  // Comparación con el mismo número de días justo antes.
  const ticket = r.ventas ? Math.round(r.total / r.ventas) : 0;
  const ticketAnt = r.anterior.ventas ? Math.round(r.anterior.total / r.anterior.ventas) : 0;
  // En los egresos subir es malo: `menosEsMejor` invierte el color.
  const delta = (el, ahora, antes, menosEsMejor = false) => {
    if (!antes) { el.textContent = 'Sin datos del período anterior'; el.className = 'delta'; return; }
    const pct = Math.round(((ahora - antes) / Math.abs(antes)) * 100);
    el.textContent = `${pct > 0 ? '+' : ''}${pct} % frente al período anterior`;
    const bien = menosEsMejor ? pct < 0 : pct > 0;
    el.className = `delta ${pct === 0 ? '' : bien ? 'sube' : 'baja'}`;
  };
  $('#rep-ticket').textContent = cop(ticket);
  delta($('#rep-total-delta'), r.total, r.anterior.total);
  delta($('#rep-ventas-delta'), r.ventas, r.anterior.ventas);
  delta($('#rep-ticket-delta'), ticket, ticketAnt);
  pintarTendencia(r);
  $('#rep-descuentos').textContent = cop(r.descuentos);
  $('#rep-anuladas').textContent = `${r.anuladas.ventas} · ${cop(r.anuladas.total)}`;
  $('#rep-abonos').textContent = cop(r.abonos?.total ?? 0);
  $('#rep-abonos-n').textContent = r.abonos?.cantidad ? `${r.abonos.cantidad} ${r.abonos.cantidad === 1 ? 'abono' : 'abonos'} · se cobran al cerrar la cuenta` : 'Ninguno en el rango';
  $('#rep-gastos').textContent = cop(r.gastos?.total ?? 0);
  $('#rep-gastos-n').textContent = r.gastos?.cantidad ? `${r.gastos.cantidad} ${r.gastos.cantidad === 1 ? 'factura' : 'facturas'} · salida de plata` : 'Ninguno en el rango';
  pintarEgresos(r, delta);
  // Barra por día relativa al mejor día; por método, a su parte del total.
  const mejorDia = Math.max(1, ...r.porDia.map((d) => d.total));
  const medidor = (parte, todo) => `<div class="medidor"><i style="width:${Math.round((parte / todo) * 100)}%"></i></div>`;
  $('#rep-dias').innerHTML = r.porDia.length
    ? r.porDia.map((d) => `<tr><td>${esc(diaLargo(d.dia))}${medidor(d.total, mejorDia)}</td><td class="num">${d.ventas}</td><td class="num"><b>${cop(d.total)}</b></td></tr>`).join('')
    : '<tr><td colspan="3" class="vacio">No hubo ventas en este rango.</td></tr>';
  $('#rep-metodos').innerHTML = r.porMetodo.length
    ? r.porMetodo.map((m) => `<tr><td>${METODOS[m.metodo]} <span class="tenue chico">· ${Math.round((m.total / Math.max(1, r.total)) * 100)} %</span>${medidor(m.total, Math.max(1, r.total))}</td><td class="num">${m.ventas}</td><td class="num"><b>${cop(m.total)}</b></td></tr>`).join('')
    : '<tr><td colspan="3" class="vacio">No hubo ventas en este rango.</td></tr>';
  $('#rep-productos').innerHTML = ranking(r.porProducto, (p) => `${esc(p.nombre)}<br><span class="tenue chico">${esc(p.categoria)}</span>`, (p) => p.cantidad);
  $('#rep-categorias').innerHTML = ranking(r.porCategoria, (c) => esc(c.categoria), (c) => c.cantidad);
  $('#rep-vendedores').innerHTML = ranking(r.porVendedor, (v) => esc(v.nombre), (v) => v.ventas);
}

/** Egresos: facturas con fecha en el período (pagadas o no), frente a lo vendido. */
function pintarEgresos(r, delta) {
  const e = r.egresos;
  const facturas = (n) => `${n} ${n === 1 ? 'factura' : 'facturas'}`;
  $('#rep-egresos').textContent = cop(e.total);
  delta($('#rep-egresos-delta'), e.total, e.anterior.total, true);
  const margen = r.total - e.total, margenAnt = r.anterior.total - e.anterior.total;
  $('#rep-margen').textContent = cop(margen);
  $('#rep-margen').classList.toggle('negativo', margen < 0);
  delta($('#rep-margen-delta'), margen, r.anterior.total || e.anterior.total ? margenAnt : 0);
  $('#rep-por-pagar').textContent = cop(e.porPagar);
  $('#rep-iva').textContent = e.iva ? `IVA de las facturas: ${cop(e.iva)}` : facturas(e.facturas);
  $('#rep-egresos-nota').textContent = e.facturas
    ? `${facturas(e.facturas)} con fecha en el período, pagadas o por pagar. ${margen < 0 ? 'Se gastó más de lo que se vendió.' : `Por cada $100 vendidos se gastaron $${Math.round((e.total / Math.max(1, r.total)) * 100)}.`}`
    : 'No hay facturas de gastos con fecha en este período. Se registran en la pestaña Gastos.';
  const vacio = (txt) => `<tr><td colspan="3" class="vacio">${txt}</td></tr>`;
  const filas = (lista, nombre, cantidad) => (lista.length ? ranking(lista, nombre, cantidad) : vacio('No hay facturas en este rango.'));
  $('#rep-egresos-categorias').innerHTML = filas(e.porCategoria, (c) => esc(c.categoria), (c) => c.facturas);
  $('#rep-egresos-proveedores').innerHTML = filas(e.porProveedor, (p) => esc(p.proveedor), (p) => p.facturas);
  $('#rep-egresos-insumos').innerHTML = e.porInsumo.length
    ? ranking(e.porInsumo, (i) => `${esc(i.nombre)}<br><span class="tenue chico">${facturas(i.facturas)}</span>`, (i) => fmtCantidad(i.cantidad))
    : vacio(e.facturas ? 'Las facturas de este rango no tienen detalle por producto.' : 'No hay facturas en este rango.');
  $('#rep-sin-detalle').hidden = !(e.sinDetalle.facturas && e.porInsumo.length);
  $('#rep-sin-detalle').textContent = `Además, ${facturas(e.sinDetalle.facturas)} sin detalle por ${cop(e.sinDetalle.total)}.`;
}
const fmtCantidad = (n) => n.toLocaleString('es-CO', { maximumFractionDigits: 3 });

// ---------- Ventas por persona ----------
let clientes = [];
let clienteAbierto = null;
const CLIENTES_VISIBLES = 20;
function pintarClientes(r) {
  clientes = r.clientes;
  const tope = Math.max(1, ...clientes.map((c) => c.total));
  $('#rep-clientes-nota').textContent = [
    clientes.length > CLIENTES_VISIBLES ? `Los ${CLIENTES_VISIBLES} primeros de ${clientes.length}; el resto sale en Excel.` : '',
    clientes.some((c) => !c.id) ? 'Sin celular se suma por el nombre escrito: es aproximado.' : '',
    r.sinDatos.compras ? `${r.sinDatos.compras} ${r.sinDatos.compras === 1 ? 'venta' : 'ventas'} por ${cop(r.sinDatos.total)} sin nombre ni celular.` : '',
  ].filter(Boolean).join(' ');
  $('#rep-clientes').innerHTML = clientes.length
    ? clientes.slice(0, CLIENTES_VISIBLES).map((c, i) => `<tr class="clic" data-cliente="${i}" tabindex="0">
        <td><b>${esc(c.nombre ?? 'Sin nombre')}</b> <span class="tenue chico">${c.id ? esc(celularLegible(c.celular)) : '· sin celular'}</span><div class="medidor"><i style="width:${Math.round((c.total / tope) * 100)}%"></i></div></td>
        <td class="num">${c.visitas}</td><td class="num">${cop(Math.round(c.total / c.visitas))}</td>
        <td class="chico">${esc(diaLargo(c.ultima))}</td><td class="num"><b>${cop(c.total)}</b></td></tr>`).join('')
    : '<tr><td colspan="5" class="vacio">Aún no hay ventas con nombre o celular en este rango.</td></tr>';
}
async function abrirCliente(c) {
  clienteAbierto = c;
  $('#titulo-cliente').textContent = c.nombre ?? celularLegible(c.celular);
  $('#cl-nombre').value = c.nombre ?? '';
  // Sin celular no hay ficha que editar: solo el historial de ese nombre.
  for (const id of ['#lbl-cl-nombre', '#borrar-cliente', '#ok-cliente']) $(id).hidden = !c.id;
  $('#cl-nombre').disabled = !c.id;
  $('#cliente-resumen').textContent = c.id ? celularLegible(c.celular) : 'Sin celular: reúne las ventas con ese nombre, que podrían ser de varias personas.';
  $('#cliente-historial').innerHTML = '<p class="tenue">Cargando…</p>';
  abrir($('#dlg-cliente'));
  const { ventas } = await api('GET', `/api/clientes/historial?${c.id ? `id=${c.id}` : `nombre=${encodeURIComponent(c.nombre)}`}`);
  if (clienteAbierto !== c) return;
  $('#cliente-historial').innerHTML = ventas.map((v) => `<div><span class="tenue chico">N.º ${v.id} · ${esc(fechaHora(v.creadaEn))}</span><b>${cop(v.total)}</b><span>${esc(v.productos)}</span></div>`).join('');
}
function filaCliente(e) {
  const tr = e.target.closest('[data-cliente]');
  if (tr) abrirCliente(clientes[Number(tr.dataset.cliente)]).catch((err) => aviso(err.message, true));
}
$('#rep-clientes').onclick = filaCliente;
$('#rep-clientes').onkeydown = (e) => { if (e.key === 'Enter') filaCliente(e); };
alEnviar($('#dlg-cliente'), async () => {
  await api('PUT', `/api/clientes/${clienteAbierto.id}`, { nombre: $('#cl-nombre').value });
  aviso('Nombre guardado');
  await cargarReporte();
});
$('#borrar-cliente').onclick = async () => {
  const c = clienteAbierto;
  $('#dlg-cliente').close();
  if (!(await confirmar(`¿Borrar el celular de ${c.nombre ?? 'este cliente'}? Sus ventas se conservan, pero ya no quedan unidas a un número. No se puede deshacer.`, 'Borrar celular'))) return;
  try {
    await api('DELETE', `/api/clientes/${c.id}`);
    aviso('Celular borrado');
    await cargarReporte();
  } catch (err) {
    aviso(err.message, true);
  }
};

/** Columnas por día de todo el rango (los días sin ventas quedan en cero). */
function pintarTendencia(r) {
  const porDia = new Map(r.porDia.map((d) => [d.dia, d]));
  const dias = [];
  for (let d = r.desde; d <= r.hasta && dias.length < 370; d = sumarDias(d, 1)) dias.push(porDia.get(d) ?? { dia: d, ventas: 0, total: 0 });
  const tope = Math.max(1, ...dias.map((d) => d.total));
  const mejor = dias.reduce((m, d) => (d.total > m.total ? d : m), dias[0]);
  $('#rep-mejor').textContent = mejor && mejor.total ? `Mejor día: ${diaLargo(mejor.dia)} · ${cop(mejor.total)}` : '';
  $('#rep-tendencia').setAttribute('aria-label', `Ventas por día del ${r.desde} al ${r.hasta}`);
  $('#rep-tendencia').innerHTML = dias.map((d) => `<span class="col" title="${esc(diaLargo(d.dia))}: ${cop(d.total)} · ${d.ventas} ventas"><i style="height:${Math.max(d.total ? 4 : 0, Math.round((d.total / tope) * 100))}%"></i></span>`).join('');
}

/** Tabla ordenada de mayor a menor, con barra relativa al primero. */
function ranking(filas, nombre, cantidad) {
  const tope = Math.max(1, ...filas.map((f) => f.total));
  return filas.length
    ? filas.map((f) => `<tr><td>${nombre(f)}<div class="medidor"><i style="width:${Math.round((f.total / tope) * 100)}%"></i></div></td><td class="num">${cantidad(f)}</td><td class="num"><b>${cop(f.total)}</b></td></tr>`).join('')
    : '<tr><td colspan="3" class="vacio">No hubo ventas en este rango.</td></tr>';
}

function rangoRapido(nombre) {
  const hoy = hoyIso();
  const rangos = {
    hoy: [hoy, hoy],
    ayer: [sumarDias(hoy, -1), sumarDias(hoy, -1)],
    semana: [sumarDias(hoy, -6), hoy],
    mes: [`${hoy.slice(0, 8)}01`, hoy],
  };
  [$('#desde').value, $('#hasta').value] = rangos[nombre];
  marcarRango(nombre);
}
function marcarRango(nombre) {
  for (const b of document.querySelectorAll('#rangos button')) b.setAttribute('aria-pressed', b.dataset.rango === nombre);
}
$('#rangos').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  rangoRapido(b.dataset.rango);
  cargarReporte().catch((err) => aviso(err.message, true));
};
$('#desde').onchange = $('#hasta').onchange = () => {
  marcarRango(null);
  if ($('#desde').value && $('#hasta').value) cargarReporte().catch((err) => aviso(err.message, true));
};
$('#form-reporte').onsubmit = (e) => {
  e.preventDefault();
  cargarReporte().catch((err) => aviso(err.message, true));
};

// ---------- Ajustes ----------
/** Oculta lo que el negocio no usa: estación de cocina y rol de cocina si no hay comandas. */
let ajustesAdmin = null;
function aplicarAjustes(a) {
  ajustesAdmin = a;
  $('#lbl-estacion').hidden = !a.comandas;
  $('#u-rol option[value=COCINA]').hidden = !a.comandas;
}
function pintarPrevia() {
  const url = $('#a-resena-url').value.trim();
  const previa = htmlResena({ resenaUrl: url, resenaTexto: $('#a-resena-texto').value.trim() || '¿Cómo te fue? Escanea y califica tu experiencia' });
  $('#previa-resena').innerHTML = previa || '<p class="vacio">Sin enlace: el ticket no lleva QR.</p>';
}
async function cargarAjustes() {
  const a = await api('GET', '/api/ajustes');
  $('#a-resena-url').value = a.resenaUrl ?? '';
  $('#a-resena-texto').value = a.resenaTexto;
  $('#a-noche').value = a.domicilioNocheDesde;
  $('#a-descuento-max').value = a.descuentoMaxVendedor;
  for (const c of document.querySelectorAll('#a-metodos input')) c.checked = a.metodosPago.includes(c.value);
  $('#a-comandas').checked = a.comandas;
  aplicarAjustes(a);
  pintarCopia();
  cargarInicio().catch(() => {});
  $('#error-ajustes').hidden = true;
  pintarPrevia();
}
// Se recuerda en este equipo, para saber si hoy ya se bajó.
function pintarCopia() {
  let cuando = null;
  try { cuando = localStorage.getItem('admin.copia'); } catch { /* sin almacenamiento */ }
  $('#copia-ultima').textContent = cuando ? `Última descarga en este equipo: ${fechaHora(cuando)}` : 'Aún no se ha descargado en este equipo.';
}
/** Descarga la copia completa o lanza el error (si se corta, no queda un archivo a medias). */
async function bajarCopia() {
  const r = await fetch('/api/copia').catch(() => { throw new Error('No hay conexión con el servidor. Intenta de nuevo.'); });
  if (r.status === 401) { location.href = '/login?vencida=1'; throw new Error('Sesión vencida'); }
  if (!r.ok) throw new Error((await r.json().catch(() => null))?.error || 'No se pudo preparar la copia');
  const datos = await r.blob().catch(() => { throw new Error('La descarga se cortó. Intenta de nuevo.'); });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(datos);
  a.download = `riovivo-copia-${hoyIso()}.json.gz`;
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  try { localStorage.setItem('admin.copia', new Date().toISOString()); } catch { /* sin almacenamiento */ }
  pintarCopia();
}
$('#descargar-copia').onclick = async () => {
  const boton = $('#descargar-copia');
  boton.disabled = true;
  boton.textContent = 'Preparando…';
  try {
    await bajarCopia();
    aviso('Copia descargada. Súbela a tu carpeta privada.');
  } catch (err) {
    aviso(err.message, true);
  } finally {
    boton.disabled = false;
    boton.textContent = 'Descargar copia';
  }
};

// Empezar desde cero: solo antes de abrir (el servidor lo cierra 48 horas después de usarlo).
let inicio = null;
async function cargarInicio() {
  inicio = await api('GET', '/api/inicio');
  $('#panel-inicio').hidden = !inicio.disponible;
  $('#inicio-estado').textContent = inicio.hasta
    ? `Ya se usó. Se puede repetir hasta el ${fechaHora(inicio.hasta)}; después desaparece.`
    : 'Úsalo cuando termine el ensayo. Se puede repetir durante 48 horas y después desaparece.';
}
$('#abrir-inicio').onclick = async () => {
  try {
    await cargarInicio();
  } catch (err) {
    return aviso(err.message, true);
  }
  if (!inicio.disponible) return;
  const n = (c, uno, varios) => `${c} ${c === 1 ? uno : varios}`;
  $('#inicio-detalle').textContent = `Se borran ${n(inicio.ventas, 'venta', 'ventas')}, ${n(inicio.cuentas, 'cuenta abierta', 'cuentas abiertas')}, ${n(inicio.gastos, 'gasto', 'gastos')} y ${n(inicio.clientes, 'cliente', 'clientes')}, además de cajas, abonos, pedidos y movimientos de inventario. No se puede deshacer desde el POS.`;
  $('#inicio-frase').textContent = inicio.frase;
  $('#form-inicio').reset();
  abrir($('#dlg-inicio'));
};
alEnviar($('#dlg-inicio'), async () => {
  const frase = $('#inicio-texto').value;
  if (frase.trim().toUpperCase() !== inicio.frase) throw new Error(`Escribe ${inicio.frase} para confirmar.`);
  await bajarCopia();
  await api('POST', '/api/inicio', { frase });
  aviso('Listo: el POS quedó en cero. Revisa el inventario antes de abrir.');
  await cargarInicio();
});
$('#a-resena-url').oninput = pintarPrevia;
$('#probar-enlace').onclick = () => {
  const url = $('#a-resena-url').value.trim();
  if (!/^https?:\/\//.test(url)) return aviso('Escribe primero un enlace que empiece por https://', true);
  window.open(url, '_blank', 'noopener');
};
$('#a-resena-texto').oninput = pintarPrevia;
$('#form-ajustes').onsubmit = async (e) => {
  e.preventDefault();
  try {
    await api('PUT', '/api/ajustes', { resenaUrl: $('#a-resena-url').value.trim(), resenaTexto: $('#a-resena-texto').value.trim(), domicilioNocheDesde: $('#a-noche').value,
      metodosPago: [...document.querySelectorAll('#a-metodos input:checked')].map((c) => c.value),
      comandas: $('#a-comandas').checked,
      descuentoMaxVendedor: $('#a-descuento-max').value });
    $('#error-ajustes').hidden = true;
    aviso('Ajustes guardados');
    await cargarAjustes();
  } catch (err) {
    $('#error-ajustes').textContent = err.message;
    $('#error-ajustes').hidden = false;
  }
};

campoPesos($('#c-contado'));

// ---------- Gastos ----------
let gastos = { pendientes: [], gastos: [] };
let editandoGasto = null;
let fotoGasto; // undefined = sin cambio; null = quitarla; "data:…" = nueva
let cajasAbiertas = [];
const hoyCo = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const fechaCorta = (dia) => (dia ? new Date(`${dia}T12:00:00-05:00`).toLocaleDateString('es-CO', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');

function contarGastos(d) {
  const n = d.resumen.vencidos;
  $('#n-gastos').hidden = n === 0;
  $('#n-gastos').textContent = n;
  $('#n-gastos').title = n ? `${n} ${n === 1 ? 'factura vencida' : 'facturas vencidas'}` : '';
}

async function cargarGastos() {
  if (!$('#g-desde').value) { $('#g-hasta').value = hoyCo(); $('#g-desde').value = `${hoyCo().slice(0, 8)}01`; }
  gastos = await api('GET', `/api/gastos?desde=${$('#g-desde').value}&hasta=${$('#g-hasta').value}`);
  contarGastos(gastos);
  const r = gastos.resumen;
  $('#g-total').textContent = cop(r.total);
  $('#g-total-n').textContent = r.facturas ? `${r.facturas} ${r.facturas === 1 ? 'factura' : 'facturas'}, pagadas o por pagar` : 'Ninguna en estas fechas';
  $('#g-pendiente').textContent = cop(r.pendiente);
  $('#g-pendiente-n').textContent = gastos.pendientes.length ? `${gastos.pendientes.length} ${gastos.pendientes.length === 1 ? 'factura' : 'facturas'}` : 'Nada pendiente';
  $('#g-vencidos').textContent = r.vencidos;
  $('#g-proximos').textContent = r.proximos;
  $('#g-pagado').textContent = cop(r.pagado);
  const totalCat = gastos.porCategoria.reduce((s, c) => s + c.total, 0);
  $('#gasto-categorias').innerHTML = gastos.porCategoria.length
    ? gastos.porCategoria.map((c) => {
        const pct = (c.total / totalCat) * 100;
        return `<div class="gasto-cat"><span><b>${esc(c.categoria)}</b> <span class="tenue chico">${c.cantidad} ${c.cantidad === 1 ? 'factura' : 'facturas'}${c.porPagar ? ` · ${cop(c.porPagar)} por pagar` : ''}</span></span>
          <span class="num"><b>${cop(c.total)}</b> <span class="tenue chico">${pct < 1 ? '<1' : Math.round(pct)} %</span></span>
          <i aria-hidden="true"><i style="width:${pct}%"></i></i></div>`;
      }).join('')
    : '<p class="vacio">No hay facturas en estas fechas.</p>';
  const hoy = hoyCo();
  const enSiete = sumarDias(hoy, 7);
  const titulo = (g) => `<b>${esc(g.proveedor)}</b>${g.nit ? ` <span class="tenue chico">NIT ${esc(g.nit)}</span>` : ''}<br><span class="tenue chico">${g.categoria ? `${esc(g.categoria)} · ` : ''}${esc(g.concepto)}${g.lineas?.length ? ` · ${g.lineas.length} ${g.lineas.length === 1 ? 'producto' : 'productos'}` : ''}${g.nota ? ` · ${esc(g.nota)}` : ''}</span>`;
  const foto = (g) => (g.fotoTipo ? `<button type="button" class="btn mini" data-foto="${g.id}">Foto</button>` : '');
  $('#tabla-pendientes').innerHTML = gastos.pendientes.length
    ? gastos.pendientes.map((g) => {
        const estado = !g.vence ? '' : g.vence < hoy ? '<span class="etiqueta rojo">Vencida</span>' : g.vence <= enSiete ? '<span class="etiqueta naranja">Pronto</span>' : '';
        return `<tr><td>${titulo(g)}</td><td>${esc(g.numero ?? '—')}</td><td>${fechaCorta(g.fecha)}</td>
          <td>${fechaCorta(g.vence)} ${estado}</td><td class="num"><b>${cop(g.valor)}</b></td>
          <td class="acciones">${foto(g)}<button type="button" class="btn mini" data-editar-gasto="${g.id}">Editar</button><button type="button" class="btn mini primario" data-pagar="${g.id}">Pagar</button><button type="button" class="btn mini" data-anular-gasto="${g.id}">Anular</button></td></tr>`;
      }).join('')
    : '<tr><td colspan="6" class="vacio">No hay facturas por pagar.</td></tr>';
  const como = (g) => (g.estado === 'ANULADO' ? '<span class="etiqueta gris">Anulado</span>'
    : `${METODOS[g.metodoPago] ?? ''}${g.caja ? `<br><span class="tenue chico">Del cajón de ${esc(g.caja.usuario.nombre)} (caja ${g.caja.id})</span>` : ''}`);
  $('#tabla-gastos').innerHTML = gastos.gastos.length
    ? gastos.gastos.map((g) => `<tr class="${g.estado === 'ANULADO' ? 'anulada' : ''}"><td>${titulo(g)}</td><td>${esc(g.numero ?? '—')}</td>
        <td>${g.pagadoEn ? esc(fechaHora(g.pagadoEn)) : fechaCorta(g.fecha)}${g.pagadoPor ? `<br><span class="tenue chico">${esc(g.pagadoPor.nombre)}</span>` : ''}</td>
        <td>${como(g)}</td><td class="num"><b class="${g.estado === 'ANULADO' ? 'tachado' : ''}">${cop(g.valor)}</b></td>
        <td class="acciones">${foto(g)}${g.estado === 'PAGADO' ? `<button type="button" class="btn mini" data-editar-gasto="${g.id}">Editar</button><button type="button" class="btn mini" data-anular-gasto="${g.id}">Anular</button>` : ''}</td></tr>`).join('')
    : '<tr><td colspan="6" class="vacio">No hay gastos pagados en estas fechas.</td></tr>';
  $('#lista-proveedores').innerHTML = [...new Set([...gastos.pendientes, ...gastos.gastos].map((g) => g.proveedor))]
    .map((p) => `<option value="${esc(p)}">`).join('');
  // Para el detalle: lo ya comprado antes y los productos e insumos del catálogo.
  if (!productos.length) productos = await api('GET', '/api/productos?todos=1').catch(() => []);
  const insumos = new Set([...gastos.pendientes, ...gastos.gastos].flatMap((g) => (g.lineas ?? []).map((l) => l.descripcion)));
  for (const p of productos) if (p.activo) insumos.add(p.nombre);
  $('#lista-insumos').innerHTML = [...insumos].sort((a, b) => a.localeCompare(b, 'es')).map((n) => `<option value="${esc(n)}">`).join('');
}

/** Campos del pago: método y, si es efectivo, de qué caja abierta salió. */
async function pintarCamposPago(cont) {
  try {
    cajasAbiertas = (await api('GET', '/api/cajas')).filter((c) => c.estado === 'ABIERTA');
  } catch { cajasAbiertas = []; }
  const metodos = ['EFECTIVO', 'TRANSFERENCIA', 'TARJETA'];
  cont.innerHTML = `<label>Cómo se pagó
      <select data-pago-metodo>${metodos.map((m) => `<option value="${m}" ${m === 'TRANSFERENCIA' ? 'selected' : ''}>${METODOS[m]}</option>`).join('')}</select>
    </label>
    <label data-pago-caja-lbl hidden>¿Salió del cajón?
      <select data-pago-caja>
        <option value="">No, salió de otro lado (caja fuerte, bolsillo…)</option>
        ${cajasAbiertas.map((c) => `<option value="${c.id}">Sí, del cajón de ${esc(c.usuario.nombre)} (caja ${c.id})</option>`).join('')}
      </select>
    </label>`;
  const metodo = $('[data-pago-metodo]', cont);
  metodo.onchange = () => { $('[data-pago-caja-lbl]', cont).hidden = metodo.value !== 'EFECTIVO' || !cajasAbiertas.length; };
  metodo.onchange();
}
const leerCamposPago = (cont) => {
  const metodo = $('[data-pago-metodo]', cont).value;
  const caja = metodo === 'EFECTIVO' ? $('[data-pago-caja]', cont).value : '';
  return { metodo, ...(caja ? { cajaId: Number(caja) } : {}) };
};

/** Foto reducida en el navegador (máximo 1600 px, JPG) para no subir fotos de varios MB. */
function reducirFoto(archivo) {
  return new Promise((resolver, rechazar) => {
    const img = new Image();
    img.onload = () => {
      const escala = Math.min(1, 1600 / Math.max(img.width, img.height));
      const lienzo = document.createElement('canvas');
      lienzo.width = Math.round(img.width * escala);
      lienzo.height = Math.round(img.height * escala);
      lienzo.getContext('2d').drawImage(img, 0, 0, lienzo.width, lienzo.height);
      URL.revokeObjectURL(img.src);
      resolver(lienzo.toDataURL('image/jpeg', 0.75));
    };
    img.onerror = () => rechazar(new Error('No se pudo leer la imagen'));
    img.src = URL.createObjectURL(archivo);
  });
}

let categoriaGasto = null;
let categoriaAMano = false;
function pintarCategoriasGasto() {
  $('#g-categorias').innerHTML = (gastos.categorias ?? [])
    .map((c) => `<button type="button" data-categoria="${esc(c)}" aria-pressed="${c === categoriaGasto}">${esc(c)}</button>`).join('');
}
$('#g-categorias').onclick = (e) => {
  const b = e.target.closest('[data-categoria]');
  if (!b) return;
  categoriaGasto = b.dataset.categoria;
  categoriaAMano = true;
  pintarCategoriasGasto();
};
// Proveedor conocido: se propone la categoría de su última factura.
$('#g-proveedor').addEventListener('input', () => {
  if (categoriaAMano) return;
  const p = $('#g-proveedor').value.trim().toLowerCase();
  const previo = [...gastos.pendientes, ...gastos.gastos].filter((g) => g.categoria && g.proveedor.toLowerCase() === p).sort((a, b) => b.id - a.id)[0];
  categoriaGasto = previo?.categoria ?? null;
  pintarCategoriasGasto();
});

// ---------- Detalle de la factura ----------
// Cada línea: producto o insumo, cantidad (admite "2,5") y costo unitario. Su suma es el subtotal.
let lineasGasto = [];
const leerCantidad = (v) => {
  let t = String(v).trim();
  if (t === '') return null;
  // "2,5" o "1.250,5" (coma decimal); "2.5" también vale, salvo "1.000" (miles).
  t = t.includes(',') || /^\d{1,3}(\.\d{3})+$/.test(t) ? t.replace(/\./g, '').replace(',', '.') : t;
  return Number(t);
};
const totalLinea = (l) => {
  const c = leerCantidad(l.cantidad);
  return c > 0 && l.costo !== null ? Math.round(c * l.costo) : 0;
};
const subtotalLineas = () => lineasGasto.reduce((s, l) => s + totalLinea(l), 0);

function pintarLineas() {
  $('#g-lineas').innerHTML = lineasGasto.map((l, i) => `<div class="linea-gasto" data-linea="${i}">
      <label class="desc">Producto o insumo <input type="text" data-campo="descripcion" maxlength="120" list="lista-insumos" required autocomplete="off" value="${esc(l.descripcion)}"></label>
      <label class="cant">Cantidad <input type="text" data-campo="cantidad" inputmode="decimal" required autocomplete="off" value="${esc(l.cantidad)}"></label>
      <label class="costo">Costo unitario <input type="text" data-campo="costo" inputmode="numeric" required autocomplete="off" placeholder="0"></label>
      <span class="total-linea"><span class="tenue chico">Total</span><b class="num" data-total>${cop(totalLinea(l))}</b></span>
      <button type="button" class="texto-btn quitar" data-quitar="${i}" aria-label="Quitar ${esc(l.descripcion || 'esta línea')}">Quitar</button>
    </div>`).join('');
  for (const el of document.querySelectorAll('#g-lineas [data-campo=costo]')) {
    campoPesos(el);
    ponerPesos(el, lineasGasto[Number(el.closest('[data-linea]').dataset.linea)].costo);
  }
  $('#g-lineas-ayuda').hidden = lineasGasto.length > 0;
  $('#g-agregar-linea').textContent = lineasGasto.length ? 'Agregar otro' : 'Agregar producto o insumo';
  pintarTotalesFactura();
}

/** Con detalle, el total se calcula (subtotal + IVA); sin él, se escribe. */
function pintarTotalesFactura() {
  const conLineas = lineasGasto.length > 0;
  const subtotal = subtotalLineas();
  $('#g-subtotal-fila').hidden = !conLineas;
  $('#g-subtotal').textContent = cop(subtotal);
  $('#g-valor').readOnly = conLineas;
  if (conLineas) ponerPesos($('#g-valor'), subtotal + (leerPesos($('#g-iva')) ?? 0));
  const iva = leerPesos($('#g-iva'));
  $('#g-total-ayuda').textContent = conLineas ? 'Se calcula con el detalle y el IVA.'
    : iva ? `El IVA va incluido en el total: base ${cop(Math.max(0, (leerPesos($('#g-valor')) ?? 0) - iva))}.` : '';
}

$('#g-agregar-linea').onclick = () => {
  lineasGasto.push({ descripcion: '', cantidad: '1', costo: null });
  pintarLineas();
  $('#g-lineas .linea-gasto:last-child [data-campo=descripcion]').focus();
};
$('#g-lineas').addEventListener('input', (e) => {
  const fila = e.target.closest('[data-linea]');
  if (!fila) return;
  const l = lineasGasto[Number(fila.dataset.linea)];
  const campo = e.target.dataset.campo;
  l[campo] = campo === 'costo' ? leerPesos(e.target) : e.target.value;
  $('[data-total]', fila).textContent = cop(totalLinea(l));
  pintarTotalesFactura();
});
$('#g-lineas').addEventListener('click', (e) => {
  const b = e.target.closest('[data-quitar]');
  if (!b) return;
  lineasGasto.splice(Number(b.dataset.quitar), 1);
  pintarLineas();
});
campoPesos($('#g-iva'));
$('#g-iva').addEventListener('input', pintarTotalesFactura);
$('#g-valor').addEventListener('input', pintarTotalesFactura);
// IVA a partir de la tasa: sobre el subtotal si hay detalle; si no, incluido en el total escrito.
$('#g-tasas').onclick = (e) => {
  const b = e.target.closest('[data-tasa]');
  if (!b) return;
  const tasa = Number(b.dataset.tasa) / 100;
  const total = leerPesos($('#g-valor')) ?? 0;
  const iva = !tasa ? null : lineasGasto.length ? Math.round(subtotalLineas() * tasa) : Math.round(total - total / (1 + tasa));
  ponerPesos($('#g-iva'), iva);
  pintarTotalesFactura();
};

function abrirGasto(g) {
  categoriaGasto = g?.categoria ?? null;
  categoriaAMano = Boolean(g);
  pintarCategoriasGasto();
  editandoGasto = g ?? null;
  fotoGasto = undefined;
  $('#form-gasto').reset();
  $('#titulo-gasto').textContent = g ? 'Editar gasto' : 'Registrar gasto';
  $('#g-proveedor').value = g?.proveedor ?? '';
  $('#g-nit').value = g?.nit ?? '';
  ponerPesos($('#g-iva'), g?.iva ?? null);
  lineasGasto = (g?.lineas ?? []).map((l) => ({ descripcion: l.descripcion, cantidad: String(l.cantidad).replace('.', ','), costo: l.costoUnitario }));
  $('#g-concepto').value = g?.concepto ?? '';
  $('#g-valor').value = g ? '' : '';
  if (g) ponerPesos($('#g-valor'), g.valor);
  $('#g-numero').value = g?.numero ?? '';
  $('#g-fecha').value = g?.fecha ?? hoyCo();
  $('#g-vence').value = g?.vence ?? '';
  $('#g-nota').value = g?.nota ?? '';
  $('#g-vista').hidden = !g?.fotoTipo;
  if (g?.fotoTipo) $('#g-vista').src = `/api/gastos/${g.id}/foto?v=${Date.now()}`;
  $('#g-quitar-foto').hidden = !g?.fotoTipo;
  // Solo al registrar se puede marcar de una vez como pagado.
  $('#g-ya-pagado-lbl').hidden = Boolean(g);
  $('#g-pago').hidden = true;
  $('#g-pago').innerHTML = '';
  pintarLineas();
  abrir($('#dlg-gasto'));
}
$('#nuevo-gasto').onclick = () => abrirGasto(null);
campoPesos($('#g-valor'));
$('#g-plazos').onclick = (e) => {
  const b = e.target.closest('[data-plazo]');
  if (!b) return;
  $('#g-vence').value = b.dataset.plazo === '0' ? '' : sumarDias($('#g-fecha').value || hoyCo(), Number(b.dataset.plazo));
};
$('#g-ya-pagado').onchange = async () => {
  $('#g-pago').hidden = !$('#g-ya-pagado').checked;
  if ($('#g-ya-pagado').checked) await pintarCamposPago($('#g-pago'));
};
$('#g-foto').onchange = async () => {
  const archivo = $('#g-foto').files[0];
  if (!archivo) return;
  try {
    fotoGasto = await reducirFoto(archivo);
    $('#g-vista').src = fotoGasto;
    $('#g-vista').hidden = false;
    $('#g-quitar-foto').hidden = false;
  } catch (err) {
    aviso(err.message, true);
  }
};
$('#g-quitar-foto').onclick = () => {
  fotoGasto = null;
  $('#g-foto').value = '';
  $('#g-vista').hidden = true;
  $('#g-quitar-foto').hidden = true;
};
alEnviar($('#dlg-gasto'), async () => {
  if (!categoriaGasto) throw new Error('Elige la categoría del gasto');
  const lineas = lineasGasto.map((l, i) => {
    const cantidad = leerCantidad(l.cantidad);
    if (!(cantidad > 0)) throw new Error(`Línea ${i + 1}: escribe una cantidad mayor que cero`);
    return { descripcion: l.descripcion, cantidad, costoUnitario: l.costo ?? 0 };
  });
  const datos = {
    proveedor: $('#g-proveedor').value,
    nit: $('#g-nit').value,
    lineas,
    iva: leerPesos($('#g-iva')),
    concepto: $('#g-concepto').value,
    categoria: categoriaGasto,
    numero: $('#g-numero').value,
    valor: leerPesos($('#g-valor')) ?? 0,
    fecha: $('#g-fecha').value,
    vence: $('#g-vence').value,
    nota: $('#g-nota').value,
  };
  if (fotoGasto !== undefined) datos.foto = fotoGasto ?? '';
  if (editandoGasto) {
    await api('PUT', `/api/gastos/${editandoGasto.id}`, datos);
    aviso('Gasto actualizado');
  } else {
    if ($('#g-ya-pagado').checked) datos.pago = leerCamposPago($('#g-pago'));
    await api('POST', '/api/gastos', datos);
    aviso(datos.pago ? 'Gasto registrado como pagado' : 'Factura guardada como pendiente');
  }
  await cargarGastos();
});

let pagandoGasto = null;
alEnviar($('#dlg-pagar-gasto'), async () => {
  await api('POST', `/api/gastos/${pagandoGasto.id}/pagar`, leerCamposPago($('#pg-pago')));
  aviso('Factura marcada como pagada');
  await cargarGastos();
});

document.querySelector('#vista-gastos').onclick = async (e) => {
  const busca = (id) => [...gastos.pendientes, ...gastos.gastos].find((g) => g.id === Number(id));
  const b = e.target.closest('button');
  if (!b) return;
  try {
    if (b.dataset.editarGasto) return abrirGasto(busca(b.dataset.editarGasto));
    if (b.dataset.pagar) {
      pagandoGasto = busca(b.dataset.pagar);
      $('#titulo-pagar-gasto').textContent = `Pagar ${cop(pagandoGasto.valor)} a ${pagandoGasto.proveedor}`;
      await pintarCamposPago($('#pg-pago'));
      return abrir($('#dlg-pagar-gasto'));
    }
    if (b.dataset.foto) {
      const g = busca(b.dataset.foto);
      $('#titulo-foto-gasto').textContent = `${g.proveedor} · ${cop(g.valor)}`;
      $('#foto-gasto-grande').src = `/api/gastos/${g.id}/foto`;
      return $('#dlg-foto-gasto').showModal();
    }
    if (b.dataset.anularGasto) {
      const g = busca(b.dataset.anularGasto);
      if (!(await confirmar(`¿Anular el gasto de ${g.proveedor} por ${cop(g.valor)}? Deja de contar en los totales.`, 'Anular gasto'))) return;
      await api('POST', `/api/gastos/${g.id}/anular`);
      aviso('Gasto anulado');
      await cargarGastos();
    }
  } catch (err) {
    aviso(err.message, true);
  }
};
for (const id of ['#g-desde', '#g-hasta']) $(id).onchange = () => cargarGastos().catch((err) => aviso(err.message, true));

(async () => {
  yo = await iniciarSesionUi();
  rangoRapido('mes');
  api('GET', '/api/ajustes').then((a) => { aplicarAjustes(a); pintarProductos(); }).catch(() => {});
  const cargar = { productos: cargarProductos, inventario: cargarInventario, cajas: cargarCajas, gastos: cargarGastos, usuarios: cargarUsuarios, reportes: cargarReporte, ajustes: cargarAjustes };
  // El contador de facturas vencidas se ve desde cualquier pestaña.
  api('GET', '/api/gastos').then(contarGastos).catch(() => {});
  iniciarPestanas((vista) => cargar[vista]().catch((err) => aviso(err.message, true)));
})();
