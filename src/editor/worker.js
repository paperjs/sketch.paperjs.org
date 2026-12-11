import ts from 'typescript'
import { LanguageService } from './LanguageService.js'

// TypeScript's lib files for scripts that run in pages, by their names:
const libs = Object.fromEntries(
  Object.entries(
    import.meta.glob(
      [
        '/node_modules/typescript/lib/lib.*.d.ts',
        '!**/lib.webworker.*',
        '!**/lib.scripthost.*'
      ],
      { query: '?raw', import: 'default', eager: true }
    )
  ).map(([path, text]) => [path.split('/').at(-1), text])
)

const service = new LanguageService(libs)

const methods = {
  // Loads the declarations of Paper.js from the url of their entry, along
  // with all the files that it refers to.
  async setDeclarations(url) {
    const declarations = {}
    const getPath = url => `/declarations${new URL(url).pathname}`

    const load = async url => {
      const path = getPath(url)
      if (!(path in declarations)) {
        declarations[path] = ''
        // Go on without the files that fail to load, also if offline:
        const response = await fetch(url).catch(() => null)
        if (response?.ok) {
          const text = declarations[path] = await response.text()
          const { importedFiles, referencedFiles } = ts.preProcessFile(text)
          await Promise.all(
            [...importedFiles, ...referencedFiles]
              .filter(({ fileName }) => /^\.\.?\//.test(fileName))
              .map(({ fileName }) => load(
                // Declarations import each other as `.ts`, `.js` or without
                // an extension:
                new URL(
                  fileName.replace(/(\.d)?(\.[jt]s)?$/, '.d.ts'),
                  url
                ).href
              ))
          )
        }
      }
    }

    await load(url)
    // Without the entry, there is nothing that `paper` could resolve to:
    const path = getPath(url)
    service.setDeclarations(declarations, declarations[path] ? path : null)
  }
}

self.onmessage = async ({ data: { id, method, args } }) => {
  try {
    const result = await (methods[method] || service[method]).apply(
      service,
      args
    )
    self.postMessage({ id, result })
  } catch (error) {
    self.postMessage({ id, error: error.message })
  }
}
