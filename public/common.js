// Utilidades compartidas por las pantallas de ventas y administración.
const ZONA = 'America/Bogota';
const fmtCop = new Intl.NumberFormat('es-CO', { style: 'currency', currency: 'COP', maximumFractionDigits: 0 });
const cop = (n) => fmtCop.format(n);
const METODOS = { EFECTIVO: 'Efectivo', TARJETA: 'Tarjeta', TRANSFERENCIA: 'Transferencia', MIXTO: 'Mixto', ABONO: 'Abono' };
const $ = (sel, raiz = document) => raiz.querySelector(sel);

function esc(v) {
  return String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]);
}

// Sonidos cortos generados en el navegador (sin archivos de audio).
let audioCtx = null;
/** Toca notas [frecuencia Hz, inicio s, duración s]. Necesita que la persona ya haya tocado la página. */
function tocar(notas, volumen = 0.3) {
  try {
    audioCtx ??= new AudioContext();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const t0 = audioCtx.currentTime;
    for (const [f, t, d] of notas) {
      const o = audioCtx.createOscillator(), g = audioCtx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0.0001, t0 + t);
      g.gain.exponentialRampToValueAtTime(volumen, t0 + t + 0.015);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + t + d);
      o.connect(g).connect(audioCtx.destination);
      o.start(t0 + t);
      o.stop(t0 + t + d + 0.02);
    }
  } catch { /* navegador sin audio: la venta sigue igual */ }
}

// Voz en español latino (la del sistema o del navegador). Se elige la más natural disponible.
let vozLatina = null;
function elegirVoz() {
  if (!('speechSynthesis' in window)) return;
  const voces = speechSynthesis.getVoices().filter((v) => /^es/i.test(v.lang));
  const rango = (v) => {
    const lang = v.lang.replace('_', '-').toLowerCase();
    const region = ['es-co', 'es-mx', 'es-us', 'es-419'].indexOf(lang);
    // Se prefieren voces latinas, femeninas y "naturales" (más suaves que las robóticas).
    const suave = /sabina|paulina|dalia|salome|salomé|elena|camila|google|natural|online/i.test(v.name) ? 0.6 : 0;
    return (region === -1 ? (lang === 'es-es' ? 9 : 5) : region) - suave;
  };
  vozLatina = voces.sort((a, b) => rango(a) - rango(b))[0] ?? null;
}
if ('speechSynthesis' in window) {
  elegirVoz();
  speechSynthesis.addEventListener?.('voiceschanged', elegirVoz);
}
/** Dice el texto con voz suave (un poco más lenta que lo normal). */
function decir(texto) {
  try {
    if (!('speechSynthesis' in window)) return;
    const u = new SpeechSynthesisUtterance(texto);
    if (vozLatina) { u.voice = vozLatina; u.lang = vozLatina.lang; } else u.lang = 'es-MX';
    u.rate = 0.92;
    u.pitch = 1.05;
    u.volume = 0.9;
    speechSynthesis.cancel();
    speechSynthesis.speak(u);
  } catch { /* sin voz: queda el timbre */ }
}

// Avisos con voz grabada (ElevenLabs, generada con `npm run voces`). Si no hay audio para
// ese aviso, se usa la voz del sistema con el mismo texto.
let vocesGrabadas = new Set();
fetch('/static/voz/manifiesto.json')
  .then((r) => (r.ok ? r.json() : null))
  .then((m) => { vocesGrabadas = new Set(m?.claves ?? []); })
  .catch(() => {});
/** "Mesa 3" → "mesa-3" (igual que en scripts/generar-voces.mjs). */
const claveVoz = (s) => String(s).normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
/** Reproduce el primer audio grabado de la lista; si no hay ninguno, lo dice la voz del sistema. */
function anunciar(claves, texto) {
  const clave = claves.find((c) => vocesGrabadas.has(c));
  if (!clave) return decir(texto);
  try {
    const audio = new Audio(`/static/voz/${clave}.mp3`);
    audio.volume = 0.95;
    audio.play().catch(() => decir(texto));
  } catch {
    decir(texto);
  }
}

