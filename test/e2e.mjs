// Prueba de punta a punta contra el servidor en marcha (npm run dev) con los datos del seed.
// Uso: npm run test:e2e   (crea un producto y un vendedor de prueba y los deja inactivos)
import { gunzipSync } from 'node:zlib';
const B = process.env.POS_URL || 'http://localhost:3100';
let fallas = 0;
const ok = (c, m, extra = '') => { console.log(`${c ? 'OK   ' : 'FALLA'} ${m} ${extra}`); if (!c) fallas++; };
function cliente() {
  let cookie = '';
  return async (metodo, url, cuerpo, extra = {}) => {
    const r = await fetch(B + url, { method: metodo, redirect: 'manual',
      headers: { ...(cuerpo ? { 'Content-Type': 'application/json' } : {}), ...(cookie ? { cookie } : {}), ...extra },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined });
    const sc = r.headers.get('set-cookie'); if (sc) cookie = sc.split(';')[0];
    const t = await r.text();
    let d = null; try { d = JSON.parse(t); } catch {}
    return { s: r.status, d, t, loc: r.headers.get('location'), ct: r.headers.get('content-type') || '' };
  };
}
const anon = cliente(), admin = cliente(), caja = cliente(), otro = cliente();
ok((await anon('GET', '/api/productos')).s === 401, 'API sin sesión → 401');
ok((await admin('POST', '/api/login', { usuario: 'admin', clave: 'admin1234' })).s === 200, 'login admin');
ok((await caja('POST', '/api/login', { usuario: 'caja', clave: 'caja1234' })).s === 200, 'login vendedor');
// Las pruebas usan los tres métodos y la cocina: se habilitan aquí y al final se deja como estaba.
const ajustesOriginales = (await admin('GET', '/api/ajustes')).d;
const restaurarAjustes = () => admin('PUT', '/api/ajustes', { ...ajustesOriginales, resenaUrl: ajustesOriginales.resenaUrl ?? '' });
await admin('PUT', '/api/ajustes', { ...ajustesOriginales, resenaUrl: ajustesOriginales.resenaUrl ?? '', metodosPago: ['EFECTIVO', 'TARJETA', 'TRANSFERENCIA'], comandas: true, descuentoMaxVendedor: 100 });
ok((await caja('GET', '/admin')).loc === '/ventas', 'vendedor en /admin → vuelve a /ventas');
const nu = 'e2e' + Date.now();
const uOtro = (await admin('POST', '/api/usuarios', { usuario: nu, nombre: 'Vendedor E2E', clave: 'clave-e2e-123', rol: 'VENDEDOR' })).d;
await otro('POST', '/api/login', { usuario: nu, clave: 'clave-e2e-123' });

const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date());
const reporte = async () => (await admin('GET', `/api/reportes?desde=${hoy}&hasta=${hoy}`)).d;
const actual = async (c) => (await c('GET', '/api/caja/actual')).d.caja;
const deAdmin = async (id) => (await admin('GET', '/api/cajas')).d.find((c) => c.id === id);
const stockDe = async (id) => (await admin('GET', '/api/productos?todos=1')).d.find((p) => p.id === id).stock;
const vender = (c, items, metodoPago, descuento = 0) => c('POST', '/api/ventas', { items, descuento, metodoPago, ...(descuento ? { motivoDescuento: 'Prueba E2E' } : {}) });

// Estado limpio: si quedó una caja abierta, se cierra.
for (const c of [caja, admin]) { const a = await actual(c); if (a) await c('POST', `/api/caja/${a.id}/cerrar`, { efectivoContado: 0 }); }

const np = (await admin('POST', '/api/productos', { nombre: 'E2E Jabón ' + nu, categoria: 'E2E ' + nu, precio: 20000, activo: true, seVende: true, controlaStock: true })).d;
await admin('POST', '/api/inventario/movimientos', { productoId: np.id, tipo: 'ENTRADA', cantidad: 10 });
// Un servicio sin control de inventario (en el catálogo real, una experiencia del spa).
const masaje = (await caja('GET', '/api/productos')).d.find((p) => !p.controlaStock && p.precio > 0 && !p.nombre.startsWith('E2E'));
const rep0 = await reporte();

