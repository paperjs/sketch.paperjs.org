import { Prec, StateEffect, StateField } from '@codemirror/state'
import {
  EditorView,
  hoverTooltip,
  keymap,
  showTooltip
} from '@codemirror/view'
import { autocompletion } from '@codemirror/autocomplete'
import { linter, lintGutter, forceLinting } from '@codemirror/lint'

// The types of CodeMirror's completions, by the kinds of TypeScript's:
const completionTypes = {
  keyword: 'keyword',
  function: 'function',
  'local function': 'function',
  method: 'method',
  constructor: 'method',
  class: 'class',
  'local class': 'class',
  interface: 'interface',
  type: 'type',
  enum: 'enum',
  'enum member': 'constant',
  const: 'constant',
  module: 'namespace',
  property: 'property',
  getter: 'property',
  setter: 'property'
}

const refreshLint = StateEffect.define()

// The client of the language service, which runs in a worker that is only
// loaded once the editor exists. Requests that are made before it has
// loaded wait for it.
export class Language {
  requests = new Map()
  requestId = 0
  // The document that the worker has received:
  doc = null
  // Errors to show along with the diagnostics, see setErrors():
  errors = []
  // The editor's view, once it exists:
  view = null

  constructor() {
    this.worker = new Worker(new URL('./worker.js', import.meta.url), {
      type: 'module'
    })
    this.worker.onmessage = ({ data: { id, result, error } }) => {
      const { resolve, reject } = this.requests.get(id)
      this.requests.delete(id)
      if (error) {
        reject(new Error(error))
      } else {
        resolve(result)
      }
    }
  }

  request(method, ...args) {
    return new Promise((resolve, reject) => {
      const id = this.requestId++
      this.requests.set(id, { resolve, reject })
      this.worker.postMessage({ id, method, args })
    })
  }

  // Requests something about the code of the given state, after sending the
  // code to the worker if it changed.
  query(state, method, ...args) {
    if (this.doc !== state.doc) {
      this.doc = state.doc
      this.request('setCode', `${state.doc}`)
    }
    return this.request(method, ...args)
  }

  // Loads the declarations of Paper.js from the url of their entry file.
  async setDeclarations(url) {
    // The worker can't resolve urls that are relative to the page:
    await this.request('setDeclarations', new URL(url, document.baseURI).href)
    this.lint()
  }

  // Shows errors that the language service doesn't know about, such as those
  // of running the code, as objects with `line`, `column` and `message`.
  // They stay until the code changes.
  setErrors(errors) {
    this.errors = errors
    this.lint()
  }

  // Checks the code again, although it hasn't changed.
  lint() {
    this.view.dispatch({ effects: refreshLint.of(null) })
    forceLinting(this.view)
  }

  destroy() {
    this.worker.terminate()
  }

  get extension() {
    return [
      EditorView.updateListener.of(({ docChanged }) => {
        if (docChanged) {
          this.errors = []
        }
      }),
      autocompletion({ override: [context => this.complete(context)] }),
      hoverTooltip((view, offset) => this.hover(view, offset)),
      linter(view => this.getDiagnostics(view), {
        delay: 400,
        needsRefresh: ({ transactions }) => transactions.some(
          ({ effects }) => effects.some(effect => effect.is(refreshLint))
        )
      }),
      lintGutter(),
      signatureHelp(this)
    ]
  }

  async complete(context) {
    const { state, pos } = context
    const word = context.matchBefore(/[\w$]*/)
    if (
      context.explicit ||
      word.from < word.to ||
      state.sliceDoc(pos - 1, pos) === '.'
    ) {
      const entries = await this.query(state, 'getCompletions', pos)
      return entries && {
        from: word.from,
        validFor: /^[\w$]*$/,
        options: entries.map(({ name, kind, rank }) => ({
          label: name,
          type: completionTypes[kind] || 'variable',
          boost: -rank,
          info: async () => createDocumentation(
            await this.query(state, 'getCompletionDetails', pos, name)
          )
        }))
      }
    }
  }

  async hover(view, offset) {
    const { doc } = view.state
    const info = await this.query(view.state, 'getHover', offset)
    // The range is only valid if the code hasn't changed while waiting:
    return info && view.state.doc === doc && {
      pos: info.from,
      end: info.to,
      create: () => ({ dom: createDocumentation(info) })
    }
  }

  async getDiagnostics({ state }) {
    const { doc } = state
    const diagnostics = await this.query(state, 'getDiagnostics')
    return [
      ...diagnostics.filter(({ to }) => to <= doc.length),
      ...this.errors.map(error => ({
        from: getOffset(doc, error),
        to: doc.lineAt(getOffset(doc, error)).to,
        severity: 'error',
        message: error.message
      }))
    ]
  }
}

