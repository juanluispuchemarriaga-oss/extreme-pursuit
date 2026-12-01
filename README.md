# EXTREME PURSUIT

Juego 3D de persecuciones para móvil. HTML5 + JavaScript (módulos ES) + Three.js 0.160.0 (CDN) + Web Audio.
Sin build, sin npm, sin archivos de audio ni imágenes: todo es procedural.

## Ejecutar
1. Sube todos los archivos respetando las carpetas.
2. GitHub: Settings → Pages → Branch: main → / (root) → Save.
3. Abre https://TU-USUARIO.github.io/NOMBRE-REPO/ (necesita internet la primera vez, por Three.js).

## Controles
- Izquierda: desliza el dedo para girar.
- Derecha: ACEL, FREno (marcha atrás si estás parado) y NITRO.
- Arriba a la derecha: pausa. Teclado: flechas/WASD, espacio = nitro, Esc = pausa.

## Estructura
src/core (config, eventos, guardado, bucle) · src/vehicles (115 vehículos, física, modelos)
src/render · src/world (mapa procedural) · src/police · src/events (jets, misiles)
src/audio (síntesis) · src/pickups · src/missions · src/economy · src/ui · src/game

## Añadir contenido
- Vehículo: una fila en ROWS de src/vehicles/catalog.js.
- Misión: CAMPAIGN o RANDOM_WEIGHTS en src/missions/missions.js.
- Objeto de calle: PROP_TYPES en src/world/props.js.
- Bioma: src/world/biomes.js. Balance: CONFIG, BALANCE, POLICE_PROFILES, forceFor.

## Licencias
Los nombres de vehículos son parodias inspiradas en marcas reales. Todo el código, modelos y sonidos son originales.
