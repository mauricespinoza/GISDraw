/**
 * Service worker de GISDrawer: la app abre sin señal.
 *
 * - App shell (PRECACHE): HTML, módulos, CSS, iconos y vendor/. RED PRIMERO
 *   (revalidando, con 3 s de espera) y caché como respaldo sin señal: con
 *   conexión siempre se ve la última versión publicada; sin ella, la guardada.
 *   (Antes era caché primero: tras publicar había que abrir dos veces la app
 *   para ver los cambios.) Subir `VERSION` (y src/version.js) al publicar.
 * - Teselas (TILES): mapas base y DEM Terrarium ya vistos, con tope.
 */

const VERSION = 'v124';
const PRECACHE = `gisdrawer-shell-${VERSION}`;
const TILES = 'gisdrawer-tiles';
const TILE_LIMIT = 5000;

const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './icons/favicon.svg',
  './icons/logo.svg',
  './icons/icon-180.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/icon-maskable-512.png',
  './src/i18n/en.js',
  './src/i18n/i18n.js',
  './src/i18n/index.js',
  './src/compound.js',
  './src/keyedSvg.js',
  './src/palm.js',
  './src/doc.js',
  './src/editor.js',
  './src/geom.js',
  './src/geomOps.js',
  './src/georef.js',
  './src/hit.js',
  './src/io/crs.js',
  './src/io/fielddraw.js',
  './src/io/illustrator.js',
  './src/io/imageExport.js',
  './src/io/svgImport.js',
  './src/io/aiSvg.js',
  './src/io/clipFormats.js',
  './src/io/docPack.js',
  './src/io/features.js',
  './src/io/geojson.js',
  './src/io/gdrive.js',
  './src/io/geotiff.js',
  './src/io/importWorker.js',
  './src/io/gpkg.js',
  './src/io/loader.js',
  './src/io/pdfImport.js',
  './src/io/jpeg.js',
  './src/io/qml.js',
  './src/io/store.js',
  './src/io/project.js',
  './src/io/recent.js',
  './src/io/transport.js',
  './src/io/wkb.js',
  './src/labels.js',
  './src/layout/compose.js',
  './src/layout/styles.js',
  './src/mode.js',
  './src/main.js',
  './src/ops.js',
  './src/ornaments.js',
  './src/profileSymbols.js',
  './src/patterns.js',
  './src/proj.js',
  './src/raster/basemap.js',
  './src/raster/dem.js',
  './src/raster/hillshade.js',
  './src/raster/imageAdjust.js',
  './src/raster/imageAdjust.worker.js',
  './src/raster/rasterView.js',
  './src/render.js',
  './src/smoothTool.js',
  './src/smoothTopo.js',
  './src/deform.js',
  './src/tidy.js',
  './src/reshape.js',
  './src/snapping.js',
  './src/symbology.js',
  './src/textLayout.js',
  './src/richText.js',
  './src/ui/richEditor.js',
  './src/ui/vectorGeorefSession.js',
  './src/style.js',
  './src/topoOps.js',
  './src/topoRings.js',
  './src/topology.js',
  './src/ui/dom.js',
  './src/ui/dialog.js',
  './src/ui/georefSession.js',
  './src/ui/driveDialog.js',
  './src/ui/googleDialog.js',
  './src/ui/icons.js',
  './src/ui/layoutEditor.js',
  './src/ui/panels.js',
  './src/vector.js',
  './src/waveEdge.js',
  './src/vectorGeoref.js',
  './src/version.js',
  './src/view.js',
  './vendor/geotiff.js',
  './vendor/jspdf.umd.min.js',
  './vendor/jsts.min.js',
  './vendor/proj4.js',
  './vendor/sql-wasm.js',
  './vendor/sql-wasm.wasm',
  './vendor/svg2pdf.umd.min.js',
];

const TILE_HOSTS = [
  'tile.openstreetmap.org',
  'tile.opentopomap.org',
  'server.arcgisonline.com',
  'basemaps.cartocdn.com',
  's3.amazonaws.com',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(PRECACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('gisdrawer-shell-') && k !== PRECACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const isTile = (url) => TILE_HOSTS.some((h) => url.hostname === h || url.hostname.endsWith(`.${h}`));

async function trimTiles() {
  const cache = await caches.open(TILES);
  const keys = await cache.keys();
  for (const k of keys.slice(0, Math.max(0, keys.length - TILE_LIMIT))) await cache.delete(k);
}

// Podar recorre todas las claves (miles): no en cada tesela, sino en la primera
// tras arrancar el service worker y luego cada TRIM_EVERY teselas nuevas.
const TRIM_EVERY = 50;
let newTiles = 0;

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return;

  if (request.mode === 'navigate') {
    event.respondWith(fetch(request).catch(async () => (await caches.match('./index.html')) || Response.error()));
    return;
  }

  if (url.origin === self.location.origin) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(PRECACHE);
        const net = fetch(request, { cache: 'no-cache' })
          .then((res) => {
            if (res.ok) cache.put(request, res.clone());
            return res;
          })
          .catch(() => null);
        event.waitUntil(net);
        const hit = await cache.match(request, { ignoreSearch: true });
        // con una copia guardada, no esperar más de 3 s a una red lenta
        const res = hit ? await Promise.race([net, new Promise((r) => setTimeout(() => r(null), 3000))]) : await net;
        // un error de la red (404/500 a medio publicar) no tapa la copia buena
        return (res?.ok ? res : hit || res) || new Response('Sin conexión', { status: 504 });
      })(),
    );
    return;
  }

  if (isTile(url)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(TILES);
        const hit = await cache.match(request);
        if (hit) return hit;
        const res = await fetch(request);
        // solo respuestas CORS correctas: una opaca puede ser un 404/500 escondido y el
        // navegador la cuenta como varios MB de cuota, aunque la tesela pese unos KB
        if (res.ok) {
          await cache.put(request, res.clone());
          if (newTiles++ % TRIM_EVERY === 0) event.waitUntil(trimTiles());
        }
        return res;
      })(),
    );
  }
});