function hoyIso() {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA }).format(new Date());
}
function hora(iso) {
  return new Date(iso).toLocaleTimeString('es-CO', { timeZone: ZONA, hour: '2-digit', minute: '2-digit' });
}
function fechaHora(iso) {
  return new Date(iso).toLocaleString('es-CO', { timeZone: ZONA, dateStyle: 'medium', timeStyle: 'short' });
}
/** "2026-11-16" → "lun, 16 nov 2026" */
function diaLargo(dia) {
  return new Date(`${dia}T12:00:00-05:00`).toLocaleDateString('es-CO', {
    timeZone: ZONA, weekday: 'short', day: 'numeric', month: 'short', year: 'numeric',
  });
}

// Envíos que quedaron en duda (se cayó el internet antes de la respuesta): si se repite lo mismo,
// va con la misma clave y el servidor no lo registra dos veces.
const enDuda = new Map();
const DUDA_MS = 10 * 60 * 1000;
function claveOperacion(firma) {
  const d = enDuda.get(firma);
  if (d && Date.now() - d.desde < DUDA_MS) return d.clave;
  const clave = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, '0')).join('');
  enDuda.set(firma, { clave, desde: Date.now() });
  return clave;
}

// Fallas de la página: se avisan al servidor para el monitoreo (pocas, y sin interrumpir a nadie).
const fallasVistas = new Set();
function avisarFalla(tipo, datos) {
  if (location.pathname === '/login' || fallasVistas.size >= 10) return;
  const firma = `${tipo} ${datos.mensaje ?? Date.now()}`;
  if (fallasVistas.has(firma)) return;
  fallasVistas.add(firma);
  fetch('/api/falla', {
    method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ tipo, pagina: location.pathname, ...datos }),
  }).catch(() => {});
}
window.addEventListener('error', (e) => {
  if (e.message) avisarFalla('pantalla', { mensaje: `${e.message} (${(e.filename || '').split('/').pop()}:${e.lineno})` });
});
window.addEventListener('unhandledrejection', (e) => {
  const m = e.reason?.message ?? String(e.reason);
  // Sin internet o sesión vencida ya tienen su propio aviso.
  if (!/conexión|Sesión vencida|Sesión cambiada|Failed to fetch|NetworkError|aborted/i.test(m)) avisarFalla('pantalla', { mensaje: m });
});

/** Franja fija mientras no haya conexión con el servidor. */
let cortadaDesde = null;
function conexion(hay) {
  if (!hay) cortadaDesde ??= Date.now();
  else if (cortadaDesde) {
    avisarFalla('corte', { ms: Date.now() - cortadaDesde });
    cortadaDesde = null;
  }
  let el = $('#sin-conexion');
  if (hay && !el) return;
  if (!el) {
    el = document.createElement('div');
    el.id = 'sin-conexion';
    el.setAttribute('role', 'alert');
    el.textContent = 'Sin conexión. No cierres ni recargues esta página: lo que estás haciendo sigue aquí.';
    document.body.append(el);
  }
  el.hidden = hay;
}
window.addEventListener('offline', () => conexion(false));

// ---------- Usuario de esta pantalla ----------
// La sesión es una cookie por navegador: si en otra pestaña entra otra persona, la cookie cambia
// para todas. Cada pedido dice para quién se abrió la pantalla y el servidor lo frena si ya no es.
let yoPantalla = null;
const ROLES = { ADMIN: 'Administrador', VENDEDOR: 'Vendedor', COCINA: 'Cocina y bar' };

