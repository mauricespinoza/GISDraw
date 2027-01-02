# Historial de versiones

## v126

Discordancia en líneas: «Mover crestas» también corre las crestas de una línea ondulada, nueva o ya dibujada, siempre hacia la izquierda o la derecha de la hoja, sin importar en qué sentido se dibujó

## v125

Rectángulo con discordancia: «Mover crestas» corre las crestas a la izquierda o a la derecha con un deslizador, por separado en el techo y la base y sin mover los vértices. Se quitó la concavidad: las cajas que la tenían quedan con la onda simétrica

## v124

Rectángulo con discordancia: en Geología (y junto al rectángulo en la barra) se dibujan cajas cuyo techo y base pueden ser líneas onduladas, cada una con su longitud de onda, amplitud y concavidad (arcos hacia arriba, hacia abajo u ondulada simétrica). También se activa en rectángulos y polígonos ya dibujados. El relleno, la trama y el contorno siguen la curva, en pantalla y en todas las exportaciones. Con Nodos, mover un vértice del borde de la discordancia mueve toda la arista; si le agregas nodos, cada uno se mueve solo. Dos cajas con la misma arista y los mismos valores calzan exactas

## v123

Zoom con dos dedos otra vez inmediato en el iPad: la v122 lo ignoraba si el lápiz estaba cerca de la pantalla o recién levantado. Ahora dos dedos que se separan o se juntan siempre hacen zoom, salvo mientras el lápiz está dibujando, y la palma apoyada sigue sin mover el dibujo

## v122

iPad con Apple Pencil: la palma ya no mueve el dibujo. Todo lo que se apoya mientras el lápiz está en la pantalla, cerca de ella o recién levantado se ignora hasta que se levanta: no desplaza, no hace zoom, no corta el trazo, no cambia de herramienta ni deshace. Si la palma baja antes que el lápiz y alcanza a mover la vista, esta vuelve a su lugar. Los dedos siguen moviendo y haciendo zoom cuando no estás dibujando, y un dedo apoyado mientras arrastras con el lápiz sigue sirviendo de Mayús. Lo mismo en la lámina (Layout)

## v121

Más fluida, sobre todo con mapas y figuras pesados. Al arrastrar un objeto o editar un nodo se redibuja solo ese objeto y no toda la capa; desplazar y hacer zoom mueven lo ya dibujado sin rehacerlo; seleccionar, deshacer, terminar un trazo de lápiz y cambiar la opacidad responden antes, y el guardado automático ya no traba la app (espera a que termines de arrastrar). El dibujo, las exportaciones y los proyectos guardados no cambian

## v120

Importar .ai en iPad e iPhone: el selector de archivos se abre sin filtro de tipo en todas las importaciones (.ai, PDF, SVG, GeoPackage, GeoJSON, GeoTIFF, estilos), porque iOS dejaba en gris las extensiones que no conoce. También se puede arrastrar el archivo desde la app Archivos, en pantalla dividida, o desde el escritorio, y soltarlo sobre el dibujo. Al leer un archivo se avisa de inmediato, y si llega vacío o a medio bajar de la nube el mensaje lo dice. En la lista de Google Drive hay un botón para pegar el enlace de un archivo compartido (necesita la clave de API)

## v119

iPad, iPhone y Safari: «Abrir desde Google Drive» y elegir la carpeta donde guardar ya no usan la ventana de Google, que ahí falla con «No se puede acceder a tu cuenta de Google» porque el sistema le bloquea las cookies. La app muestra su propia lista con los proyectos y archivos que guardó o abrió antes en tu Drive, con buscador; para los demás hay un botón que abre la app Archivos

## v118

Reshape (L) para líneas, fallas y contactos: arrastra el trazo nuevo partiendo sobre la línea y volviendo a ella, y ese tramo se reemplaza; ya no hace falta cruzarla dos veces con exactitud. Con la línea seleccionada, si el trazo no vuelve se redibuja esa punta (Alt = la otra) y si parte en el extremo la prolonga. Se conservan estilo, atributos y las curvas del resto de la línea, y el tramo nuevo queda suavizado como con el lápiz. Si lo seleccionado no es lo que el trazo toca, se modifica la línea o polígono que sí toca

## v113

