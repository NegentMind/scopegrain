# Scopegrain Viewer — Diseño (rediseño 2026-12-16)

Mundo: **pro oscuro refinado «grano»**. Modo Operate: el visitante completa tareas; escaneabilidad y consistencia mandan, la marca vive en los detalles precisos. Reemplaza al mundo shadcn neutro/índigo anterior (evidencia y anti-referencia, no base de pulido).

## Tokens

- Base cálida casi negra en oscuro (neutros con matiz cálido leve, croma bajo), papel cálido en claro. Nunca grises fríos puros ni degradados morados/azules.
- Acento propio: ámbar «grano» (OKLCH, pensado para AA en ambos temas). El índigo genérico anterior se retira.
- Semánticos separados del acento: ok (verde), warn (naranja, distinguible del ámbar por luminosidad), err (rojo). El acento jamás comunica estado.
- Tipografía: Geist Variable para texto; pila mono del sistema para datos/código. Escala compacta: micro-etiquetas solo para insignias; títulos de vista 20px, secciones 13px semibold, cuerpo 13px.
- Densidad compacta pro: filas densas, paddings de tabla/card como token único, radios moderados consistentes.
- Foco visible siempre (anillo del acento), contraste AA texto (4.5:1) y componentes (3:1).
- Movimiento: 150–250ms, easing de salida; prohibido ease-in en UI; respeto a `prefers-reduced-motion`.

## Estructura y nombres (español primero)

Shell: cabecera con marca, buscador-filtro de navegación, selector de idioma (español por defecto, elección persistida) y estado de API legible (nunca truncado a «api…»). Lateral agrupado con nombres humanos y conteos reales cuando la API los da:

- **Hoy:** Resumen (aterrizaje: abiertas por estado, bloqueadas, esperando aprobación, salud, actividad reciente), Tareas, Tablero, Planes, Metas, Estado, Sesiones, Aprobaciones.
- **Registro:** Diario, Artefactos, Capturas, Memoria, Informes.
- **Sistema:** Mapa, Métricas, Catálogo, Sistema.

Mapa vista→etiqueta: Workspace→Resumen, Tasks→Tareas, Board→Tablero, Plans→Planes, Goals→Metas, State→Estado, Sessions→Sesiones, Approvals→Aprobaciones, Journal→Diario, Artifacts→Artefactos, Captures→Capturas, Memory→Memoria, Reports→Informes, Graph→Mapa, Metrics→Métricas, Catalog→Catálogo, System→Sistema.

Móvil: navegación como pestañas inferiores o menú con las mismas etiquetas (nunca un `<select>` crudo como única navegación).

## Reglas

- Sin tarjetas anidadas sobre tarjetas; una superficie por nivel.
- Botones: primario (acentro sólido), secundario (borde), fantasma (sin borde); uno solo primario por vista.
- Carga: esqueletos con la forma del contenido, nunca texto «Loading…» desnudo. Vacío y error con explicación y acción siguiente.
- Títulos y subtítulos dicen qué hay y para qué sirve, en español llano; prohibida la jerga interna sin traducir en la superficie.
- Todo dato visible proviene de la API; si un conteo no existe en la API, no se inventa: se omite o se declara.