/** Aviso que no se puede ignorar: otra persona entró en este navegador. */
function sesionCambiada(otro) {
  if ($('#dlg-sesion')) return;
  const antes = yoPantalla?.nombre ?? 'otro usuario';
  const d = document.createElement('dialog');
  d.id = 'dlg-sesion';
  d.setAttribute('aria-labelledby', 'titulo-sesion');
  d.innerHTML = `<div class="apilado">
      <h2 id="titulo-sesion">Entraste como ${esc(otro.nombre)} en otra pestaña</h2>
      <p style="margin:0">Esta pantalla era de <b>${esc(antes)}</b>. Para no registrar nada a nombre de quien no es, lo último que intentaste aquí no se hizo.</p>
      <p class="tenue chico" style="margin:0">En un mismo navegador solo puede haber una persona conectada. Para trabajar con dos usuarios a la vez, abre el otro en una ventana de incógnito o en otro navegador.</p>
      <div class="botones">
        <button type="button" class="btn" data-sesion="entrar">Entrar como ${esc(antes)}</button>
        <button type="button" class="btn primario" data-sesion="seguir" autofocus>Seguir como ${esc(otro.nombre)}</button>
      </div>
    </div>`;
  document.body.append(d);
  // Sin Esc: la pantalla quedaría con el usuario equivocado.
  d.addEventListener('cancel', (e) => e.preventDefault());
  d.onclick = async (e) => {
    const b = e.target.closest('[data-sesion]');
    if (!b) return;
    if (b.dataset.sesion === 'seguir') return location.reload();
    await fetch('/api/logout', { method: 'POST' }).catch(() => {});
    location.href = '/login';
  };
  d.showModal();
}

/**
 * Compara la pantalla con la sesión actual. Si es otra persona, avisa; si es la misma, toma
 * los permisos de ahora (por ejemplo, "Puede abonar" marcado después de entrar).
 */
let revisando = null;
function revisarSesion() {
  if (!yoPantalla || revisando) return revisando;
  revisando = (async () => {
    try {
      const r = await fetch('/api/me', { signal: AbortSignal.timeout(10000) });
      if (r.status === 401) { location.href = '/login?vencida=1'; return; }
      const ahora = r.ok ? await r.json() : null;
      if (!ahora) return;
      if (ahora.id !== yoPantalla.id) return sesionCambiada(ahora);
      if (ahora.rol !== yoPantalla.rol) return location.reload(); // otra área: el servidor decide a dónde va
      const cambio = ahora.puedeAbonar !== yoPantalla.puedeAbonar || ahora.nombre !== yoPantalla.nombre;
      Object.assign(yoPantalla, ahora);
      if (cambio) document.dispatchEvent(new CustomEvent('sesion-actualizada', { detail: yoPantalla }));
    } catch { /* sin conexión: ya lo avisa la franja */ } finally {
      revisando = null;
    }
  })();
  return revisando;
}

async function api(metodo, url, cuerpo) {
  const firma = metodo === 'POST' ? `${url} ${JSON.stringify(cuerpo ?? null)}` : null;
  const sinRespuesta = () => {
    conexion(false);
    return new Error(firma && url !== '/api/login'
      ? 'Se cortó la conexión y no sabemos si quedó guardado. Cuando vuelva, repite lo mismo sin cambiar nada: no se registra dos veces.'
      : 'No hay conexión con el servidor. Revisa el internet e intenta de nuevo.');
  };
  let r;
  try {
    r = await fetch(url, {
      method: metodo,
      headers: {
        ...(cuerpo ? { 'Content-Type': 'application/json' } : {}),
        ...(firma ? { 'X-Operacion': claveOperacion(firma) } : {}),
        ...(yoPantalla ? { 'X-Usuario': String(yoPantalla.id) } : {}),
      },
      body: cuerpo ? JSON.stringify(cuerpo) : undefined,
      // Con un wifi malo la petición puede quedarse colgada: se corta y se avisa.
      signal: AbortSignal.timeout(cuerpo?.foto ? 60000 : 20000),
    });
  } catch {
    throw sinRespuesta();
  }
  // Servidor reiniciando (por ejemplo, mientras se publica una versión nueva).
  if (r.status === 502 || r.status === 503 || r.status === 504) throw sinRespuesta();
  let datos = null;
  try {
    datos = await r.json();
  } catch (err) {
    // La respuesta se cortó por la mitad.
    if (r.ok && !(err instanceof SyntaxError)) throw sinRespuesta();
  }
  conexion(true);
  if (firma) enDuda.delete(firma);
  if (r.status === 401 && url !== '/api/login') {
    location.href = '/login?vencida=1';
    throw new Error('Sesión vencida');
  }
  if (r.status === 409 && datos?.sesionCambiada) {
    sesionCambiada(datos.sesionCambiada);
    throw new Error('Sesión cambiada');
  }
  // Sin permiso: puede que los permisos hayan cambiado; la pantalla se pone al día.
  if (r.status === 403) revisarSesion();
  if (!r.ok) throw new Error(datos?.error || 'No se pudo completar la acción');
  return datos;
}