Volver a abrir un SVG exportado: el SVG de la vista, la hoja o todo lleva dentro las capas originales y al importarlo vuelve idéntico, en el mismo encuadre (textos, justificado, halos, tramas, etiquetas, recortes). Si antes lo editó otro programa se lee lo dibujado, ahora con la fuente correcta, los espacios de los textos justificados, el halo en un solo texto y los rótulos sobre líneas. Para Illustrator, el tamaño va en sus mismas unidades y cada fuente con su nombre PostScript (Helvetica sale como Arial, de iguales anchos)

## v112

SVG para Illustrator con las proporciones del dibujo: Exportar → «SVG de lo que se ve en pantalla» saca solo lo que está en el encuadre (o la hoja del lienzo, o todo, con «Illustrator o SVG: vista, hoja o todo»), una capa por capa. Sale en puntos y a tamaño real de papel, sin importar el zoom: 9 pt son 9 pt y 0,5 mm son 0,5 mm. Las puntas de flecha van como trazados, las imágenes con su proporción, y los textos con la fuente que se ve en pantalla. El SVG y el script .jsx de la lámina usan las mismas correcciones

## v111

Georreferenciar lo dibujado: Importar → «Georreferenciar capas dibujadas» (o el botón en cada capa o grupo) mueve capas vectoriales e imágenes de un dibujo de Illustrator, PDF o croquis a su lugar real con puntos de control (un toque en el dibujo y otro en el mapa base, o las coordenadas escritas), Helmert, afín, polinomial o thin-plate, con vista previa y residuos. Exportar: GeoPackage de una capa, un grupo o capas elegidas (uno o varios archivos, con .qlr opcional) y GeoTIFF georreferenciado de imágenes, relieves y de la vista o el dibujo completo. Arreglado: QGIS no aplicaba la simbología guardada en el GeoPackage (ahora la carga sola al agregar la capa)

## v110

Grupos de capas: al tocar el nombre del grupo aparece «Opacidad», un deslizador que cambia a la vez la opacidad de todas sus capas (se deshace con Ctrl+Z de una vez; también se arregló que Ctrl+Z tras mover la opacidad de una capa no volvía al valor de antes). Si las capas tenían opacidades distintas el valor dice «mixta» y al moverlo quedan todas iguales

## v109

Símbolos de perfil: nuevo «Halo símbolos» para rodear las medias flechas y los círculos ⊙ ⊗ con un borde claro que los hace legibles sobre fondos oscuros, con color, ancho (mm) y opacidad configurables. Va por debajo de la traza y de los símbolos, como el halo de líneas y puntos, y al activarlo toma los valores del halo de la línea si ya tiene uno

## v108

Exportar PNG o JPG en modo GIS es más rápido y ya no congela la pantalla: el relieve del DEM (lo más pesado) se calcula cerca del doble de rápido —el muestreo de las teselas y el sombreado se reescribieron sin cambiar ni un píxel—, el trabajo se hace por partes dejando respirar a la interfaz y el mensaje de abajo va diciendo en qué paso va (relieve, dibujo de la lámina, compresión)

## v107

Símbolos de perfil: el manteo se marca solo con medias flechas, como en los perfiles estructurales (se quitaron las flechas con punta entera en los extremos de la falla). La media flecha va junto a la traza únicamente en el bloque colgante y termina en medias puntas con muesca: inversa con media punta sólida arriba, normal con media punta hueca blanca abajo, y nueva «Invertida» con las dos en la misma línea. Los dibujos hechos con v104 se convierten solos

## v106

Escala gráfica: por defecto dos bloques negro/blanco, con «Divisiones de la barra» (1 a 10 o automático), «Alto de la barra (mm)» y «Halo blanco en los rótulos». Al cambiar el tamaño de la escala con su tirador ahora se recalcula la distancia que representa (antes se agrandaba el dibujo y el rótulo quedaba mal). iPad: «Abrir proyecto» ya no deja los .gisdrawer en gris y se abren también si Safari los bajó como .txt o sin extensión

## v105

