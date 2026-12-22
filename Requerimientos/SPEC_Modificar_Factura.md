# Requerimiento: Modificar factura desde el Histórico de Facturas

**Fecha:** 2026-12-21 · **Actualizado:** 2026-12-22
**Estado:** Implementado en local (2026-12-22), sin commit ni despliegue (ver sección 7)
**Ruta afectada:** `/app/facturas` (Histórico de facturas) + `/app/puntoventa` (POS)
**Repos:** Frontend `facturacioncompustart-2023` · Backend `compuservices-facturacion-back`

---

## 1. Necesidad

Un cliente regresa a cambiar un producto (u otro dato: cliente, formas de pago, montos).
Hoy la única opción es **anular la factura y hacer una nueva manualmente**.
Se requiere un botón **"Modificar"** en el histórico de facturas que permita cambiar:

- Productos (agregar, quitar, cambiar cantidades/precios)
- Cliente
- Formas de pago y sus montos
- Contado / crédito

## 2. Decisiones tomadas

### 2.1 Sustitución con la fecha original (decidido 2026-12-22)
Al modificar, se **anula la factura original** y se **crea una nueva con la misma fecha y el mismo período (`periodo_id`) de la original**. **Todo se recalcula sobre ese día**.

| Opción | Descripción | Resultado |
|---|---|---|
| Editar en sitio | Misma factura, mismo número | **Descartada**: no deja trazabilidad y complica el SRI |
| Sustitución con fecha de hoy | Anular la original y crear la nueva hoy, con la forma de pago "Aplicado de factura anterior" | **Descartada** (2026-12-22) |
| **Sustitución con la fecha original** | Anular la original y crear la nueva con la fecha y el período originales | **Elegida** |

### 2.2 Diferencia de dinero (decidido 2026-12-22)
**Todo va al día original.** La factura nueva se registra completa en el período original, con sus formas de pago reales, y **no se generan movimientos en la caja de hoy**.
- Ya **no** se necesita la forma de pago "Aplicado de factura anterior" ni cambiar `reporteDiario()` para restarla.
- Si la factura nueva vale menos (por ejemplo, $100 → $90), se permite. El reporte del día original queda en $90.
- **Consecuencia aceptada:** el cierre del día original, ya contado, cambia al regenerarse (puede mostrar $10 de más o de menos), y la caja de hoy puede tener una diferencia (sobrante o faltante) que el sistema no registra. Los períodos solo tienen un indicador `estado = 'Cerrado'` y no guardan totales, así que regenerar el reporte refleja la factura nueva sin hacer nada más.

### 2.3 Límite de antigüedad (decidido 2026-12-22)
Solo se pueden modificar facturas con **fecha de hasta 30 días atrás** (`fecha >= hoy − 30 días`). Se valida en el backend; en el frontend el botón se oculta o deshabilita.

### 2.4 Kardex con fecha de hoy (decidido 2026-12-22)
La devolución del stock de la original y la salida de la nueva se registran con **fecha de hoy** (el kardex lleva un saldo acumulado; insertar movimientos en el pasado descuadra los posteriores). Las referencias apuntan a la sustitución (`SUST-FAC-{id_original}` / `FAC-{id_nueva}`).

## 3. Efecto en caja y reportes

- El **reporte del período original** (`reporteDiario()`, por `periodo_id`) deja de contar la original, porque queda `Anulada`, y cuenta la nueva: el total se recalcula solo.
- El **reporte de hoy** no cambia.
- **Dashboard y ventas por período** (`DashboardController::ventasPeriodo`, agrupa por `facturas.fecha`): la nueva cae en el día, semana o mes original. Correcto.
- **Asiento contable:** el de la nueva usa `factura->fecha` (la original). La anulación del asiento original (`desdeAnulacionFactura`) hoy usa `now()`; **cambiarla para que use la fecha de la factura original**, así ambos asientos quedan en el mismo día.
- **Numeración:** la nueva lleva el siguiente número secuencial, aunque tenga fecha anterior; los números dejan de seguir el orden de las fechas. Aceptable mientras el SRI esté inactivo (ver riesgo en la sección 5).

## 4. Flujo funcional

### Frontend
1. En `/app/facturas` (`src/components/ListadoFacturas/ListadoFacturas.js`, acciones por fila ~L499-556), agregar el botón **"Modificar"**:
   - Permiso nuevo: `facturas.modificar` (agregar en `src/views/usuarios/TabPermisos.js`, en el fallback de `src/context/LoginContext.js` ~L60 y en el `PermisosSeeder` del backend).
   - Visible solo si la factura no está `Anulada` **y tiene 30 días o menos**.