let relojAviso;
/**
 * Mensaje corto abajo de la pantalla. Con `accion` ({ texto, fn }) muestra un botón
 * (por ejemplo "Deshacer") y se queda un poco más.
 */
function aviso(texto, mal = false, accion = null) {
  if ($('#dlg-sesion')) return; // el aviso de sesión cambiada ya explica qué pasó
  let el = $('#aviso');
  if (!el) {
    el = document.createElement('div');
    el.id = 'aviso';
    el.setAttribute('role', 'status');
    document.body.append(el);
  }
  el.textContent = texto;
  if (accion) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = accion.texto;
    b.onclick = () => { el.hidden = true; accion.fn(); };
    el.append(b);
  }
  el.className = mal ? 'mal' : '';
  el.hidden = false;
  clearTimeout(relojAviso);
  relojAviso = setTimeout(() => (el.hidden = true), accion ? 6000 : mal ? 6000 : 3000);
}

// ---------- Campos de dinero ----------
// Se escriben con separador de miles ("430.000") para no confundir un cero, y se leen como número.
const fmtMiles = new Intl.NumberFormat('es-CO', { maximumFractionDigits: 0 });
/** Pesos escritos en el campo (null si está vacío). */
function leerPesos(el) {
  const d = String(el.value).replace(/\D/g, '');
  return d === '' ? null : Number(d);
}
function ponerPesos(el, n) {
  el.value = n === null || n === undefined || n === '' ? '' : fmtMiles.format(Number(n));
}
/** Convierte un campo numérico en campo de pesos: teclado numérico, puntos de miles y sin flechas. */
function campoPesos(el) {
  el.type = 'text';
  el.inputMode = 'numeric';
  el.autocomplete = 'off';
  el.addEventListener('input', () => {
    const pos = el.selectionStart ?? el.value.length;
    const digitosAntes = el.value.slice(0, pos).replace(/\D/g, '').length;
    const n = leerPesos(el);
    el.value = n === null ? '' : fmtMiles.format(Math.min(n, 2_000_000_000));
    // El cursor queda después del mismo número de dígitos que antes.
    let i = 0;
    for (let vistos = 0; i < el.value.length && vistos < digitosAntes; i++) if (/\d/.test(el.value[i])) vistos++;
    if (document.activeElement === el) el.setSelectionRange(i, i);
  });
}

/** Confirmación con diálogo propio (legible en tablet). Resuelve true si se acepta. */
function confirmar(texto, etiqueta = 'Confirmar') {
  return new Promise((resolver) => {
    const d = document.createElement('dialog');
    d.innerHTML = `<p style="margin:0">${esc(texto)}</p>
      <div class="botones"><button class="btn" value="no" autofocus>Cancelar</button><button class="btn rojo" value="si">${esc(etiqueta)}</button></div>`;
    document.body.append(d);
    d.onclick = (e) => {
      const b = e.target.closest('button');
      if (b) d.close(b.value);
    };
    d.onclose = () => {
      d.remove();
      resolver(d.returnValue === 'si');
    };
    d.showModal();
  });
}

function textoDiferencia(dif) {
  return dif === 0 ? 'Cuadra exacto' : dif > 0 ? `Sobrante ${cop(dif)}` : `Faltante ${cop(-dif)}`;
}