Layout más cómodo para encuadrar: «Límites de latitud y longitud» para escribir Norte, Sur, Oeste y Este a mano (decimales o 70°30'W) y ajustar el marco a ellos; herramienta 🔍 Lupa para arrastrar un rectángulo sobre la zona que se quiere encuadrar (clic acerca, Alt/Mayús + clic aleja); y flechas ◀ ▶ para volver a las vistas anteriores o siguientes del encuadre. Grilla: tamaño de los números geográficos y UTM por separado, intervalo geográfico en grados, minutos o segundos, rótulos en sexagesimal o grados decimales, elegir qué bordes llevan números, grosor de las líneas, tamaño de las cruces y ancho del borde de cebra; el espacio de los números fuera del marco crece cuando se agrandan. Todos los elementos (norte, escalas, barra de elevación, leyenda, título y datos) entran con fondo transparente y en «Fondo de los elementos» se les activa relleno con color, opacidad y borde. Siete tipos de flecha de norte: clásica, flecha sólida, línea, triángulo, rosa de 4 y de 8 puntas, y flecha en círculo

## v104

Geología → «Símbolos de perfil (cinemática)» para fallas en cortes y perfiles: inversa (flecha hacia arriba en el extremo superior, sólida), normal (flecha hacia abajo en el extremo inferior, cerrada blanca), invertida (las dos), o medias flechas que muestran el bloque colgante subiendo o bajando; y de rumbo dextral y sinestral con círculos ⊙ (viene hacia ti) y ⊗ (se aleja) a cada lado de la traza. Manteo y rumbo se combinan para fallas oblicuas. Se eligen con miniaturas; la punta puede ser clásica, sólida, blanca, media punta o abierta, y los círculos y las medias flechas se mueven a lo largo de la línea con un deslizador. Arriba y abajo son los de la hoja: no importa en qué sentido se dibujó la línea

## v102

Menús ordenados: la barra tiene ahora «Archivo» (nuevo, abrir, guardar y Google Drive), «Importar» (datos GIS, rásters, dibujos de Illustrator / PDF) y «Exportar» (lámina del layout, imágenes y formatos GIS) por separado. Las opciones del programa (modo Canvas / GIS, rueda del mouse, gestos de tablet, destino de las exportaciones, cuenta de Google), la vista y la ayuda pasan al nuevo botón ⚙ Opciones. Se quitó la exportación para WhatsApp (.ai, .jsx en .zip y «Preparar para WhatsApp…»)

## v100

Illustrator por WhatsApp: nuevo «Illustrator (.ai)» en el panel Layout y en Exportar, un .ai compatible con PDF que se abre con doble clic en Illustrator (todo editable) y viaja por WhatsApp o correo como documento. El script con capas se puede bajar también «en .zip», porque un .jsx suelto es texto y WhatsApp lo intenta mandar como mensaje y el correo lo bloquea. En tablet y teléfono, «Preparar para WhatsApp…» y luego «Enviar…» abre la hoja de compartir del sistema con el archivo. Al exportar se muestra el tamaño del archivo, y el PDF y el .ai salen comprimidos (pesan menos)

## v99

Exportar a JPG: botón «JPG» en el panel Layout (junto a PDF, SVG y PNG) con «Calidad JPG (%)» ajustable, y en el menú Exportar «JPG de la lámina del layout» e «Imagen JPG de la vista». El JPG sale siempre con fondo blanco (no tiene transparencia) y guarda los dpi de la lámina

## v98

Relieve: paleta de colores editable. «✎ Editar colores de esta paleta» (o Paleta → Personalizada) copia la paleta elegida y muestra sus paradas: cada una con su posición (% del rango o metros) y su color; se agregan, quitan e invierten. Se guarda con la capa y la usa también la barra de elevación del layout. Layout: la flecha de norte va sin fondo (transparente); la placa blanca se activa con «Fondo blanco bajo el norte»

## v97

Relieve: nueva paleta «Elevación (verde-amarillo-rojo-blanco)», la clásica de los mapas de relieve. Layout: elemento «Barra de elevación» con la rampa de colores de la capa de relieve, su título editable y las cotas mínima, media y máxima del rango usado; se mueve, escala y bloquea como el norte o la escala

## v96

Halo sin trazo: polígonos, líneas y puntos pueden llevar halo aunque no tengan trazo; rodea el relleno por fuera siguiendo su contorno (en líneas sigue la traza) y sale igual en pantalla, SVG, PDF e Illustrator

## v95

Capas: al seleccionar un objeto su capa pasa a ser la activa y lo que se dibuje después cae ahí (también al tocar una capa en el panel). Grupos de capas: marca varias capas y «Agrupar» para reunirlas en una carpeta que se pliega, se oculta y se bloquea entera, y se arrastra como bloque; el nombre de una capa o grupo se puede resaltar con un color

## v94

Geometría → Agrupar forma compuesta: dos o más objetos quedan como uno solo (se seleccionan y mueven juntos) con un único halo que envuelve el contorno exterior del conjunto, no cada forma por separado; color, ancho y opacidad del halo en Estilo, y «Liberar forma compuesta» devuelve las formas originales

## v93

Seleccionar mismo: nuevo criterio «Misma longitud» que selecciona las líneas de igual largo que la selección (o los polígonos de igual perímetro), con ±1 % de tolerancia en el menú Seleccionar y tolerancia ajustable en el panel Organizar

## v92

Mapas de Illustrator: los objetos con opacidad 0 % (y los grupos semitransparentes) se importan con su opacidad real; ya no aparecen como rectángulos negros que tapan el mapa

## v91

Mapas de Illustrator (.ai / PDF / SVG) se importan bien: el relieve sombreado hecho como máscara de opacidad ya no tapa el mapa con un rectángulo negro, las imágenes quedan recortadas y en su lugar del apilado (con su modo multiplicar), los JPEG en CMYK o tinta plana salen con su color, las capas con candado llegan bloqueadas y en SVG las imágenes incrustadas se importan (las vinculadas avisan su nombre)

## v90

El cuadro de edición de texto (en el mapa y en el layout) se puede mover: se arrastra desde el asa ⠿ o el fondo de su barra de formato, con ratón, dedo o lápiz, y nunca se sale de la pantalla

## v89

Tablet: con un dedo apoyado en la pantalla mientras se arrastra con el lápiz, el objeto se mueve recto (solo horizontal o vertical), igual que con Mayús; también gira de a 15°, escala proporcional y dibuja figuras regulares. El dedo apoyado ya no desplaza el mapa ni corta el arrastre del lápiz

## v88

Google Drive: el ID de cliente se limpia al pegarlo (comillas, espacios, JSON de Google Cloud) y la app avisa antes de abrir Google si lo pegado no es un ID de cliente (por ejemplo, el secreto GOCSPX-… o la clave de API). La configuración explica qué hacer ante «Error 401: invalid_client» u «origin_mismatch»

## v87

Recorte de imágenes con asas: «✂ Recortar» en la barra de arriba muestra 8 asas (esquinas y medios de los lados) que se arrastran para recortar; lo oculto se ve sombreado y el recorte se puede deshacer o cambiar después. Enter, Esc o un toque fuera terminan. Además, al seleccionar una imagen (objeto o capa raster) la barra trae el botón «🗑 Eliminar»

## v85

Tablet: doble toque con el lápiz o el dedo sobre un texto lo edita (en el lienzo y en el layout). En la lista de capas, con lápiz o dedo arrastrar desplaza la lista; para reordenar hay que mantener pulsado el nombre un momento y luego arrastrar

## v84

Etiquetas de geocronología: en Etiquetas, tipo «Geocronología (edad ± error)» rotula un campo de edad y uno de error («6.7 ± 0.4», decimales y unidad opcionales) en una caja junto al punto, con fuente, tamaño, color (fijo o el del símbolo de cada punto), caja con fondo y borde, y línea guía desde el punto. Con Selección (V) cada caja se arrastra y la línea sigue apuntando a ella; la posición queda guardada y sale igual en el layout, el PDF y el QML de QGIS

## v83

Selección múltiple con Mayús también en la herramienta Nodos: Mayús + clic (o «Añadir a selección») suma o quita una forma sin perder las demás, y Mayús + clic en el vacío no borra la selección. Mayús + dos clics rápidos ya no se toma como doble clic (antes dejaba un solo objeto y saltaba a Nodos)

## v82

Exportar imagen PNG/JPG/TIFF/WebP y PNG del layout sin deformación: el mapa base, el relieve y las capas de imagen se achican o agrandan en proporción (antes, en hojas grandes o a muchos dpi, el ancho y el alto se recortaban por separado y el mapa salía aplastado); el SVG se dibuja a su tamaño exacto en píxeles y el PNG del layout guarda sus dpi

## v81

Capas: cada fila tiene una casilla para marcar varias capas y eliminarlas juntas con un solo botón «Eliminar N capa(s)» (un solo paso de deshacer); además, al agrupar elementos de capas distintas, el grupo queda en la capa superior

## v80

Recorte y vínculo de imágenes más a mano: al seleccionar una imagen la barra de arriba muestra «✂ Recortar…», «⟳ Actualizar vínculo» y «Reemplazar…»; la pestaña Imagen trae el recorte y el archivo vinculado, también para capas de imagen raster (mapas escaneados, ortofotos, imágenes de PDF)

## v79

Imágenes (objetos pegados o importados): sección «Imagen» en Estilo con su archivo vinculado —«Actualizar a la última versión» vuelve a leer el archivo editado (en Chrome/Edge sin buscarlo de nuevo), «Reemplazar / volver a vincular…» y «Pegar versión nueva» desde el portapapeles; conserva lugar, ancho, giro y recorte— y recorte por lado (izquierda, derecha, arriba, abajo) que no toca el archivo y se puede quitar

## v78

Marco de selección preciso: solo elige lo que su geometría real toca (el trazo, el texto medido con su fuente, el punto, o el marco dentro de un relleno). Antes usaba cajas estimadas: los textos se medían ~10 % más anchos y una línea diagonal se elegía con solo tocar su caja, así que se colaban objetos vecinos

## v77

El halo de color que marca la capa de lo seleccionado se ajusta al mínimo: sigue cada objeto sin margen (la línea con su mismo grosor, el polígono por su borde, el texto por su caja real y girada, el punto por su círculo) y no marca lo invisible

## v76

Pestaña Imagen: deslizador de transparencia de la imagen. Selección más precisa: un objeto solo se elige tocando lo que se ve (trazo y relleno visibles) con un margen mínimo (2 px ratón, 3 px lápiz, 6 px dedo); un trazo sin color ya no ensancha el área y las formas invisibles no se eligen tocando (sí con marco o lazo)

## v75

Menú «Selección ▾» junto a Geometría: seleccionar todo, invertir, por tipo (todo el texto, líneas, polígonos, puntos, grupos) y lo mismo que la selección por relleno, trazo, grosor, tipo de línea, opacidad, trama, ornamento, símbolo, tipografía, tamaño, fuente, color y contenido de texto; alcance todas las capas o solo una

## v74

Nueva pestaña Imagen: al seleccionar un raster (imagen, ortofoto, satelital, mapa escaneado) se ajustan exposición, brillo, contraste, luces, sombras, blancos, negros, saturación, vivacidad, temperatura, matiz, claridad, nitidez y viñeta, con Auto, preajustes, histograma y «Original» para comparar; los ajustes no modifican el archivo y se aplican también en el layout y al exportar

## v73

Mayús+V activa el Lazo; en la lista de capas se quitaron las flechas subir/bajar (cada fila queda en una sola línea): las capas se reordenan arrastrándolas

## v72

Intercambiar relleno y trazo (Mayús+X) corregido: actúa objeto por objeto y con degradados; activar o quitar relleno/trazo recupera el último color; botones de color más grandes; botón de disquete junto a Archivo para guardar en el mismo archivo

## v71

Mayús al dibujar con la Pluma/Polígono fija el tramo a múltiplos de 45° (0°, 45°, 90°…); Ctrl + rueda desplaza a los lados de forma más fiable

## v70

Ctrl + rueda desplaza el mapa a izquierda y derecha, Alt + rueda hace zoom; nueva herramienta Rotar (R): el primer clic fija el pivote. Reshape pasa a la tecla L

## v69

Importar de Illustrator: los polígonos con degradado (APMB, nube, bloque verde) vuelven a aparecer —llegaban como trazados abiertos y no se rellenaban—, y las líneas con degradado que se desvanecen a blanco ya no quedan invisibles

## v68

Importar de Illustrator (.ai, PDF, SVG): degradados con transparencia (máscaras de opacidad) y degradados que cubren solo parte del objeto quedan como en el original; textos de varios renglones conservan su alineación (izquierda, centro, derecha), su interlineado y su espaciado, y ya no se juntan con etiquetas vecinas

## v67

Sin señal: las teselas guardadas ya no se llenan de respuestas opacas o con error, y la caché se poda sin recorrerla en cada tesela

## v66

Tableta: girar la vista con dos dedos (zona muerta y imán al norte); la brújula de la esquina devuelve el norte arriba

## v65

Seleccionar todo lo de la capa: botón en cada capa del panel Capas, en Organizar y en el menú contextual (con un objeto seleccionado, la capa de ese objeto)

## v64

Transformar en el lugar (Ctrl+Alt+Mayús+M, panel Organizar, menús): escala tamaño y grosor, gira o refleja cada objeto sobre su propio centro sin moverlo

## v63

Imagen pegada: queda desbloqueada y seleccionada, se puede mover y escalar de inmediato

## v62

Al tocar una línea o un polígono, su estilo queda como el de lo próximo que se dibuje

## v61

Reflejar: eje vertical, horizontal, diagonales 45° / −45° (panel Organizar y menú contextual) y con cualquier ángulo (Transformar); los textos siguen legibles y los dientes de las fallas cambian de lado

## v60

Pegar: SVG y PDF de otros programas o del navegador, imágenes copiadas de páginas, GeoJSON/WKT/objetos de QGIS en su lugar; Ctrl+V al centro de la vista, Ctrl+F/Ctrl+B delante o detrás de lo seleccionado. Doble clic en un grupo para editar sus elementos

## v59

Trace: sigue por donde pasa el cursor (al doblar una esquina ya no toma el camino largo) y no salta vértices tras mover o hacer zoom durante el trazado

## v58

Degradado: selector de tipo visible, asas en pantalla para colores y dial de rotación, botón de degradado junto al color; icono de la app corregido para «Añadir a inicio»

## v57

Barra flotante: botón Simplificar al seleccionar líneas o polígonos

## v56

Barra flotante: Freeze node / Unfreeze node al elegir un nodo con la herramienta Nodos

## v55

Exportar imagen y lámina: ornamentos, puntos, tramas y textos chicos ya no desaparecen (los mínimos de tamaño se miden en píxeles de pantalla, no en mm de papel)

## v54

Republicación: fuerza un despliegue nuevo en GitHub Pages (sin cambios funcionales)

## v53

Archivo → Exportar → Imagen: PNG, JPG, TIFF o WebP de la hoja, de todo lo dibujado o de la vista, de 72 a 1200 dpi

## v52

Lienzo: hoja Personalizado con tiradores (vértices y bordes) para cambiar su tamaño arrastrando, y Encajar a objetos

## v51

Cuentagotas de texto (fuente, tamaño, estilo, color, halo); Geometría: Desagrupar todo y Borrar vacíos; alinear y distribuir como iconos en la barra flotante

## v50

Capas: Show all, Hide all, Lock all y Unlock all

## v49

Pegar desde Illustrator: si solo llega una imagen, se explica y se ofrece importar el .svg/.ai en vez de crear una capa de imagen fija

## v48

Escalar desde los tiradores (y Transformar) escala también grosores, halos, tramas, ornamentos, ondas, puntos y letras, incluso dentro de grupos

## v47

Unfreeze all nodes también dentro de grupos; pegar desde Illustrator busca el SVG en todos los formatos y avisa si solo llega una imagen

## v46

Unfreeze all nodes en el menú Geometría (todo el documento); lo pegado desde Illustrator como código SVG llega a su tamaño real

## v45

Celulares: herramientas y propiedades abajo (solo con selección); el dedo fuera de lo seleccionado vuelve a Selección; desplazar y hacer zoom más fluidos

## v44

Tidy: los bordes comunes comparten también los tiradores de la curva Bézier

## v43

Lápiz: el trazo cae donde se apoya la punta (imán casi nulo y sin guías); Unfreeze nodes en el menú Geometría

## v42

Tablet: el toque del dedo no cambia la selección con herramientas de dibujo

## v41

Freeze node: nodos fijos ante transformaciones que limitan Deform, Drag y Suavizar; Unfreeze nodes los libera

## v40

Nueva paleta ámbar con contraste reforzado e iconos propios en la lista de capas

## v39

Paleta de colores cálida e iconos rediseñados (herramientas, barra superior y logo)

## v38

Apartado «Acerca de la app» con autor, contacto y últimos cambios

## v37

Split de líneas y polígonos (toque o arrastre) y herramienta Reshape

## v36

Continuar una línea con Pluma o Lápiz desde su extremo

## v35

Deform con líneas compartidas, guardado rápido y rueda para el radio

## v34

Move Joined en líneas: nodo compartido al dibujar sobre otra línea

## v33

Snap en Drag, Simplificar, Tidy y nodos insertados compartidos

## v32

Herramienta Drag (nodo con arrastre proporcional) y cuentagotas con trazo y grosor

## v31

Deform, ícono de lápiz con mano, proyectos recientes y Drive más rápido
