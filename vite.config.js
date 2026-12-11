import { resolve } from 'node:path'
import { defineConfig } from 'vite'
import { viteStaticCopy } from 'vite-plugin-static-copy'

export default defineConfig(({ command }) => ({
  base: './',
  define: {
    // The local checkout of Paper.js next to this one, offered as the version
    // 'local' by the dev server:
    __LOCAL_PAPER__: JSON.stringify(
      command === 'serve' ? `/@fs${resolve('../paper.js')}` : null
    )
  },
  server: {
    fs: { allow: ['..'] }
  },
  worker: {
    format: 'es'
  },
  plugins: [
    // The scripts that define globals are loaded as they are, see index.html:
    viteStaticCopy({
      targets: [
        'acorn/dist/acorn.js',
        'jquery/dist/jquery.min.js',
        'palette.js/palette.js'
      ].map(path => ({
        src: `node_modules/${path}`,
        dest: 'lib',
        rename: { stripBase: true }
      }))
    })
  ]
}))