/** Cuadre de una caja. Abierta: totales en vivo. Cerrada: lo que se guardó al cerrar. */
function htmlCuadre(c) {
  const q = c.cuadre;
  const cerrada = c.estado === 'CERRADA';
  // Cierre ciego (vendedor): solo lo que declaró; el cuadre completo lo ve el administrador.
  if (q.ciego) return `
    <h3>Caja N.º ${c.id}</h3>
    <p class="centro tenue chico">${esc(c.usuario.nombre)}<br>Abierta: ${esc(fechaHora(c.abiertaEn))}<br>
      ${cerrada ? `Cerrada: ${esc(fechaHora(c.cerradaEn))} por ${esc(c.cerradaPor?.nombre)}` : 'Aún abierta'}</p>
    <div class="totales">
      <div><span>Base inicial</span><span>${cop(q.base)}</span></div>
      <div><span>Ventas registradas</span><span>${q.ventas}</span></div>
      ${cerrada ? `<div class="total"><span>Efectivo declarado</span><span>${cop(q.efectivoContado)}</span></div>` : ''}
    </div>
    <p class="tenue chico">${cerrada ? 'Cierre ciego entregado. El administrador revisa el cuadre.' : 'Cierre ciego: al cerrar solo declaras lo que contaste.'}</p>
    ${c.nota ? `<p class="tenue chico">Nota: ${esc(c.nota)}</p>` : ''}`;
  return `
    <h3>Cuadre de caja N.º ${c.id}</h3>
    <p class="centro tenue chico">${esc(c.usuario.nombre)}<br>Abierta: ${esc(fechaHora(c.abiertaEn))}<br>
      ${cerrada ? `Cerrada: ${esc(fechaHora(c.cerradaEn))} por ${esc(c.cerradaPor?.nombre)}` : 'Aún abierta'}</p>
    <div class="totales">
      <div><span>Base inicial</span><span>${cop(q.base)}</span></div>
      <div><span>+ Ventas en efectivo</span><span>${cop(q.efectivo)}</span></div>
      ${q.abonosEfectivo ? `<div><span>+ Abonos en efectivo</span><span>${cop(q.abonosEfectivo)}</span></div>` : ''}
      ${q.gastosEfectivo ? `<div><span>− Gastos pagados del cajón</span><span>${cop(q.gastosEfectivo)}</span></div>` : ''}
      <div><b>Efectivo esperado</b><b>${cop(q.efectivoEsperado)}</b></div>
      ${cerrada ? `<div><span>Efectivo contado</span><span>${cop(q.efectivoContado)}</span></div>
      <div class="total ${q.diferencia < 0 ? 'falta' : ''}"><span>Diferencia</span><span>${textoDiferencia(q.diferencia)}</span></div>` : ''}
    </div>
    <div class="totales">
      ${q.tarjeta ? `<div><span>Ventas con tarjeta</span><span>${cop(q.tarjeta)}</span></div>` : ''}
      <div><span>Ventas por transferencia</span><span>${cop(q.transferencia)}</span></div>
      <div><b>Total vendido · ${q.ventas} ${q.ventas === 1 ? 'venta' : 'ventas'}</b><b>${cop(q.totalVentas)}</b></div>
      ${q.anuladas ? `<div class="tenue chico"><span>Anuladas (no cuentan): ${q.anuladas}</span><span>${cop(q.totalAnulado)}</span></div>` : ''}
      ${q.abonosOtros ? `<div><span>Abonos por transferencia o tarjeta</span><span>${cop(q.abonosOtros)}</span></div>` : ''}
    </div>
    ${q.anuladasTrasCierre.ventas ? `<p class="error">Después del cierre se anularon ${q.anuladasTrasCierre.ventas} venta(s) por ${cop(q.anuladasTrasCierre.total)}. El cuadre guardado no cambia.</p>` : ''}
    ${c.nota ? `<p class="tenue chico">Nota: ${esc(c.nota)}</p>` : ''}`;
}

/** "573001234567" → "300 123 4567"; de otro país, con su indicativo. */
function celularLegible(c) {
  if (!c) return '';
  return /^573\d{9}$/.test(c) ? `${c.slice(2, 5)} ${c.slice(5, 8)} ${c.slice(8)}` : `+${c}`;
}

/** Pie del ticket con el QR de reseñas (vacío si no hay enlace configurado). */
function htmlResena(ajustes) {
  if (!ajustes?.resenaUrl) return '';
  try {
    return `<div class="qr-resena">${QR.svg(ajustes.resenaUrl, { titulo: 'QR para calificar la experiencia' })}<p>${esc(ajustes.resenaTexto)}</p></div>`;
  } catch {
    return '';
  }
}

