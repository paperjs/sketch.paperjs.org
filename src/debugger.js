// The statements that breakpoints can be placed in front of:
const statementTypes = new Set([
  'ForStatement',
  'VariableDeclaration',
  'ExpressionStatement',
  'ReturnStatement'
])

// Returns the code with `debugger` statements at the first statements on the
// lines with breakpoints.
//
// @param breakpoints the indices of the lines with breakpoints
// @param parse PaperScript.parse() of the version of Paper.js in use
export function insertBreakpoints(code, breakpoints, parse) {
  // Clone since it'll be modified:
  breakpoints = [...breakpoints]
  const insertions = []

  const getOffset = offset => {
    for (const [start, length] of insertions) {
      if (start >= offset) {
        break
      }
      offset += length
    }
    return offset
  }

  const getCode = ({ range }) => (
    code.substring(getOffset(range[0]), getOffset(range[1]))
  )

  const replaceCode = (node, string) => {
    const start = getOffset(node.range[0])
    const end = getOffset(node.range[1])
    const index = insertions.findLastIndex(insertion => start > insertion[0])
    insertions.splice(index + 1, 0, [start, string.length - end + start])
    code = code.substring(0, start) + string + code.substring(end)
  }

  // Recursively walks the AST and replaces the code of certain nodes
  const walkAST = (node, parent) => {
    if (node) {
      // The easiest way to walk through the whole AST is to simply loop over
      // each property of the node and filter out fields we don't need to
      // consider...
      for (const [key, value] of Object.entries(node)) {
        if (key !== 'range' && key !== 'loc') {
          if (Array.isArray(value)) {
            for (const child of value) {
              walkAST(child, node)
            }
          } else if (value && typeof value === 'object') {
            // Any object, as Acorn.js gives its nodes its own prototypes.
            walkAST(value, node)
          }
        }
      }
      // See if a breakpoint is to be placed in the range of this node, and
      // if the node type supports it.
      const { type, loc } = node
      if (
        breakpoints.length > 0 &&
        loc &&
        statementTypes.has(type) &&
        // Filter out variable definitions inside ForStatement.
        parent.type !== 'ForStatement'
      ) {
        const start = loc.start.line - 1
        const end = loc.end.line - 1
        const index = breakpoints.findIndex(line => line >= start && line <= end)
        if (index !== -1) {
          replaceCode(node, `debugger; ${getCode(node)}`)
          breakpoints.splice(index, 1)
        }
      }
    }
  }

  walkAST(parse(code, {
    ranges: true,
    locations: true,
    sourceType: 'module'
  }))

  if (breakpoints.length > 0) {
    const lines = code.split(/\r\n|\n|\r/mg)
    for (const line of breakpoints) {
      if (line in lines && !/\bdebugger;/.test(lines[line])) {
        lines[line] = `debugger; ${lines[line]}`
      }
    }
    code = lines.join('\n')
  }
  return code
}
