const WEST = 72
const EAST = 136
const SOUTH = 17
const NORTH = 54
const LON_SCALE = 0.82

function dotColor(weight) {
  const blend = (low, high) => Math.round(low + (high - low) * weight)
  return `rgb(${blend(74, 240)},${blend(157, 216)},${blend(147, 126)})`
}

export function createMap(canvas, onSelect) {
  const context = canvas.getContext('2d')
  let outlines = []
  let points = []
  let visible = []
  let zoom = 1
  let offset = [0, 0]
  let drag = null

  function draw() {
    const { width, height } = canvas.getBoundingClientRect()
    if (!width || !height) return
    const ratio = Math.min(window.devicePixelRatio || 1, 2)
    if (canvas.width !== Math.round(width * ratio) || canvas.height !== Math.round(height * ratio)) {
      canvas.width = Math.round(width * ratio)
      canvas.height = Math.round(height * ratio)
    }
    context.setTransform(ratio, 0, 0, ratio, 0, 0)
    context.clearRect(0, 0, width, height)
    const base = Math.min((width - 24) / ((EAST - WEST) * LON_SCALE), (height - 26) / (NORTH - SOUTH))
    const scale = base * zoom
    const project = ([x, y]) => [width / 2 + (x - (WEST + EAST) / 2) * scale * LON_SCALE + offset[0],
      height / 2 - (y - (NORTH + SOUTH) / 2) * scale + offset[1]]

    context.lineWidth = 1
    context.strokeStyle = '#264b49'
    context.fillStyle = '#1d4140'
    for (const outline of outlines) {
      context.beginPath()
      outline.forEach((point, i) => {
        const [x, y] = project(point)
        if (i === 0) context.moveTo(x, y)
        else context.lineTo(x, y)
      })
      context.closePath()
      context.fill()
      context.stroke()
    }

    visible = []
    for (const point of points) {
      if (!point.xy) continue
      const [x, y] = project(point.xy)
      const radius = point.selected ? 6 : point.reached ? 3.2 : 1.65 + 2.6 * point.weight
      if (x < -8 || y < -8 || x > width + 8 || y > height + 8) continue
      context.beginPath()
      context.arc(x, y, radius, 0, 2 * Math.PI)
      const fallbackColor = point.reached ? '#eacd75' : point.dim ? '#49716d' : dotColor(point.weight)
      context.fillStyle = point.selected ? '#fff' : point.color ?? fallbackColor
      context.fill()
      if (point.selected) {
        context.lineWidth = 2
        context.strokeStyle = '#69c6a8'
        context.stroke()
      }
      visible.push({ ...point, x, y })
    }
    for (const point of visible.filter(item => item.selected)) {
      context.font = '600 13px system-ui, sans-serif'
      const labelWidth = context.measureText(point.name).width
      const x = Math.max(6, Math.min(point.x + 10, width - labelWidth - 12))
      const y = Math.max(15, point.y - 10)
      context.lineWidth = 4
      context.lineJoin = 'round'
      context.strokeStyle = '#142b2b'
      context.strokeText(point.name, x, y)
      context.fillStyle = '#fff'
      context.fillText(point.name, x, y)
    }
  }

  function nearest(event) {
    const box = canvas.getBoundingClientRect()
    let hit = null
    let best = 10
    for (const point of visible) {
      const distance = Math.hypot(event.clientX - box.left - point.x, event.clientY - box.top - point.y)
      if (distance < best) {
        hit = point
        best = distance
      }
    }
    return hit
  }

  function changeZoom(factor, anchor) {
    const nextZoom = Math.max(1, Math.min(8, zoom * factor))
    if (nextZoom === zoom) return false
    if (nextZoom === 1) {
      offset = [0, 0]
    } else if (anchor) {
      const ratio = nextZoom / zoom
      offset = anchor.map((point, axis) => point - (point - offset[axis]) * ratio)
    }
    zoom = nextZoom
    canvas.classList.toggle('zoomed', zoom > 1)
    draw()
    return true
  }

  new ResizeObserver(draw).observe(canvas)
  canvas.addEventListener('wheel', event => {
    const box = canvas.getBoundingClientRect()
    const pixelsPerUnit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? box.height : 1
    const delta = Math.max(-300, Math.min(300, event.deltaY * pixelsPerUnit))
    const anchor = [event.clientX - box.left - box.width / 2, event.clientY - box.top - box.height / 2]
    if (changeZoom(Math.exp(-delta * 0.0025), anchor)) event.preventDefault()
  }, { passive: false })
  canvas.addEventListener('pointerdown', event => {
    drag = { x: event.clientX, y: event.clientY, offset: [...offset], moved: false }
  })
  canvas.addEventListener('pointermove', event => {
    if (drag && zoom > 1 && event.buttons) {
      const dx = event.clientX - drag.x
      const dy = event.clientY - drag.y
      if (drag.moved || Math.hypot(dx, dy) > 4) {
        drag.moved = true
        canvas.setPointerCapture(event.pointerId)
        offset = [drag.offset[0] + dx, drag.offset[1] + dy]
        draw()
        return
      }
    }
    const hit = nearest(event)
    canvas.title = hit?.title || ''
    canvas.style.cursor = hit?.id ? 'pointer' : zoom > 1 ? 'grab' : ''
  })
  canvas.addEventListener('pointerup', event => {
    if (drag?.moved) {
      drag = null
      return
    }
    drag = null
    const hit = nearest(event)
    if (hit?.id) onSelect(hit.id)
  })
  canvas.addEventListener('pointercancel', () => { drag = null })

  return {
    set(outlineData, pointData) {
      outlines = outlineData
      points = pointData
      draw()
    },
    changeZoom,
    reset() {
      zoom = 1
      offset = [0, 0]
      canvas.classList.remove('zoomed')
      draw()
    },
  }
}