console.log('— Caja —');
ok((await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO')).s === 409, 'vender sin caja abierta → 409');
ok(await stockDe(np.id) === 10, 'la venta bloqueada no tocó el stock');
ok((await caja('POST', '/api/caja/abrir', { baseInicial: -1 })).s === 400, 'base negativa → 400');
ok((await caja('POST', '/api/caja/abrir', { baseInicial: 1000.5 })).s === 400, 'base decimal → 400');
const ab = await caja('POST', '/api/caja/abrir', { baseInicial: 100000 });
ok(ab.s === 201 && ab.d.estado === 'ABIERTA' && ab.d.cuadre.base === 100000, 'abrir caja con base 100.000');
ok(ab.d.cuadre.ciego === true && ab.d.cuadre.efectivoEsperado === undefined && ab.d.cuadre.efectivo === undefined, 'cierre ciego: el vendedor no recibe el efectivo esperado');
ok((await caja('POST', '/api/caja/abrir', { baseInicial: 5 })).s === 409, 'segunda caja del mismo usuario → 409');
const dobles = await Promise.all([otro('POST', '/api/caja/abrir', { baseInicial: 0 }), otro('POST', '/api/caja/abrir', { baseInicial: 0 })]);
ok(dobles.filter((r) => r.s === 201).length === 1 && dobles.filter((r) => r.s === 409).length === 1, 'dos aperturas simultáneas → solo una caja', `(${dobles.map((r) => r.s)})`);
const cid = ab.d.id;

ok((await vender(caja, [], 'EFECTIVO')).s === 400, 'venta vacía → 400');
ok((await vender(caja, [{ productoId: np.id, cantidad: 1.5 }], 'EFECTIVO')).s === 400, 'cantidad decimal → 400');
ok((await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'BITCOIN')).s === 400, 'método inválido → 400');
ok((await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO', 999999999)).s === 400, 'descuento mayor al subtotal → 400');
ok((await vender(caja, [{ productoId: np.id, cantidad: 11 }], 'EFECTIVO')).s === 409 && await stockDe(np.id) === 10, 'vender más que el stock → 409 y nada guardado');

const v1 = await vender(caja, [{ productoId: np.id, cantidad: 2 }], 'EFECTIVO');            // 40.000
const v2 = await vender(caja, [{ productoId: masaje.id, cantidad: 1 }], 'TARJETA');          // precio del masaje
const v3 = await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'TRANSFERENCIA');        // 20.000
const v4 = await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO', 5000);       // 15.000
const M = masaje.precio;
ok([v1, v2, v3, v4].every((v) => v.s === 201 && v.d.cajaId === cid && v.d.estado === 'ACTIVA'), '4 ventas ligadas a la caja abierta');
let q = (await deAdmin(cid)).cuadre;
ok(q.efectivo === 55000 && q.tarjeta === M && q.transferencia === 20000 && q.efectivoEsperado === 155000 && q.ventas === 4, 'cuadre en vivo separado por método');
ok(await stockDe(np.id) === 6, 'stock 10 → 6');

console.log('— Anulación —');
ok((await caja('POST', `/api/ventas/${v1.d.id}/anular`, { motivo: 'Cliente se arrepintió' })).s === 403, 'vendedor no puede anular → 403');
ok((await admin('POST', `/api/ventas/${v1.d.id}/anular`, { motivo: '' })).s === 400, 'anular sin motivo → 400');
ok((await admin('POST', '/api/ventas/99999999/anular', { motivo: 'No existe esta venta' })).s === 404, 'anular venta inexistente → 404');
const an = await admin('POST', `/api/ventas/${v1.d.id}/anular`, { motivo: 'Cliente se arrepintió' });
ok(an.s === 200 && an.d.estado === 'ANULADA' && an.d.motivoAnulacion === 'Cliente se arrepintió' && an.d.anuladaPor.nombre && an.d.anuladaEn, 'admin anula: queda ANULADA con quién, cuándo y motivo');
ok(await stockDe(np.id) === 8, 'anular repuso el inventario 6 → 8');
ok((await admin('POST', `/api/ventas/${v1.d.id}/anular`, { motivo: 'Segunda vez' })).s === 409, 'anular dos veces → 409');
const dobleAn = await Promise.all([1, 2].map(() => admin('POST', `/api/ventas/${v3.d.id}/anular`, { motivo: 'Anulación simultánea' })));
ok(dobleAn.filter((r) => r.s === 200).length === 1 && await stockDe(np.id) === 9, 'dos anulaciones simultáneas → una sola, stock repuesto una vez', `(${dobleAn.map((r) => r.s)})`);
const movs = (await admin('GET', '/api/inventario/movimientos')).d.filter((m) => m.productoId === np.id);
ok(movs.filter((m) => m.tipo === 'ANULACION').length === 2 && movs[0].stockResultante === 9, 'movimientos inversos de inventario registrados');
q = (await deAdmin(cid)).cuadre;
ok(q.efectivo === 15000 && q.transferencia === 0 && q.tarjeta === M && q.efectivoEsperado === 115000 && q.ventas === 2 && q.anuladas === 2 && q.totalAnulado === 60000, 'anuladas salen del cuadre de caja');
ok((await caja('GET', '/api/ventas')).d.ventas.some((v) => v.id === v1.d.id && v.estado === 'ANULADA'), 'sigue visible como anulada en ventas del día');

console.log('— Reportes —');
const rep1 = await reporte();
ok(rep1.total === rep0.total + M + 15000 && rep1.ventas === rep0.ventas + 2, 'ingresos del reporte excluyen anuladas', `(${rep0.total} → ${rep1.total})`);
ok(rep1.anuladas.ventas === rep0.anuladas.ventas + 2 && rep1.anuladas.total === rep0.anuladas.total + 60000, 'reporte informa lo anulado aparte');
const pp = rep1.porProducto.find((p) => p.id === np.id);
ok(pp && pp.cantidad === 1 && pp.total === 20000, 'por producto: cantidad y total', JSON.stringify(pp));
const pc = rep1.porCategoria.find((c) => c.categoria === 'E2E ' + nu);
ok(pc && pc.cantidad === 1 && pc.total === 20000, 'por categoría', JSON.stringify(pc));
const yoCaja = (await caja('GET', '/api/me')).d;
const pv1 = rep1.porVendedor.find((v) => v.id === yoCaja.id), pv0 = rep0.porVendedor.find((v) => v.id === yoCaja.id) ?? { ventas: 0, total: 0 };
ok(pv1.total === pv0.total + M + 15000 && pv1.ventas === pv0.ventas + 2, 'por vendedor');
const suma = (l) => l.reduce((s, x) => s + x.total, 0);
ok(suma(rep1.porVendedor) === rep1.total && suma(rep1.porMetodo) === rep1.total && suma(rep1.porDia) === rep1.total, 'día, método y vendedor suman el mismo total');
ok(suma(rep1.porProducto) === rep1.total + rep1.descuentos && suma(rep1.porCategoria) === suma(rep1.porProducto), 'productos y categorías (antes de descuento) = total + descuentos');
ok((await caja('GET', `/api/reportes?desde=${hoy}&hasta=${hoy}`)).s === 403, 'vendedor no ve reportes → 403');
const csvRes = await admin('GET', `/api/reportes/exportar?tipo=resumen&desde=${hoy}&hasta=${hoy}`);
ok(csvRes.s === 200 && csvRes.ct.startsWith('text/csv') && csvRes.t.includes('Total vendido;'), 'exporta el resumen en CSV para Excel');
const csvDet = await admin('GET', `/api/reportes/exportar?tipo=detalle&desde=${hoy}&hasta=${hoy}`);
ok(csvDet.s === 200 && csvDet.t.split(String.fromCharCode(13, 10))[0].includes('N.º venta;Fecha;Hora') && csvDet.t.includes(';Anulada;'), 'exporta el detalle, con las anuladas marcadas');
ok((await admin('GET', `/api/reportes/exportar?tipo=otro&desde=${hoy}&hasta=${hoy}`)).s === 400, 'tipo de exportación inválido → 400');
ok((await caja('GET', `/api/reportes/exportar?tipo=detalle&desde=${hoy}&hasta=${hoy}`)).s === 403, 'vendedor no exporta reportes → 403');

console.log('— Cierre y arqueo —');
ok((await otro('POST', `/api/caja/${cid}/cerrar`, { efectivoContado: 0 })).s === 403, 'vendedor no cierra la caja de otro → 403');
ok((await otro('GET', '/api/cajas')).d.every((c) => c.usuarioId === uOtro.id), 'vendedor solo lista sus cajas');
ok((await admin('GET', '/api/cajas')).d.some((c) => c.id === cid), 'admin ve las cajas de todos');
ok((await caja('POST', `/api/caja/${cid}/cerrar`, { efectivoContado: -5 })).s === 400, 'conteo negativo → 400');
ok((await caja('POST', `/api/caja/${cid}/cerrar`, {})).s === 400, 'cerrar sin conteo → 400');
const vHoy = (await caja('GET', '/api/ventas')).d;
ok(vHoy.ciego === true && vHoy.total === undefined && vHoy.ventas.length > 0, 'cierre ciego: el vendedor no recibe el total del día');
ok(typeof (await admin('GET', '/api/ventas')).d.total === 'number', 'el admin sí recibe el total del día');
const ciV = await caja('POST', `/api/caja/${cid}/cerrar`, { efectivoContado: 110000, nota: 'Faltó un billete' });
ok(ciV.s === 200 && ciV.d.estado === 'CERRADA' && ciV.d.diferencia === undefined && ciV.d.efectivoEsperado === undefined && ciV.d.cuadre.efectivoContado === 110000,
  'cierre ciego: al cerrar el vendedor solo ve lo que declaró');
const ci = { s: ciV.s, d: await deAdmin(cid) };
ok(ci.s === 200 && ci.d.estado === 'CERRADA' && ci.d.efectivoEsperado === 115000 && ci.d.efectivoContado === 110000 && ci.d.diferencia === -5000
  && ci.d.ventasEfectivo === 15000 && ci.d.ventasTarjeta === M && ci.d.ventasTransferencia === 0 && ci.d.cerradaPor.nombre, 'cierre guardado: esperado 115.000, contado 110.000, faltante 5.000');
ok((await caja('POST', `/api/caja/${cid}/cerrar`, { efectivoContado: 1 })).s === 409, 'cerrar dos veces → 409');
ok((await vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO')).s === 409, 'vender tras el cierre → 409');
ok(await actual(caja) === null, 'ya no hay caja actual');
await admin('POST', `/api/ventas/${v2.d.id}/anular`, { motivo: 'Devolución al día siguiente' });
const tras = (await admin('GET', '/api/cajas')).d.find((c) => c.id === cid);
ok(tras.ventasTarjeta === M && tras.diferencia === -5000 && tras.cuadre.tarjeta === M && tras.cuadre.anuladasTrasCierre.ventas === 1 && tras.cuadre.anuladasTrasCierre.total === M,
  'anular tras el cierre no reescribe el cuadre guardado y queda señalado');
ok((await reporte()).total === rep0.total + 15000, 'pero sí sale de los ingresos del reporte');

console.log('— Concurrencia —');
const c2 = (await caja('POST', '/api/caja/abrir', { baseInicial: 0 })).d;
const rafaga = await Promise.all([
  ...Array.from({ length: 4 }, () => vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO')),
  caja('POST', `/api/caja/${c2.id}/cerrar`, { efectivoContado: 0 }),
  ...Array.from({ length: 4 }, () => vender(caja, [{ productoId: np.id, cantidad: 1 }], 'EFECTIVO')),
]);
const pasaron = rafaga.filter((r) => r.s === 201).length;
const enCaja = (await caja('GET', '/api/ventas')).d.ventas.filter((v) => v.cajaId === c2.id && v.estado === 'ACTIVA');
ok(rafaga[4].s === 200 && (await deAdmin(c2.id)).ventasEfectivo === suma(enCaja) && enCaja.length === pasaron,
  'cierre contra ventas simultáneas: el cuadre incluye exactamente las que entraron', `(${pasaron} ventas; estados ${rafaga.map((r) => r.s)})`);
ok(rafaga.every((r) => [200, 201, 409].includes(r.s)), 'las que no entraron fueron rechazadas, sin errores 500');
const s = await stockDe(np.id);
ok(s === 9 - pasaron && s >= 0, 'stock coherente tras la ráfaga', `(${s})`);
await caja('POST', '/api/caja/abrir', { baseInicial: 0 });
const agotar = await Promise.all(Array.from({ length: s + 3 }, () => vender(caja, [{ productoId: np.id, cantidad: 1 }], 'TARJETA')));
ok(agotar.filter((r) => r.s === 201).length === s && await stockDe(np.id) === 0, `stock ${s} y ${s + 3} ventas simultáneas → pasan ${s}; stock final 0, nunca negativo`);

console.log('— Pago mixto, vuelto y referencia —');
const unMasaje = [{ productoId: masaje.id, cantidad: 1 }];
const mixto = (pagos, extra = {}) => otro('POST', '/api/ventas', { items: unMasaje, pagos, ...extra });
ok((await mixto([{ metodo: 'EFECTIVO', monto: 1000 }])).s === 400, 'pagos que no completan el total → 400');
ok((await mixto([{ metodo: 'EFECTIVO', monto: M }, { metodo: 'TARJETA', monto: 1 }])).s === 400, 'pagos que superan el total → 400');
ok((await mixto([{ metodo: 'TARJETA', monto: 1 }, { metodo: 'TARJETA', monto: M - 1 }])).s === 400, 'método repetido en el reparto → 400');
ok((await mixto([{ metodo: 'EFECTIVO', monto: 1000 }, { metodo: 'TARJETA', monto: M - 1000 }], { recibido: 500 })).s === 400, 'efectivo recibido menor a la parte en efectivo → 400');
ok((await otro('POST', '/api/ventas', { items: unMasaje, metodoPago: 'TARJETA', recibido: M })).s === 400, '"paga con" sin efectivo → 400');
const vm = await mixto([{ metodo: 'EFECTIVO', monto: 1000 }, { metodo: 'TARJETA', monto: M - 1000 }], { recibido: 5000, referencia: '  Cabaña 3 ' });
ok(vm.s === 201 && vm.d.metodoPago === 'MIXTO' && vm.d.pagos.length === 2 && vm.d.cambio === 4000 && vm.d.recibido === 5000 && vm.d.referencia === 'Cabaña 3',
  'venta mixta con vuelto y referencia', JSON.stringify({ s: vm.s, m: vm.d?.metodoPago, c: vm.d?.cambio }));
const ve = await otro('POST', '/api/ventas', { items: unMasaje, metodoPago: 'EFECTIVO', recibido: M + 7000 });
ok(ve.s === 201 && ve.d.cambio === 7000 && ve.d.pagos.length === 1, 'efectivo simple con vuelto');
const qo = (await deAdmin((await actual(otro)).id)).cuadre;
ok(qo.efectivo === 1000 + M && qo.tarjeta === M - 1000 && qo.efectivoEsperado === 1000 + M, 'la caja reparte la venta mixta por método (el vuelto no suma)', JSON.stringify(qo));
const repM = await reporte();
ok(suma(repM.porMetodo) === repM.total, 'reporte por método cuadra con ventas mixtas');
ok((await admin('GET', `/api/reportes/exportar?tipo=detalle&desde=${hoy}&hasta=${hoy}`)).t.includes('Cabaña 3'), 'el detalle exportado incluye la referencia');

console.log('— Cuentas abiertas —');
const nc = 'E2E Cabaña ' + nu;
ok((await otro('POST', '/api/cuentas', { nombre: '  ' })).s === 400, 'cuenta sin nombre → 400');
const cu = await otro('POST', '/api/cuentas', { nombre: nc, items: [{ productoId: masaje.id, cantidad: 1 }] });
ok(cu.s === 201 && cu.d.estado === 'ABIERTA' && cu.d.total === M, 'abrir cuenta con un consumo');
ok((await caja('POST', '/api/cuentas', { nombre: nc.toUpperCase() })).s === 409, 'dos cuentas abiertas con el mismo nombre → 409');
ok((await caja('POST', `/api/cuentas/${cu.d.id}/items`, { items: [{ productoId: masaje.id, cantidad: 2 }] })).d.total === 3 * M, 'otro vendedor carga consumos a la misma cuenta');
ok((await otro('POST', `/api/cuentas/${cu.d.id}/items`, { items: [{ productoId: np.id, cantidad: 1 }] })).s === 409, 'cargar sin stock → 409');
const cuCorr = await otro('PUT', `/api/cuentas/${cu.d.id}/items/${masaje.id}`, { cantidad: 2 });
ok(cuCorr.s === 200 && cuCorr.d.total === 2 * M && cuCorr.d.items.length === 1, 'corregir la cantidad de un consumo');
ok((await caja('GET', '/api/cuentas')).d.some((c) => c.id === cu.d.id), 'la cuenta aparece entre las abiertas');
ok((await caja('POST', `/api/cuentas/${cu.d.id}/cancelar`)).s === 403, 'vendedor no cancela una cuenta con consumos → 403');
ok((await admin('POST', `/api/cuentas/${cu.d.id}/cobrar`, { metodoPago: 'EFECTIVO' })).s === 409, 'cobrar sin caja abierta → 409');
ok((await otro('POST', `/api/cuentas/${cu.d.id}/cobrar`, { pagos: [{ metodo: 'EFECTIVO', monto: 1 }] })).s === 400, 'cobrar con pagos incompletos → 400');
ok((await otro('GET', `/api/cuentas/${cu.d.id}`)).d.estado === 'ABIERTA', 'tras un cobro fallido la cuenta sigue abierta');
const cobros = await Promise.all([1, 2].map(() => otro('POST', `/api/cuentas/${cu.d.id}/cobrar`, { metodoPago: 'TARJETA' })));
const cobro = cobros.find((r) => r.s === 201);
ok(cobro && cobros.filter((r) => r.s === 409).length === 1, 'dos cobros simultáneos de la misma cuenta → solo uno', `(${cobros.map((r) => r.s)})`);
ok(cobro.d.referencia === nc && cobro.d.total === 2 * M && cobro.d.items[0].cantidad === 2 && cobro.d.metodoPago === 'TARJETA', 'la venta lleva el nombre de la cuenta y sus consumos');
const cuFin = (await otro('GET', `/api/cuentas/${cu.d.id}`)).d;
ok(cuFin.estado === 'COBRADA' && cuFin.ventaId === cobro.d.id && !(await otro('GET', '/api/cuentas')).d.some((c) => c.id === cu.d.id), 'cuenta cobrada: ligada a la venta y fuera de las abiertas');
ok((await otro('POST', `/api/cuentas/${cu.d.id}/items`, { items: [{ productoId: masaje.id, cantidad: 1 }] })).s === 409, 'cargar a una cuenta cobrada → 409');
const vacia = (await caja('POST', '/api/cuentas', { nombre: nc })).d;
ok((await caja('POST', `/api/cuentas/${vacia.id}/cobrar`, { metodoPago: 'EFECTIVO' })).s === 400, 'cobrar una cuenta vacía → 400');
ok((await caja('POST', `/api/cuentas/${vacia.id}/cancelar`)).s === 200 && (await caja('GET', `/api/cuentas/${vacia.id}`)).d.estado === 'CANCELADA', 'el vendedor cancela una cuenta vacía');

console.log('— Ajustes: QR de reseñas —');
const ajustesAntes = (await admin('GET', '/api/ajustes')).d;
ok((await caja('PUT', '/api/ajustes', { resenaUrl: 'https://x.co' })).s === 403, 'vendedor no cambia ajustes → 403');
ok((await admin('PUT', '/api/ajustes', { resenaUrl: 'javascript:alert(1)' })).s === 400, 'enlace que no es http(s) → 400');
ok((await admin('PUT', '/api/ajustes', { resenaUrl: 'no es un enlace' })).s === 400, 'enlace inválido → 400');
const aj = await admin('PUT', '/api/ajustes', { resenaUrl: 'https://nfcloudco.com/r/E2E123', resenaTexto: 'Califícanos' });
ok(aj.s === 200 && aj.d.resenaUrl === 'https://nfcloudco.com/r/E2E123', 'admin guarda el enlace de reseñas');
ok((await caja('GET', '/api/ajustes')).d.resenaTexto === 'Califícanos', 'el vendedor lee el ajuste para el ticket');
ok((await admin('PUT', '/api/ajustes', { resenaUrl: '' })).d.resenaUrl === null, 'enlace vacío = sin QR');
await admin('PUT', '/api/ajustes', { resenaUrl: ajustesAntes.resenaUrl ?? '', resenaTexto: ajustesAntes.resenaTexto });

console.log('— Comandas de cocina y bar —');
const nuevoProd = (nombre, estacion) => admin('POST', '/api/productos', { nombre: `${nombre} ${nu}`, categoria: 'E2E ' + nu, precio: 10000, activo: true, seVende: true, controlaStock: false, estacion });
const plato = (await nuevoProd('E2E Plato', 'COCINA')).d, bebida = (await nuevoProd('E2E Bebida', 'BAR')).d, servicio = (await nuevoProd('E2E Servicio', 'NINGUNA')).d;
ok(plato.estacion === 'COCINA' && bebida.estacion === 'BAR', 'productos con estación');
ok((await nuevoProd('E2E Malo', 'SALON')).s === 400, 'estación inválida → 400');
const mesa = 'E2E Mesa ' + nu;
const vc = await otro('POST', '/api/ventas', { items: [{ productoId: plato.id, cantidad: 2 }, { productoId: bebida.id, cantidad: 1 }, { productoId: servicio.id, cantidad: 1 }], metodoPago: 'EFECTIVO', referencia: mesa });
const deMesa = async (estacion) => (await otro('GET', `/api/comandas?estacion=${estacion}`)).d.filter((c) => c.referencia === mesa);
const [kc] = await deMesa('COCINA'), [kb] = await deMesa('BAR');
ok(vc.s === 201 && kc && kc.ventaId === vc.d.id && kc.items.length === 1 && kc.items[0].cantidad === 2, 'la venta manda el plato a cocina', JSON.stringify(kc?.items));
ok(kb && kb.items.length === 1 && kb.items[0].nombre === bebida.nombre, 'y la bebida al bar, en otra comanda');
ok((await deMesa('TODAS')).length === 2, 'un producto sin estación no genera comanda');
ok((await otro('POST', `/api/comandas/${kc.id}/estado`, { estado: 'PREPARANDO' })).d.estado === 'PREPARANDO', 'cocina pasa la comanda a preparación');
ok((await otro('POST', `/api/comandas/${kc.id}/estado`, { estado: 'CANCELADA' })).s === 400, 'cancelar a mano no está permitido → 400');
await admin('POST', `/api/ventas/${vc.d.id}/anular`, { motivo: 'Prueba de comandas' });
ok((await deMesa('TODAS')).every((c) => c.estado === 'CANCELADA'), 'anular la venta cancela sus comandas pendientes y en preparación');
ok((await otro('POST', `/api/comandas/${kc.id}/estado`, { estado: 'LISTA' })).s === 409, 'una comanda cancelada no avanza → 409');

const cc = (await otro('POST', '/api/cuentas', { nombre: mesa, items: [{ productoId: plato.id, cantidad: 1 }] })).d;
const deCuenta = async () => (await otro('GET', '/api/comandas?estacion=COCINA')).d.filter((c) => c.cuentaId === cc.id);
ok((await deCuenta()).length === 1, 'cargar a una cuenta manda la comanda con el nombre de la cuenta');
await otro('PUT', `/api/cuentas/${cc.id}/items/${plato.id}`, { cantidad: 3 });
const trasSubir = await deCuenta();
ok(trasSubir.length === 2 && trasSubir[1].items[0].cantidad === 2, 'subir la cantidad manda solo lo nuevo');
await otro('PUT', `/api/cuentas/${cc.id}/items/${plato.id}`, { cantidad: 1 });
ok((await deCuenta()).length === 2, 'bajar la cantidad no manda comanda');
const [k1] = await deCuenta();
for (const e of ['PREPARANDO', 'LISTA', 'ENTREGADA']) await otro('POST', `/api/comandas/${k1.id}/estado`, { estado: e });
ok(!(await deCuenta()).some((c) => c.id === k1.id), 'una comanda entregada sale del tablero');
ok((await otro('POST', `/api/comandas/${k1.id}/estado`, { estado: 'LISTA' })).s === 409, 'una comanda entregada no cambia → 409');
await admin('POST', `/api/cuentas/${cc.id}/cancelar`);
ok((await deCuenta()).every((c) => c.estado === 'CANCELADA'), 'cancelar la cuenta cancela lo que no ha salido de cocina');

const uc = 'e2ecocina' + Date.now();
const uCocina = (await admin('POST', '/api/usuarios', { usuario: uc, nombre: 'Cocina E2E', clave: 'clave-e2e-123', rol: 'COCINA' })).d;
const cocina = cliente();
ok((await cocina('POST', '/api/login', { usuario: uc, clave: 'clave-e2e-123' })).s === 200, 'login de cocina');
ok((await cocina('GET', '/api/comandas?estacion=COCINA')).s === 200, 'cocina ve las comandas');
ok((await cocina('GET', '/api/ventas')).s === 403 && (await cocina('GET', '/api/productos')).s === 403 && (await cocina('GET', '/api/caja/actual')).s === 403, 'cocina no ve ventas, productos ni caja → 403');
ok((await cocina('GET', '/ventas')).loc === '/cocina' && (await cocina('GET', '/')).loc === '/cocina', 'cocina va directo a su tablero');
ok((await cocina('GET', '/cocina')).s === 200 && (await caja('GET', '/cocina')).s === 200, 'el tablero lo abren cocina y caja');
console.log('— Pedidos desde la mesa (carta → POS) —');
const CARTA = 'https://riovivospa.netlify.app';
const pre = await fetch(B + '/api/publico/pedidos', { method: 'OPTIONS', headers: { Origin: CARTA, 'Access-Control-Request-Method': 'POST' } });
ok(pre.status === 204 && pre.headers.get('access-control-allow-origin') === CARTA, 'la carta publicada puede enviar pedidos (CORS)');
const preOtro = await fetch(B + '/api/publico/pedidos', { method: 'OPTIONS', headers: { Origin: 'https://otro-sitio.com' } });
ok(!preOtro.headers.get('access-control-allow-origin'), 'otro sitio no recibe permiso CORS');
const mesaP = 'E2E Terraza ' + nu;
const lineaCarta = { restaurante: 'Delicias Frías', grupo: 'Grupo E2E', nombre: 'Plato carta ' + nu, cantidad: 2, precio: 10000 };
ok((await anon('POST', '/api/publico/pedidos', { items: [lineaCarta] })).s === 400, 'pedido sin mesa → 400');
ok((await anon('POST', '/api/publico/pedidos', { mesa: mesaP, items: [] })).s === 400, 'pedido vacío → 400');
const pm = await anon('POST', '/api/publico/pedidos', { mesa: mesaP, items: [lineaCarta, { ...lineaCarta, nombre: 'Bebida carta ' + nu, cantidad: 1 }] });
ok(pm.s === 201 && pm.d.id, 'la carta envía un pedido sin iniciar sesión');
ok((await anon('GET', '/api/pedidos-mesa')).s === 401 && (await cocina('GET', '/api/pedidos-mesa')).s === 403, 'la bandeja de pedidos exige sesión de caja');
const pedidoDe = async (id) => (await caja('GET', '/api/pedidos-mesa')).d.find((p) => p.id === id);
const pv = await pedidoDe(pm.d.id);
ok(pv && pv.estado === 'PENDIENTE' && pv.lineas.length === 2, 'recepción ve el pedido pendiente');
ok((await caja('POST', `/api/pedidos-mesa/${pm.d.id}/aceptar`, { lineas: [{ id: pv.lineas[0].id, productoId: plato.id }] })).s === 400, 'aceptar sin elegir todos los productos → 400');
const dom = pv.domicilios?.[0];
ok(pv.domicilios?.length === 1 && /^Domicilio (día|noche)$/.test(dom.nombre) && dom.restaurante === 'Delicias Frías', 'se sugiere un domicilio por restaurante, de día o de noche', JSON.stringify(pv.domicilios));
const lineasP = [{ id: pv.lineas[0].id, productoId: plato.id }, { id: pv.lineas[1].id, productoId: bebida.id }];
ok((await caja('POST', `/api/pedidos-mesa/${pm.d.id}/aceptar`, { lineas: lineasP, domicilios: [plato.id] })).s === 400, 'solo se aceptan productos de domicilio como domicilio → 400');
const acep = await caja('POST', `/api/pedidos-mesa/${pm.d.id}/aceptar`, { lineas: lineasP, domicilios: [dom.productoId] });
ok(acep.s === 200 && acep.d.cuenta === mesaP, 'aceptar carga el pedido a la cuenta de la mesa', JSON.stringify(acep.d));
const ctaMesa = (await caja('GET', `/api/cuentas/${acep.d.cuentaId}`)).d;
ok(ctaMesa.estado === 'ABIERTA' && ctaMesa.total === 3 * 10000 + dom.precio && ctaMesa.items.length === 3, 'la cuenta queda con los consumos y el domicilio');
ok((await caja('GET', '/api/comandas?estacion=TODAS')).d.filter((c) => c.cuentaId === acep.d.cuentaId).length === 2, 'y sale la comanda a cocina y al bar (el domicilio no)');
ok((await caja('POST', `/api/pedidos-mesa/${pm.d.id}/aceptar`, { lineas: [] })).s === 409, 'aceptar dos veces → 409');
const pm2 = await anon('POST', '/api/publico/pedidos', { mesa: mesaP, items: [{ ...lineaCarta, cantidad: 1 }] });
const pv2 = await pedidoDe(pm2.d.id);
ok(pv2.lineas[0].productoId === plato.id && pv2.lineas[0].origen === 'aprendido', 'la segunda vez el producto ya se reconoce solo');
await caja('POST', `/api/pedidos-mesa/${pm2.d.id}/aceptar`, { lineas: [{ id: pv2.lineas[0].id, productoId: plato.id }] });
ok((await caja('GET', `/api/cuentas/${acep.d.cuentaId}`)).d.total === 4 * 10000 + dom.precio, 'un segundo pedido de la misma mesa se suma a su cuenta (sin domicilio si se desmarca)');
const pmCat = await anon('POST', '/api/publico/pedidos', { mesa: mesaP, items: [{ restaurante: 'Catering del spa', grupo: 'Catering del día (se reserva)', nombre: 'Trucha', cantidad: 1, precio: 33000 }] });
const pvCat = await pedidoDe(pmCat.d.id);
ok(pvCat.domicilios[0]?.nombre === 'Domicilio catering', 'el catering lleva el domicilio de catering');
await caja('POST', `/api/pedidos-mesa/${pmCat.d.id}/rechazar`);
const pm3 = await anon('POST', '/api/publico/pedidos', { mesa: mesaP, items: [lineaCarta] });
ok((await caja('POST', `/api/pedidos-mesa/${pm3.d.id}/rechazar`)).s === 200 && (await pedidoDe(pm3.d.id)).estado === 'RECHAZADO', 'recepción puede rechazar un pedido');
await admin('POST', `/api/cuentas/${acep.d.cuentaId}/cancelar`);

await admin('PUT', `/api/usuarios/${uCocina.id}`, { activo: false });
for (const p of [plato, bebida, servicio]) await admin('PUT', `/api/productos/${p.id}`, { ...p, activo: false });

console.log('— Descuentos con motivo y tope por rol —');
await admin('PUT', '/api/ajustes', { descuentoMaxVendedor: 10 });
const unoM = [{ productoId: masaje.id, cantidad: 1 }];
ok((await otro('POST', '/api/ventas', { items: unoM, metodoPago: 'EFECTIVO', descuento: 1000 })).s === 400, 'descuento sin motivo → 400');
ok((await otro('POST', '/api/ventas', { items: unoM, metodoPago: 'EFECTIVO', descuento: Math.ceil(M * 0.2), motivoDescuento: 'Cortesía' })).s === 403, 'vendedor con descuento sobre el tope (10 %) → 403');
const dOk = await otro('POST', '/api/ventas', { items: unoM, metodoPago: 'EFECTIVO', descuento: Math.floor(M * 0.1), motivoDescuento: 'Cliente frecuente' });
ok(dOk.s === 201 && dOk.d.motivoDescuento === 'Cliente frecuente', 'vendedor dentro del tope, con motivo, queda registrado');
await admin('POST', `/api/ventas/${dOk.d.id}/anular`, { motivo: 'Prueba de descuentos' });

console.log('— Precio cambiado en la venta —');
{
  const con = (precio, cantidad = 1) => [{ productoId: masaje.id, cantidad, precio }];
  const limite = Math.ceil(M * 0.9);
  ok((await otro('POST', '/api/ventas', { items: con(limite - 1000), metodoPago: 'EFECTIVO' })).s === 403, 'vendedor bajando el precio más del tope → 403');
  ok((await otro('POST', '/api/ventas', { items: con(limite), metodoPago: 'EFECTIVO', descuento: 1000, motivoDescuento: 'Doble rebaja' })).s === 403, 'precio al mínimo más descuento también cuenta para el tope → 403');
  ok((await otro('POST', '/api/ventas', { items: con(-1), metodoPago: 'EFECTIVO' })).s === 400, 'precio negativo → 400');
  const sube = await otro('POST', '/api/ventas', { items: con(M + 5000, 2), metodoPago: 'EFECTIVO', totalEsperado: (M + 5000) * 2 });
  ok(sube.s === 201 && sube.d.total === (M + 5000) * 2 && sube.d.items[0].precioNormal === M, 'precio más alto: cobra el nuevo y guarda el normal');
  const normal = await otro('POST', '/api/ventas', { items: con(M), metodoPago: 'EFECTIVO' });
  ok(normal.s === 201 && normal.d.items[0].precioNormal === null, 'con el precio del catálogo no queda marcada');
  ok((await admin('GET', '/api/productos?todos=1')).d.find((p) => p.id === masaje.id).precio === M, 'el precio del catálogo no cambia');

  const c = (await otro('POST', '/api/cuentas', { nombre: 'Precio ' + nu, items: con(M + 2000, 2) })).d;
  ok(c.total === (M + 2000) * 2, 'la cuenta se abre con el precio cambiado');
  const ruta = `/api/cuentas/${c.id}/items/${masaje.id}`;
  ok((await otro('PUT', ruta, { precio: 1000 })).s === 403, 'vendedor sobre el tope en una cuenta → 403');
  ok((await admin('PUT', ruta, { precio: 1000 })).d.total === 2000, 'un administrador sí puede, sin tocar la cantidad');
  ok((await otro('PUT', ruta, { cantidad: 3 })).d.total === 3000, 'cambiar la cantidad conserva el precio');
  ok((await otro('PUT', ruta, { precio: null })).d.total === M * 3, 'volver al precio normal');
  await admin('PUT', ruta, { precio: 1000 });
  ok((await otro('POST', `/api/cuentas/${c.id}/cobrar`, { metodoPago: 'EFECTIVO', descuento: 100, motivoDescuento: 'Extra' })).s === 403, 'vendedor no suma otro descuento a un precio ya rebajado');
  const v = await otro('POST', `/api/cuentas/${c.id}/cobrar`, { metodoPago: 'EFECTIVO', totalEsperado: 3000 });
  ok(v.s === 201 && v.d.total === 3000 && v.d.items[0].precioNormal === M, 'el vendedor cobra el precio que autorizó el administrador');
  for (const id of [sube.d.id, normal.d.id, v.d.id]) await admin('POST', `/api/ventas/${id}/anular`, { motivo: 'Prueba de precios' });
}
const rep2 = (await admin('GET', `/api/reportes?desde=${hoy}&hasta=${hoy}`)).d;
ok(rep2.anterior && typeof rep2.anterior.total === 'number' && typeof rep2.anterior.ventas === 'number', 'reportes trae la comparación con el período anterior');

console.log('— Ajustes del negocio: métodos de pago y cocina —');
await admin('PUT', '/api/ajustes', { metodosPago: ['EFECTIVO', 'TRANSFERENCIA'], comandas: false });
ok((await vender(otro, [{ productoId: masaje.id, cantidad: 1 }], 'TARJETA')).s === 400, 'tarjeta deshabilitada → 400');
ok((await otro('POST', '/api/ventas', { items: [{ productoId: masaje.id, cantidad: 1 }], pagos: [{ metodo: 'TARJETA', monto: M }] })).s === 400, 'tarjeta deshabilitada en pago dividido → 400');
ok((await admin('PUT', '/api/ajustes', { metodosPago: [] })).s === 400, 'no se pueden deshabilitar todos los métodos → 400');
const sinCocina = await vender(otro, [{ productoId: masaje.id, cantidad: 1 }], 'TRANSFERENCIA');
ok(sinCocina.s === 201 && !(await otro('GET', '/api/comandas?estacion=TODAS')).d.some((c) => c.ventaId === sinCocina.d.id), 'sin cocina propia no se generan comandas');
await admin('POST', `/api/ventas/${sinCocina.d.id}/anular`, { motivo: 'Prueba de ajustes' });

console.log('— Pedidos por nombre (carta → WhatsApp y POS) —');
const nombreP = 'Laura E2E ' + nu.slice(-5);
const lin = { restaurante: 'Delicias Frías', grupo: 'Bebidas', nombre: 'Jugo natural', detalle: 'Lulo', cantidad: 2, precio: 9000 };
// La carta lo manda con sendBeacon (texto plano, sin preflight) mientras abre WhatsApp.
const rTxt = await fetch(B + '/api/publico/pedidos', { method: 'POST', headers: { 'Content-Type': 'text/plain;charset=UTF-8' },
  body: JSON.stringify({ cliente: nombreP, ubicacion: 'Piscina', nota: 'sin hielo', items: [lin] }) });
const pTxt = await rTxt.json();
ok(rTxt.status === 201, 'la carta puede enviar el pedido como texto plano');
ok((await anon('POST', '/api/publico/pedidos', { items: [lin] })).s === 400, 'pedido sin nombre → 400');
const pvN = await pedidoDe(pTxt.id);
ok(pvN.cliente === nombreP && pvN.mesa === "Piscina" && pvN.nota === "sin hielo", 'el pedido guarda nombre, dónde está e indicaciones');
ok(pvN.lineas[0].detalle === 'Lulo', 'la línea guarda la opción que eligió la persona');
const lineasDe = (p) => p.lineas.map((l) => ({ id: l.id, productoId: l.productoId ?? masaje.id }));
const ac1 = await caja('POST', `/api/pedidos-mesa/${pTxt.id}/aceptar`, { lineas: lineasDe(pvN), domicilios: [], cuentaNombre: nombreP });
ok(ac1.s === 200 && ac1.d.cuenta === nombreP, 'al aceptar se abre la cuenta con el nombre de quien pidió');
const p2 = await anon('POST', '/api/publico/pedidos', { cliente: nombreP, items: [lin] });
const ac2 = await caja('POST', `/api/pedidos-mesa/${p2.d.id}/aceptar`, { lineas: lineasDe(await pedidoDe(p2.d.id)), domicilios: [], cuentaId: ac1.d.cuentaId });
ok(ac2.s === 200 && ac2.d.cuentaId === ac1.d.cuentaId, 'un segundo pedido se carga a la cuenta abierta elegida');

console.log('— Reservas —');
{
  const manana = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Bogota' }).format(new Date(Date.now() + 86400000));
  ok((await caja('POST', '/api/cuentas', { nombre: 'Reserva vieja ' + nu, reserva: { dia: '2020-01-01' } })).s === 400, 'reserva con un día que ya pasó → 400');
  const r = await caja('POST', '/api/cuentas', { nombre: 'Reserva ' + nu, reserva: { dia: manana, nota: '10 a. m., 2 personas' }, items: [{ productoId: masaje.id, cantidad: 1 }] });
  ok(r.s === 201 && r.d.reservaDia.startsWith(manana) && r.d.reservaNota === '10 a. m., 2 personas' && !r.d.llegadaEn, 'se crea la reserva con día, nota y el plan');
  ok((await caja('PUT', `/api/cuentas/${r.d.id}/reserva`, { dia: manana, nota: '11 a. m.' })).d.reservaNota === '11 a. m.', 'se cambian los detalles de la reserva');
  const normal = (await caja('POST', '/api/cuentas', { nombre: 'No reserva ' + nu })).d;
  ok((await caja('POST', `/api/cuentas/${normal.id}/llegada`)).s === 409, 'marcar llegada a una cuenta que no es reserva → 409');
  await caja('POST', `/api/cuentas/${normal.id}/cancelar`);
  const lleg = await caja('POST', `/api/cuentas/${r.d.id}/llegada`);
  ok(lleg.s === 200 && lleg.d.llegadaEn, 'al llegar, la reserva pasa a cuenta abierta');
  ok((await caja('POST', `/api/cuentas/${r.d.id}/llegada`)).s === 409 && (await caja('PUT', `/api/cuentas/${r.d.id}/reserva`, { dia: manana })).s === 409, 'ya llegó: no se vuelve a marcar ni a mover');
  await admin('POST', `/api/cuentas/${r.d.id}/cancelar`);
}

console.log('— Abonos —');
const cAb = ac1.d.cuentaId;
const tot = (await caja('GET', `/api/cuentas/${cAb}`)).d.total;
ok((await caja('POST', `/api/cuentas/${cAb}/abonos`, { monto: 1000, metodo: 'TRANSFERENCIA' })).s === 403, 'sin permiso no se puede abonar → 403');
await admin('PUT', `/api/usuarios/${uOtro.id}`, { puedeAbonar: true });
ok((await otro('GET', '/api/me')).d.puedeAbonar === true, 'el permiso de abonos llega a la sesión');
ok((await otro('POST', `/api/cuentas/${cAb}/abonos`, { monto: 1000, metodo: 'TARJETA' })).s === 400, 'abono con un método deshabilitado → 400');
if (!(await actual(admin))) ok((await admin('POST', `/api/cuentas/${cAb}/abonos`, { monto: 1000, metodo: 'EFECTIVO' })).s === 409, 'abono en efectivo sin caja abierta → 409');
const mitad = Math.round(tot / 2);
const abT = await otro('POST', `/api/cuentas/${cAb}/abonos`, { monto: mitad, metodo: 'TRANSFERENCIA', nota: 'mitad del plan' });
ok(abT.s === 201 && abT.d.cajaId, 'el abono queda en la caja abierta de quien lo registra');
const cajaAb = abT.d.cajaId;
const qA = (await deAdmin(cajaAb)).cuadre;
const abE = await otro('POST', `/api/cuentas/${cAb}/abonos`, { monto: 5000, metodo: 'EFECTIVO' });
ok(abE.s === 201 && (await deAdmin(cajaAb)).cuadre.efectivoEsperado === qA.efectivoEsperado + 5000, 'el abono en efectivo suma al efectivo esperado de esa caja');
const prodAb = (await caja('GET', `/api/cuentas/${cAb}`)).d.items[0].productoId;
ok((await otro('POST', `/api/cuentas/${cAb}/abonos`, { monto: 1000, metodo: 'TRANSFERENCIA', productoId: 999999 })).s === 409, 'abono a un consumo que no está en la cuenta → 409');
const abP = await otro('POST', `/api/cuentas/${cAb}/abonos`, { monto: 2000, metodo: 'TRANSFERENCIA', productoId: prodAb });
const conP = (await caja('GET', `/api/cuentas/${cAb}`)).d;
ok(abP.s === 201 && conP.abonos.some((x) => x.productoId === prodAb && x.monto === 2000 && x.producto?.nombre), 'el abono queda a nombre del consumo');
await admin('POST', `/api/abonos/${abP.d.id}/anular`);
const cAbD = (await caja('GET', `/api/cuentas/${cAb}`)).d;
ok(cAbD.abonado === mitad + 5000 && cAbD.saldo === tot - mitad - 5000, 'la cuenta muestra lo abonado y el saldo');
ok((await caja('POST', `/api/cuentas/${cAb}/cancelar`)).s === 409, 'no se cancela una cuenta con abonos');
ok((await caja('POST', `/api/abonos/${abE.d.id}/anular`)).s === 403, 'un abono ajeno solo lo elimina un administrador');
ok((await otro('POST', `/api/abonos/${abE.d.id}/anular`)).s === 200 && (await deAdmin(cajaAb)).cuadre.efectivoEsperado === qA.efectivoEsperado, 'eliminar un abono (quien lo registró, enseguida) lo saca del cuadre');
ok((await otro('POST', `/api/cuentas/${cAb}/cobrar`, { pagos: [{ metodo: 'EFECTIVO', monto: tot }] })).s === 400, 'cobrar el total completo habiendo abonos → 400');
const qC = (await deAdmin(cajaAb)).cuadre;
const cob = await otro('POST', `/api/cuentas/${cAb}/cobrar`, { metodoPago: 'EFECTIVO' });
ok(cob.s === 201 && cob.d.total === tot && cob.d.metodoPago === 'MIXTO' && cob.d.pagos.some((p) => p.metodo === 'ABONO' && p.monto === mitad), 'al cobrar solo se paga el saldo y el abono queda en la venta');
const qC2 = (await deAdmin(cajaAb)).cuadre;
ok(qC2.efectivo === qC.efectivo + (tot - mitad) && qC2.transferencia === qC.transferencia, 'la caja cuenta solo el saldo: el abono no se cuenta dos veces');
await admin('POST', `/api/ventas/${cob.d.id}/anular`, { motivo: 'Prueba de abonos' });
await admin('PUT', `/api/usuarios/${uOtro.id}`, { puedeAbonar: false });

console.log('— Gastos —');
ok((await caja('GET', '/api/gastos')).s === 403, 'el vendedor no ve los gastos → 403');
const g1 = await admin('POST', '/api/gastos', { proveedor: 'E2E Hielos', concepto: 'Hielo', valor: 30000, fecha: hoy, vence: hoy });
ok(g1.s === 201 && g1.d.estado === 'PENDIENTE', 'factura guardada como pendiente');
const lg = (await admin('GET', '/api/gastos')).d;
ok(lg.pendientes.some((g) => g.id === g1.d.id) && lg.resumen.pendiente >= 30000, 'aparece en "por pagar" con su total');
const qG = (await deAdmin(cajaAb)).cuadre;
ok((await admin('POST', `/api/gastos/${g1.d.id}/pagar`, { metodo: 'TRANSFERENCIA', cajaId: cajaAb })).s === 400, 'solo el efectivo puede salir del cajón → 400');
const pg = await admin('POST', `/api/gastos/${g1.d.id}/pagar`, { metodo: 'EFECTIVO', cajaId: cajaAb });
ok(pg.s === 200 && pg.d.estado === 'PAGADO' && (await deAdmin(cajaAb)).cuadre.efectivoEsperado === qG.efectivoEsperado - 30000, 'pagado con efectivo del cajón: resta del efectivo esperado');
ok((await admin('POST', `/api/gastos/${g1.d.id}/pagar`, { metodo: 'EFECTIVO' })).s === 409, 'una factura no se paga dos veces');
const pixel = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
const g2 = await admin('POST', '/api/gastos', { proveedor: 'E2E Aseo', concepto: 'Jabón', valor: 12000, foto: pixel, pago: { metodo: 'TRANSFERENCIA' } });
ok(g2.s === 201 && g2.d.estado === 'PAGADO', 'gasto registrado como pagado de una vez');
ok((await admin('GET', `/api/gastos/${g2.d.id}/foto`)).ct.startsWith('image/png'), 'la foto de la factura se guarda y se puede ver');
ok((await admin('POST', '/api/gastos', { proveedor: 'x', concepto: 'y', valor: 1, foto: 'data:text/html;base64,PGI+' })).s === 400, 'solo se aceptan imágenes');
const catDe = async () => (await admin('GET', '/api/gastos')).d.porCategoria.find((c) => c.categoria === 'Mantenimiento')?.total ?? 0;
const cat0 = await catDe();
const g3 = await admin('POST', '/api/gastos', { proveedor: 'E2E Técnico', concepto: 'Bomba', valor: 70000, categoria: 'Mantenimiento' });
ok(g3.d.categoria === 'Mantenimiento' && await catDe() === cat0 + 70000, 'la categoría suma las facturas pagadas y pendientes');
ok((await admin('POST', '/api/gastos', { proveedor: 'x', concepto: 'y', valor: 1, categoria: 'Inventada' })).s === 400, 'categoría desconocida → 400');
await admin('PUT', `/api/gastos/${g3.d.id}`, { proveedor: 'E2E Técnico', concepto: 'Bomba', valor: 60000 });
ok(await catDe() === cat0 + 60000, 'editar sin categoría conserva la que tenía');
await admin('POST', `/api/gastos/${g3.d.id}/anular`);
ok(await catDe() === cat0, 'un gasto anulado no cuenta en su categoría');
await admin('POST', `/api/gastos/${g1.d.id}/anular`);
await admin('POST', `/api/gastos/${g2.d.id}/anular`);
ok((await deAdmin(cajaAb)).cuadre.efectivoEsperado === qG.efectivoEsperado, 'anular el gasto lo saca del cuadre');

console.log('— Facturas con detalle y egresos —');
{
  const egresos = async () => (await reporte()).egresos;
  const e0 = await egresos(), r0 = (await admin('GET', '/api/gastos')).d.resumen;
  const insumo = 'E2E Toallas ' + nu;
  const fd = await admin('POST', '/api/gastos', {
    proveedor: 'E2E Textiles', nit: '900.123.456-7', concepto: 'Lencería', categoria: 'Insumos del spa', numero: 'FE-1', fecha: hoy, valor: 1,
    iva: 19000, lineas: [{ descripcion: insumo, cantidad: 4, costoUnitario: 20000 }, { descripcion: np.nombre.toUpperCase(), cantidad: 2.5, costoUnitario: 8000 }],
  });
  ok(fd.s === 201 && fd.d.subtotal === 100000 && fd.d.iva === 19000 && fd.d.valor === 119000, 'el total sale de las líneas + IVA (no del valor enviado)', `(${fd.d?.valor})`);
  ok(fd.d.nit === '900.123.456-7' && fd.d.lineas.length === 2 && fd.d.lineas[1].cantidad === 2.5, 'guarda NIT y cantidades con decimales');
  ok(fd.d.lineas[1].productoId === np.id && fd.d.lineas[0].productoId === null, 'una línea con el nombre de un producto queda unida a él');
  ok((await admin('POST', '/api/gastos', { proveedor: 'x', concepto: 'y', lineas: [{ descripcion: 'a', cantidad: 0, costoUnitario: 1 }] })).s === 400, 'cantidad cero → 400');
  ok((await admin('POST', '/api/gastos', { proveedor: 'x', concepto: 'y', valor: 1000, iva: 1000 })).s === 400, 'IVA igual al total → 400');
  const sinL = await admin('POST', '/api/gastos', { proveedor: 'E2E Hielos', concepto: 'Hielo', valor: 11900, iva: 1900, fecha: hoy });
  ok(sinL.d.subtotal === 10000 && sinL.d.lineas.length === 0, 'sin detalle sigue sirviendo: total con IVA incluido');
  const e1 = await egresos();
  ok(e1.total === e0.total + 130900 && e1.facturas === e0.facturas + 2, 'Reportes: egresos del período suman las facturas');
  ok(e1.porInsumo.find((i) => i.nombre === insumo)?.total === 80000 && e1.porInsumo.find((i) => i.nombre === np.nombre)?.cantidad === 2.5, 'Reportes: en qué se gasta más, por producto o insumo');
  ok(e1.porProveedor.some((p) => p.proveedor === 'E2E Textiles' && p.total === 119000) && e1.sinDetalle.facturas >= 1, 'Reportes: por proveedor y facturas sin detalle');
  const r1 = (await admin('GET', '/api/gastos')).d.resumen;
  ok(r1.total === r0.total + 130900 && r1.facturas === r0.facturas + 2, 'Gastos: total y número de facturas del período');
  ok((await admin('PUT', `/api/gastos/${fd.d.id}`, { proveedor: 'E2E Textiles', concepto: 'Lencería', valor: 5 })).s === 409, 'una página vieja no pisa el total de una factura con detalle');
  const ed = await admin('PUT', `/api/gastos/${fd.d.id}`, { proveedor: 'E2E Textiles', concepto: 'Lencería', lineas: [{ descripcion: insumo, cantidad: 1, costoUnitario: 20000 }] });
  ok(ed.d.valor === 20000 && ed.d.iva === null && ed.d.lineas.length === 1, 'editar el detalle recalcula el total');
  const x = await admin('GET', `/api/reportes/exportar?tipo=gastos&desde=${hoy}&hasta=${hoy}`);
  ok(x.ct.startsWith('text/csv') && x.t.includes(insumo) && x.t.includes('900.123.456-7') && x.t.includes('(sin detalle)'), 'exportación a Excel con el detalle de los gastos');
  const xr = await admin('GET', `/api/reportes/exportar?tipo=resumen&desde=${hoy}&hasta=${hoy}`);
  ok(xr.t.includes('Ventas menos egresos') && xr.t.includes('En qué se gasta más'), 'el resumen en Excel trae los egresos');
  await admin('POST', `/api/gastos/${fd.d.id}/anular`);
  await admin('POST', `/api/gastos/${sinL.d.id}/anular`);
  ok((await egresos()).total === e0.total, 'las facturas anuladas no cuentan como egreso');
}

console.log('— Fallas de un turno real —');
const op = () => ({ 'X-Operacion': crypto.randomUUID() });
const unidad = { items: [{ productoId: np.id, cantidad: 1 }], metodoPago: 'TRANSFERENCIA' };
await admin('POST', '/api/inventario/movimientos', { productoId: np.id, tipo: 'AJUSTE', cantidad: 50 });
const st0 = await stockDe(np.id);
let k = op();
const r1 = await otro('POST', '/api/ventas', unidad, k), r2 = await otro('POST', '/api/ventas', unidad, k);
ok(r1.s === 201 && r2.d.id === r1.d.id && r2.d.repetida === true && await stockDe(np.id) === st0 - 1, 'reintento tras corte de red: una sola venta y un solo descuento de stock');
k = op();
const juntas = await Promise.all([1, 2, 3, 4].map(() => otro('POST', '/api/ventas', unidad, k)));
ok(new Set(juntas.map((r) => r.d.id)).size === 1 && await stockDe(np.id) === st0 - 2, 'cuatro envíos simultáneos de la misma venta: se registra una');
ok((await otro('POST', '/api/ventas', unidad, op())).d.id !== r1.d.id, 'dos clientes que compran lo mismo son dos ventas');
k = op();
ok((await otro('POST', '/api/ventas', { ...unidad, totalEsperado: 1 }, k)).s === 409, 'si el precio cambió mientras se cobraba → 409, no cobra otro total');
ok((await otro('POST', '/api/ventas', { ...unidad, totalEsperado: 20000 }, k)).s === 201, 'un intento rechazado no gasta la clave');
k = op();
const nomF = 'Falla ' + nu;
const cf = await otro('POST', '/api/cuentas', { nombre: nomF, items: unidad.items }, k);
ok((await otro('POST', '/api/cuentas', { nombre: nomF, items: unidad.items }, k)).d.id === cf.d.id, 'reintentar abrir una cuenta devuelve la misma');
k = op();
await otro('POST', `/api/cuentas/${cf.d.id}/items`, { items: unidad.items }, k);
ok((await otro('POST', `/api/cuentas/${cf.d.id}/items`, { items: unidad.items }, k)).d.total === 40000, 'reintentar un cargue a la cuenta no lo duplica');
k = op();
const ab1 = await admin('POST', `/api/cuentas/${cf.d.id}/abonos`, { monto: 10000, metodo: 'TRANSFERENCIA' }, k);
const ab2 = await admin('POST', `/api/cuentas/${cf.d.id}/abonos`, { monto: 10000, metodo: 'TRANSFERENCIA' }, k);
ok(ab1.s === 201 && ab2.d.id === ab1.d.id && (await otro('GET', `/api/cuentas/${cf.d.id}`)).d.abonado === 10000, 'reintentar un abono no lo duplica');
ok((await admin('PUT', `/api/productos/${np.id}`, { ...np, activo: false })).s === 409, 'no se desactiva un producto que está en una cuenta abierta');
ok((await otro('POST', `/api/cuentas/${cf.d.id}/cobrar`, { metodoPago: 'EFECTIVO', totalEsperado: 40000 })).s === 409, 'cobrar con un total viejo (no veía el abono) → 409');
k = op();
const co1 = await otro('POST', `/api/cuentas/${cf.d.id}/cobrar`, { metodoPago: 'EFECTIVO', totalEsperado: 30000 }, k);
const co2 = await otro('POST', `/api/cuentas/${cf.d.id}/cobrar`, { metodoPago: 'EFECTIVO', totalEsperado: 30000 }, k);
ok(co1.s === 201 && co2.s === 201 && co2.d.id === co1.d.id, 'reintentar el cobro de una cuenta devuelve la misma venta');
k = op();
const gF = { proveedor: 'E2E Doble', concepto: 'Hielo', valor: 5000 };
const gd1 = await admin('POST', '/api/gastos', gF, k), gd2 = await admin('POST', '/api/gastos', gF, k);
ok(gd1.d.id === gd2.d.id, 'reintentar un gasto no lo duplica');
await admin('POST', `/api/gastos/${gd1.d.id}/anular`);

console.log('— Clientes por celular —');
{
const nCel = '3' + String(Date.now()).slice(-9), legible = `${nCel.slice(0, 3)} ${nCel.slice(3, 6)} ${nCel.slice(6)}`;
const clientesHoy = async () => (await admin('GET', `/api/clientes?desde=${hoy}&hasta=${hoy}`)).d.clientes;
const vCel = await otro('POST', '/api/ventas', { ...unidad, referencia: 'Laura ' + nu, celular: legible });
ok(vCel.s === 201 && vCel.d.cliente.celular === '57' + nCel, 'la venta queda con el celular, con indicativo');
ok((await otro('POST', '/api/ventas', { ...unidad, celular: '12345' })).s === 400, 'celular incompleto → 400, no se registra');
const bc = (await otro('POST', '/api/clientes/buscar', { celular: '+57 ' + nCel })).d.cliente;
ok(bc.nombre === 'Laura ' + nu && bc.compras === 1, 'al escribir el número se reconoce a la persona');
const cc = await otro('POST', '/api/cuentas', { nombre: 'Cabaña ' + nu, celular: nCel, items: unidad.items });
ok(cc.d.cliente.nombre === 'Laura ' + nu, 'la cuenta queda unida a la misma persona, sin cambiarle el nombre');
await otro('POST', `/api/cuentas/${cc.d.id}/cobrar`, { metodoPago: 'TRANSFERENCIA' });
const cs = await otro('POST', '/api/cuentas', { nombre: 'Tarde ' + nu, items: unidad.items });
ok((await otro('PUT', `/api/cuentas/${cs.d.id}/cliente`, { celular: nCel })).d.cliente.celular === '57' + nCel, 'el celular se puede anotar después de abrir la cuenta');
await otro('POST', `/api/cuentas/${cs.d.id}/cobrar`, { metodoPago: 'TRANSFERENCIA' });
const fl = (await clientesHoy()).find((c) => c.celular === '57' + nCel);
ok(fl.compras === 3 && fl.total === 60000 && fl.visitas === 1, 'reporte: tres compras del mismo día son una visita y 60.000');
await otro('POST', '/api/ventas', { ...unidad, referencia: 'José  Pérez ' + nu });
await otro('POST', '/api/ventas', { ...unidad, referencia: 'jose perez ' + nu });
const fn = (await clientesHoy()).filter((c) => !c.id && /jos. +p.rez/i.test(c.nombre) && c.nombre.endsWith(nu));
ok(fn.length === 1 && fn[0].compras === 2, 'sin celular, el mismo nombre con o sin tildes se suma junto');
ok((await admin('GET', `/api/clientes/historial?nombre=${encodeURIComponent(fn[0].nombre)}`)).d.ventas.length === 2, 'historial por nombre');
ok((await admin('GET', `/api/clientes/historial?id=${fl.id}`)).d.ventas.length === 3, 'historial por cliente');
const rc = (await admin('GET', `/api/clientes?desde=${hoy}&hasta=${hoy}`)).d;
ok(rc.clientes.reduce((s, c) => s + c.total, 0) + rc.sinDatos.total === (await reporte()).total, 'clientes + sin datos cuadra con el total vendido');
ok((await otro('GET', `/api/clientes?desde=${hoy}&hasta=${hoy}`)).s === 403 && (await otro('DELETE', `/api/clientes/${fl.id}`)).s === 403, 'el vendedor no ve ni borra el listado de clientes');
ok((await admin('GET', `/api/clientes/exportar?desde=${hoy}&hasta=${hoy}`)).t.includes(legible), 'exporta los clientes a Excel');
await admin('DELETE', `/api/clientes/${fl.id}`);
ok((await otro('GET', `/api/ventas/${vCel.d.id}`)).d.cliente === null && !(await clientesHoy()).some((c) => c.id === fl.id), 'borrar el celular conserva las ventas');
}

console.log('— Empezar desde cero (sin ejecutarlo) —');
ok((await caja('POST', '/api/inicio', { frase: 'EMPEZAR DESDE CERO' })).s === 403, 'el vendedor no puede borrar los datos');
ok((await admin('POST', '/api/inicio', { frase: 'si' })).s === 400 && (await admin('GET', '/api/inicio')).d.ventas > 0, 'sin la frase exacta no se borra nada');

console.log('— Monitoreo —');
{
  ok((await fetch(B + '/salud').then((r) => r.json())).ok === true, '/salud responde sin sesión');
  ok((await admin('GET', '/api/monitor')).s === 404 && (await caja('GET', '/api/monitor')).s === 404, 'nadie más ve el monitoreo, ni otros administradores');
  ok((await admin('GET', '/monitor')).loc === '/ventas', 'otro administrador en /monitor → vuelve a ventas');
  const datosDavid = { clave: 'clave-e2e-' + nu, activo: true };
  let david = (await admin('GET', '/api/usuarios')).d.find((u) => u.usuario === 'david');
  david ??= (await admin('POST', '/api/usuarios', { usuario: 'david', nombre: 'David', clave: datosDavid.clave, rol: 'ADMIN' })).d;
  await admin('PUT', `/api/usuarios/${david.id}`, datosDavid);
  const mon = cliente();
  await mon('POST', '/api/login', { usuario: 'david', clave: datosDavid.clave });
  const antes = (await mon('GET', '/api/monitor')).d;
  // Fallas provocadas: la carta manda algo inválido, una pantalla se rompe y una venta no pasa.
  await anon('POST', '/api/publico/pedidos', { cliente: 'E2E', items: [] });
  await caja('POST', '/api/falla', { tipo: 'pantalla', pagina: '/ventas', mensaje: 'Falla E2E ' + nu });
  await caja('POST', '/api/ventas', { items: [], metodoPago: 'EFECTIVO' });
  await new Promise((r) => setTimeout(r, 400));
  const m = (await mon('GET', '/api/monitor')).d;
  ok(m.eventos.some((e) => e.mensaje === 'Falla E2E ' + nu && e.usuario) && m.eventos.some((e) => e.tipo === 'carta'), 'registra la falla de pantalla y el pedido que no entró');
  ok(m.alertas.some((a) => a.nivel === 'grave' && /carta/.test(a.titulo)) && m.dias[0].fallas >= antes.dias[0].fallas + 2, 'las fallas salen como alerta y en el día');
  ok(m.rechazos.some((r) => r.ruta === 'POST /api/ventas'), 'se ve en qué se traba el equipo');
  ok(m.hoy.total === (await reporte()).total, 'lo vendido hoy cuadra con Reportes');
  ok(!JSON.stringify(m).includes('claveHash'), 'no expone contraseñas');
  await admin('PUT', `/api/usuarios/${david.id}`, { activo: false });
}

console.log('— Copia de seguridad —');
ok((await caja('GET', '/api/copia')).s === 403 && (await anon('GET', '/api/copia')).s === 401, 'solo un administrador descarga la copia');
{
  const entrar = await fetch(B + '/api/login', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ usuario: 'admin', clave: 'admin1234' }) });
  const r = await fetch(B + '/api/copia', { headers: { cookie: entrar.headers.get('set-cookie').split(';')[0] } });
  const lineas = gunzipSync(Buffer.from(await r.arrayBuffer())).toString().trim().split('\n').map((l) => JSON.parse(l));
  const fin = lineas.at(-1);
  ok(r.status === 200 && fin.fin && Object.values(fin.filas).reduce((a, b) => a + b, 0) === lineas.length - 2, 'la copia está completa: trae las filas que dice');
  ok(lineas.some((l) => l.t === 'Venta' && l.f.id === r1.d.id), 'la copia incluye la última venta');
  ok(lineas.filter((l) => l.t === 'Usuario').every((l) => l.f.claveHash === '!'), 'la copia no lleva contraseñas');
}

console.log('— Sesión cambiada en otra pestaña —');
{
  // Un navegador = una cookie: la pestaña de admin sigue abierta y en otra entra el vendedor.
  const nav = cliente();
  await nav('POST', '/api/login', { usuario: 'admin', clave: 'admin1234' });
  const idAdmin = (await nav('GET', '/api/me')).d.id;
  await nav('POST', '/api/login', { usuario: nu, clave: 'clave-e2e-123' });
  const r = await nav('GET', `/api/reportes?desde=${hoy}&hasta=${hoy}`, null, { 'X-Usuario': String(idAdmin) });
  ok(r.s === 409 && r.d.sesionCambiada?.nombre === 'Vendedor E2E', 'pantalla de admin con la sesión del vendedor → 409 que dice quién entró', `(${r.s})`);
  ok((await nav('GET', `/api/reportes?desde=${hoy}&hasta=${hoy}`)).s === 403, 'sin decir de quién es la pantalla, sigue el 403 de siempre');
  const cs = (await nav('POST', '/api/cuentas', { nombre: 'E2E Sesión ' + nu }, { 'X-Usuario': String(idAdmin) }));
  ok(cs.s === 409, 'la pantalla equivocada no registra nada a nombre de otro');
  ok((await nav('GET', '/api/me', null, { 'X-Usuario': String(idAdmin) })).s === 200, '/api/me responde aunque la pantalla sea de otro (para avisar)');
  ok((await nav('GET', '/api/productos', null, { 'X-Usuario': String(uOtro.id) })).s === 200, 'con el usuario correcto todo sigue igual');

  // Permiso de abonar marcado después de entrar: se toma sin volver a entrar.
  const cAb = (await otro('POST', '/api/cuentas', { nombre: 'E2E Permiso ' + nu, items: [{ productoId: np.id, cantidad: 1 }] })).d;
  ok((await otro('POST', `/api/cuentas/${cAb.id}/abonos`, { monto: 1000, metodo: 'TRANSFERENCIA' })).s === 403, 'sin el permiso no abona');
  await admin('PUT', `/api/usuarios/${uOtro.id}`, { puedeAbonar: true });
  ok((await otro('GET', '/api/me')).d.puedeAbonar === true, '/api/me ya trae el permiso nuevo');
  const abP = await otro('POST', `/api/cuentas/${cAb.id}/abonos`, { monto: 1000, metodo: 'TRANSFERENCIA' });
  ok(abP.s === 201, 'con el permiso recién dado abona sin volver a entrar');
  await admin('PUT', `/api/usuarios/${uOtro.id}`, { puedeAbonar: false });

  // Eliminar un abono: quien lo registró, en los primeros minutos; si no, un administrador.
  ok((await otro('GET', `/api/cuentas/${cAb.id}`)).d.abonos[0].usuarioId === uOtro.id, 'cada abono dice quién lo registró');
  ok((await caja('POST', `/api/abonos/${abP.d.id}/anular`)).s === 403, 'otro vendedor no elimina un abono ajeno');
  const qa = await otro('POST', `/api/abonos/${abP.d.id}/anular`);
  ok(qa.s === 200 && (await otro('GET', `/api/cuentas/${cAb.id}`)).d.abonado === 0, 'quien lo registró lo elimina enseguida y deja de contar');
  ok((await otro('POST', `/api/abonos/${abP.d.id}/anular`)).s === 404, 'un abono eliminado no se elimina dos veces');
  ok((await otro('POST', `/api/cuentas/${cAb.id}/cancelar`)).s === 403, 'la cuenta con consumos la sigue cancelando solo un administrador');
  await admin('POST', `/api/cuentas/${cAb.id}/cancelar`);
}

console.log('— Contraseñas e ingreso —');
const malo = cliente();
const intento = (clave) => malo('POST', '/api/login', { usuario: nu, clave });
for (let i = 0; i < 8; i++) await intento('equivocada-' + i);
ok((await intento('clave-e2e-123')).s === 429, 'tras 8 intentos fallidos, ese equipo espera');
ok((await otro('GET', '/api/me')).s === 200, 'quien ya estaba trabajando no se afecta');
ok((await admin('PUT', `/api/usuarios/${uOtro.id}`, { clave: 'corta' })).s === 400, 'contraseña corta → 400');
await admin('PUT', `/api/usuarios/${uOtro.id}`, { clave: 'clave-nueva-456' });
ok((await otro('GET', '/api/me')).s === 401, 'al cambiar la contraseña se cierran las sesiones abiertas');
// Reabre sesión desde "otro equipo" (el límite es por equipo).
ok((await otro('POST', '/api/login', { usuario: nu, clave: 'clave-nueva-456' }, { 'X-Forwarded-For': '10.9.8.7' })).s === 200, 'ingresa con la contraseña nueva');
await restaurarAjustes();

// Limpieza: cajas cerradas, producto y usuario de prueba inactivos.
for (const c of [caja, otro]) { const a = await actual(c); if (a) await c('POST', `/api/caja/${a.id}/cerrar`, { efectivoContado: 0 }); }
await admin('PUT', `/api/productos/${np.id}`, { nombre: np.nombre, categoria: np.categoria, precio: 20000, activo: false, seVende: true, controlaStock: true });
await admin('PUT', `/api/usuarios/${uOtro.id}`, { activo: false });
ok((await otro('GET', '/api/productos')).s === 401, 'usuario desactivado pierde la sesión');
console.log(fallas ? `\n${fallas} FALLAS` : '\nTODO OK');
process.exit(fallas ? 1 : 0);
