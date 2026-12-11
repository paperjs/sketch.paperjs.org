import { StateEffect, StateField, RangeSet } from '@codemirror/state'
import { EditorView, GutterMarker, lineNumbers, lineNumberMarkers } from '@codemirror/view'

const toggleBreakpoint = StateEffect.define()

const marker = new class extends GutterMarker {
  elementClass = 'cm-breakpoint'
}()

// The breakpoints, as markers at the starts of their lines, which move along
// with the lines when the code changes:
const breakpointState = StateField.define({
  create: () => RangeSet.empty,

  update(breakpoints, transaction) {
    breakpoints = breakpoints.map(transaction.changes)
    for (const effect of transaction.effects) {
      if (effect.is(toggleBreakpoint)) {
        const from = effect.value
        let hasBreakpoint = false
        breakpoints.between(from, from, () => {
          hasBreakpoint = true
        })
        breakpoints = breakpoints.update(
          hasBreakpoint
            ? { filter: start => start !== from }
            : { add: [marker.range(from)] }
        )
      }
    }
    return breakpoints
  },

  provide: field => lineNumberMarkers.from(field)
})

// Returns the indices of the lines with breakpoints.
export function getBreakpoints(state) {
  const lines = new Set()
  const cursor = state.field(breakpointState).iter()
  for (; cursor.value; cursor.next()) {
    lines.add(state.doc.lineAt(cursor.from).number - 1)
  }
  return [...lines]
}

// The line numbers, which toggle the breakpoints of their lines when clicked.
//
// @param breakpoints the indices of the lines that start with breakpoints
// @param onChange called with these indices when they change
export function breakpoints(breakpoints, onChange) {
  return [
    breakpointState.init(({ doc }) => RangeSet.of(
      breakpoints
        .filter(line => line < doc.lines)
        .sort((a, b) => a - b)
        .map(line => marker.range(doc.line(+line + 1).from))
    )),
    lineNumbers({
      domEventHandlers: {
        mousedown(view, line) {
          view.dispatch({ effects: toggleBreakpoint.of(line.from) })
          return true
        }
      }
    }),
    EditorView.updateListener.of(({ startState, state }) => {
      if (
        startState.field(breakpointState) !== state.field(breakpointState) &&
        `${getBreakpoints(startState)}` !== `${getBreakpoints(state)}`
      ) {
        onChange(getBreakpoints(state))
      }
    })
  ]
}
