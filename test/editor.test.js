import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { createVirtualCode, toVirtual, toSource } from '../src/editor/paperscript.js'
import { LanguageService } from '../src/editor/LanguageService.js'

const libDirectory = new URL('../node_modules/typescript/lib/', import.meta.url)
const libs = Object.fromEntries(
  readdirSync(libDirectory)
    .filter(name => /^lib\..*\.d\.ts$/.test(name))
    .map(name => [name, readFileSync(new URL(name, libDirectory), 'utf8')])
)

// A small stand-in for the declarations of Paper.js:
const paper = `
export class Point {
  constructor(x: number, y: number)
  x: number
  y: number
  _internal: number
  add(point: Point): Point
  add(number: number): Point
  getDistance(point: Point): number
}
/** A point, or a size to take it from. */
export type PointLike = Point | { width: number, height: number }
export class Size {
  width: number
  height: number
}
export class Color {
  set(red: number, green: number): Color
  set(color: Color): Color
}
export class View {
  center: Point
  origin: PointLike
  frame: { origin: PointLike }
  size: Size
  onFrame: ((event: { count: number, delta: number }) => void) | null
  onResize: ((event: { size: Size }) => void) | null
}
export class Tool {
  onMouseDown: ((event: { point: Point }) => void) | null
}
export class PaperScope {
  Point: typeof Point
  Size: typeof Size
  Color: typeof Color
  Tool: typeof Tool
  view: View
  _hidden: number
}
declare const paper: PaperScope
export default paper
`

function createService() {
  const service = new LanguageService(libs)
  service.setDeclarations({ '/paper/index.d.ts': paper }, '/paper/index.d.ts')
  return service
}

// Returns the names that complete at the `|` in the code.
function complete(service, code) {
  const offset = code.indexOf('|')
  service.setCode(code.replace('|', ''))
  return service.getCompletions(offset)?.map(({ name }) => name) ?? []
}

test('rewrites operators to calls', () => {
  const rewrite = code => createVirtualCode(code).code
  assert.equal(rewrite('a + b'), '__$__(a , "+", b)')
  assert.equal(rewrite('a + b * 2'), '__$__(a , "+", __$__(b , "*", 2))')
  assert.equal(rewrite('-a / 2'), '__$__($__("-", a) , "/", 2)')
  assert.equal(rewrite('a += b'), 'a = __$__(a, "+", b)')
  assert.equal(rewrite('2 * a'), '2 * a')
  assert.equal(rewrite('a == b'), 'a == b')
})

test('assigns handler functions to their variables', () => {
  assert.equal(
    createVirtualCode('function onFrame(event) {}', ['onFrame']).code,
    'onFrame = function onFrame(event) {};'
  )
})

test('maps offsets both ways', () => {
  const code = 'var c = (a + b * 2).x'
  const { code: virtual, edits } = createVirtualCode(code)
  for (const name of ['a', 'b', '2', 'x']) {
    const offset = code.indexOf(name)
    // The start and the end of each name stay at the name:
    for (const at of [offset, offset + 1]) {
      const mapped = toVirtual(edits, at)
      assert.equal(virtual.slice(mapped - (at - offset), mapped - (at - offset) + 1), name)
      assert.equal(toSource(edits, mapped), at)
    }
  }
  // Generated text maps to what it replaces:
  const comma = virtual.indexOf(', "+"') + 2
  assert.equal(toSource(edits, comma), code.indexOf('+'))
  assert.equal(toSource(edits, comma, true), code.indexOf('+') + 1)
})

test('completes after operator expressions', () => {
  const service = createService()
  const point = ['add', 'getDistance', 'x', 'y']
  const prefix = 'var a = new Point(1, 2), b = new Point(3, 4);\n'
  assert.deepEqual(complete(service, `${prefix}(a + b * 2).|`), point)
  assert.deepEqual(complete(service, `${prefix}(-a / 2 + view.center).|`), point)
  assert.deepEqual(complete(service, `${prefix}a += b\na.|`), point)
  assert.deepEqual(complete(service, 'var s = view.size * 0.5\ns.|'), ['height', 'width'])
  assert.ok(complete(service, 'var n = view.center.x * 2 + 1\nn.|').includes('toFixed'))
  assert.ok(complete(service, "var s = 'a' + view.center\ns.|").includes('charAt'))
})

