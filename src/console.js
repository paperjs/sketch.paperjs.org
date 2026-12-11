const realConsole = window.console

// Creates a console that logs to the given element and to the real console.
export function createConsole(container) {
  const isPlainObject = object => {
    const proto = Object.getPrototypeOf(object)
    return proto === Object.prototype || proto === null
  }

  // Use our own toString function that's smart about how to log things:
  const toString = (object, indent, asValue) => {
    const type = typeof object
    if (object == null) {
      return type === 'object' ? 'null' : 'undefined'
    } else if (type === 'string') {
      return asValue ? `'${object.replace(/'/g, "\\'")}'` : object
    } else if (type === 'object') {
      // If the object provides it's own toString, use it, except for objects
      // and arrays, since we override those.
      if (
        object.toString !== Object.prototype.toString &&
        object.toString !== Array.prototype.toString
      ) {
        return object.toString()
      } else if (isPlainObject(object)) {
        if (indent != null) {
          indent += '  '
        }
        return (
          (indent ? '{\n' : '{') +
          Object.keys(object)
            .map(key => `${indent}${key}: ${toString(object[key], indent, true)}`)
            .join(indent != null ? ',\n' : ', ') +
          (indent ? `\n${indent.substring(0, indent.length - 2)}}` : ' }')
        )
      } else if (typeof object.length === 'number') {
        return `[ ${
          Array.from(object, value => toString(value, indent, true)).join(', ')
        } ]`
      }
    }
    return object.toString()
  }

  const print = (action, args) => {
    // Log to the real console as well.
    realConsole[action]?.(...args)
    const line = document.createElement('div')
    line.className = `line ${action}`
    line.textContent = args.map(arg => toString(arg, '')).join(' ')
    container.append(line)
    container.scrollTop = container.scrollHeight
  }

  // Measure times ourselves, to show them like the real console does:
  const timers = {}

  const printTime = (label = 'default', data, end) => {
    const start = timers[label]
    if (start != null) {
      print('log', [
        `${label}: ${(performance.now() - start).toFixed(3)} ms`,
        ...data
      ])
      if (end) {
        delete timers[label]
      }
    } else {
      print('warn', [`Timer '${label}' does not exist`])
    }
  }

  const console = {
    log(...args) {
      print('log', args)
    },

    error(...args) {
      print('error', args)
    },

    warn(...args) {
      print('warn', args)
    },

    time(label = 'default') {
      timers[label] = performance.now()
    },

    timeLog(label, ...data) {
      printTime(label, data)
    },

    timeEnd(label) {
      printTime(label, [], true)
    },

    clear() {
      container.replaceChildren()
    }
  }
  // Inherit the methods that we don't show, such as info(), from the real
  // console:
  return Object.setPrototypeOf(console, realConsole)
}