2. Abre el **POS (`/app/puntoventa`) en "modo modificación"** con la factura precargada: cliente, productos, precios, formas de pago y contado/crédito (`fn_obtenerFactura` en `src/context/FacturaContext.js` ~L714).
3. Aviso visible: "Modificando factura #001 del dd/mm/aaaa: se anulará y se generará una nueva con esa misma fecha".
4. Al guardar, pedir un **motivo** obligatorio y llamar al endpoint nuevo (en vez de `POST api/facturas`).
5. En el histórico, mostrar los enlaces "Sustituye a #001" / "Sustituida por #002".

### Backend: nuevo endpoint `POST api/facturas/{id}/sustituir`
El payload es igual al de `POST api/facturas` (`cabecera`, `detalle`, `formasPago`, datos de crédito) más `motivo`.

Todo en **una sola transacción**:
1. Validar:
   - que la original no esté `Anulada`
   - que `fecha >= hoy − 30 días`
   - que no sea ya una factura sustituida
2. **Factura original:**
   - `estado = 'Anulada'`; guardar `motivo_anulacion`, `fecha_anulacion` (= ahora) y `factura_sustituta_id`.
   - Devolver el stock: `KardexService::registrarEntrada` por cada detalle (fecha de hoy), con ref `SUST-FAC-{id}`.
   - Si tiene asiento contable, anularlo **con la fecha de la factura original**.
   - Si es crédito, los **abonos (`detalle_creditos`) pasan al crédito de la nueva factura** y el crédito original se borra con soft delete.
3. **Factura nueva:**
   - `fecha` = **fecha de la original** (se asigna explícitamente; no se usa el default de la BD).
   - `periodo_id` = **`periodo_id` de la original** (aunque ese período esté cerrado).
   - `factura_origen_id = {id}`.
   - Misma lógica que `FacturasController::store`: detalles, kardex de salida `FAC-{id}` con fecha de hoy, formas de pago reales tal como vienen del POS.
   - Si es crédito: el crédito nuevo toma la fecha y el `periodo_id` de la original, y `saldo = nuevo total − abonos trasladados` (si queda negativo, rechazar o pedir otro ajuste).
4. **Historial:** registrar en la tabla nueva `factura_modificaciones` (factura_origen_id, factura_nueva_id, usuario, fecha, motivo, JSON antes, JSON después).
5. Limpiar la caché del dashboard (`dashboard_resumen`, `dashboard_stock_bajo_5`).

### Base de datos (migraciones)
- `facturas`: agregar `factura_origen_id`, `factura_sustituta_id`, `motivo_anulacion` y `fecha_anulacion` (todas nullable).
- Tabla nueva `factura_modificaciones`.
- ~~Forma de pago "Aplicado de factura anterior"~~ y ~~cambio en `reporteDiario()`~~: **ya no hacen falta**.

## 5. Prerrequisitos / bugs a corregir ANTES

1. **CRÍTICO, `facturas.fecha` cambia sola:** en producción la columna es `timestamp ... ON UPDATE current_timestamp()`. Cualquier UPDATE a la factura le pone la fecha de hoy. **Con esta decisión es aún más grave:** al anular la original su fecha pasaría a hoy, y se perdería la fecha que necesita la nueva. Hay que hacer una migración que quite el `ON UPDATE` sin alterar las fechas existentes. En el endpoint, leer la fecha original **antes** de cualquier UPDATE.
2. **`PUT api/facturas/{id}` sin validación:** `FacturasController::update` hace `update($request->all())`. Restringirlo solo a `observacion`.
3. **Anular incompleto** (`FacturasController::anularFactura` ~L319-364): no usa transacción, deja abonos huérfanos y no anula el asiento. Corregirlo y reutilizarlo.
4. **Crédito en el POS no atómico** (`guardarComoCredito`, `FacturaContext.js` ~L590). Conviene arreglarlo, pero no bloquea.
5. **Datos sensibles en git:** el commit `91e5505` (front) subió `imagenes error/u293503653_billing.sql` y el commit `46b139d` (back) subió `.env`. Hay que sacarlos del historial y cambiar las credenciales.
6. **Riesgo SRI (futuro):** emitir una factura con fecha de hasta 30 días atrás no es compatible con la facturación electrónica (el comprobante debe emitirse y enviarse en la fecha real). Cuando se active el SRI, esta función tendrá que cambiar a nota de crédito + factura con fecha de hoy.

