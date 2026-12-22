# Instalar el servicio de Google (una sola vez, 3 minutos)

1. Abre la hoja **Bitácora Flotilla TPLAY** en Google Sheets (en la computadora, o en el navegador del celular en "versión para computadora").
2. Menú **Extensiones → Apps Script**.
3. Borra lo que aparece en `Código.gs` y pega todo el contenido de `Code.gs`. Guarda (ícono de disco).
4. Arriba a la derecha: **Implementar → Nueva implementación**.
   - Tipo: **Aplicación web**
   - Ejecutar como: **Yo (asbai.jimenez@gmail.com)**
   - Quién tiene acceso: **Cualquier usuario**
5. **Implementar** → Google pide autorizar: elige tu cuenta → "Configuración avanzada" → "Ir a Bitácora (no seguro)" → **Permitir**. (Es tu propio script; Google muestra ese aviso para cualquier script que no está publicado en su tienda.)
6. Copia la **URL de la aplicación web** (termina en `/exec`) y pégala en la app, en "Conecta tu hoja".

El script solo acepta peticiones que traen la clave de la app, así que tener la URL no basta para escribir en tu hoja.

Si después cambias el código: **Implementar → Administrar implementaciones → editar (lápiz) → Versión: Nueva versión → Implementar**. La URL se conserva.

## Actualizar a la versión 3 (app 2.1: cargas con evidencias)

1. Abre la hoja → **Extensiones → Apps Script**.
2. Reemplaza todo el contenido de `Código.gs` con el nuevo `Code.gs` y guarda.
3. **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar.**
4. Si Google pide permisos otra vez, acéptalos. La URL /exec no cambia.

## Actualizar a la versión 4 (app 2.6: exportar XLSX)

1. Abre la hoja → **Extensiones → Apps Script** y reemplaza `Código.gs` con el nuevo `Code.gs`. Guarda.
2. Arriba, en la lista de funciones elige **autorizar** y toca **▶ Ejecutar**. Google pide un permiso nuevo
   ("conectarse a un servicio externo", que se usa para generar el archivo de Excel): **Revisar permisos → tu cuenta → Configuración avanzada → Ir a … → Permitir**.
3. **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar.** La URL /exec no cambia.

## Versión 5 (app 3.0: cada técnico con su propia bitácora)

Una sola vez, en la hoja del coordinador:

1. **Extensiones → Apps Script**, reemplaza `Código.gs` con el nuevo `Code.gs` y guarda.
2. Elige la función **autorizar** y toca **▶ Ejecutar**. Acepta los permisos. Esto también crea:
   - "Bitácora Flotilla – PLANTILLA (no editar)": copia limpia de la bitácora (sin datos ni fotos) que se usa para cada técnico.
   - "Bitácora Flotilla – Usuarios": lista de los técnicos registrados con el enlace a su bitácora y su última actividad.
3. **Implementar → Administrar implementaciones → lápiz → Versión: Nueva versión → Implementar.** La URL /exec no cambia.

Después, cada técnico instala la app y llena "Crea tu bitácora" (nombre, No. de empleado, correo, placas).
Su hoja queda en "Bitácora Flotilla - Evidencias / Bitácoras por usuario / <No. empleado> <Nombre>" junto con sus fotos y recorridos,
y se le comparte a su correo. El coordinador (No. de empleado 65071932) sigue usando su bitácora original.

Para cambiar el formato de todas las bitácoras nuevas, edita la PLANTILLA (las que ya existen no cambian).

## Versión 6 (app 4.0)

Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación (no hace falta volver a autorizar).
Novedades del servicio: rechaza tramos con km negativo, las filas nuevas siempre van al final, quitar una fila
sube las de abajo (sin huecos), se pueden insertar filas de ajuste, el primer registro de un mes nuevo guarda una
copia del mes anterior en "Meses anteriores" y limpia la hoja, y el coordinador puede ver el resumen del equipo.

