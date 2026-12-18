# Puesta en marcha del POS en Río Vivo Spa

Dirección del POS: https://riovivo-pos.up.railway.app

## 1. Antes de la videollamada (tú, como administrador)

- [ ] **Contraseñas.** Administración → Usuarios → "Contraseña". Cambia la de `admin` y la de `caja`.
      No dejes las iniciales del proyecto: están escritas en el código del repositorio.
- [ ] **Repositorio privado.** GitHub → riovivo-pos → Settings → Danger Zone → Change visibility.
      Después confirma que Railway sigue conectado al repositorio.
- [ ] **Copias de seguridad.** Railway → servicio Postgres → Backups: activa la copia diaria y crea una manual.
      Con o sin esa opción, descarga también la copia del POS cada noche (Administración → Ajustes → "Descargar copia").
- [x] **Plan de Railway.** Hobby. Revisa que el pago esté al día: si se cancela, el POS se apaga.
- [ ] **Un usuario por persona.** Nunca compartido: la caja, las ventas y los abonos quedan a nombre de quien entra.
      - `ana` (Ana, toma las reservas por WhatsApp y registra los abonos): ya está creada, pero **sin contraseña**.
        Asígnasela en "Contraseña" y revisa que tenga marcado "Puede registrar abonos".
      - `caja` (recepción): vende y cobra. Puede crear reservas; para registrarles el abono, marca también
        "Puede registrar abonos" en su usuario.
      - `admin`: todo, incluidos los abonos.
- [ ] **Ajustes.** Métodos de pago (efectivo y transferencia), tope de descuento y enlace de reseñas.
- [ ] **Precios.** Revisa con ellos la lista de Productos, uno por uno.
- [ ] **Limpiar las pruebas.** Administración → Ajustes → "Empezar desde cero". Descarga una copia y borra ventas, cajas,
      cuentas, abonos, pedidos, gastos, clientes y movimientos. Conserva productos, precios, usuarios y ajustes.
      Se puede repetir durante 48 horas desde la primera vez; después la opción desaparece.

## 2. En la videollamada: dejarlo instalado (10 minutos)

1. Que compartan pantalla y abran **Google Chrome** actualizado.
2. Entrar a la dirección del POS. Cada persona escribe su propia contraseña.
3. Menú ⋮ → Guardar y compartir → **Crear acceso directo** (o "Instalar página como app"). Queda el ícono en el escritorio.
4. Pestaña Pedidos → botón "Aviso con sonido" activado y volumen del computador arriba.
   Chrome solo deja sonar después del primer clic en la página.
5. Si van a imprimir: hacer una venta de prueba → Imprimir → elegir su impresora y el tamaño de papel. Luego anularla.
6. Abrir **web.whatsapp.com** en el mismo Chrome con el WhatsApp del spa. Así el comprobante se envía desde el ticket
   (botón "Enviar por WhatsApp") aunque no haya impresora: se abre el chat con el mensaje escrito y solo falta enviarlo.
7. Dejar a la mano el celular con datos, para compartir internet si se cae el wifi.

## 3. En la videollamada: ensayo (20 minutos)

Que lo hagan ellos, no tú. Marca lo que salga bien.

| # | Que hagan esto | Debe pasar |
|---|---|---|
| 1 | Abrir caja con la base real del cajón | Desaparece el aviso "Caja cerrada" |
| 2 | Vender un producto en efectivo y escribir con cuánto paga | Muestra el cambio y el ticket |
| 3 | Vender algo dividido: parte efectivo, parte transferencia | Solo deja cobrar cuando suma exacto |
| 4 | Pedir desde la carta con un celular | Llega a WhatsApp y suena en Pedidos |
| 5 | Aceptar ese pedido | Queda en la cuenta con el nombre de la persona |
| 6 | Ana crea una reserva para mañana, le agrega un plan y le abona la mitad | La reserva muestra lo abonado y lo que falta, y la precuenta llega por WhatsApp |
| 7 | La cajera cobra la cuenta | Solo cobra el saldo |
| 8 | Agregar productos y recargar la página (F5) | La venta sigue ahí |
| 9 | Desconectar el wifi e intentar cobrar; reconectar y cobrar otra vez | Franja roja, y al final **una sola** venta |
| 10 | Vender anotando un celular y enviar el comprobante por WhatsApp | Se abre el chat de esa persona con el mensaje listo |
| 11 | El administrador anula las ventas del ensayo | Salen tachadas y no suman |
| 12 | Cerrar caja contando el efectivo | La cajera no ve la diferencia; el administrador sí |

Al terminar: Ajustes → **"Empezar desde cero"** otra vez para borrar el ensayo, revisar las unidades en Inventario y abrir la caja de verdad.
**Nunca usarlo después de la primera venta real.**

## 4. Cada día

- **Al llegar:** entrar con su usuario y abrir caja contando la base.
- **Un usuario por navegador:** si en el mismo navegador alguien entra con otro usuario (aunque sea en otra pestaña),
  las demás pestañas avisan "Entraste como … en otra pestaña" y no guardan nada a nombre de quien no es.
  Para tener dos usuarios a la vez en el mismo equipo, el segundo entra en una ventana de incógnito o en otro navegador.
