import { EditorView } from '@codemirror/view'
import { HighlightStyle, syntaxHighlighting } from '@codemirror/language'
import { tags } from '@lezer/highlight'

// The colors of the Bootstrap theme that Sketch used with Ace.
const highlightStyle = HighlightStyle.define([
  { tag: [tags.keyword, tags.definitionKeyword], color: '#ff7800' },
  { tag: [tags.number, tags.bool, tags.null, tags.atom], color: '#3b5bb5' },
  { tag: [tags.string, tags.regexp], color: '#409b1c' },
  { tag: tags.comment, color: '#8c868f' },
  {
    tag: [
      tags.function(tags.variableName),
      tags.function(tags.propertyName),
      tags.definition(tags.variableName)
    ],
    color: '#0000a2'
  },
  { tag: tags.className, color: '#3b5bb5' },
  { tag: tags.invalid, color: '#990000' }
])

export const theme = [
  syntaxHighlighting(highlightStyle),
  EditorView.theme({
    '&': {
      height: '100%',
      color: '#000',
      backgroundColor: '#fff'
    },
    '&.cm-focused': {
      outline: 'none'
    },
    '.cm-scroller': {
      fontFamily: 'inherit',
      lineHeight: 'inherit'
    },
    '.cm-gutters': {
      color: '#333',
      backgroundColor: '#e8e8e8',
      borderRight: '1px solid #999'
    },
    '.cm-activeLine, .cm-activeLineGutter': {
      backgroundColor: 'rgba(239, 252, 166, 0.56)'
    },
    '&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': {
      backgroundColor: '#e3fc8d'
    },
    '.cm-selectionBackground': {
      backgroundColor: '#eee'
    },
    '.cm-cursor': {
      borderLeft: '2px solid #7c7c7c'
    },
    '&.cm-focused .cm-matchingBracket': {
      backgroundColor: 'transparent',
      outline: '1px solid #b6b6b6'
    },
    '.cm-selectionMatch': {
      backgroundColor: 'transparent',
      outline: '1px solid #e3fc8d'
    },
    '.cm-tooltip': {
      maxWidth: '480px',
      border: '1px solid #c4c4c4',
      borderRadius: '4px',
      backgroundColor: '#fcfcfc',
      boxShadow: '0 2px 10px rgba(0, 0, 0, 0.15)',
      overflow: 'hidden'
    },
    '.cm-tooltip-documentation': {
      padding: '5px 9px'
    },
    // The list of completions, and the documentation beside it:
    '.cm-tooltip.cm-tooltip-autocomplete': {
      overflow: 'visible'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul': {
      minWidth: '180px',
      padding: '3px',
      borderRadius: '4px',
      fontFamily: 'inherit'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li': {
      padding: '1px 8px 1px 3px',
      borderRadius: '3px'
    },
    '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      color: 'inherit',
      backgroundColor: '#e3fc8d'
    },
    '.cm-completionIcon': {
      width: '1.2em',
      paddingRight: '0.5em',
      opacity: 0.45
    },
    '.cm-completionMatchedText': {
      fontWeight: 'bold',
      textDecoration: 'none'
    },
    '.cm-tooltip.cm-completionInfo': {
      margin: '0 6px',
      padding: 0
    },
    '.cm-tooltip-documentation pre': {
      margin: 0,
      whiteSpace: 'pre-wrap',
      fontFamily: 'inherit'
    },
    '.cm-tooltip-documentation p': {
      margin: '4px 0 0',
      whiteSpace: 'pre-wrap',
      color: '#555'
    },
    '.cm-tooltip-documentation p span': {
      fontFamily: 'sans-serif'
    },
    '.cm-tooltip-documentation p code': {
      fontFamily: 'inherit',
      fontSize: '0.9em',
      color: '#333'
    },
    // The overloads of a signature, wrapped with a hanging indent:
    '.cm-tooltip-signatures pre': {
      padding: '1px 0 1px 2ch',
      textIndent: '-2ch',
      color: '#999',
      cursor: 'pointer'
    },
    '.cm-tooltip-signatures pre:hover': {
      color: '#555'
    },
    '.cm-tooltip-signatures pre.cm-tooltip-selected': {
      color: 'inherit',
      cursor: 'default'
    },
    '.cm-tooltip-signatures b': {
      color: '#0000a2'
    },
    '.cm-tooltip-signatures p': {
      marginTop: '6px',
      borderTop: '1px solid #ddd',
      paddingTop: '4px'
    }
  })
]