## 6. Plan de implementación

1. Migración de `facturas.fecha` (quitar el ON UPDATE) y restringir `PUT api/facturas/{id}`.
2. Corregir la anulación (transacción, abonos, asiento con la fecha de la factura).
3. Migraciones: columnas nuevas en `facturas` y la tabla `factura_modificaciones`.
4. Endpoint `POST api/facturas/{id}/sustituir` (validación de 30 días, fecha y período originales, kardex con fecha de hoy).
5. Frontend: botón "Modificar" (permiso y regla de 30 días), POS en modo modificación, enlaces en el histórico.
6. Pruebas:
   - contado→contado (mayor, menor e igual)
   - contado→crédito y crédito con abonos→contado
   - cambio de cliente
   - factura de 30 y de 31 días
   - el reporte del período original se recalcula
   - el reporte de hoy no cambia
   - la fecha de la original no cambia al anularla

## 7. Estado de la implementación (2026-12-22)

**Backend (`compuservices-facturacion-back`):**
- Migraciones:
  - `2026_12_22_000001_remove_on_update_from_fecha_columns`: quita el ON UPDATE de `facturas.fecha` y `periodos.fecha_apertura`.
  - `2026_12_22_000002_add_sustitucion_fields_to_facturas_table`
  - `2026_12_22_000003_create_factura_modificaciones_table`
- `app/Services/FacturaService.php`:
  - `anular()`: transacción, abonos, asiento con la fecha de la factura, fecha protegida.
  - `sustituir()`
- `app/Services/FacturaException.php` y `app/Models/FacturaModificacion.php`.
- `FacturasController`:
  - `update` solo acepta `observacion`.
  - `anularFactura` usa el servicio.
  - `sustituir` es nuevo.
  - El histórico devuelve `cliente_id`, `cedula`, `telefono`, `fecha_limite_credito`, `factura_origen_id`, `factura_sustituta_id` y `motivo_anulacion`.
- Ruta `POST api/facturas/{id}/sustituir`.
- `AsientoContableService::desdeAnulacionFactura` acepta `$fecha`.
- `PermisosSeeder`: `facturas.modificar` (excluido de Atención al público).

**Frontend:**
- `ListadoFacturas.js`: botón "Modificar" (permiso y regla de 30 días) y textos "Sustituye a / Sustituida por".
- `FacturaContext.js`: `facturaModificar`, `cargarFacturaModificar` y `guardarModificacion`.
- `puntoVenta/index.js`: carga la factura y muestra el aviso.
- `BotonGuardarFactura.js`: pide el motivo.
- `TabPermisos.js` y `LoginContext.js`: permiso `facturas.modificar`.

**Probado en la BD local** (transacción con rollback):
- contado→contado
- contado→crédito
- crédito con abonos→crédito
- rechazo de facturas con más de 30 días y de las ya anuladas
- la fecha de la original no cambia al anularla
- el PUT ignora `total` y `estado`

**Pendiente:**
- Probar la UI en el navegador.
- Desplegar en producción:
  - `php artisan migrate --path=...` para cada migración (la tabla `migrations` de producción/local no está sincronizada).
  - Asignar el permiso `facturas.modificar`.
- Commits.

## 8. Referencias de código (relevamiento)

- Front: `src/components/ListadoFacturas/ListadoFacturas.js` (Row L371-704, ModalEditarFormaPago L152-289, ModalConvertirCredito L300-369), `src/context/EstadisticasContext.js` (L13-57), `src/context/FacturaContext.js` (`guardarFactura` L618-712, `fn_obtenerFactura` L714), `src/views/puntoVenta/factura/FormasPago.js`.
- Back: `app/Http/Controllers/FacturasController.php` (`store` L56-153, `update` L183, `anularFactura` L319, `actualizarFormasPago` L443-523, `convertirACredito` L533-589), `app/Services/KardexService.php`, `app/Services/AsientoContableService.php` (`desdeAnulacionFactura` L254-299), `app/Http/Controllers/CreditosController.php` (`store` L48-105, `eliminarCredito` L107-147), `routes/api.php` (L75-77).
- SRI (preparado, inactivo): `app/Services/Sri/*`, columnas `clave_acceso`, `estado_sri` en `facturas`.
