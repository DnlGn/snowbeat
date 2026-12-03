# Snowbeat

Muñeco de nieve hecho de puntos (Next.js + Three.js) que baila con lo que suena en tu Spotify. Pensado para dejarlo en una tablet a pantalla completa.

## Cómo reacciona

Spotify ya no da BPM ni energía a apps nuevas, así que el muñeco usa lo que sí está disponible:

- **Canción nueva**: el muñeco se deshace en partículas y se vuelve a formar; cada canción tiene su propia secuencia de 6 bailes (balanceo, rebote, cabeceo, giro, saludo, twist), que cambia cada 16 beats.
- **Portada del álbum**: define los colores de la bufanda, el sombrero, las luces de los pinos y el cielo. Portadas más saturadas y brillantes = baile con más energía.
- **Play / pausa**: en pausa respira, mira alrededor y parpadea; la nieve cae más lento.
- **Progreso**: en el último 15 % de la canción sube la intensidad y la nevada.
- **Tap tempo**: tocá la pantalla 4 veces al ritmo y el muñeco se sincroniza con la canción. Se guarda por canción.

## Configuración

1. Creá una app en https://developer.spotify.com/dashboard (necesita Spotify Premium).
   - API: **Web API**
   - Redirect URIs:
     - `http://127.0.0.1:3000/callback` (local; Spotify no acepta `localhost`)
     - `https://TU-DOMINIO.vercel.app/callback` (producción)
2. Copiá el Client ID en `.env.local`:
   ```
   NEXT_PUBLIC_SPOTIFY_CLIENT_ID=tu_client_id
   ```
3. `npm install` y `npm run dev`, abrí http://127.0.0.1:3000

Sin Spotify: http://127.0.0.1:3000/?demo

## Vercel

1. Importá el repo en Vercel (framework Next.js, sin cambios).
2. Agregá la variable `NEXT_PUBLIC_SPOTIFY_CLIENT_ID`.
3. Agregá `https://<tu-dominio>/callback` en los Redirect URIs de la app de Spotify.

## En la tablet

- Botón **Pantalla completa** arriba a la derecha.
- La pantalla se mantiene encendida con la Screen Wake Lock API (Chrome Android, Safari iPadOS 16.4+). El indicador verde lo confirma; si dice "Desactivá el bloqueo automático", el navegador no lo soporta.
- En iPad: Compartir → **Agregar a inicio** abre la app a pantalla completa sin barra del navegador.
- El modo desarrollo de Spotify admite hasta 5 usuarios autorizados (agregalos en el dashboard → User Management).
