import '../assets/css/style.scss'
import { EditorView } from '@codemirror/view'
import { createEditor } from 'paperscript-editor'
import {
  versions,
  defaultVersion,
  getScriptUrl,
  getDeclarationsUrl
} from './versions.js'
import { encode, decode } from './share.js'
import { insertBreakpoints } from './debugger.js'
import { createConsole } from './console.js'
import { createTools, createToolButtons } from './tools.js'

// The globals of the scripts that index.html loads:
const { $, Palette } = window
// The console of the browser, which the one of the sketch replaces:
const browserConsole = window.console

let script = {
  name: 'Sketch',
  code: '',
  breakpoints: []
}

let paperVersion = defaultVersion

// Set while a script runs, until its first frame is drawn. If it is still set
// on load, the script hung the page and should not run again straight away:
const runningKey = 'running.sketch.paperjs.org'

function getScriptId(script) {
  return `${script.name}.sketch.paperjs.org`
}

function getBlobURL(content, type) {
  return URL.createObjectURL(new Blob([content], { type }))
}

function getTimeStamp() {
  const [, date, time] = new Date()
    .toJSON()
    .replace(/[-:]/g, '')
    .match(/^20(.*)T(.*)\.\d*Z$/)
  return `${date}_${time}`
}

function updateHash() {
  window.location.hash = `#V/${paperVersion}/S/${encode(JSON.stringify(script))}`
}

function readHash() {
  const { hash } = window.location
  if (hash) {
    const match = hash.match(
      /^#(?:V\/(prebuilt|local|[\d.]+(?:-[\w.]+)?)(?:\/S\/(.*))?|[SZ]\/(.*)|T\/(.*))$/
    )
    try {
      if (!match) {
        throw new Error(`Invalid hash: '${hash}'.`)
      }
      const [, version, versionScript, plainScript, text] = match
      if (version) {
        paperVersion = version
      }
      if (versionScript || plainScript) {
        script = JSON.parse(decode(versionScript || plainScript))
      } else if (text) {
        script.code = decode(text) || ''
      }
    } catch (error) {
      console.error(error)
      alert('That shared link format is not supported.')
    }
  }
  // Support only one script for now. Later on we'll have a document switcher.
  script.code ||= localStorage[getScriptId(script)] || ''
  script.breakpoints ||= []
  if (!script.name || script.name === 'First Script') {
    script.name = 'Sketch'
  }
}

function setup() {
  $('.script-version')
    .html(
      versions
        .map(version => `<option value="${version}">${version}</option>`)
        .join('')
    )
    .val(paperVersion)
    .on('change', event => {
      paperVersion = event.target.value
      updateHash()
      window.location.reload()
    })
    // Firefox select fix:
    .on('focus', () => $('body').addClass('select-focus'))
    .on('blur', () => $('body').removeClass('select-focus'))

  setupColorComponent()
  if (window.location.search === '?large') {
    $('body').addClass('large')
  }
  createSketch($('.paperscript'))
}

// Override the color component to use spectrum.js to give it an advanced
// color chooser behavior.
function setupColorComponent() {
  const { Color } = window.paper

  Palette.components.color = {
    // Use <input type="text"> for spectrum.js
    type: 'text',

    create() {
      this.input = $(this.element)
      const canvas = $('.canvas')
      this.input.spectrum({
        appendTo: canvas,
        flat: false,
        allowEmpty: false,
        showButtons: true,
        showInitial: true,
        showPalette: true,
        showSelectionPalette: true,
        showAlpha: true,
        clickoutFiresChange: true,
        change: value => {
          this.value = `${value}`
        }
      })
      // Hide on mousedown already, not just on click
      canvas.on('mousedown', event => {
        this.input.spectrum('hide', event)
      })
    },

    getValue(value) {
      // Always convert internal string representation back to a paper.js
      // color object.
      return new Color(value)
    },

    setValue(value) {
      return new Color(value).toCSS()
    },

    setEnabled(enabled) {
      this.input.spectrum(enabled ? 'enable' : 'disable')
    },

    setVisible(visible) {
      this.input.spectrum(visible ? 'show' : 'hide')
    }
  }
}

