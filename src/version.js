/**
 * Versión de la app, visible en la ayuda (?) para comprobar qué versión se
 * está usando. Debe coincidir con `VERSION` de sw.js (lo vigila
 * test/sw.test.mjs): subir las dos juntas en cada publicación.
 */
export const APP_VERSION = 'v82';

export const APP_AUTHOR = { name: 'Mauricio Espinoza', email: 'mauricio.e.espinoza@gmail.com' };

/** Últimos cambios (el más reciente primero); se muestran en «Acerca de». */
export const CHANGELOG = [
  ['v82', 'Exportar imagen PNG/JPG/TIFF/WebP y PNG del layout sin deformación: el mapa base, el relieve y las capas de imagen se achican o agrandan en proporción (antes, en hojas grandes o a muchos dpi, el ancho y el alto se recortaban por separado y el mapa salía aplastado); el SVG se dibuja a su tamaño exacto en píxeles y el PNG del layout guarda sus dpi'],
  ['v81', 'Capas: cada fila tiene una casilla para marcar varias capas y eliminarlas juntas con un solo botón «Eliminar N capa(s)» (un solo paso de deshacer); además, al agrupar elementos de capas distintas, el grupo queda en la capa superior'],
  ['v80', 'Recorte y vínculo de imágenes más a mano: al seleccionar una imagen la barra de arriba muestra «✂ Recortar…», «⟳ Actualizar vínculo» y «Reemplazar…»; la pestaña Imagen trae el recorte y el archivo vinculado, también para capas de imagen raster (mapas escaneados, ortofotos, imágenes de PDF)'],
  ['v79', 'Imágenes (objetos pegados o importados): sección «Imagen» en Estilo con su archivo vinculado —«Actualizar a la última versión» vuelve a leer el archivo editado (en Chrome/Edge sin buscarlo de nuevo), «Reemplazar / volver a vincular…» y «Pegar versión nueva» desde el portapapeles; conserva lugar, ancho, giro y recorte— y recorte por lado (izquierda, derecha, arriba, abajo) que no toca el archivo y se puede quitar'],
  ['v78', 'Marco de selección preciso: solo elige lo que su geometría real toca (el trazo, el texto medido con su fuente, el punto, o el marco dentro de un relleno). Antes usaba cajas estimadas: los textos se medían ~10 % más anchos y una línea diagonal se elegía con solo tocar su caja, así que se colaban objetos vecinos'],
  ['v77', 'El halo de color que marca la capa de lo seleccionado se ajusta al mínimo: sigue cada objeto sin margen (la línea con su mismo grosor, el polígono por su borde, el texto por su caja real y girada, el punto por su círculo) y no marca lo invisible'],
  ['v76', 'Pestaña Imagen: deslizador de transparencia de la imagen. Selección más precisa: un objeto solo se elige tocando lo que se ve (trazo y relleno visibles) con un margen mínimo (2 px ratón, 3 px lápiz, 6 px dedo); un trazo sin color ya no ensancha el área y las formas invisibles no se eligen tocando (sí con marco o lazo)'],
  ['v75', 'Menú «Selección ▾» junto a Geometría: seleccionar todo, invertir, por tipo (todo el texto, líneas, polígonos, puntos, grupos) y lo mismo que la selección por relleno, trazo, grosor, tipo de línea, opacidad, trama, ornamento, símbolo, tipografía, tamaño, fuente, color y contenido de texto; alcance todas las capas o solo una'],
  ['v74', 'Nueva pestaña Imagen: al seleccionar un raster (imagen, ortofoto, satelital, mapa escaneado) se ajustan exposición, brillo, contraste, luces, sombras, blancos, negros, saturación, vivacidad, temperatura, matiz, claridad, nitidez y viñeta, con Auto, preajustes, histograma y «Original» para comparar; los ajustes no modifican el archivo y se aplican también en el layout y al exportar'],
  ['v73', 'Mayús+V activa el Lazo; en la lista de capas se quitaron las flechas subir/bajar (cada fila queda en una sola línea): las capas se reordenan arrastrándolas'],
  ['v72', 'Intercambiar relleno y trazo (Mayús+X) corregido: actúa objeto por objeto y con degradados; activar o quitar relleno/trazo recupera el último color; botones de color más grandes; botón de disquete junto a Archivo para guardar en el mismo archivo'],
  ['v71', 'Mayús al dibujar con la Pluma/Polígono fija el tramo a múltiplos de 45° (0°, 45°, 90°…); Ctrl + rueda desplaza a los lados de forma más fiable'],
  ['v70', 'Ctrl + rueda desplaza el mapa a izquierda y derecha, Alt + rueda hace zoom; nueva herramienta Rotar (R): el primer clic fija el pivote. Reshape pasa a la tecla L'],
  ['v69', 'Importar de Illustrator: los polígonos con degradado (APMB, nube, bloque verde) vuelven a aparecer —llegaban como trazados abiertos y no se rellenaban—, y las líneas con degradado que se desvanecen a blanco ya no quedan invisibles'],
  ['v68', 'Importar de Illustrator (.ai, PDF, SVG): degradados con transparencia (máscaras de opacidad) y degradados que cubren solo parte del objeto quedan como en el original; textos de varios renglones conservan su alineación (izquierda, centro, derecha), su interlineado y su espaciado, y ya no se juntan con etiquetas vecinas'],
  ['v67', 'Sin señal: las teselas guardadas ya no se llenan de respuestas opacas o con error, y la caché se poda sin recorrerla en cada tesela'],
  ['v66', 'Tableta: girar la vista con dos dedos (zona muerta y imán al norte); la brújula de la esquina devuelve el norte arriba'],
  ['v65', 'Seleccionar todo lo de la capa: botón en cada capa del panel Capas, en Organizar y en el menú contextual (con un objeto seleccionado, la capa de ese objeto)'],
  ['v64', 'Transformar en el lugar (Ctrl+Alt+Mayús+M, panel Organizar, menús): escala tamaño y grosor, gira o refleja cada objeto sobre su propio centro sin moverlo'],
  ['v63', 'Imagen pegada: queda desbloqueada y seleccionada, se puede mover y escalar de inmediato'],
  ['v62', 'Al tocar una línea o un polígono, su estilo queda como el de lo próximo que se dibuje'],
  ['v61', 'Reflejar: eje vertical, horizontal, diagonales 45° / −45° (panel Organizar y menú contextual) y con cualquier ángulo (Transformar); los textos siguen legibles y los dientes de las fallas cambian de lado'],
  ['v60', 'Pegar: SVG y PDF de otros programas o del navegador, imágenes copiadas de páginas, GeoJSON/WKT/objetos de QGIS en su lugar; Ctrl+V al centro de la vista, Ctrl+F/Ctrl+B delante o detrás de lo seleccionado. Doble clic en un grupo para editar sus elementos'],
  ['v59', 'Trace: sigue por donde pasa el cursor (al doblar una esquina ya no toma el camino largo) y no salta vértices tras mover o hacer zoom durante el trazado'],
  ['v58', 'Degradado: selector de tipo visible, asas en pantalla para colores y dial de rotación, botón de degradado junto al color; icono de la app corregido para «Añadir a inicio»'],
  ['v57', 'Barra flotante: botón Simplificar al seleccionar líneas o polígonos'],
  ['v56', 'Barra flotante: Freeze node / Unfreeze node al elegir un nodo con la herramienta Nodos'],
  ['v55', 'Exportar imagen y lámina: ornamentos, puntos, tramas y textos chicos ya no desaparecen (los mínimos de tamaño se miden en píxeles de pantalla, no en mm de papel)'],
  ['v54', 'Republicación: fuerza un despliegue nuevo en GitHub Pages (sin cambios funcionales)'],
  ['v53', 'Archivo → Exportar → Imagen: PNG, JPG, TIFF o WebP de la hoja, de todo lo dibujado o de la vista, de 72 a 1200 dpi'],
  ['v52', 'Lienzo: hoja Personalizado con tiradores (vértices y bordes) para cambiar su tamaño arrastrando, y Encajar a objetos'],
  ['v51', 'Cuentagotas de texto (fuente, tamaño, estilo, color, halo); Geometría: Desagrupar todo y Borrar vacíos; alinear y distribuir como iconos en la barra flotante'],
  ['v50', 'Capas: Show all, Hide all, Lock all y Unlock all'],
  ['v49', 'Pegar desde Illustrator: si solo llega una imagen, se explica y se ofrece importar el .svg/.ai en vez de crear una capa de imagen fija'],
  ['v48', 'Escalar desde los tiradores (y Transformar) escala también grosores, halos, tramas, ornamentos, ondas, puntos y letras, incluso dentro de grupos'],
  ['v47', 'Unfreeze all nodes también dentro de grupos; pegar desde Illustrator busca el SVG en todos los formatos y avisa si solo llega una imagen'],
  ['v46', 'Unfreeze all nodes en el menú Geometría (todo el documento); lo pegado desde Illustrator como código SVG llega a su tamaño real'],
  ['v45', 'Celulares: herramientas y propiedades abajo (solo con selección); el dedo fuera de lo seleccionado vuelve a Selección; desplazar y hacer zoom más fluidos'],
  ['v44', 'Tidy: los bordes comunes comparten también los tiradores de la curva Bézier'],
  ['v43', 'Lápiz: el trazo cae donde se apoya la punta (imán casi nulo y sin guías); Unfreeze nodes en el menú Geometría'],
  ['v42', 'Tablet: el toque del dedo no cambia la selección con herramientas de dibujo'],
  ['v41', 'Freeze node: nodos fijos ante transformaciones que limitan Deform, Drag y Suavizar; Unfreeze nodes los libera'],
  ['v40', 'Nueva paleta ámbar con contraste reforzado e iconos propios en la lista de capas'],
  ['v39', 'Paleta de colores cálida e iconos rediseñados (herramientas, barra superior y logo)'],
  ['v38', 'Apartado «Acerca de la app» con autor, contacto y últimos cambios'],
  ['v37', 'Split de líneas y polígonos (toque o arrastre) y herramienta Reshape'],
  ['v36', 'Continuar una línea con Pluma o Lápiz desde su extremo'],
  ['v35', 'Deform con líneas compartidas, guardado rápido y rueda para el radio'],
  ['v34', 'Move Joined en líneas: nodo compartido al dibujar sobre otra línea'],
  ['v33', 'Snap en Drag, Simplificar, Tidy y nodos insertados compartidos'],
  ['v32', 'Herramienta Drag (nodo con arrastre proporcional) y cuentagotas con trazo y grosor'],
  ['v31', 'Deform, ícono de lápiz con mano, proyectos recientes y Drive más rápido'],
];
