# ReservaFácil

API REST e interfaz web para gestionar el inventario de habitaciones de un hotel boutique.

## Estado del proyecto

🚧 Están implementadas las tareas 1 a 21 del plan, incluida toda la interfaz web. Antes de usarla con datos reales faltan las decisiones y comprobaciones de la [guía de operación](./operacion.md).

## Arranque local

Requiere Node.js 22.18+ (serie 22) o 24+ y una base de datos MySQL/MariaDB (`utf8mb4`, InnoDB y restricciones `CHECK`). Desde la raíz del repositorio:

```powershell
npm ci
Copy-Item .env.example .env   # completa DB_TYPE, DB_NAME, DB_USER, DB_PASSWORD y JWT_SECRET
npm run build
npm run migration:run
npm start
```

La interfaz se abre en `http://localhost:3000/`.

`GET http://localhost:3000/health` devuelve `200` con `{"status":"ok"}`, o `503` si la base no responde; es la única ruta fuera del prefijo `/api/v1`. `PORT` permite cambiar el puerto. El archivo `.env` es local y no se versiona; las variables `DB_*` y `JWT_SECRET` (mínimo 32 caracteres) son obligatorias y la aplicación no arranca sin una base accesible. `JWT_EXPIRES_IN` (por defecto `8h`) fija la duración del token.

Migraciones (compilan antes de ejecutarse): `npm run migration:generate -- src/infrastructure/persistence/typeorm/migrations/<Nombre>`, `npm run migration:run` y `npm run migration:revert`.

`DB_TYPE` admite `mysql` (predeterminado) o `mariadb`: selecciona el motor real para evitar diferencias falsas al generar migraciones. Las columnas `DATE` se leen como cadenas de calendario, sin conversión de zona horaria; las marcas `DATETIME(3)` se serializan en UTC.