- **Durante el turno:** lo que se consume y se paga al final va a una **cuenta**, no a una venta.
- **El celular del cliente** es opcional y con su permiso. Sirve para el comprobante y para ver en Reportes quién compra más.
- **Al salir:** contar el efectivo, cerrar caja y salir de la sesión.
- **El administrador, en la noche:** descargar la copia y subirla a una carpeta privada de Drive (tiene celulares de clientes). Revisar las diferencias en Cajas y las facturas vencidas en Gastos.
- **Facturas de proveedores:** en Gastos, con NIT, número, fecha e IVA si lo trae. Si se anota el detalle producto por
  producto (cantidad y costo unitario), el total sale solo y Reportes muestra "En qué se gasta más". Sin detalle, basta el total.
- **Reportes:** además de las ventas, muestra los egresos del período (por categoría y por proveedor) y ventas menos
  egresos, comparados con el período anterior. "Detalle de gastos" baja a Excel una fila por producto de cada factura.

### Tu supervisión

- **Monitoreo:** https://riovivo-pos.up.railway.app/monitor. Solo entra el usuario `david` con rol Administrador
  (se cambia con la variable `MONITOR_USUARIO` en Railway). Es de solo lectura y se actualiza cada 30 segundos.
- **Aviso si el POS se cae:** el monitoreo no puede avisar si está cerrado o si el servidor está apagado. Crea una alerta en un
  vigilante externo (por ejemplo, UptimeRobot) que revise https://riovivo-pos.up.railway.app/salud.

## 5. Si algo pasa

| Qué pasa | Qué hacer |
|---|---|
| Franja roja "Sin conexión" | No cerrar la página. Compartir internet desde el celular y repetir lo mismo, sin cambiar nada |
| "No sabemos si quedó guardado" | Repetir igual. Si ya había quedado, avisa y no lo registra dos veces |
| Sin internet un buen rato | Anotar en papel hora, productos, total y método de pago. Pasarlo al POS cuando vuelva |
| "El total cambió" | Alguien cargó algo a esa cuenta o cambió un precio. Revisar y cobrar de nuevo |
| El cliente pregunta cómo va su cuenta | Abre la cuenta y toca **Ver precuenta**: se imprime o se envía por WhatsApp sin cobrar |
| Reservan y abonan por WhatsApp antes de venir | Cuentas → **Nueva reserva** (nombre, día, detalles) → agrega el plan → **+ Registrar abono**. **Ver precuenta** → WhatsApp le envía la confirmación. Cuando llegue: abre la reserva y toca **Ya llegó** |
| Reservó, abonó y no vino (el abono no se devuelve) | Un administrador cambia el precio del plan al valor del abono y toca **Cerrar cuenta (pagada con abonos)**: queda como venta |
| Reservó y pide devolución | Tras devolver el dinero, un administrador toca **Eliminar abono** y cancela la reserva |
| Se registró un abono por error | Quien lo registró toca **Eliminar abono** en los primeros 10 minutos (con su caja abierta). Después, un administrador. Queda anotado quién lo eliminó |
| Abonan a un plan o consumo | **+ Registrar abono** y elige en "Para qué es" el consumo; queda marcado debajo de esa línea con lo que falta |
| Hay que cobrar otro precio | En la venta o cuenta, toca el precio del producto (lápiz) y escribe el nuevo. Solo cambia ahí. Recepción puede bajarlo hasta el tope de descuento de Ajustes; más, un administrador |
| Se cobró algo equivocado | Solo un administrador: Ventas del día → ticket → Anular, y registrar la correcta |
| "Esta caja quedó abierta de otro día" | Cerrarla con su conteo y abrir una nueva |
| Olvidó la contraseña | Administrador: Usuarios → Contraseña |
| "Entraste como … en otra pestaña" | Otra persona entró en este navegador. **Seguir como** ella, o **Entrar como** la anterior (cierra la otra sesión) |
| "No tienes permiso para registrar abonos" | Un administrador marca "Puede registrar abonos" en Usuarios; se toma solo, sin volver a entrar |
| "Demasiados intentos" | Esperar 10 minutos |
| No suena un pedido | Dar un clic en la página y revisar el volumen. El pedido también llega a WhatsApp |
| La pantalla se ve rara después de un cambio | Recargar con F5 |

### Si se pierde la base de datos

1. Crear una base Postgres nueva en Railway y poner su dirección pública como `DATABASE_URL` en la terminal.
2. `npm run db:deploy` crea las tablas.
3. `npm run copia:restaurar -- C:/ruta/riovivo-copia-AAAA-MM-DD.json.gz` carga todo y muestra una contraseña temporal de administrador.
4. Conectar el POS a esa base, entrar y asignar contraseñas nuevas.

Vuelve todo lo que había al descargar la copia; lo vendido después se pasa del papel o de WhatsApp.
El programa no escribe en una base que ya tenga ventas.

## 6. Lo que este POS no hace

- No emite factura electrónica de la DIAN: el ticket y el mensaje de WhatsApp son comprobantes. Que lo confirmen con su contador antes de reemplazar lo que usan hoy.
- No funciona sin internet.