test('completes globals and handler events', () => {
  const service = createService()
  const globals = complete(service, '|')
  for (const name of ['paper', 'view', 'Point', 'Tool', 'onFrame', 'onMouseDown', 'document']) {
    assert.ok(globals.includes(name), name)
  }
  for (const name of ['__$__', '$__', '_hidden']) {
    assert.ok(!globals.includes(name), name)
  }
  assert.deepEqual(complete(service, 'function onFrame(event) { event.| }'), ['count', 'delta'])
  assert.deepEqual(complete(service, 'function onMouseDown(event) { event.point.| }'), ['add', 'getDistance', 'x', 'y'])
})

test('reports diagnostics at the positions of the code', () => {
  const service = createService()
  const code = 'var a = new Point(1, 2)\nvar b = (a + 1).z\nvar name = a == 1'
  service.setCode(code)
  const diagnostics = service.getDiagnostics()
  assert.deepEqual(
    diagnostics.map(({ from, to, severity }) => [code.slice(from, to), severity]),
    [['z', 'warning']]
  )
})

test('returns hover and signature help through operators', () => {
  const service = createService()
  const code = 'var a = new Point(1, 2)\nvar b = a + a\na.getDistance(a + b)'
  service.setCode(code)
  const hover = service.getHover(code.indexOf('b ='))
  assert.equal(code.slice(hover.from, hover.to), 'b')
  assert.equal(hover.display, 'var b: Point')
  const help = service.getSignatureHelp(code.length - 1)
  const [signature] = help.signatures
  assert.equal(signature.prefix, 'getDistance(')
  assert.deepEqual(
    signature.parameters.map(({ display }) => display),
    ['point: Point']
  )
  assert.equal(help.active, 0)
})

test('lists all overloads in the signature help', () => {
  const service = createService()
  const code = 'var a = new Point(1, 2)\na.add(1)'
  service.setCode(code)
  const help = service.getSignatureHelp(code.length - 1)
  assert.deepEqual(
    help.signatures.map(({ parameters }) => (
      parameters.map(({ display }) => display)
    )),
    [['point: Point'], ['number: number']]
  )
  assert.equal(help.selected, 1)
})

test('completes new expressions with the classes that fit', () => {
  const service = createService()
  const complete = code => {
    const offset = code.indexOf('|')
    service.setCode(code.replace('|', ''))
    return service.getCompletions(offset).map(({ name }) => name)
  }
  assert.deepEqual(complete('view.center = new |'), ['Point'])
  assert.deepEqual(complete('view.size = new S|'), ['Size'])
  // Size only looks like one of the plain objects that are accepted here:
  assert.deepEqual(complete('view.origin = new |'), ['Point'])
  // Without an expected type, and outside of new expressions, all globals
  // are offered:
  assert.ok(complete('var a = new |').includes('Array'))
  assert.ok(complete('view.center = |').includes('Array'))
})

test('ranks what fits the expected type first', () => {
  const service = createService()
  const getFitting = code => {
    const offset = code.indexOf('|')
    service.setCode(code.replace('|', ''))
    return service
      .getCompletions(offset)
      .filter(({ rank }) => rank === 0)
      .map(({ name }) => name)
      .sort()
  }
  const code = 'var a = new Point(1, 2)\nvar b = 1\n'
  assert.deepEqual(getFitting(`${code}view.center = |`), ['Point', 'a'])
  assert.deepEqual(getFitting(`${code}view.center = P|`), ['Point', 'a'])
  assert.deepEqual(getFitting(`${code}a.x = |`), ['b'])
  assert.deepEqual(getFitting(`${code}var c = |`), [])
  assert.deepEqual(getFitting(`${code}view.|`), [])
})

