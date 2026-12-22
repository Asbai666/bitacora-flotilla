# Código de la pantalla (app.js) por partes

Los estilos están en `app/src/main/assets/style.css`. La app carga un solo archivo de código, `app/src/main/assets/app.js`, pero se edita aquí, por partes:

| Parte | Qué contiene |
|---|---|
| 00-base | utilidades, puente con Android, cola sin señal |
| 01-estado-avisos | estado del día, respaldo, domicilio, avisos y accesos rápidos |
| 02-ocr | lectura del odómetro y tickets |
| 03-fotos-formularios | tarjetas de foto y piezas de los formularios |
| 04-asuntos-lugares-lote | asuntos de un toque, lugares conocidos, envío de varias filas, completar asuntos |
| 05-registros-inicio | guardar registros, ajuste de odómetro, Inicio de día |
| 06-paradas | Agregar parada, paradas detectadas, km en cadena |
| 07-fin-reabrir-resumen | Fin de día, resumen por WhatsApp, reabrir el día |
| 08-hoy-mapa | pantalla Hoy, mapa con radar, vista compacta |
| 09-carga | carga de combustible y evidencias |
| 10-hoja-revision-reporte | lectura de la hoja, Revisar bitácora, factura, reporte del mes, registros |
| 11-equipo-exportar | equipo (coordinador) y exportar XLSX/KML |
| 12-ajustes-tema | ajustes, registro de usuario, tema |
| 12p-pendientes | pestaña Pendientes, días atrasados y editor de día completo |
| 12q-inteligencia | aprendizaje (asuntos por lugar, km entre lugares, tipo de día) y revisión diaria y semanal |
| 13-arranque | recordatorios, pestañas y arranque |

Después de editar: `python3 tools/build_web.py` (une las partes) y `python3 tests/test_app.py` (pruebas).
GitHub Actions revisa que `app.js` esté al día y corre las pruebas antes de compilar la APK.