// Returns the offset of a line, counted from 1, and a column in the document.
export function getOffset(doc, { line, column = 0 }) {
  const { from, to } = doc.line(Math.min(line, doc.lines))
  return Math.min(from + column, to)
}

// Shows the signature of the call that the cursor is in above it, while its
// arguments are typed.
function signatureHelp(language) {
  const setTooltip = StateEffect.define()

  const tooltipState = StateField.define({
    create: () => null,

    update(tooltip, transaction) {
      if (tooltip && transaction.docChanged) {
        // Keep the position inside the code until the help is updated:
        tooltip = {
          ...tooltip,
          pos: transaction.changes.mapPos(tooltip.pos)
        }
      }
      for (const effect of transaction.effects) {
        if (effect.is(setTooltip)) {
          tooltip = effect.value
        }
      }
      return tooltip
    },

    provide: field => showTooltip.from(field)
  })

  // The overload that was clicked, until the help closes:
  let chosen = null

  const show = (view, pos, help) => {
    view.dispatch({
      effects: setTooltip.of(help && {
        pos,
        above: true,
        create: () => ({
          dom: createSignature(
            { ...help, selected: chosen ?? help.selected },
            index => {
              chosen = index
              show(view, pos, help)
            }
          )
        })
      })
    })
  }

  const update = async (view, isInvoked = false) => {
    const { state } = view
    const isOpen = !!state.field(tooltipState)
    const { head, empty } = state.selection.main
    const help = empty && view.hasFocus
      ? await language.query(
          state,
          'getSignatureHelp',
          head,
          // The typed character that may open the help:
          isOpen || isInvoked ? null : state.sliceDoc(head - 1, head)
        )
      : null
    if (view.state !== state) {
      // The code or the cursor has changed while waiting, so ask again:
      if (help) {
        update(view, isInvoked)
      }
    } else if (help || isOpen) {
      if (!help || chosen >= help.signatures.length) {
        chosen = null
      }
      show(view, head, help)
    }
  }

  return [
    tooltipState,
    EditorView.updateListener.of(({ view, state, docChanged, selectionSet }) => {
      // Open when code is typed, and follow the cursor after:
      if (docChanged || state.field(tooltipState) && selectionSet) {
        update(view)
      }
    }),
    // Open along with the completions when these are asked for:
    Prec.high(
      keymap.of([{
        key: 'Ctrl-Space',
        run(view) {
          update(view, true)
          return false
        }
      }])
    ),
    EditorView.domEventHandlers({
      blur(event, view) {
        if (view.state.field(tooltipState)) {
          chosen = null
          show(view, 0, null)
        }
      }
    })
  ]
}

function createElement(tag, content, parent) {
  const element = document.createElement(tag)
  element.append(...[content].flat())
  parent?.append(element)
  return element
}

// Creates a paragraph of documentation, with the code that it quotes in
// backticks as code elements, which keep the editor's font.
function createParagraph(text, parent) {
  return createElement(
    'p',
    text.split('`').map((part, index) => (
      createElement(index % 2 ? 'code' : 'span', part)
    )),
    parent
  )
}

function createDocumentation({ display, documentation }) {
  const element = createElement('div', [])
  element.className = 'cm-tooltip-documentation'
  createElement('pre', display, element)
  if (documentation) {
    createParagraph(documentation, element)
  }
  return element
}

// Lists all overloads, with the selected one and its active parameter marked.
// Clicking another overload selects it.
function createSignature({ signatures, selected, active }, onSelect) {
  const element = createElement('div', [])
  element.className = 'cm-tooltip-documentation cm-tooltip-signatures'
  signatures.forEach(({ prefix, parameters, separator, suffix }, index) => {
    const isSelected = index === selected
    const signature = createElement(
      'pre',
      [
        prefix,
        ...parameters.flatMap(({ display }, index) => [
          index > 0 ? separator : '',
          isSelected && index === active
            ? createElement('b', display)
            : display
        ]),
        suffix
      ],
      element
    )
    signature.classList.toggle('cm-tooltip-selected', isSelected)
    // Keep the focus in the editor, which closes the help on blur:
    signature.onmousedown = event => {
      event.preventDefault()
      onSelect(index)
    }
  })
  const documentation = signatures[selected].parameters[active]?.documentation
  if (documentation) {
    createParagraph(documentation, element)
  }
  return element
}
