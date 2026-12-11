const { $ } = window

const hitTolerance = 4

// Creates the tools that Sketch adds to those of the script: one to inspect
// items and segments, and one to zoom and move the view.
export function createTools(scope, info) {
  const { Tool, Segment } = window.paper
  let selection = null

  const deselect = () => {
    if (selection) {
      // The selection can be an Item or a Segment
      const item = selection.path || selection
      item.bounds.selected = false
      item.selected = false
      selection.selected = false
      selection = null
    }
  }

  new Tool({
    buttonClass: 'icon-arrow-black'
  }).on({
    mousedown(event) {
      deselect()
      const result = scope.project.hitTest(event.point, {
        tolerance: hitTolerance,
        fill: true,
        stroke: true,
        segments: true
      })
      selection = result?.item
      if (selection) {
        const isSegment = result.type === 'segment'
        selection.bounds.selected = !isSegment
        if (isSegment) {
          selection = result.segment
        }
        selection.selected = true
      }
      info.toggleClass('hidden', !selection)
      info.html(
        selection instanceof Segment
          ? [
              'Segment',
              `point: ${selection.point}`,
              ...['handleIn', 'handleOut']
                .filter(name => !selection[name].isZero())
                .map(name => `${name}: ${selection[name]}`)
            ].join('<br>')
          : selection
            ? [
                selection.constructor.name,
                `position: ${selection.position}`,
                `bounds: ${selection.bounds}`
              ].join('<br>')
            : ''
      )
    },

    deactivate() {
      deselect()
      info.addClass('hidden')
      info.html('')
    }
  })

  const body = $('body')
  let lastPoint

  new Tool({
    buttonClass: 'icon-zoom'
  }).on({
    mousedown(event) {
      const { view } = scope
      if (event.modifiers.space) {
        lastPoint = view.projectToView(event.point)
      } else {
        const factor = 1.25
        view.zoom *= event.modifiers.alt ? 1 / factor : factor
        view.center = event.point
      }
    },

    keydown(event) {
      if (event.key === 'alt') {
        body.addClass('zoom-out')
      } else if (event.key === 'space') {
        body.addClass('zoom-move')
      }
    },

    keyup(event) {
      if (event.key === 'alt') {
        body.removeClass('zoom-out')
      } else if (event.key === 'space') {
        body.removeClass('zoom-move')
      }
    },

    mousedrag(event) {
      if (event.modifiers.space) {
        body.addClass('zoom-grab')
        // In order to have coordinate changes not mess up the dragging, we
        // need to convert coordinates to view space, and then back to project
        // space after the view space has changed.
        const { view } = scope
        const point = view.projectToView(event.point)
        const last = view.viewToProject(lastPoint)
        view.scrollBy(last.subtract(event.point))
        lastPoint = point
      }
    },

    mouseup() {
      body.removeClass('zoom-grab')
    },

    activate() {
      body.addClass('zoom')
    },

    deactivate() {
      body.removeClass('zoom')
    }
  })
}

// Creates the buttons for all tools of the scope in the given container, and
// activates the tool that was active before, or else the first one.
export function createToolButtons(scope, container) {
  const { tools } = scope
  let activeClass = ($('.tool.active', container).attr('class') || '')
    .replace(/\b(button|tool|active)\b/g, '')
    .trim()
  // Activate first tool by default, so it gets highlighted too
  let activeTool = tools[0]
  $('.tool', container).remove()
  for (const tool of [...tools].reverse()) {
    const buttonClass = tool.buttonClass || 'icon-pencil'
    const button = $(`<a class="button tool">${tool.buttonTitle || ''}</a>`)
      .prependTo(container)
      .addClass(buttonClass)
      .click(() => tool.activate())
      .mousedown(() => false)
    tool.on({
      activate() {
        button.addClass('active')
      },

      deactivate() {
        button.removeClass('active')
      }
    })
    if (activeClass && buttonClass === activeClass) {
      activeTool = tool
      activeClass = null
    }
  }
  activeTool?.activate()
}
