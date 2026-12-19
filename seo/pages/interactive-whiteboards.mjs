/*
MathBoard

Copyright (C) 2026 Giacomo Bartoloni

This program is free software: you can redistribute it and/or modify
it under the terms of the GNU Affero General Public License as published by
the Free Software Foundation, either version 3 of the License, or
(at your option) any later version.

This program is distributed in the hope that it will be useful,
but WITHOUT ANY WARRANTY; without even the implied warranty of
MERCHANTABILITY or FITNESS FOR A PARTICULAR PURPOSE.  See the
GNU Affero General Public License for more details.

You should have received a copy of the GNU Affero General Public License
along with this program.  If not, see <http://www.gnu.org/licenses/>.
*/

import { escapeHtml } from '../lib/escape-html.mjs'
import { renderOpenBoardCTA, renderScreenshot } from '../lib/render-components.mjs'
import { localizedMathWhiteboards } from './localized-math-whiteboards.mjs'

// Hand-authored classroom copy. Native-speaker and physical-device review are release gates.
const content = [
  {
    "locale": "en",
    "label": "English",
    "path": "/interactive-whiteboard/",
    "generalPath": "/math-whiteboard/",
    "generalLabel": "Online math whiteboard",
    "title": "Interactive Whiteboard for Maths Teaching | MathBoard",
    "h1": "Free interactive whiteboard for teaching maths",
    "description": "Use MathBoard to explain equations, draw diagrams and teach maths on a classroom display. Free, open-source whiteboard in your browser.",
    "eyebrow": "MathBoard / Classroom mathematics",
    "lede": "Turn a mathematical explanation into a visual lesson: combine editable LaTeX formulas, freehand drawing and diagrams on one board. Open MathBoard in the browser, without an account, and show it on your classroom display.",
    "open": "Open MathBoard",
    "setupTitle": "How to use MathBoard with your classroom display",
    "setup": [
      [
        "Computer connected to a projector or display",
        "Use the school’s existing screen connection, open MathBoard on the computer and show its browser window to the class. Control the board with the computer’s mouse and keyboard."
      ],
      [
        "Interactive whiteboard (IWB) or touch display",
        "Direct pen or finger input depends on the display, drivers and browser. Before class, check that touches reach MathBoard rather than a separate annotation layer. Try drawing, selecting, undoing and entering a formula."
      ],
      [
        "Display with its own browser",
        "If the school allows web apps, try opening MathBoard in the built-in browser. Check input, fullscreen and formula entry before relying on it in a lesson."
      ]
    ],
    "compat": "Specific interactive display models have not yet been verified for direct touch or pen use. Showing the board on a screen is not the same as supporting its touch input. Follow your school’s IT policy.",
    "featureTitle": "What you can do during a maths lesson",
    "features": [
      "Draw a diagram or annotate a worked example with the Pen and Shapes tools.",
      "Insert rendered LaTeX formulas with Formula and edit them as your explanation changes.",
      "Zoom and pan to focus on one step, use fullscreen where the browser supports it, and undo a correction."
    ],
    "exampleTitle": "Try a classroom activity: predict the next point",
    "prompt": "Write y = 2x + 1 and draw a coordinate plane. Mark (0, 1), (1, 3) and (2, 5), then draw the straight line through the points. Ask the class to predict the value of y when x = 3 before revealing the next point.",
    "answer": "The answer is y = 7, so the next point is (3, 7). The gradient (slope) is 2: for each increase of 1 in x, y increases by 2. The y-intercept is 1. Students can explain the pattern before you mark the answer on the board.",
    "reproduce": "Use the Cartesian plane kit, Line and Circle tools, and an editable Formula object to reproduce this example. You construct and explain the reasoning; MathBoard does not solve the equation for you.",
    "imageAlt": "MathBoard canvas with y = 2x + 1, three labelled points on a straight line, and guides for a rise of two and run of one.",
    "imageCaption": "Existing MathBoard board capture of the linear-function example. It shows the mathematical workspace, not a physical interactive-display test.",
    "continuityTitle": "Before the next class",
    "continuity": "Use the board library to reopen saved work on the same browser profile. Local browser storage is not a cloud backup or cross-device sync; a shared school computer may expose or clear locally stored boards. Avoid entering identifiable pupil information and check that your work reopens before relying on it.",
    "relatedTitle": "Continue with MathBoard",
    "exampleLabel": "Worked example: graph a linear function",
    "formulaLabel": "LaTeX formula examples",
    "resourcesLabel": "MathBoard resources"
  },
  {
    "locale": "it",
    "label": "Italiano",
    "path": "/it/lim-matematica/",
    "generalPath": "/it/lavagna-matematica/",
    "generalLabel": "Lavagna matematica online",
    "title": "Lavagna matematica per LIM, gratuita e online | MathBoard",
    "h1": "Insegnare matematica con la LIM",
    "description": "Usa MathBoard per spiegare equazioni, disegnare grafici e fare lezione di matematica sulla LIM. Lavagna gratuita e open source nel browser.",
    "eyebrow": "MathBoard / Matematica in classe",
    "lede": "Porta sulla lavagna interattiva multimediale (LIM) formule LaTeX modificabili, disegni a mano libera e schemi matematici. MathBoard è gratuito, open source e si apre nel browser senza registrazione.",
    "open": "Apri MathBoard",
    "setupTitle": "Come usare MathBoard sulla LIM o sul monitor interattivo",
    "setup": [
      [
        "Computer collegato alla LIM o al proiettore",
        "Usa il collegamento video già predisposto dalla scuola, apri MathBoard sul computer e mostra alla classe la finestra del browser. Puoi controllare la lavagna con mouse e tastiera del computer."
      ],
      [
        "LIM o monitor con input touch",
        "L’uso diretto del dito o del pennino dipende dal dispositivo, dai driver e dal browser. Prima della lezione verifica che i tocchi arrivino a MathBoard e non a un livello di annotazione separato. Prova a disegnare, selezionare, annullare e inserire una formula."
      ],
      [
        "Monitor con browser integrato",
        "Se la scuola consente l’uso di applicazioni web, prova ad aprire MathBoard nel browser del monitor. Verifica input, schermo intero e inserimento di formule prima di usarlo in classe."
      ]
    ],
    "compat": "Non abbiamo ancora verificato modelli specifici di LIM o monitor per l’uso diretto con dito e pennino. Visualizzare la lavagna sullo schermo non significa che l’input touch sia supportato. Rispetta le regole informatiche del tuo istituto.",
    "featureTitle": "Cosa puoi fare durante una lezione di matematica",
    "features": [
      "Disegnare schemi e annotare i passaggi di un esercizio con gli strumenti Pen e Shapes.",
      "Inserire formule LaTeX con Formula e modificarle durante la spiegazione.",
      "Ingrandire e spostare la vista, passare a schermo intero quando il browser lo consente e annullare una modifica."
    ],
    "exampleTitle": "Attività per la classe: prevedere il punto successivo",
    "prompt": "Scrivi y = 2x + 1 e prepara un piano cartesiano. Segna (0, 1), (1, 3) e (2, 5), poi traccia la retta che passa per questi punti. Chiedi alla classe di prevedere il valore di y per x = 3 prima di mostrare il nuovo punto.",
    "answer": "Il risultato è y = 7: il punto successivo è (3, 7). Il coefficiente angolare è 2, quindi a ogni aumento di 1 di x corrisponde un aumento di 2 di y. L’ordinata all’origine è 1. Invita gli studenti a spiegare la regola prima di segnare la risposta.",
    "reproduce": "Per riprodurre l’esempio usa il piano cartesiano predefinito, gli strumenti Line e Circle e una formula modificabile. La costruzione e il ragionamento restano nelle mani del docente: MathBoard non risolve l’equazione automaticamente.",
    "imageAlt": "Lavagna MathBoard con la retta y = 2x + 1, tre punti evidenziati e indicazioni di incremento orizzontale uno e verticale due.",
    "imageCaption": "Acquisizione reale della lavagna MathBoard relativa all’esempio sulla retta. Non è una prova di funzionamento su una LIM fisica.",
    "continuityTitle": "Preparare la lezione successiva",
    "continuity": "La libreria permette di riaprire le lavagne salvate nello stesso profilo del browser. Il salvataggio locale non è un backup cloud né una sincronizzazione fra dispositivi; sul computer condiviso della scuola i dati potrebbero essere visibili ad altri utenti o essere cancellati. Evita dati identificativi degli alunni e controlla di poter riaprire il materiale.",
    "note": "L’interfaccia dell’applicazione e la documentazione collegata sono attualmente in inglese.",
    "relatedTitle": "Altre risorse per la lezione",
    "exampleLabel": "Esempio svolto: grafico di una funzione lineare (in inglese)",
    "formulaLabel": "Esempi di formule LaTeX (in inglese)",
    "resourcesLabel": "Risorse MathBoard (in inglese)"
  },
  {
    "locale": "es",
    "label": "Español",
    "path": "/es/pizarra-digital-interactiva-matematicas/",
    "generalPath": "/es/pizarra-matematica/",
    "generalLabel": "Pizarra online para matemáticas",
    "title": "Pizarra digital interactiva para matemáticas gratis | MathBoard",
    "h1": "Pizarra digital interactiva para enseñar matemáticas",
    "description": "Explica ecuaciones, dibuja gráficos y prepara clases de matemáticas con MathBoard. Pizarra gratuita y de código abierto en el navegador.",
    "eyebrow": "MathBoard / Matemáticas en el aula",
    "lede": "Lleva fórmulas LaTeX editables, dibujos a mano alzada y esquemas matemáticos a la pantalla de tu aula. MathBoard es gratuito, de código abierto y se abre en el navegador sin registro.",
    "open": "Abrir MathBoard",
    "setupTitle": "Cómo usar MathBoard con la pizarra digital interactiva (PDI)",
    "setup": [
      [
        "Ordenador conectado a un proyector o pantalla",
        "Utiliza la conexión de vídeo que tenga configurada el centro, abre MathBoard en el ordenador y muestra la ventana del navegador a la clase. Puedes manejar la pizarra con el ratón y el teclado."
      ],
      [
        "Pizarra digital interactiva o pantalla táctil",
        "El uso directo con el dedo o el lápiz depende del dispositivo, los controladores y el navegador. Antes de clase, comprueba que las pulsaciones lleguen a MathBoard y no a una capa de anotación independiente. Prueba a dibujar, seleccionar, deshacer e introducir una fórmula."
      ],
      [
        "Pantalla con navegador integrado",
        "Si el centro permite aplicaciones web, prueba a abrir MathBoard en el navegador de la pantalla. Comprueba la entrada táctil, la pantalla completa y la escritura de fórmulas antes de utilizarlo en clase."
      ]
    ],
    "compat": "Todavía no se han verificado modelos específicos de pizarras o pantallas para el uso directo con el dedo o el lápiz. Mostrar la pizarra en una pantalla no equivale a disponer de entrada táctil compatible. Respeta las normas informáticas del centro.",
    "featureTitle": "Qué puedes hacer en una clase de matemáticas",
    "features": [
      "Dibujar esquemas y anotar los pasos de un ejercicio con las herramientas Pen y Shapes.",
      "Insertar fórmulas LaTeX con Formula y modificarlas durante la explicación.",
      "Ampliar y desplazar la vista, usar la pantalla completa si el navegador lo permite y deshacer los cambios."
    ],
    "exampleTitle": "Actividad para el aula: predice el siguiente punto",
    "prompt": "Escribe y = 2x + 1 y prepara un plano cartesiano. Marca (0, 1), (1, 3) y (2, 5), y traza la recta que pasa por estos puntos. Pide al alumnado que prediga el valor de y cuando x = 3 antes de mostrar el punto siguiente.",
    "answer": "El resultado es y = 7, así que el siguiente punto es (3, 7). La pendiente es 2: por cada unidad que aumenta x, y aumenta dos unidades. La ordenada en el origen es 1. Pide al alumnado que explique la relación antes de marcar la respuesta.",
    "reproduce": "Para reproducir el ejemplo, utiliza el plano cartesiano predefinido, las herramientas Line y Circle y una fórmula editable. Tú construyes y explicas el razonamiento; MathBoard no resuelve la ecuación automáticamente.",
    "imageAlt": "Pizarra MathBoard con la recta y = 2x + 1, tres puntos destacados y guías de avance horizontal uno y aumento vertical dos.",
    "imageCaption": "Captura existente de MathBoard con el ejemplo de la función lineal. Muestra el espacio de trabajo matemático, no una prueba en una pantalla interactiva física.",
    "continuityTitle": "Prepara la próxima clase",
    "continuity": "La biblioteca permite volver a abrir las pizarras guardadas en el mismo perfil del navegador. El almacenamiento local no es una copia de seguridad en la nube ni una sincronización entre dispositivos; en un ordenador compartido del centro, otras personas podrían acceder a las pizarras o los datos podrían borrarse. Evita introducir datos identificativos del alumnado y comprueba que puedas recuperar el trabajo.",
    "note": "La interfaz de la aplicación y la documentación enlazada están actualmente en inglés.",
    "relatedTitle": "Más recursos para la clase",
    "exampleLabel": "Ejemplo resuelto: gráfica de una función lineal (en inglés)",
    "formulaLabel": "Ejemplos de fórmulas LaTeX (en inglés)",
    "resourcesLabel": "Recursos de MathBoard (en inglés)"
  }
]

