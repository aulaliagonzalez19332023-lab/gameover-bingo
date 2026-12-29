# 🎄 GAME-OVER BINGO PRO (v2.1 — Listo para Internet)

Sistema completo de **Bingo 75 bolas en línea** con separación real entre **Jugador (Usuario)** y **Administrador**, **tablas únicas garantizadas (sin repetición)**, **compra en línea**, **cambio de precio en vivo** y **botón para compartir enlace por WhatsApp**.

No requiere instalar librerías (`npm install` no es necesario): funciona con Node.js 18+ puro.

---

## ✅ Qué se mejoró en esta versión (v2.1)

1. **Seguridad para internet:**
   - Se eliminó el PIN `2412` que antes aparecía escrito públicamente en la pantalla de inicio de sesión del Administrador.
   - Bloqueo temporal anti-adivinanza (rate limit) si alguien intenta ingresar un PIN incorrecto repetidamente.
   - Cabeceras de seguridad HTTP (`X-Content-Type-Options`, `Referrer-Policy`, `X-Frame-Options`).
   - Aviso privado dentro del panel Admin si sigues usando el PIN inicial de fábrica.
2. **Más fácil para jugar desde el celular:**
   - Botón claro **«Entrar / Registrarme»** en el encabezado para los jugadores.
   - La sesión ahora se mantiene guardada en el teléfono (`localStorage`), así no se cierra si el jugador sale a su app del banco (`Pago Móvil`, `Zelle`, `Binance`) para pagar.
   - Filtros en la tienda (**Todas**, **Disponibles**, **Mis tablas**), buscador por número (`#...`) y botones de elección rápida al azar (**🎲 +1 / +2 / +3 / +5**).
   - Tus tablas propias (pagadas o pendientes) se resaltan en la tienda con `★ Tuya` / `⏳ Tuya`.
3. **Tablas 100% únicas (nunca se repiten):**
   - Verificado: las **999 tablas** (`#1` a `#999`) tienen combinaciones completamente distintas.
   - Validación atómica en el servidor: dos jugadores no pueden comprar ni reservar la misma tabla al mismo tiempo.
   - Protección extra para el Admin: no permite sobrescribir accidentalmente una tabla ya vendida ni bajar el total por debajo de una tabla vendida, y avisa antes de cambiar el código de partida si hay ventas activas.
4. **Compra en línea y WhatsApp:**
   - En la ventana de compra aparecen los **datos de pago** con botón **Copiar datos**.
   - Si el precio es `$0`, permite **rondas gratis / cortesía** sin exigir referencia de pago.
   - Campo opcional **Tu WhatsApp** para que el comprador te envíe su comprobante directo a tu chat con 1 clic.
5. **Cambio de precio rápido:**
   - Barra destacada en la pestaña **Ventas** con botón **«💲 Cambiar precio / pagos»** (además de la pestaña *Ajustes*).
   - Selector rápido de moneda (`$`, `Bs.`, `USDT`, `€`).
   - Al cambiar el precio, **todos los jugadores conectados ven el nuevo precio en vivo** (y los pedidos ya enviados conservan su precio original).
6. **Compartir enlace real con 1 clic:**
   - Botón **«🔗 Compartir enlace»** y **«📲 WhatsApp»** en el panel Admin que **ya incluyen la dirección web real (`https://...`)**, código de partida, precio y figura ganadora.
7. **Listo para desplegar en la nube:**
   - Incluye `render.yaml`, `Dockerfile`, `.dockerignore`, `railway.json`, `Procfile`, `.env.example` y `.gitignore`.
   - Soporta la variable `DATA_DIR` para discos persistentes y guardado limpio al apagar el servidor (`SIGTERM`).

---

## 🌐 Cómo ponerlo EN LÍNEA y compartir UN SOLO ENLACE (5 minutos)

Para que tus amigos entren desde cualquier teléfono o ciudad **sin instalar nada ni tocar comandos**, sube esta carpeta a **GitHub** y publícala en **Render** o **Railway**:

### Opción A — Render (Gratis / Muy fácil)
1. Crea un repositorio en [GitHub](https://github.com) y sube el contenido de la carpeta `gameover-bingo` (sin `data/` ni `.zip`).
2. Entra a [Render.com](https://render.com) → **New +** → **Web Service** → conecta tu repositorio.
3. Render detectará automáticamente Node.js:
   - **Build Command:** *(déjalo vacío)*
   - **Start Command:** `node server.js`
4. En **Environment Variables** agrega:
   - `ADMIN_PIN` = tu PIN privado (ej. `8542`, de 4 a 12 números)
5. Pulsa **Create Web Service**.
6. Render te dará un enlace tipo `https://tu-bingo.onrender.com`.
   - Abre ese enlace, pulsa **👑 Admin**, entra con tu `ADMIN_PIN` y pulsa **«🔗 Compartir enlace»** para pasárselo a tus jugadores por WhatsApp.

> **Nota sobre datos persistentes:** En el plan gratuito de Render el disco se reinicia cuando el servicio se duerme o actualiza. Si vas a manejar dinero real con frecuencia, usa un **disco persistente** en Render (plan Starter o superior, montado en `/var/data` con `DATA_DIR=/var/data`) o **Railway** con un Volume montado en `/var/data`.

### Opción B — Railway
1. Sube esta carpeta a GitHub.
2. En [Railway.app](https://railway.app) → **New Project** → **Deploy from GitHub repo**.
3. En **Variables** agrega:
   - `ADMIN_PIN` = tu PIN privado
   - `DATA_DIR` = `/var/data`
4. (Recomendado) Agrega un **Volume** con ruta de montaje `/var/data` para que nunca se borren tus ventas ni usuarios.
5. En **Settings → Networking** pulsa **Generate Domain** para obtener tu enlace público `https://...up.railway.app`.

### Opción C — Docker / VPS propio
```bash
docker build -t gameover-bingo .
docker run -d -p 3000:3000 \
  -e ADMIN_PIN=8542 \
  -v $(pwd)/bingo-data:/var/data \
  gameover-bingo
```

---

## 💻 Cómo probarlo en tu computadora

Requiere **Node.js 18 o superior**:

```bash
node server.js
```

- Abre en tu navegador: `http://localhost:3000`
- **PIN inicial de Administrador (solo si no defines `ADMIN_PIN`):** `2412` — **cámbialo enseguida en Ajustes** antes de compartir.
- Los datos se guardan automáticamente en `data/db.json` (o en la ruta de `DATA_DIR`).

---

## 🎮 Cómo lo usan tus jugadores

1. Abren tu enlace desde el celular.
2. Pulsan **«Entrar / Registrarme»** (Nombre + Teléfono + PIN propio).
3. En **Comprar Tablas**, eligen sus números (o usan **🎲 +1 / +2 / +3 / +5** al azar).
4. Pulsan **Solicitar Compra**, copian tus datos de pago, envían la referencia y (si configuraste tu WhatsApp) te mandan el comprobante con 1 clic.
5. Tú entras a **👑 Admin → Ventas**, verificas el pago y pulsas **✅ Aprobar**.
6. ¡Sus tablas únicas aparecen automáticamente en **Mis Tablas** en vivo!
