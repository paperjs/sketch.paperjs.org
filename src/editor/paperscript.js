import ts from 'typescript'

const { SyntaxKind } = ts

// The operators that PaperScript overloads, see PaperScript.compile(). The
// comparisons `==` and `!=` stay as they are: their result is a boolean either
// way, and TypeScript keeps narrowing types through them.
const binaryOperators = new Set(['+', '-', '*', '/', '%'])
const unaryOperators = new Set([SyntaxKind.PlusToken, SyntaxKind.MinusToken])

// The declarations of the functions that operators are rewritten to. Operands
// keep their type, numbers and strings behave as in JavaScript, and anything
// else results in `any` instead of an error:
const operatorDeclarations = `
  type Handler<T, E> = Function extends T ? (event: E) => void : T
  type Arithmetic = '+' | '-' | '*' | '/' | '%'
  function __$__<T extends Operand>(left: T, operator: Arithmetic, right: unknown): T
  function __$__(left: number, operator: Arithmetic, right: number): number
  function __$__(left: string, operator: '+', right: unknown): string
  function __$__(left: number, operator: '+', right: string): string
  function __$__(left: any, operator: Arithmetic, right: any): any
  function $__<T extends Operand>(operator: '+' | '-', value: T): T
  function $__(operator: '+' | '-', value: unknown): number`

// The files that the language service needs to hold for PaperScript: the
// scope's types, and the globals from createGlobalDeclarations().
export const scopePath = '/paperscript/scope.d.ts'
export const globalsPath = '/paperscript/globals.d.ts'

// The events of handlers that declarations before 1.0 only type as `Function`,
// for Handler below. The handlers of tools receive a KeyEvent or a ToolEvent:
const handlerEvents = {
  onFrame: '{ count: number, time: number, delta: number }',
  onResize: "{ size: Instance<Scope['Size']>, delta: Instance<Scope['Size']> }",
  onActivate: 'never',
  onDeactivate: 'never',
  onEditOptions: 'never'
}

// The types that the globals are declared with, from whatever `paper` resolves
// to. Without declarations, they are all `any`:
export const scopeDeclarations = `
import scope from 'paper'
export type Scope = typeof scope
export type Instance<T> = T extends { prototype: infer P } ? P : never
export type View = NonNullable<Scope['view']>
export type Tool = Instance<Scope['Tool']>
export type Operand = Instance<Scope['Point'] | Scope['Size'] | Scope['Color']>
`

// Returns the code as the language service sees it, with operators rewritten
// to calls of typed functions and global handler functions assigned to their
// declared variables, along with the edits that lead to it, see toVirtual().
// The code is parsed with TypeScript's parser, which copes with code that is
// being typed.
export function createVirtualCode(code, handlerNames = []) {
  const file = ts.createSourceFile(
    'script.js',
    code,
    ts.ScriptTarget.Latest,
    false,
    ts.ScriptKind.JS
  )
  const edits = []

  const insert = (offset, text, isClosing = false) => {
    edits.push({ start: offset, end: offset, text, isClosing })
  }

  const replace = (node, text) => {
    edits.push({ start: node.getStart(file), end: node.end, text })
  }

  const visit = node => {
    if (ts.isBinaryExpression(node)) {
      const { left, operatorToken, right } = node
      const operator = operatorToken.getText(file)
      if (binaryOperators.has(operator) && !isLiteral(left)) {
        // a + b -> __$__(a, "+", b)
        insert(left.getStart(file), '__$__(')
        replace(operatorToken, `, "${operator}",`)
        insert(right.end, ')', true)
      } else if (
        operator.length === 2 &&
        operator[1] === '=' &&
        binaryOperators.has(operator[0])
      ) {
        // a += b -> a = __$__(a, "+", b)
        replace(
          operatorToken,
          `= __$__(${left.getText(file)}, "${operator[0]}",`
        )
        insert(right.end, ')', true)
      }
    } else if (
      ts.isPrefixUnaryExpression(node) &&
      unaryOperators.has(node.operator) &&
      !isLiteral(node.operand)
    ) {
      // -a -> $__("-", a)
      const start = node.getStart(file)
      edits.push({ start, end: start + 1, text: `$__("${code[start]}", ` })
      insert(node.operand.end, ')', true)
    }
    ts.forEachChild(node, visit)
  }

  for (const statement of file.statements) {
    if (
      ts.isFunctionDeclaration(statement) &&
      handlerNames.includes(statement.name?.text)
    ) {
      // function onFrame(event) {} -> onFrame = function onFrame(event) {};
      // so that the function receives the type of the handler:
      insert(statement.getStart(file), `${statement.name.text} = `)
      insert(statement.end, ';', true)
    }
    visit(statement)
  }
  // Insertions come before replacements that start at the same offset, e.g.
  // in `-a + b`:
  edits.sort((a, b) => a.start - b.start || a.end - b.end)
  let virtual = ''
  let offset = 0
  for (const { start, end, text } of edits) {
    virtual += code.slice(offset, start) + text
    offset = end
  }
  return { code: virtual + code.slice(offset), edits }
}