## Versión 7 (fotos de evidencia dentro de su recuadro)

Las fotos de las pestañas de Evidencia ahora se insertan dentro de la celda de su recuadro (TICKET CAR, ODÓMETRO,
TICKET BOMBA, RESPALDO), así se ven en su lugar también en la app de Google Sheets del celular. Las que quedaron
flotando se acomodan solas la primera vez que la app lee cada bitácora (se buscan en Drive por su nombre).
Si quieres repetirlo para tu bitácora, ejecuta la función **acomodarEvidencias** desde el editor.
Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación.

## Versión 8 (app 4.1: Excel con fotos del tamaño del recuadro)

Al exportar a XLSX se hace una copia temporal donde cada foto de evidencia pasa a imagen flotante del tamaño de su
recuadro (Excel muestra en miniatura las fotos que van dentro de la celda); la copia se borra al terminar.
Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación.

## Versión 9 (app 4.3: el Excel ya no espera el candado)

Exportar a XLSX y la pestaña Equipo ya no esperan el candado de escritura: una exportación lenta (copia + fotos)
no frena los guardados ni se queda esperando a que terminen. Los guardados esperan hasta 90 s; si aun así la hoja
está ocupada, la app lo reintenta sola desde la cola.
Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación (la dirección /exec no cambia).

## Versión 10 (app 4.7)

- **saveMany**: guarda varias filas en un solo envío (paradas detectadas juntas, asuntos completados en lote, km en cadena).
- **state**: guarda en Google si el día está en curso, cerrado o en descanso, para recuperarlo al reinstalar o reabrir.
- La app 4.7 funciona también con la versión 9 (guarda fila por fila), pero es más lenta.
Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación (la dirección /exec no cambia).

## Versión 11 (app 5.0)

- **saveDay**: guarda un día completo en su lugar por fecha (días atrasados), aunque ya haya días posteriores en la hoja.
  Con `replace` quita antes las filas de ese día; si alguna trae una carga de combustible, no toca nada.
- Probado con una hoja simulada: `node tests/gs/t_saveday.js apps-script/Code.gs`.
Pega el nuevo `Code.gs` y crea una **Nueva versión** de la implementación (la dirección /exec no cambia).

## Versión 13 (app 5.5): autoactualización

Una sola vez: API de Apps Script activada (script.google.com/home/usersettings), pegar `Code.gs`, reemplazar
`appsscript.json` por el de esta carpeta (permisos script.projects y script.deployments), ejecutar `autorizar` y
crear una Nueva versión. Después, la app del coordinador pide `selfUpdate` una vez al día: el servicio descarga
`apps-script/Code.gs` de la rama main de este repositorio, lo sube al proyecto, crea una versión y mueve a ella la
implementación /exec. Si la versión publicada es la misma, no toca nada.

## Versión 14 (app 5.6): revisión y cuadre desde la hoja

- Menú **Bitácora Flotilla** en la hoja: *Revisar y cuadrar* o *Solo revisar*. El informe queda en la pestaña "Revisión".
- Al editar la hoja se marcan en rojo km inicial, km final o asunto que no cuadran (no cambia valores).
- Acción `review` para la revisión diaria de la app. Reglas: el km final es la lectura real; cada tramo del mismo
  día empieza donde terminó el anterior (km y lugar); fechas en orden; fórmula de km recorrido; domicilio uniforme.

## Versión 15: recorridos para Google Earth

- Cada noche (23:00, y a las 6:00 repasa el día anterior) guarda en Drive, carpeta "Bitácora Flotilla - Google Earth",
  el KMZ del día y el del mes completo: tramos, paradas, km del odómetro, cargas y el trazo GPS del teléfono.
- Menú de la hoja: *Exportar el mes a Google Earth (KMZ)* y *Exportar a Google Earth cada noche*. Nuevo permiso:
  script.scriptapp (para el horario), por eso hay que volver a ejecutar `autorizar` una vez.
