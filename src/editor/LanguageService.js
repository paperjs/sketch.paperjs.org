import ts from 'typescript'
import {
  createVirtualCode,
  createGlobalDeclarations,
  toVirtual,
  toSource,
  scopePath,
  scopeDeclarations,
  globalsPath
} from './paperscript.js'

const scriptPath = '/script.js'
const libPath = '/lib/'
// Comparisons of operands with other values are fine in PaperScript:
// "This comparison appears to be unintentional because the types … have no
// overlap."
const ignoredDiagnostics = new Set([2367])
const operatorName = /^(__\$__|\$__)$/
const operatorCall = /^(__\$__|\$__)\(/

// TypeScript's language service for one PaperScript, which it sees as its
// virtual code, see createVirtualCode(). All offsets that are passed and
// returned are those of the script's own code.
export class LanguageService {
  // The contents and versions of all files, by their paths:
  files = new Map()
  code = ''
  edits = []
  handlerNames = []
  globalNames = []
  paperPath = null

  // @param libs TypeScript's lib files, by their names, e.g. `lib.dom.d.ts`
  constructor(libs) {
    for (const [name, text] of Object.entries(libs)) {
      this.setFile(libPath + name, text)
    }
    this.setFile(scriptPath, '')
    const { files } = this
    this.service = ts.createLanguageService({
      getScriptFileNames: () => (
        [...files.keys()].filter(path => !path.startsWith(libPath))
      ),
      getScriptVersion: path => `${files.get(path)?.version}`,
      getScriptSnapshot: path => (
        files.has(path)
          ? ts.ScriptSnapshot.fromString(files.get(path).text)
          : undefined
      ),
      getCurrentDirectory: () => '/',
      getDefaultLibFileName: () => `${libPath}lib.esnext.d.ts`,
      fileExists: path => files.has(path),
      readFile: path => files.get(path)?.text,
      getCompilationSettings: () => ({
        allowJs: true,
        checkJs: true,
        noEmit: true,
        strict: false,
        target: ts.ScriptTarget.ESNext,
        module: ts.ModuleKind.ESNext,
        moduleResolution: ts.ModuleResolutionKind.Bundler,
        // Scripts are the bodies of functions, so their variables shouldn't
        // collide with globals such as `name` or `top`:
        moduleDetection: ts.ModuleDetectionKind.Force,
        allowImportingTsExtensions: true,
        esModuleInterop: true,
        lib: ['lib.esnext.d.ts', 'lib.dom.d.ts'],
        types: [],
        paths: this.paperPath ? { paper: [this.paperPath] } : {}
      })
    })
  }

  setFile(path, text) {
    const { files } = this
    files.set(path, { text, version: (files.get(path)?.version ?? 0) + 1 })
  }

  // Sets the declarations of Paper.js, as an object with the contents of the
  // files by their paths, and the path of the file that the module `paper`
  // resolves to.
  setDeclarations(declarations, paperPath) {
    for (const [path, text] of Object.entries(declarations)) {
      this.setFile(path, text)
    }
    this.paperPath = paperPath
    this.setFile(scopePath, scopeDeclarations)
    this.setFile(globalsPath, '')
    const globals = createGlobalDeclarations(this.service)
    this.setFile(globalsPath, globals.code)
    this.handlerNames = globals.handlerNames
    this.globalNames = globals.globalNames
    this.setCode(this.code)
  }

  setCode(code) {
    const virtual = createVirtualCode(code, this.handlerNames)
    this.code = code
    this.edits = virtual.edits
    this.setFile(scriptPath, virtual.code)
  }

  // Returns the completions with their ranks, lower ones first: what fits
  // the place that is completed, see getExpected(), then TypeScript's order,
  // in which a script's own names come first and deprecated ones last, with
  // the globals of Paper.js before those of the browser. After `new`, only
  // the classes that fit are returned, if there are any.
  getCompletions(offset) {
    const position = toVirtual(this.edits, offset)
    const completions = this.service.getCompletionsAtPosition(
      scriptPath,
      position,
      {}
    )
    if (completions) {
      const { isMemberCompletion } = completions
      // Hide the operator functions, and the internal members of objects:
      const hidden = isMemberCompletion ? /^_/ : operatorName
      const { names, isNew, isPrimitive } = isMemberCompletion
        ? { names: [] }
        : this.getExpected(position)
      const isLimited = isNew && names.length > 0
      const entries = completions.entries.filter(({ name }) => (
        !hidden.test(name) &&
        (!isLimited || names.includes(name))
      ))
      const sortTexts = [...new Set(entries.map(entry => entry.sortText))]
        .sort()
      const isClass = name => (
        /^[A-Z]/.test(name) && this.globalNames.includes(name)
      )
      return entries.map(({ name, kind, sortText }) => ({
        name,
        // The global classes of Paper.js are declared as constants:
        kind: isClass(name) ? 'class' : kind,
        rank: names.includes(name)
          ? 0
          : (
              1 +
              2 * sortTexts.indexOf(sortText) +
              // Classes can't be the number or string that is expected:
              (
                this.globalNames.includes(name) &&
                !(isPrimitive && isClass(name))
                  ? 0
                  : 1
              )
            )
      }))
    }
  }

  // Returns the names that fit the type expected where a value is typed at
  // the given position, e.g. in `path.fillColor = `: the classes of Paper.js
  // that the type names, and the script's variables and globals of Paper.js
  // with a value of that type. After `new`, as `isNew`, only classes. Also
  // returns whether only numbers, strings or booleans are expected.
  getExpected(position) {
    const program = this.service.getProgram()
    const checker = program.getTypeChecker()
    const file = program.getSourceFile(scriptPath)
    // The value may be missing still, so look for its identifier, which the
    // parser then adds as an empty one, from the end of what is typed:
    const end = file.text.slice(0, position).trimEnd().length
    let identifier = null
    const visit = node => {
      if (node.pos <= end && end <= node.end) {
        if (ts.isIdentifier(node)) {
          identifier = node
        }
        ts.forEachChild(node, visit)
      }
    }
    visit(file)
    const isNew = !!identifier && (
      ts.isNewExpression(identifier.parent) &&
      identifier.parent.expression === identifier
    )
    const expression = isNew ? identifier.parent : identifier
    const parent = expression?.parent
    const type = expression && (
      checker.getContextualType(expression) ||
      // TypeScript has no contextual type for assignments to properties of
      // a script's own variables in JavaScript, so use the property's type:
      ts.isBinaryExpression(parent) &&
      parent.operatorToken.kind === ts.SyntaxKind.EqualsToken &&
      parent.right === expression &&
      checker.getTypeAtLocation(parent.left)
    )
    let names = []
    let isPrimitive = false
    if (type && !(type.flags & (ts.TypeFlags.Any | ts.TypeFlags.Unknown))) {
      const symbols = checker
        .getSymbolsInScope(expression, ts.SymbolFlags.Value)
        .filter(symbol => (
          this.globalNames.includes(symbol.name) ||
          symbol.valueDeclaration?.getSourceFile() === file
        ))
      const getNames = fits => (
        symbols
          .filter(symbol => fits(checker.getTypeOfSymbol(symbol)))
          .map(symbol => symbol.name)
      )
      const getClasses = fits => getNames(type => (
        type.getConstructSignatures().some(signature => (
          fits(signature.getReturnType())
        ))
      ))
      const { Any, Primitive } = ts.TypeFlags
      const types = type.isUnion() ? type.types : [type]
      const fits = other => checker.isTypeAssignableTo(other, type)
      // Where objects are expected, the numbers and strings that are accepted
      // in their place, e.g. as colors, are not suggested:
      const hasObjects = types.some(type => !(type.flags & Primitive))
      isPrimitive = !hasObjects
      const fitsValue = other => (
        !(other.flags & (hasObjects ? Any | Primitive : Any)) &&
        fits(other)
      )
      // Prefer the classes that the type names, e.g. `Point` in `PointLike`,
      // over those that only look like its plain objects, e.g. `Size`:
      const classes = getClasses(type => types.includes(type))
      names = isNew
        ? classes.length > 0 ? classes : getClasses(fits)
        : [...getNames(fitsValue), ...classes]
    }
    return { names, isNew, isPrimitive }
  }

  getCompletionDetails(offset, name) {
    const details = this.service.getCompletionEntryDetails(
      scriptPath,
      toVirtual(this.edits, offset),
      name,
      undefined,
      undefined,
      undefined,
      undefined
    )
    return details && this.describe(details)
  }

  getHover(offset) {
    const info = this.service.getQuickInfoAtPosition(
      scriptPath,
      toVirtual(this.edits, offset)
    )
    return info && { ...this.getRange(info.textSpan), ...this.describe(info) }
  }

  describe({ displayParts, documentation }) {
    const display = getText(displayParts)
    // The global classes of Paper.js are declared as constants and types, so
    // describe the classes they stand for instead:
    const [, name] = display.match(/^(?:type|const) ([A-Z]\w*)\b/) || []
    if (this.globalNames.includes(name)) {
      const program = this.service.getProgram()
      const checker = program.getTypeChecker()
      const symbol = checker
        .getSymbolsInScope(
          program.getSourceFile(scriptPath),
          ts.SymbolFlags.Value
        )
        .find(symbol => symbol.name === name)
      return {
        display: `class ${name}`,
        documentation: getDocumentation(
          checker
            .getTypeOfSymbol(symbol)
            .getSymbol()
            ?.getDocumentationComment(checker)
        )
      }
    } else {
      return { display, documentation: getDocumentation(documentation) }
    }
  }

  // Returns the help for the call at the given offset, or for the property
  // of an object whose value is typed there. With the character that was
  // typed there, a call's help is only returned for the parenthesis and
  // commas of its own argument list, and not for those of an object or array
  // in it.
  getSignatureHelp(offset, typed = null) {
    const { service } = this
    const file = service.getProgram().getSourceFile(scriptPath)
    let position = toVirtual(this.edits, offset)
    const property = this.getPropertyHelp(file, position)
    if (property) {
      return property
    }
    const isCall = typed === null || (
      /[(,]/.test(typed) &&
      ts.isCallOrNewExpression(
        ts.getTokenAtPosition(file, toVirtual(this.edits, offset - 1)).parent
      )
    )
    let help
    let match
    // Inside an operator's call, the help is that of the call around it:
    while (
      isCall &&
      (help = service.getSignatureHelpItems(scriptPath, position, {})) &&
      (match = getText(help.items[0].prefixDisplayParts).match(operatorCall))
    ) {
      position = help.applicableSpan.start - match[0].length
    }
    return help && {
      // All overloads, of which TypeScript selects the one that the
      // arguments match so far:
      signatures: help.items.map(item => ({
        prefix: getText(item.prefixDisplayParts),
        parameters: item.parameters.map(({ displayParts, documentation }) => ({
          display: getText(displayParts),
          documentation: getDocumentation(documentation)
        })),
        separator: getText(item.separatorDisplayParts),
        suffix: getText(item.suffixDisplayParts)
      })),
      selected: getSelectedSignature(help),
      active: help.argumentIndex
    }
  }

  // Returns the expected type of the property whose value is typed at the
  // given position, in the form of a signature, if the object that it
  // belongs to has a known type, e.g. `radius: number` in the object that is
  // passed to `Path.circle()`.
  getPropertyHelp(file, position) {
    const checker = this.service.getProgram().getTypeChecker()
    // Find the property from the last token, but not past a call inside its
    // value, which has its own help:
    // Whether the position is in the node's argument list, which may not be
    // closed yet:
    const isCall = node => (
      ts.isCallOrNewExpression(node) &&
      node.arguments?.pos <= position && (
        position < node.end ||
        file.text[node.end - 1] !== ')'
      )
    )
    let node = ts.findPrecedingToken(position, file)
    while (node && !ts.isPropertyAssignment(node) && !isCall(node)) {
      node = node.parent
    }
    const isValue = (
      !!node &&
      ts.isPropertyAssignment(node) &&
      position >= node.initializer.pos
    )
    const type = isValue && checker.getContextualType(node.initializer)
    const getComment = symbol => (
      getDocumentation(symbol?.getDocumentationComment(checker))
    )
    return type
      ? {
          signatures: [{
            prefix: `${node.name.getText()}: `,
            parameters: [{
              display: checker.typeToString(type),
              documentation: [
                getComment(checker.getSymbolAtLocation(node.name)),
                // Explain named types, e.g. `ColorLike`, by what they accept:
                type.aliasSymbol && `\`${type.aliasSymbol.name} = ${
                  checker.typeToString(
                    type,
                    undefined,
                    ts.TypeFormatFlags.InTypeAlias |
                    ts.TypeFormatFlags.NoTruncation
                  )
                }\``,
                getComment(type.aliasSymbol)
              ].filter(Boolean).join('\n\n')
            }],
            separator: '',
            suffix: ''
          }],
          selected: 0,
          active: 0
        }
      : undefined
  }

  // Syntax errors are errors, the findings of the type check only warnings.
  // These need declarations to check against, and code that parses, as the
  // types of code that is being typed mostly don't match yet.
  getDiagnostics() {
    const { service } = this
    const getDiagnostics = (diagnostics, severity) => (
      diagnostics
        .filter(({ code }) => !ignoredDiagnostics.has(code))
        .map(diagnostic => [diagnostic, this.getRange(diagnostic)])
        // Diagnostics about generated code alone are not the script's:
        .filter(([{ length }, { from, to }]) => to > from || length === 0)
        .map(([{ messageText }, range]) => ({
          ...range,
          severity,
          message: ts.flattenDiagnosticMessageText(messageText, '\n')
        }))
    )
    const errors = getDiagnostics(
      service.getSyntacticDiagnostics(scriptPath),
      'error'
    )
    return errors.length > 0 || !this.paperPath
      ? errors
      : getDiagnostics(service.getSemanticDiagnostics(scriptPath), 'warning')
  }

  getRange({ start, length }) {
    const { edits } = this
    const from = toSource(edits, start)
    return { from, to: Math.max(from, toSource(edits, start + length, true)) }
  }
}

// Returns the index of the overload to show as selected: the one TypeScript
// resolves the call to, if it takes the arguments typed so far. In unfinished
// calls it selects the first one, in which case we take the first overload
// that these arguments are enough for, e.g. `Color(gray)` for `new Color(1`.
function getSelectedSignature({ items, selectedItemIndex, argumentCount }) {
  const takesArguments = ({ parameters, isVariadic }) => (
    (argumentCount <= parameters.length || isVariadic) &&
    parameters.filter(({ isOptional }) => !isOptional).length <= argumentCount
  )
  const index = argumentCount > 0 && !takesArguments(items[selectedItemIndex])
    ? items.findIndex(takesArguments)
    : -1
  return index >= 0 ? index : selectedItemIndex
}

function getText(parts) {
  return parts?.map(({ text }) => text).join('') || ''
}

// Returns the documentation as plain text, with its links as their names,
// without Markdown's emphasis, and its paragraphs unwrapped.
function getDocumentation(parts) {
  return getText(parts)
    .replace(/\{@link\s+#?([^}\s]+)[^}]*\}/g, '$1')
    .replace(/\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/\*\*(.+?)\*\*/g, '$1')
    .replace(/([^\n])\n(?!\n)/g, '$1 ')
}