Administrador de desarrollo: con la base migrada, `npm run seed:admin` crea el usuario `admin` (rol `administrador`) con la contraseña conocida definida en `src/scripts/seed-admin.ts`, guardada con bcrypt (10 rondas). Si `admin` ya existe no cambia nada y, con `NODE_ENV=production`, se niega a ejecutarse. En producción se usa [`npm run crear:admin`](./operacion.md#primer-administrador), que pide los datos en la terminal.

Inicio de sesión: `POST http://localhost:3000/api/v1/auth/login` con `{"username":"admin","password":"..."}` devuelve `200` con `{"accessToken":"<JWT>","tokenType":"Bearer","expiresIn":28800}`. Las credenciales no aceptadas (cuenta inexistente, inactiva o contraseña incorrecta) reciben el mismo `400` genérico.

Comprobaciones: `npm run build`, `npm test` (Jest sobre `dist`), `node --test` (dominio e integración) y `npx eslint .`. Las pruebas de integración usan el servidor de `.env`, pero cada una crea, migra y elimina su propia base temporal: requieren permisos `CREATE DATABASE`/`DROP DATABASE`. Para ejecutar una sola, por ejemplo: `node --test test/integration/inventory.test.mjs`, después de compilar.

## Inventario — Tarea 6

[InventoryModule](../src/infrastructure/inventory/inventory.module.ts) registra los controladores y conecta el [servicio](../src/application/use-cases/inventory.service.ts) con el puerto transaccional y TypeORM. Ejecuta `npm run migration:run` antes de usar las nuevas rutas.

Todas las rutas siguientes son relativas a `/api/v1` y requieren `Authorization: Bearer <JWT>`:

| Recurso | Operaciones |
| --- | --- |
| `/usuarios` | `GET`, `POST`; `GET/PATCH /:id`; `POST /:id/desactivar` (solo Administración) |
| `/tipos-habitacion` | `GET`, `POST`; `GET/PATCH /:id`; `POST /:id/desactivar` |
| `/habitaciones` | `GET`, `POST`; `GET/PATCH /:id`; `POST /:id/desactivar`; `PATCH /:id/estado-operativo` |
| Bloqueos | `POST /habitaciones/:id/bloqueos`; `GET /bloqueos?roomId=1&status=vigente`; `GET/PATCH/DELETE /bloqueos/:id` |

- Administración realiza las escrituras. Recepción puede usar los `GET` y cambiar el estado operativo. Login y `/health` siguen siendo públicos. Los guards comprueban también que la cuenta continúe activa y que su rol coincida con el JWT.
- Usuarios: `{"username":"recepcion1","password":"<12 caracteres o más>","role":"recepcionista"}`. El `PATCH` admite los mismos campos y `active`; las respuestas nunca incluyen la contraseña ni su hash. Cambiar el rol o desactivar la cuenta invalida sus tokens. No se puede desactivar ni quitar el rol al último administrador activo (`409`).
- El nombre de un tipo es único (`409` si se repite).
- Tipos: `{"name":"Doble","maxCapacity":2,"description":"Dos camas"}`. Habitaciones: `{"number":"101","roomTypeId":"1","capacity":2,"location":"Planta 1","operationalState":"lista_para_ocupar"}`. Los identificadores son cadenas, las capacidades enteros positivos y `description` admite `null`.
- El `PATCH` ordinario no acepta `operationalState`. Su endpoint específico recibe `{"operationalState":"pendiente_de_limpieza"}`; la máquina de estados valida la transición y un rechazo devuelve `409` sin cambios. Solo Administración puede poner o quitar `fuera_de_servicio_o_mantenimiento` (`403` para Recepción); al quitarlo se pasa a `pendiente_de_limpieza`. Ese estado impide el check-in, pero no las reservas: para impedirlas, crea un bloqueo. Un estado inicial prohibido devuelve `422`. La capacidad de una habitación no puede superar la del tipo.
- Bloqueos: `{"startsOn":"2027-01-10","endsOn":"2027-01-12"}` representa `[inicio, fin)`; omitir `endsOn` o enviarlo como `null` crea un bloqueo indefinido. Fechas inválidas: `400`; fin no posterior al inicio: `422`. `DELETE` registra `releasedAt`, conserva el historial y devuelve `204`.
- Las altas devuelven `201` con `Location`. Los listados aceptan `limit` (1–100, por defecto 25) y `cursor`; devuelven `{items,nextCursor}` en orden de ID ascendente. Un cursor no puede reutilizarse en otra colección.
- **RF-065:** un bloqueo, una desactivación, una reducción de capacidad o un cambio de tipo se rechaza con `409` si dejaría sin habitación compatible a una reserva confirmada o en estancia. Un bloqueo no puede empezar en una fecha pasada (`422`). `PATCH ... {"active":true}` permite reactivar; desactivar no borra ni cambia el estado operativo. Un tipo con habitaciones activas no se puede desactivar, y una habitación desactivada no admite cambios de estado operativo (`409`). Los bloqueos de una habitación pueden solaparse.
- Las escrituras adquieren primero `availability_guard.id=1` en una transacción `REPEATABLE READ`; el estado se lee bloqueado y se guarda en la misma transacción. Si falta la fila de control, la operación falla sin escribir.

## Tarifas — Tarea 7

| Operación en `/api/v1/tarifas` | Rol |
| --- | --- |
| `POST /` con `{"roomTypeId":"1","night":"2027-05-10","amountUsd":"100.00"}` | Administración |
| `POST /rango` con `{"roomTypeId":"1","startsOn":"2027-05-10","endsOn":"2027-05-15","amountUsd":"100.00"}`, y `"reemplazar":true` opcional | Administración |
| `PATCH /:id` con `{"amountUsd":"120.00"}` | Administración |
| `GET /?roomTypeId=1&from=2027-05-10&to=2027-05-15` y `GET /:id` | Ambos |

- Los importes son texto decimal en USD. `endsOn` y `to` se excluyen: el rango del ejemplo crea las noches del 10 al 14.
- Un rango admite hasta 366 noches y se guarda completo o no se guarda. Si alguna noche ya tiene tarifa, responde `409` de tipo `tarifas-existentes`, salvo que se envíe `"reemplazar": true`, que le pone el precio nuevo. Las reservas ya confirmadas no cambian.
- Un importe cero o una noche pasada (fecha de `America/Guayaquil`) devuelve `422`; un tipo desactivado, `409`.
- [RoomRatesService](../src/application/use-cases/room-rates.service.ts) calcula el importe base de una estancia e informa las noches sin tarifa o con tarifas solapadas. Aún no tiene endpoint: lo usarán las reservas.

## Disponibilidad — Tarea 8

`GET /api/v1/disponibilidad?arrival=2027-05-10&departure=2027-05-12&guests=2` (ambos roles; `roomTypeId` es opcional) devuelve, por cada tipo activo con capacidad suficiente:

- `rooms`: habitaciones que se pueden reservar para toda la estancia sin dejar a otra reserva sin sitio. El estado de limpieza de hoy no influye.
- `additionalReservations`: cuántas reservas iguales más se pueden aceptar a la vez. Puede ser menor que el número de habitaciones si hay reservas sin asignar.
- `baseAmountUsd`: importe base, o `null` con las noches afectadas en `rateProblems`.

Fechas iguales, invertidas o pasadas, y estancias de más de 90 noches, devuelven `422`. El [cálculo de asignación](../src/domain/reservation/allocation.ts) es exacto y también lo usa RF-065. 
## Reservas — Tarea 9

`POST /api/v1/reservas` (ambos roles) con `roomId` o `roomTypeId`, pero no ambos:

```json
{
  "roomTypeId": "1",
  "arrival": "2027-05-10",
  "departure": "2027-05-12",
  "guests": 2,
  "guest": { "fullName": "Ana Vera", "identityDocument": "0912345678", "email": "ana@example.com" }
}
```

- `phone`, `email` y `notes` son opcionales. El documento es texto libre.
- Siempre que la solicitud es válida responde `201`, y `resultado` indica qué se creó: `reserva_confirmada` o, si no hay habitación, `solicitud_en_espera`. `Location` apunta a `GET /reservas/:id` o `GET /solicitudes-en-espera/:id`.
- Si hay habitación pero falta una tarifa, responde `409` con `roomTypeId` y `rateProblems`, sin crear nada.
- Una reserva por tipo queda con `roomId: null` hasta que se le asigne habitación.
- Las altas simultáneas se ordenan mediante `availability_guard`; un interbloqueo repite la operación completa hasta 3 veces.

## Cambios y cancelaciones — Tarea 10

| Operación en `/api/v1` | Rol |
| --- | --- |
| `GET /reservas?status=confirmada`, con `arrivalFrom`, `arrivalTo`, `departureFrom` y `departureTo` opcionales | Ambos |
| `POST /reservas/busquedas` con `{"text":"andrade 101"}` y los mismos filtros | Ambos |
| `PUT /reservas/:id/habitacion` con `{"roomId":"1"}`, para una reserva sin habitación | Ambos |
| `PATCH /reservas/:id` con `arrival`, `departure`, `guests` y `roomId` o `roomTypeId` | Ambos |
| `POST /reservas/:id/cancelar` con `{"reason":"..."}` opcional | Administración |
| `GET /solicitudes-de-cambio?status=pendiente`; `POST /solicitudes-de-cambio/:id/aprobar` o `/rechazar` | Administración |
| `GET /solicitudes-de-cambio/:id` | Administración o quien la pidió |

El `PATCH` indica en `resultado` qué ocurrió:

- `reserva_actualizada` (`200`): había disponibilidad. El importe se recalcula si cambian las fechas o el tipo.
- `cambio_pendiente` (`201`): no la había y lo pidió recepción. La reserva sigue igual hasta que Administración decida.
- `reserva_cancelada_y_en_espera` (`200`): no la había y Administración envió `"cancelarSinDisponibilidad": true`. **Cancela la reserva original** y pone la opción nueva en lista de espera.

Sin esa autorización, Administración recibe un `409` de tipo `cancelacion-sin-autorizar` y no cambia nada. Lo mismo ocurre al aprobar un cambio que sigue sin disponibilidad.

Con el huésped alojado solo se puede cambiar `departure`, y sin disponibilidad responde `409`.

## Entradas, salidas y ausencias — Tarea 11

Ambos roles, en `/api/v1`. Las horas son las de `America/Guayaquil`.

| Operación | Condiciones |
| --- | --- |
| `POST /reservas/:id/check-in` con `{}` o `{"anticipado":true}` | Solo el día de entrada, con la habitación asignada y lista. Antes de las 15:00 exige `anticipado` |
| `POST /reservas/:id/check-out` con `{"operationalState":"pendiente_de_limpieza"}` o `"en_limpieza"` | Reserva en estancia, cualquier día |
| `POST /reservas/:id/confirmar-ausencia` | Reserva confirmada, desde las 22:00 del día de entrada |
| `PATCH /reservas/:id/huesped` con los datos que cambian | Reserva confirmada o en estancia |

- El check-in y el check-out responden `200` con `{reserva, habitacion}`, y cambian ambas en la misma transacción. Si no se cumple una condición, responden `409` sin cambiar nada.
- Para entrar otro día hay que modificar antes las fechas con `PATCH /reservas/:id`.
- El check-out y la ausencia liberan las noches restantes sin cambiar las fechas ni el importe de la reserva.
- Si el huésped no ha salido a las 12:30 del día previsto, su habitación deja de ofrecerse para esa noche hasta el check-out. Las reservas ya confirmadas para ella no cambian: hay que asignarles otra habitación o esperar la salida.
- El check-in y la ausencia anulan el cambio pendiente de aprobación que tuviera la reserva.

## Lista de espera y avisos — Tarea 12

Ambos roles, en `/api/v1`. Ejecuta antes `npm run migration:run`.

| Operación | Resultado |
| --- | --- |
| `GET /solicitudes-en-espera?status=en_espera` y `GET /solicitudes-en-espera/:id` | Solicitudes por orden de llegada |
| `POST /solicitudes-en-espera/:id/confirmar` | `201` con la reserva y su `Location`; `409` si no hay habitación, falta una tarifa o la solicitud ya no está en espera |
| `POST /solicitudes-en-espera/:id/retirar` | `200`; la solicitud se conserva como `retirada` |
| `GET /avisos?status=vigente&type=disponibilidad` | Avisos; `type` también admite `salida_tardia` y `posible_ausencia` |

- Una solicitud pasa a `vencida` el día siguiente a su fecha de entrada.
- Los avisos son de solo lectura. [NoticesJob](../src/interfaces/jobs/notices.job.ts) los revisa cada minuto: abre los que faltan y cierra (`cerrado`) aquellos cuya situación terminó, así que pueden tardar hasta un minuto en reflejar un cambio.
- Un aviso de disponibilidad no retiene la habitación: al confirmar se comprueba de nuevo.

## Impuestos, cargos y total — Tarea 13

Ejecuta antes `npm run migration:run`. **No hay ningún impuesto configurado de fábrica**: hasta crearlos, el total es igual al importe base.

| Operación en `/api/v1` | Rol |
| --- | --- |
| `GET`, `POST /impuestos-y-cargos`; `GET`, `PATCH /impuestos-y-cargos/:id` | Administración |
| `GET /reservas/:id/importes`, con cada cálculo de la reserva y su desglose | Ambos |

Ejemplo con valores ficticios: `{"kind":"impuesto","name":"Impuesto de ejemplo","mode":"porcentaje","value":"10","appliesToCharges":true}`.

- `kind` es `impuesto` o `cargo` y no se puede cambiar después. `mode` es `porcentaje`, `fijo_por_estancia` o `fijo_por_noche`, y `value` es el porcentaje o el importe en USD, como texto.
- `appliesToCharges` solo vale para impuestos porcentuales: los calcula sobre el importe base más los cargos.
- Para dejar de aplicar un concepto, envía `{"active":false}`.
- Cada concepto se redondea a centavos antes de sumarlo. Las reservas muestran `totalUsd`, y la disponibilidad, `concepts` y `totalUsd`.
- Cambiar la configuración no altera las reservas existentes. El importe se recalcula solo al cambiar sus fechas o su tipo.

## Pagos y reembolsos — Tarea 14

Ejecuta antes `npm run migration:run`. La API solo anota dinero que ya se cobró o devolvió por otro medio.

| Operación en `/api/v1` | Rol |
| --- | --- |
| `POST /reservas/:id/movimientos` con `{"type":"anticipo","amountUsd":"50.00","method":"efectivo"}` | Ambos; los reembolsos, solo Administración |
| `GET /reservas/:id/movimientos` y `GET /reservas/:id/movimientos/:movimientoId` | Ambos |

- `type`: `anticipo` (antes del check-in), `pago_parcial`, `pago_completo` (exactamente lo pendiente) o `reembolso` (con `reason` obligatorio).
- `method`: `efectivo`, `tarjeta`, `transferencia` u `otro`. `reference` es opcional y no admite números de tarjeta.
- La lista, el registro y el check-out incluyen `saldo`: total, pagado, reembolsado, neto, pendiente y a favor del huésped.
- Un pago que supera lo pendiente, o un reembolso que supera lo pagado, devuelve `409`.
- Los movimientos no se editan ni se borran. Un error se corrige con un reembolso que lo explique.
- Un anticipo queda en la reserva donde se registró: si esta se cancela y pasa a la lista de espera, no se traslada a la reserva nueva.

## Auditoría — Tarea 15

**Ejecuta `npm run migration:run` antes de arrancar esta versión.** Sin la tabla `audit_event` no se puede iniciar sesión ni guardar cambios.

`GET /api/v1/auditoria/eventos`, solo Administración y solo lectura, devuelve los eventos del más reciente al más antiguo. Filtros opcionales: `from` y `to` (fechas del hotel, intervalo `[from, to)`), `action`, `outcome`, `accountId`, `resourceType` y `resourceId`. Las acciones y los recursos admitidos están en [audit.port.ts](../src/application/ports/out/audit.port.ts).

- Se registran los accesos, todas las operaciones que modifican datos y las consultas de datos de huéspedes. Un listado genera un solo evento, con `recordCount`. Consultar la auditoría no genera eventos.
- `outcome` es `exitoso`, `rechazado` (sin permiso, recurso inexistente, conflicto o regla incumplida) o `fallido` (inicio de sesión con credenciales no válidas). Las solicitudes mal formadas (`400`) o sin sesión (`401`) no se registran.
- El evento se guarda en la misma transacción que el cambio: si falla, el cambio tampoco se guarda.
- En las modificaciones, `fields` contiene los nombres de los campos enviados, nunca sus valores. Un acceso con un usuario inexistente se registra sin el nombre escrito.
- `requestId` coincide con la cabecera `X-Request-Id` de la respuesta.
- Los eventos no se borran automáticamente; el plazo depende de PA-011.

Toda operación nueva que modifique datos debe declarar su evento con [`@Audited`](../src/infrastructure/audit/audited.decorator.ts) y escribir dentro de una transacción con [`withAudit`](../src/infrastructure/persistence/typeorm/audit-change.ts). Una prueba falla si falta la declaración.

## Contrato y pruebas de extremo a extremo — Tarea 16

Con la aplicación en marcha, la documentación interactiva está en `http://localhost:3000/api/docs`, y el contrato OpenAPI 3.1, en `/api/docs-json`. **Son públicos para quien alcance el servidor.** Con `NODE_ENV=production` no se publican, salvo con `API_DOCS=true`; `API_DOCS=false` los desactiva siempre.

| Comando | Qué hace |
| --- | --- |
| `npm run openapi` | Regenera [openapi.json](./openapi.json), sin conectarse a la base |
| `npm run test:e2e` | Arranca la API en otro proceso con una base temporal y ejecuta los recorridos de Playwright. Usa el navegador ya instalado: Edge en Windows y Chrome en los demás sistemas |

- Las rutas y las entradas del contrato se obtienen del código y de sus validaciones. Las respuestas se describen en [schemas.ts](../src/interfaces/http/openapi/schemas.ts).
- Toda operación nueva debe declarar [`@Contract`](../src/interfaces/http/openapi/contract.decorator.ts); sin él no se puede generar el contrato. Después hay que ejecutar `npm run openapi` y guardar el archivo.
- Las pruebas de integración y de extremo a extremo comparan cada petición y cada respuesta con `openapi.json`: fallan si cambia un campo, un tipo, un estado o una cabecera sin actualizarlo.
- Las pruebas necesitan los permisos `CREATE DATABASE` y `DROP DATABASE`.

## Operación — Tarea 17

Ejecuta antes `npm run migration:run`; las sesiones abiertas dejan de valer y hay que volver a iniciar sesión. Los registros, las copias, la restauración, la medición de disponibilidad y TLS se explican en la [guía de operación](./operacion.md).

GitHub ejecuta todas las pruebas en cada PR, salvo la de rendimiento: [pruebas.yml](../.github/workflows/pruebas.yml).

## Interfaz web — Tareas 19 a 21

Está en [web/](../web) y la sirve la misma aplicación, así que solo hay un despliegue. Incluye Acceso, Hoy, Reservas, Nueva, Habitaciones y Más, con la lista de espera, las tarifas y la cuenta. El administrador tiene además en «Más» los cambios por aprobar, los tipos y habitaciones, los impuestos y cargos, el personal y la auditoría.

| Comando | Qué hace |
| --- | --- |
| `npm run build` | Compila la API y la interfaz (`dist/web`) |
| `npm run build:web` | Compila solo la interfaz |
| `npm run dev:web` | Sirve la interfaz en `http://localhost:5173` y la actualiza al guardar; necesita la API en el puerto 3000 |
| `node --test web/src/format.test.mjs` | Prueba las fechas y los importes |

- Los tipos de las respuestas se generan de `openapi.json` al compilar. No se editan ni se versionan.
- Ocultar un botón no es un permiso: la API comprueba siempre el rol y las reglas.
- La sesión se guarda en la pestaña y termina al cerrarla. Las respuestas de la API no se guardan en la caché del navegador.
- Las fechas y las horas son las del hotel, aunque el dispositivo tenga otra zona horaria.

## Stack objetivo

- Node.js + NestJS
- React + Vite
- MySQL
- Jest (unit) + Playwright (E2E)

## Documentación

- [Especificación](./spec.md)
- [Plan de implementación](./plan.md)
- [Contrato OpenAPI](./openapi.json)
- [Guía de operación](./operacion.md)