function createSketch(element) {
  const { PaperScope, PaperScript, Point, Layer } = window.paper
  const canvas = $('canvas', element)
  const toolsContainer = $('.tools', element)
  const inspectorInfo = $('.toolbar .info', element)
  const editorElement = $('.source .editor', element)[0]
  // Append to a container inside the console, so css can use :first-child
  const consoleContainer = $('<div class="content"/>')
    .appendTo($('.console', element))[0]
  let scope
  let hashTimer

  const editor = createEditor(editorElement, {
    code: script.code,
    breakpoints: script.breakpoints,
    declarations: getDeclarationsUrl(paperVersion),
    keys: { 'Mod-e': runCode },
    // Keep the editor's own errors out of the console of the sketch, where
    // CodeMirror would report them through window.onerror:
    extensions: EditorView.exceptionSink.of(error => {
      browserConsole.error(error)
    }),

    onChange(code) {
      script.code = code
      localStorage[getScriptId(script)] = code
      // Keep the link up to date, once typing pauses:
      clearTimeout(hashTimer)
      hashTimer = setTimeout(updateHash, 500)
    },

    onBreakpointsChange(breakpoints) {
      script.breakpoints = breakpoints
      updateHash()
    }
  })

  // Keep the keys that are typed in the editor from the tools of the script:
  for (const type of ['keydown', 'keypress', 'keyup']) {
    editorElement.addEventListener(type, event => event.stopPropagation())
  }

  // Blur the editor when clicking inside the canvas, to avoid accidentally
  // erasing code when working with the keyboard.
  canvas.on('mousedown', () => editor.blur())

  // Pinch-to-zoom
  canvas.on('wheel', ({ originalEvent: event }) => {
    const { view } = scope
    const { left, top } = canvas.offset()
    view.scale(
      1 - (event.deltaY || 0) / 100,
      view.viewToProject(new Point(event.pageX - left, event.pageY - top))
    )
    return false
  })

  function evaluateCode() {
    for (const palette of Object.values(Palette.instances)) {
      palette.remove()
    }
    scope.setup(canvas[0])
    const code = insertBreakpoints(
      script.code,
      script.breakpoints,
      PaperScript.parse
    )
    const options = {
      url: `${script.name}_${getTimeStamp()}.js`,
      source: script.code,
      sourceMaps: 'inline'
    }
    localStorage[runningKey] = true
    try {
      // Paper.js 1.0 runs scripts through PaperScope#execute():
      if (scope.execute) {
        scope.execute(code, options)
      } else {
        PaperScript.execute(code, scope, options)
      }
    } finally {
      // Requested after the script's own first frame, so this only runs if
      // that frame finishes too:
      requestAnimationFrame(() => {
        delete localStorage[runningKey]
      })
    }
    createTools(scope, inspectorInfo)
    createToolButtons(scope, toolsContainer)
  }

  function runCode() {
    // Update the hash each time the code is run also.
    clearTimeout(hashTimer)
    updateHash()
    editor.setErrors([])
    // Create a new paperscope each time.
    scope?.remove()
    scope = new PaperScope()
    // Use our console as the page's console too, so scripts, their handlers
    // and the libraries they include all log to it, also with Paper.js
    // 0.14.0, which doesn't pass the scope's console to scripts:
    window.console = scope.console = createConsole(consoleContainer)
    scope.Http = { request }
    // Install an empty include() function, so code can execute include()
    // statements, which loadIncludes() processes:
    scope.include = () => {}
    loadIncludes(evaluateCode)
  }

  // Loads the scripts that the code includes one after the other, since they
  // will probably depend on each other, and then calls the callback.
  function loadIncludes(callback) {
    const includes = Array.from(
      script.code.matchAll(/(?:^|[\n\r])include\(['"]([^)]*)['"]\)/g),
      ([, url]) => url
    )

    const load = () => {
      const path = includes.shift()
      if (path) {
        const url = /^\/lib\//.test(path) ? path.substring(1) : path
        $.getScript(url, load).fail((xhr, error) => {
          scope.console.error(`Cannot load ${path}: ${error}`)
        })
      } else {
        callback()
      }
    }

    load()
  }

  // Log errors to our console too, and show them in the editor:
  window.onerror = (error, url, line) => {
    let column = 0
    let match
    if ((match = error.match(/(.*)\s*\((\d*):(\d*)\)/))) {
      // Acorn
      [, error, line, column] = match
    } else if ((match = error.match(/(.*)Line (\d*):\s*(.*)/i))) {
      // Esprima
      error = match[1] + match[3]
      line = match[2]
    }
    if (line) {
      editor.setErrors([{ line: +line, column: +column, message: error }])
    }
    scope.console.error(`Line ${line}: ${error}`)
  }

  const panes = element.find('.split-pane').add(element.filter('.split-pane'))
  panes.each((index, pane) => {
    $(pane).split({
      orientation: pane.dataset.orientation === 'hor'
        ? 'vertical'
        : 'horizontal',
      position: pane.dataset.percentage,
      limit: 100
    })
  })

  canvas.parents('.split-pane').on('splitter.resize', () => {
    const pane = $('.canvas', element)
    scope?.view?.setViewSize(pane.width(), pane.height())
  })

  $(window)
    .resize(() => {
      // Do not have .paperscript automatically resize to 100%, instead resize
      // it in the resize handler, for much smoother redrawing, since the
      // splitter panes are aligning using right: 0 / bottom: 0.
      element.width($(window).width()).height($(window).height())
      panes.trigger('splitter.resize')
    })
    .trigger('resize')

  // Run the script once the window is loaded, unless it hung the page the
  // last time it ran, or ?fix asks to fix it first.
  if (localStorage[runningKey]) {
    delete localStorage[runningKey]
    alert(
      'The script did not finish the last time it ran, so it was not run ' +
      'again. Fix it, then press Run.'
    )
  } else if (window.location.search !== '?fix') {
    $(window).load(runCode)
  }

  $('.button', element).mousedown(() => false)

  $('.button.script-run', element).click(() => {
    runCode()
    return false
  })

  $('.button.canvas-export-svg', element).click(({ currentTarget: link }) => {
    const svg = scope.project.exportSVG({
      asString: true,
      reduceAttributes: false
    })
    link.href = getBlobURL(svg, 'image/svg+xml')
    link.download = `Export_${getTimeStamp()}.svg`
  })

  $('.button.canvas-export-json', element).click(({ currentTarget: link }) => {
    link.href = getBlobURL(scope.project.exportJSON(), 'text/json')
    link.download = `Export_${getTimeStamp()}.json`
  })

  $('.button.script-download', element).click(({ currentTarget: link }) => {
    link.href = getBlobURL(script.code, 'text/javascript')
    link.download = `${script.name}_${getTimeStamp()}.js`
  })

  $('.button.canvas-clear', element).click(() => {
    if (
      !scope.project.isEmpty() &&
      confirm('This clears the whole canvas.\nAre you sure to proceed?')
    ) {
      scope.project.clear()
      new Layer()
    }
  })

  $('.button.console-clear', element).click(() => scope.console?.clear())
}

// Http.request() for scripts, as Scriptographer provides it:
function request(options) {
  const { url, onSuccess, onError, onComplete } = options
  return $.ajax({
    dataType: url.match(/\.(json|xml|html)$/)?.[1],
    success: data => onSuccess?.(data),
    error: (xhr, error) => onError?.(error),
    complete: () => onComplete?.(),
    ...options
  })
}

readHash()

// Set up the sketch once both Paper.js and the DOM are ready:
const scriptElement = document.createElement('script')
// Load Paper.js with CORS, as browsers hide the errors of the code that a
// script of another origin runs, and report them as "Script error." instead:
scriptElement.crossOrigin = 'anonymous'
scriptElement.src = getScriptUrl(paperVersion)
scriptElement.onload = () => $(setup)
document.head.append(scriptElement)
