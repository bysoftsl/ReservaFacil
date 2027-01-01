# Operación de ReservaFácil

> **No uses datos reales todavía.** Faltan el plazo de conservación y la revisión legal (PA-011), y el proveedor y las alertas (PA-012).

## Puesta en marcha

1. Define las variables de [.env.example](../.env.example). En el servidor: `NODE_ENV=production`, `HOST=127.0.0.1`, `JWT_EXPIRES_IN=8h` y un `JWT_SECRET` propio.
2. Haz una copia de la base y ejecuta `npm run migration:run` **antes** de arrancar cada versión nueva.
3. Arranca con `npm run start:prod`. Comprueba que `/health` responde `200` y que `/` muestra el acceso. Si falta la interfaz, ejecuta `npm run build`.
4. Solo la primera vez, crea el administrador con `npm run crear:admin`. No uses `npm run seed:admin`: su contraseña es conocida.

### Primer administrador

`npm run crear:admin` pide el usuario y la contraseña en la terminal, sin mostrarla. Necesita la aplicación compilada (`npm run build`) y las migraciones ejecutadas. No acepta los datos como argumentos ni desde un archivo, para que no queden en el historial.

Solo funciona si no hay ningún administrador activo. Las demás cuentas se crean con `POST /api/v1/usuarios`. Queda registrado en la auditoría, sin cuenta responsable porque nadie ha iniciado sesión.

## TLS

La API no gestiona certificados: delante va un proxy. [deploy/Caddyfile](../deploy/Caddyfile) es un ejemplo para Caddy. Comprueba en el servidor:

- `curl -I http://DOMINIO/health` redirige a `https://`.
- `curl https://DOMINIO/health` responde sin avisos de certificado.
- El puerto 3000 no es accesible desde otro equipo.

Si la base está en otro servidor, su conexión también debe cifrarse o ir por una red privada. La aplicación aún no tiene una opción para exigir TLS a la base.

## Sesiones y contraseñas

- El token dura 8 horas y no se renueva: al caducar hay que iniciar sesión.
- Cambiar la contraseña, el rol o el estado de una cuenta cierra sus sesiones. Reactivarla no las recupera.
- Si alguien olvida su contraseña, un administrador le pone otra con `PATCH /api/v1/usuarios/:id`.
- Para cerrar todas las sesiones a la vez, cambia `JWT_SECRET` y reinicia.

## Registros

La aplicación escribe una línea JSON por entrada en la salida estándar. Los campos están en `message`:

- `event: "request"`: una por petición, con fecha (`at`), método, ruta, estado, duración en milisegundos, cuenta y `requestId`.
- `event: "error"`: la causa de un error `5xx`, con el mismo `requestId`.

Para diagnosticar un fallo, busca el `X-Request-Id` que recibió el cliente. No contienen cuerpos, direcciones completas, tokens ni datos de huéspedes; de un error de la base solo se guarda su código.

Las solicitudes, los errores y los tiempos de la disponibilidad (RNF-009) se obtienen de las entradas con `route` igual a `/api/v1/disponibilidad`.

## Copias y restauración

| Comando | Qué hace |
| --- | --- |
| `npm run copia -- CARPETA` | Crea una copia completa `.sql.gz` sin detener la aplicación |
| `npm run restaurar -- ARCHIVO BASE_NUEVA` | Comprueba la copia y la restaura en una base nueva; nunca escribe en una existente |

- Necesitan `mysqldump` y `mysql`, o los programas indicados en `DB_DUMP_BIN` y `DB_CLIENT_BIN`.
- **Programa una copia cada 30 minutos.** Con una cada hora, lo que tarde la copia podría llevar la pérdida por encima del máximo de 1 hora.
- Las copias contienen datos de huéspedes sin cifrar: guárdalas cifradas, con acceso restringido y **en otro equipo**.
- No se borran solas; el plazo depende de PA-011.

Para recuperar el servicio:

1. Restaura la última copia en una base nueva.
2. Cambia `DB_NAME` en `.env` y arranca la aplicación.
3. Comprueba `/health`, inicia sesión y revisa las últimas reservas.
4. Anota la hora de la interrupción, de la copia y de la recuperación.

## Disponibilidad

Desde otro equipo, deja en marcha:

```bash
npm run disponibilidad -- medir https://DOMINIO/health disponibilidad.csv
```

Y calcula el porcentaje de un período:

```bash
npm run disponibilidad -- informe disponibilidad.csv 2027-02-01T00:00:00-05:00 2027-03-01T00:00:00-05:00
```

Comprueba `/health` cada minuto; solo un `200` cuenta como operativo, e incluye la base de datos. `sinMedir` son los minutos sin comprobación: con muchos, el porcentaje no es fiable.

## Resultados de las pruebas de aceptación

### CA-068: rendimiento

`npm run test:rendimiento`, el 1 de enero de 2027, con la API, la base y los clientes en el mismo equipo (Intel Core i7-8650U, 16 GB, Node.js 24.14.1, MariaDB 12.2).

| Dato | Valor |
| --- | --- |
| Datos ficticios | 20 habitaciones, 3 tipos, 1776 reservas en un año |
| Carga | 10 usuarios simultáneos, 100 consultas |
| Respuestas en 5 segundos o menos | 100 de 100 |
| Mediana, percentil 95 y máximo | 356 ms, 594 ms y 605 ms |

Hay que repetirla en el servidor definitivo.

### CA-069: recuperación

La prueba de integración `operations.test.mjs` copia una base pequeña, la restaura, arranca la aplicación sobre ella y comprueba los datos. **El criterio sigue abierto** hasta ensayarlo en un entorno representativo, con las copias programadas y midiendo los tiempos.
