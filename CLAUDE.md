# CLAUDE.md — ¡Fuera palomas! (WebXR + Cámara IA)

Juego WebXR / MR de Three.js + Vite (`palomas/`) para Meta Quest 3 y escritorio.

## Comandos principales
- `npm run dev`: servidor Vite en desarrollo (sirve `/shared/` desde `../shared` cuando corre dentro de `vr-repos/`).
- `npm run build`: **obligatorio** tras editar `src/` o `index.html`, ya que el Hub local sirve `dist/` si existe.

## Contratos compartidos obligatorios (`/shared/`)
Importar siempre en runtime con `import(/* @vite-ignore */ '/shared/...')` dentro de `try/catch`:
- **`/shared/xr-kit.js` (`createSharedXRExperience`):** manos articuladas, Menú Universal, confort, audio 3D, MR y flujo FTUE (`onboardingSteps` en `src/xr-session.js`).
- **`/shared/map-loader.js`:** soporte de mapas escaneados (`?map=<id>`), manteniendo intacto el escenario por defecto cuando no hay mapa activo.
- **`/shared/xr-permissions.js`:** botón de verificación/aprobación de permisos junto a **← Volver al índice**.
- **IWER en PC (`?emulate=1`):** `index.html` ya incluye el bootstrap universal de `/shared/iwer-loader.js`. No eliminarlo ni duplicarlo.

## Reglas críticas de gameplay y MR (no romper)
- **Modo Balcón / Passthrough y Mira Telescópica:** al hacer zoom con la mira en modo MR/Balcón, mantener el **passthrough real** visible dentro del lente de la mira y **ocultar el avatar 3D de la mano** durante el render del `RenderTarget` de la mira.
- **Object pooling & bandadas:** conservar object pooling, reacciones de bandadas y el scope RT gated para sostener 90 Hz estables en Quest 3.

## Dirección de arte y presupuesto Meta Quest 3
- **Estilo:** «Dibujito Detallado» (ilustrado limpio, `ACESFilmicToneMapping`, `SRGBColorSpace`).
- **Presupuesto Quest 3:** `< 120` draw calls objetivo (tope `200`), máximo `1` `DirectionalLight` con sombra `1024×1024`, sin `EffectComposer`, `renderer.xr.setFoveation(1)`.

## Verificación y flujo Git
- Probá en navegador con `?emulate=1` (IWER Quest 3) y corré `npm run build` antes de commitear.
- Usá el MCP `metavr` (`.mcp.json`) para validar APIs de Meta Quest / WebXR y debugging ADB/Perfetto si conectás visor.
- Antes de editar: `git fetch origin && git pull --rebase`.