// Converts an offset in the code to the one in its virtual code. An offset
// at an insertion lies after what opens there and before what closes there,
// so that it stays inside the expression it belongs to.
export function toVirtual(edits, offset) {
  let delta = 0
  for (const { start, end, text, isClosing } of edits) {
    if (end > offset || end === offset && isClosing) {
      if (start < offset && end > offset) {
        // Inside a replaced operator:
        return start + delta
      }
      break
    }
    delta += text.length - (end - start)
  }
  return offset + delta
}

// Converts an offset in the virtual code back to the one in the code. Offsets
// inside generated text map to the start of what it replaces, or to its end
// for the end of a range.
export function toSource(edits, offset, isEnd = false) {
  let delta = 0
  for (const { start, end, text } of edits) {
    const virtualStart = start + delta
    if (offset <= virtualStart) {
      break
    }
    if (offset < virtualStart + text.length) {
      return isEnd ? end : start
    }
    delta += text.length - (end - start)
  }
  return offset - delta
}

// Returns the declarations of PaperScript's globals, as PaperScript.execute()
// exposes them: the members of the scope that don't shadow existing globals,
// the handlers of the view and the tool, and the operator functions. The
// service needs to hold `scopeDeclarations` at `scopePath`.
export function createGlobalDeclarations(service) {
  const program = service.getProgram()
  const checker = program.getTypeChecker()
  const file = program.getSourceFile(scopePath)
  const exports = checker.getExportsOfModule(checker.getSymbolAtLocation(file))

  const getMembers = name => checker.getPropertiesOfType(
    checker.getDeclaredTypeOfSymbol(
      exports.find(symbol => symbol.name === name)
    )
  )

  const getHandlers = (name, pattern) => (
    getMembers(name)
      .map(symbol => symbol.name)
      .filter(name => pattern.test(name))
  )

  // Methods of the scope are not exposed, but its classes are:
  const isMethod = symbol => {
    const type = checker.getTypeOfSymbol(symbol)
    return (
      type.getCallSignatures().length > 0 &&
      type.getConstructSignatures().length === 0
    )
  }

  // Look the globals up from a lib file, which has no names of its own:
  const lib = program
    .getSourceFiles()
    .find(file => program.isSourceFileDefaultLibrary(file))
  const getGlobals = flags => new Set(
    checker.getSymbolsInScope(lib, flags).map(symbol => symbol.name)
  )

  const values = getGlobals(ts.SymbolFlags.Value)
  const types = getGlobals(ts.SymbolFlags.Type)
  const handlers = {
    View: getHandlers('View', /^on(Frame|Resize)$/),
    Tool: getHandlers('Tool', /^on[A-Z]/)
  }
  // The members to declare: those that don't shadow existing globals, such as
  // the native Event and MouseEvent:
  const names = getMembers('Scope')
    .filter(symbol => /^[^_#]/.test(symbol.name) && !isMethod(symbol))
    .map(symbol => symbol.name)
    .filter(name => !values.has(name))
  const lines = [
    "import type { Scope, Instance, View, Tool, Operand } from './scope'",
    'declare global {'
  ]
  if (!names.includes('paper') && !values.has('paper')) {
    lines.push('  const paper: Scope')
  }
  for (const name of names) {
    lines.push(`  const ${name}: Scope['${name}']`)
    // Classes are also types, e.g. for JSDoc comments:
    if (/^[A-Z]/.test(name) && !types.has(name)) {
      lines.push(`  type ${name} = Instance<Scope['${name}']>`)
    }
  }
  for (const [type, names] of Object.entries(handlers)) {
    for (const name of names) {
      lines.push(`  var ${name}: Handler<${type}['${name}'], ${
        name in handlerEvents
          ? handlerEvents[name]
          : `Instance<Scope['${/Key/.test(name) ? 'KeyEvent' : 'ToolEvent'}']>`
      }>`)
    }
  }
  lines.push(operatorDeclarations, '}')
  return {
    code: lines.join('\n'),
    handlerNames: Object.values(handlers).flat(),
    globalNames: names
  }
}

// PaperScript leaves operations on literals alone, e.g. `2 * a`:
function isLiteral(node) {
  return (
    ts.isLiteralExpression(node) ||
    node.kind === SyntaxKind.TrueKeyword ||
    node.kind === SyntaxKind.FalseKeyword ||
    node.kind === SyntaxKind.NullKeyword
  )
}