/** Filas de la tabla de cajas (ventas y administración). */
function filasCajas(cajas, conCerrar = false) {
  if (!cajas.length) return '<tr><td colspan="7" class="vacio">Aún no hay cajas.</td></tr>';
  return cajas.map((c) => {
    const q = c.cuadre;
    const cerrada = c.estado === 'CERRADA';
    return `<tr class="clic" data-caja="${c.id}" tabindex="0">
      <td>${c.id}</td><td>${esc(c.usuario.nombre)}</td>
      <td class="chico">${esc(fechaHora(c.abiertaEn))}</td>
      <td class="chico">${cerrada ? esc(fechaHora(c.cerradaEn)) : '<span class="etiqueta">Abierta</span>'}</td>
      <td class="num">${q.ciego ? '—' : cop(q.efectivoEsperado)}</td>
      <td class="num">${cerrada ? cop(q.efectivoContado) : '—'}</td>
      <td class="num">${cerrada && q.ciego ? '<span class="etiqueta gris">Entregada</span>' : cerrada
        ? `<span class="etiqueta ${q.diferencia < 0 ? 'rojo' : q.diferencia > 0 ? 'gris' : ''}">${textoDiferencia(q.diferencia)}</span>`
        : conCerrar ? `<button class="btn mini" data-cerrar-caja="${c.id}">Cerrar</button>` : '—'}</td></tr>`;
  }).join('');
}

/** Suma días a una fecha "AAAA-MM-DD". */
function sumarDias(dia, n) {
  const d = new Date(`${dia}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

/** Pestañas: botones [data-vista] muestran la sección #vista-<nombre>. */
function iniciarPestanas(alAbrir) {
  const botones = [...document.querySelectorAll('.pestanas button[data-vista]')];
  // Patrón de pestañas accesible: cada pestaña controla su panel y se recorren con las flechas.
  for (const b of botones) {
    const panel = $(`#vista-${b.dataset.vista}`);
    b.id ||= `pestana-${b.dataset.vista}`;
    b.setAttribute('aria-controls', panel.id);
    panel.setAttribute('role', 'tabpanel');
    panel.setAttribute('aria-labelledby', b.id);
  }
  function abrir(nombre) {
    for (const b of botones) {
      const activa = b.dataset.vista === nombre;
      b.setAttribute('aria-selected', activa);
      b.tabIndex = activa ? 0 : -1;
      $(`#vista-${b.dataset.vista}`).hidden = !activa;
    }
    document.body.dataset.vista = nombre;
    alAbrir(nombre);
  }
  for (const b of botones) {
    b.onclick = () => abrir(b.dataset.vista);
    b.onkeydown = (e) => {
      if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
      const i = (botones.indexOf(b) + (e.key === 'ArrowRight' ? 1 : -1) + botones.length) % botones.length;
      botones[i].focus();
      abrir(botones[i].dataset.vista);
    };
  }
  abrir(botones[0].dataset.vista);
}

/** Encabezado: nombre del usuario y botón de salir. Devuelve el usuario en sesión. */
async function iniciarSesionUi() {
  const yo = await api('GET', '/api/me');
  yoPantalla = yo;
  // Al volver a esta pestaña (y cada minuto) se revisa que siga siendo la misma persona.
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') revisarSesion(); });
  window.addEventListener('focus', () => revisarSesion());
  setInterval(() => { if (document.visibilityState === 'visible') revisarSesion(); }, 60_000);
  // Quién está conectado: iniciales, nombre y rol (el nombre puede coincidir con un área, p. ej. "Administración").
  const iniciales = yo.nombre.split(/\s+/).filter(Boolean).slice(0, 2).map((p) => p[0]).join('').toUpperCase();
  $('#yo').textContent = yo.nombre;
  $('#yo-rol').textContent = ROLES[yo.rol] ?? '';
  $('#yo-iniciales').textContent = iniciales || '?';
  $('.usuario').title = `${yo.nombre} · ${$('#yo-rol').textContent}`;
  $('#salir').onclick = async () => {
    await api('POST', '/api/logout');
    location.href = '/login';
  };
  return yo;
}