test('selects the overload that takes the arguments typed so far', () => {
  const service = createService()
  const select = code => {
    service.setCode(code)
    return service.getSignatureHelp(code.length).selected
  }
  assert.equal(select('new Color().set('), 0)
  assert.equal(select('new Color().set(view'), 1)
  assert.equal(select('new Color().set(1, '), 0)
})

test('opens the signature help for the commas of a call only', () => {
  const service = createService()
  const getHelp = code => {
    service.setCode(code)
    return service.getSignatureHelp(code.length, code.at(-1))
  }
  assert.ok(getHelp('var a = new Point(1 + 2,'))
  assert.ok(getHelp('var a = new Point('))
  assert.equal(getHelp('var a = new Point(1'), undefined)
  assert.equal(getHelp('var a = new Point({ x: 1,'), undefined)
  assert.equal(getHelp('var a = new Point([1,'), undefined)
})

test('describes the property whose value is typed', () => {
  const service = createService()
  const getHelp = code => {
    service.setCode(code)
    const help = service.getSignatureHelp(code.length, code.at(-1))
    return help?.signatures.map(({ prefix, parameters }) => (
      prefix + parameters.map(({ display }) => display).join(', ')
    ))
  }
  assert.deepEqual(getHelp('view.center = { x:'), ['x: number'])
  assert.deepEqual(getHelp('view.center = { x: 1'), ['x: number'])
  // Named types are explained by what they accept:
  service.setCode('view.frame = { origin:')
  assert.equal(
    service.getSignatureHelp(22, ':').signatures[0].parameters[0].documentation,
    '`PointLike = Point | { width: number; height: number; }`\n\n' +
    'A point, or a size to take it from.'
  )
  assert.deepEqual(getHelp('view.center = { x: new Point'), ['x: number'])
  assert.deepEqual(getHelp('view.center = { x: Math.abs(1)'), ['x: number'])
  // Calls inside the value have their own help:
  assert.deepEqual(
    getHelp('view.center = { x: Math.abs(1,'),
    ['abs(x: number']
  )
  assert.deepEqual(
    getHelp('view.center = { x: view.center.getDistance('),
    ['getDistance(point: Point']
  )
  // Objects of unknown type have none:
  assert.equal(getHelp('var a = { x:'), undefined)
  assert.equal(getHelp('var a = view ? 1 :'), undefined)
})

test('ranks the globals of Paper.js before those of the browser', () => {
  const service = createService()
  service.setCode('var a = 1\n')
  const ranks = Object.fromEntries(
    service.getCompletions(10).map(({ name, rank }) => [name, rank])
  )
  assert.ok(ranks.a < ranks.view)
  assert.ok(ranks.view < ranks.Array)
  assert.ok(ranks.Point < ranks.AbortController)
})

test('ranks classes after values where a number is expected', () => {
  const service = createService()
  const code = 'var a = new Point(1, 2)\na.x = '
  service.setCode(code)
  const ranks = Object.fromEntries(
    service.getCompletions(code.length).map(({ name, rank }) => [name, rank])
  )
  assert.ok(ranks.view < ranks.Point)
  assert.equal(ranks.Point, ranks.Array)
})

test('describes global classes by their class', () => {
  const service = createService()
  const code = 'var a = new Point(1, 2)'
  service.setCode(code)
  assert.equal(service.getHover(code.indexOf('Point')).display, 'class Point')
  assert.equal(
    service.getCompletionDetails(code.indexOf('Point'), 'Point').display,
    'class Point'
  )
})

test('leaves out type warnings while the code does not parse', () => {
  const service = createService()
  service.setCode('view.foo = 1\nvar a = (')
  assert.deepEqual(
    service.getDiagnostics().map(({ severity }) => severity),
    ['error']
  )
})
