import { EditorState } from '@codemirror/state'
import {
  Decoration,
  EditorView,
  keymap,
  drawSelection,
  highlightActiveLineGutter,
  highlightSpecialChars
} from '@codemirror/view'
import {
  defaultKeymap,
  history,
  historyKeymap,
  indentWithTab
} from '@codemirror/commands'
import {
  LanguageSupport,
  bracketMatching,
  delimitedIndent,
  foldGutter,
  foldKeymap,
  indentNodeProp,
  indentOnInput,
  indentUnit
} from '@codemirror/language'
import {
  acceptCompletion,
  closeBrackets,
  closeBracketsKeymap
} from '@codemirror/autocomplete'
import { lintGutter } from '@codemirror/lint'
import { styleTags, tags } from '@lezer/highlight'
import { highlightSelectionMatches, searchKeymap } from '@codemirror/search'
import { javascript, javascriptLanguage } from '@codemirror/lang-javascript'
import { breakpoints as breakpointGutter } from './breakpoints.js'
import { Language, getOffset } from './language.js'
import { theme } from './theme.js'

// Creates a code editor for PaperScript inside the given parent element.
//
// @param options.code the code to edit
// @param options.breakpoints the indices of the lines with breakpoints
// @param options.declarations the url of the entry file of the declarations
//     of Paper.js to complete and check the code with
// @param options.tabSize the amount of spaces to indent with
// @param options.keys functions to call for keys, by the names of the keys,
//     e.g. `{ 'Mod-e': run }`
// @param options.extensions further extensions for CodeMirror
// @param options.onChange called with the code when it changes
// @param options.onBreakpointsChange called with the indices of the lines
//     with breakpoints when they change
export function createEditor(parent, {
  code = '',
  breakpoints = [],
  declarations,
  tabSize = 2,
  keys = {},
  extensions = [],
  onChange,
  onBreakpointsChange
} = {}) {
  const language = new Language()
  const view = new EditorView({
    parent,
    doc: code,
    extensions: [
      // The gutters, from left to right:
      lintGutter(),
      breakpointGutter(breakpoints, lines => onBreakpointsChange?.(lines)),
      foldGutter({
        // Chevrons drawn by the theme, in place of CodeMirror's two
        // characters, which sit at different heights:
        markerDOM(isOpen) {
          const marker = document.createElement('span')
          marker.className = isOpen ? 'cm-fold-open' : 'cm-fold-closed'
          return marker
        }
      }),
      highlightActiveLineGutter(),
      highlightSpecialChars(),
      history(),
      drawSelection(),
      EditorState.allowMultipleSelections.of(true),
      EditorState.tabSize.of(tabSize),
      indentUnit.of(' '.repeat(tabSize)),
      indentOnInput(),
      bracketMatching(),
      closeBrackets(),
      activeLine,
      highlightSelectionMatches(),
      keymap.of([
        ...Object.entries(keys).map(([key, run]) => ({
          key,
          preventDefault: true,
          run() {
            // Call the function after the key is handled, as CodeMirror
            // catches the errors of its key handlers:
            setTimeout(run)
            return true
          }
        })),
        ...closeBracketsKeymap,
        ...defaultKeymap,
        ...historyKeymap,
        ...searchKeymap,
        ...foldKeymap,
        // Tab accepts the selected completion, and indents otherwise:
        { key: 'Tab', run: acceptCompletion },
        indentWithTab
      ]),
      javascriptSupport,
      language.extension,
      theme,
      EditorView.updateListener.of(({ state, docChanged }) => {
        if (docChanged) {
          onChange?.(`${state.doc}`)
        }
      }),
      extensions
    ]
  })
  language.view = view
  if (declarations) {
    language.setDeclarations(declarations)
  }
  return {
    view,
    language,

    getCode() {
      return `${view.state.doc}`
    },

    setCode(code) {
      view.dispatch({
        changes: { from: 0, to: view.state.doc.length, insert: code }
      })
    },

    // Shows errors of running the code, as objects with the `line` they
    // occurred on, counted from 1, their `column` and their `message`, and
    // moves the cursor to the first one.
    setErrors(errors) {
      language.setErrors(errors)
      if (errors.length > 0) {
        view.dispatch({
          selection: { anchor: getOffset(view.state.doc, errors[0]) },
          scrollIntoView: true
        })
        view.focus()
      }
    },

    focus() {
      view.focus()
    },

    blur() {
      view.contentDOM.blur()
    },

    destroy() {
      language.destroy()
      view.destroy()
    }
  }
}

// Indent the content of brackets by one unit, and their closing bracket like
// the line they open on. By default, CodeMirror aligns both with the opening
// bracket if code follows it on its line, as in `call({`.
const javascriptSupport = new LanguageSupport(
  javascriptLanguage.configure({
    props: [
      indentNodeProp.add({
        'ArgList ParamList ParenthesizedExpression': delimitedIndent({
          closing: ')',
          align: false
        }),
        'ArrayExpression ArrayPattern': delimitedIndent({
          closing: ']',
          align: false
        }),
        'ObjectExpression ObjectPattern': delimitedIndent({
          closing: '}',
          align: false
        })
      }),
      // Tell parameters apart from other variables, for the theme:
      styleTags({
        'ParamList/VariableDefinition': tags.local(tags.variableName)
      })
    ]
  }),
  javascript().support
)

// Highlight the line of the cursor, but not while text is selected, as the
// highlight covers the selection. CodeMirror's own highlightActiveLine()
// keeps it then.
const activeLine = EditorView.decorations.compute(['selection'], state => {
  const { empty, head } = state.selection.main
  return empty
    ? Decoration.set(
        Decoration
          .line({ class: 'cm-activeLine' })
          .range(state.doc.lineAt(head).from)
      )
    : Decoration.none
})