export const IWB_ALTERNATES = content.map(({ locale, label, path }) => ({ lang: locale, label, path }))

const e = escapeHtml
const paragraph = (value) => '<p>' + e(value) + '</p>'
const section = (title, body) => '<section><h2>' + e(title) + '</h2>' + body + '</section>'
const link = (href, label) => '<li><a href="' + e(href) + '">' + e(label) + '</a></li>'

function renderBody(c) {
  const cta = (position) => '<p class="cta-row">' + renderOpenBoardCTA({
    placement: 'interactive-whiteboard-' + c.locale + '-' + position,
    label: c.open,
  }) + '</p>'
  const image = renderScreenshot({
    src: '/seo/examples/linear-function-board.png',
    width: 1048,
    height: 1048,
    alt: c.imageAlt,
    caption: c.imageCaption,
    className: 'screenshot--board-capture',
  })
  return [
    '<div class="site-hero">',
    '<p class="editorial-eyebrow">' + e(c.eyebrow) + '</p>',
    '<h1>' + e(c.h1) + '</h1>',
    '<p class="lede">' + e(c.lede) + '</p>',
    cta('hero'),
    '</div>',
    section(c.setupTitle, '<ol>' + c.setup.map(([title, detail]) =>
      '<li><strong>' + e(title) + '.</strong> ' + e(detail) + '</li>').join('') +
      '</ol>' + paragraph(c.compat)),
    section(c.featureTitle, '<ul>' + c.features.map((item) => '<li>' + e(item) + '</li>').join('') + '</ul>'),
    section(c.exampleTitle, paragraph(c.prompt) + paragraph(c.answer) + paragraph(c.reproduce) + image + cta('example')),
    section(c.continuityTitle, paragraph(c.continuity)),
    section(c.relatedTitle, '<ul>' +
      link(c.generalPath, c.generalLabel) +
      link('/examples/graph-linear-function/', c.exampleLabel) +
      link('/examples/spot-the-wrong-slope/', ({ en: 'Classroom activity: spot the wrong slope', it: 'Attività per la classe: individua l’errore nella pendenza (in inglese)', es: 'Actividad para el aula: identifica el error en la pendiente (en inglés)' })[c.locale]) +
      link('/docs/latex/', c.formulaLabel) +
      link('/resources/', c.resourcesLabel) +
      '</ul>' + (c.note ? '<p class="muted">' + e(c.note) + '</p>' : '') + cta('closing')),
  ].join('\n')
}

export const interactiveWhiteboards = content.map((c) => {
  const existing = localizedMathWhiteboards.find((page) => page.locale === c.locale)
  const ui = { ...existing?.ui, openBoard: c.open }
  return {
    path: c.path,
    locale: c.locale,
    lastmod: '2026-12-02',
    title: c.title,
    description: c.description,
    h1: c.h1,
    h1InBody: true,
    ogImage: '/og-image.png',
    structuredData: 'software-application',
    ui,
    alternates: IWB_ALTERNATES,
    breadcrumbs: [
      { label: 'MathBoard', href: '/' },
      { label: ui.resources || 'Resources', href: '/resources/' },
      { label: c.h1 },
    ],
    body: renderBody(c),
  }
})
