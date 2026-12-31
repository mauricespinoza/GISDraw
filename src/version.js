/**
 * Versión de la app, visible en la ayuda (?) para comprobar qué versión se
 * está usando. Debe coincidir con `VERSION` de sw.js (lo vigila
 * test/sw.test.mjs): subir las dos juntas en cada publicación.
 */
export const APP_VERSION = 'v121';

export const APP_AUTHOR = { name: 'Mauricio Espinoza', email: 'mauricio.e.espinoza@gmail.com' };

/** Últimos cambios (el más reciente primero); se muestran en «Acerca de». */
export const CHANGELOG = [
  ['v121', 'Más fluida, sobre todo con mapas y figuras pesados. Al arrastrar un objeto o editar un nodo se redibuja solo ese objeto y no toda la capa; desplazar y hacer zoom mueven lo ya dibujado sin rehacerlo; seleccionar, deshacer, terminar un trazo de lápiz y cambiar la opacidad responden antes, y el guardado automático ya no traba la app (espera a que termines de arrastrar). El dibujo, las exportaciones y los proyectos guardados no cambian'],
  ['v120', 'Importar .ai en iPad e iPhone: el selector de archivos se abre sin filtro de tipo en todas las importaciones (.ai, PDF, SVG, GeoPackage, GeoJSON, GeoTIFF, estilos), porque iOS dejaba en gris las extensiones que no conoce. También se puede arrastrar el archivo desde la app Archivos, en pantalla dividida, o desde el escritorio, y soltarlo sobre el dibujo. Al leer un archivo se avisa de inmediato, y si llega vacío o a medio bajar de la nube el mensaje lo dice. En la lista de Google Drive hay un botón para pegar el enlace de un archivo compartido (necesita la clave de API)'],
  ['v119', 'iPad, iPhone y Safari: «Abrir desde Google Drive» y elegir la carpeta donde guardar ya no usan la ventana de Google, que ahí falla con «No se puede acceder a tu cuenta de Google» porque el sistema le bloquea las cookies. La app muestra su propia lista con los proyectos y archivos que guardó o abrió antes en tu Drive, con buscador; para los demás hay un botón que abre la app Archivos'],
  ['v118', 'Reshape (L) para líneas, fallas y contactos: arrastra el trazo nuevo partiendo sobre la línea y volviendo a ella, y ese tramo se reemplaza; ya no hace falta cruzarla dos veces con exactitud. Con la línea seleccionada, si el trazo no vuelve se redibuja esa punta (Alt = la otra) y si parte en el extremo la prolonga. Se conservan estilo, atributos y las curvas del resto de la línea, y el tramo nuevo queda suavizado como con el lápiz. Si lo seleccionado no es lo que el trazo toca, se modifica la línea o polígono que sí toca.'],
  ['v116', 'Interfaz en español o inglés: botón ES / EN en la barra, sin recargar. En tablet, Opciones y Panel quedan siempre a la vista. Las notas largas muestran dos líneas y se abren con un toque.'],
  ['v115', 'Estirar sin deformar: las esquinas de un objeto o imagen conservan siempre la proporción y solo los tiradores de los lados (ahora redondos) la cambian; las capas de imagen también tienen sus ocho tiradores. En celular: botones de deshacer y rehacer abajo a la izquierda, tiradores y botones más grandes, el dedo dibuja y mueve desde el comienzo, el panel se abre como hoja inferior sin tapar el dibujo (su manija lo agranda o lo cierra) y Copiar / Pegar están siempre a mano. Pegar acepta también texto suelto, que entra como objeto de texto.'],
  ['v114', 'Menú Exportar ordenado, una entrada por tipo de archivo: Illustrator / SVG (sin cambios), lámina e imagen, y QGIS / SIG. Los formatos de la lámina (PDF, SVG, Illustrator, PNG, JPG) se eligen en el panel Layout, que se abre en su sección Exportar; el PNG o JPG de la vista está en «Imagen…» → «Lo que se ve ahora en pantalla» → «Tal como se ve», ahora también en TIFF, WebP y con fondo transparente; el .qlr es una casilla de «GeoPackage…» y el GeoJSON pregunta WGS84 o UTM 19S. El destino (dispositivo o Google Drive) se cambia en ⚙ Opciones'],
];
