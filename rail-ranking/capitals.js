import { duration, escape, json, siteHeader, timeColor, timeLegend } from './ui.js'

const app = document.querySelector('#app')

function compactDuration(minutes) {
  if (minutes == null) return '—'
  return `${Math.floor(minutes / 60)}:${String(minutes % 60).padStart(2, '0')}`
}

function showMatrix(meta, cities, data) {
  const names = cities.map(city => escape(city.name))
  const options = names.map((name, i) => `<option value="${i}">${name}</option>`).join('')
  const week = `${escape(meta.weekStart)} 至 ${escape(meta.weekEnd)}`

  app.innerHTML = `
    ${siteHeader('capitals')}
    <main class="wrap">
      <section class="intro">
        <div><h1>省会互通热图</h1><p>查看 ${names.length} 个省会、自治区首府和直辖市之间的铁路最快行程用时。</p></div>
        <p class="snapshot">${week}</p>
      </section>
      <section class="card" aria-label="省会铁路用时矩阵">
        <div class="controls heat-controls">
          <div class="heat-modes" role="group" aria-label="乘车方式">
            <button type="button" data-mode="unlimited" aria-pressed="true">不限换乘</button>
            <button type="button" data-mode="direct" aria-pressed="false">仅直达</button>
          </div>
          <div class="heat-filters">
            <label>出发<select id="heat-from" aria-label="出发城市">${options}</select></label>
            <button type="button" class="soft-button heat-swap" id="heat-swap">交换方向</button>
            <label>到达<select id="heat-to" aria-label="到达城市">${options}</select></label>
          </div>
        </div>
        <div class="heat-overview">
          <div class="heat-summary" aria-live="polite" aria-atomic="true">
            <div><b id="heat-route"></b><strong id="heat-duration"></strong></div>
            <div id="heat-reverse"><span id="heat-reverse-route"></span><strong id="heat-reverse-duration"></strong></div>
          </div>
          <div class="map-legend heat-legend" aria-label="用时图例">${timeLegend()}</div>
        </div>
        <p class="heat-hint" id="heat-hint">行是出发城市，列是到达城市。格内显示小时和分钟，可横向和纵向滚动。</p>
        <div class="heat-scroll" id="heat-scroll">
          <table class="heat-table" aria-label="省会之间最快用时" aria-describedby="heat-hint">
            <thead><tr><th class="heat-corner" scope="col">到达 →<br>出发 ↓</th>${names.map(name => `<th scope="col"><span>${name}</span></th>`).join('')}</tr></thead>
            <tbody>${names.map((name, row) => `<tr><th scope="row">${name}</th>${names.map((_, col) =>
              `<td><button type="button" data-cell="${row * names.length + col}" tabindex="-1" aria-pressed="false"></button></td>`).join('')}</tr>`).join('')}</tbody>
          </table>
        </div>
      </section>
      <section class="notes"><details><summary>计算口径</summary>
        <p>采用 ${week} 的班次。两端均使用城市榜纳入统计的车站，从这一周任意可乘班次中选最快行程。用时从首班发车算到末班到达，包含途中换乘等待。各方向分别计算。</p>
        <p>换乘仅限同站，前后车次至少间隔 ${escape(meta.transferMinutes)} 分钟。时刻表包含截至 ${escape(meta.scheduleEnd)} 所列的接续班次。</p>
      </details></section>
    </main>`

  const element = id => document.getElementById(id)
  const viewport = element('heat-scroll')
  const table = viewport.querySelector('table')
  const corner = table.tHead.rows[0].cells[0]
  const columns = Array.from(table.tHead.rows[0].cells).slice(1)
  const rows = Array.from(table.tBodies[0].rows, row => row.cells[0])
  const buttons = Array.from(table.querySelectorAll('[data-cell]'))
  const modeButtons = Array.from(app.querySelectorAll('[data-mode]'))
  const from = element('heat-from')
  const to = element('heat-to')
  const swap = element('heat-swap')
  const size = cities.length
  let mode = 'unlimited'
  let selection = 1
  let activeRow = rows[0]
  let activeColumn = columns[0]

  function highlightAxes(row, col) {
    activeRow.classList.remove('heat-axis-active')
    activeColumn.classList.remove('heat-axis-active')
    activeRow = rows[row]
    activeColumn = columns[col]
    activeRow.classList.add('heat-axis-active')
    activeColumn.classList.add('heat-axis-active')
  }

  function showRoute() {
    const row = Math.floor(selection / size)
    const col = selection % size
    const source = cities[row].name
    const destination = cities[col].name
    from.value = row
    to.value = col
    swap.disabled = row === col
    highlightAxes(row, col)
    element('heat-route').textContent = `${source} → ${destination}`
    element('heat-duration').textContent = row === col ? '同一城市' : duration(data[mode][row][col])
    element('heat-reverse').hidden = row === col
    element('heat-reverse-route').textContent = `${destination} → ${source}`
    element('heat-reverse-duration').textContent = duration(data[mode][col][row])
  }

  function selectCell(index, { reveal = false, focus = false } = {}) {
    const previous = buttons[selection]
    previous.tabIndex = -1
    previous.setAttribute('aria-pressed', 'false')
    selection = index
    const cell = buttons[selection]
    cell.tabIndex = 0
    cell.setAttribute('aria-pressed', 'true')
    showRoute()
    if (focus) cell.focus({ preventScroll: true })
    if (reveal) {
      const bounds = viewport.getBoundingClientRect()
      const sticky = corner.getBoundingClientRect()
      const target = cell.getBoundingClientRect()
      const left = target.left < sticky.right ? target.left - sticky.right : Math.max(0, target.right - bounds.left - viewport.clientWidth)
      const top = target.top < sticky.bottom ? target.top - sticky.bottom : Math.max(0, target.bottom - bounds.top - viewport.clientHeight)
      viewport.scrollBy(left, top)
    }
  }

  function renderMode() {
    for (const button of modeButtons) button.setAttribute('aria-pressed', button.dataset.mode === mode)
    buttons.forEach((button, index) => {
      const row = Math.floor(index / size)
      const col = index % size
      const same = row === col
      const minutes = data[mode][row][col]
      const label = `${cities[row].name}到${cities[col].name}，${same ? '同一城市' : duration(minutes)}`
      button.textContent = same ? '·' : compactDuration(minutes)
      button.title = label
      button.setAttribute('aria-label', label)
      button.classList.toggle('heat-self', same)
      button.style.setProperty('--heat-color', timeColor(minutes))
    })
    showRoute()
  }

  for (const button of modeButtons) button.addEventListener('click', () => {
    mode = button.dataset.mode
    renderMode()
  })
  for (const select of [from, to]) select.addEventListener('change', () => selectCell(+from.value * size + +to.value, { reveal: true }))
  swap.addEventListener('click', () => selectCell(+to.value * size + +from.value, { reveal: true }))
  table.addEventListener('click', event => {
    const cell = event.target.closest('[data-cell]')
    if (cell) selectCell(+cell.dataset.cell)
  })
  table.addEventListener('pointerover', event => {
    const cell = event.target.closest('[data-cell]')
    if (cell) highlightAxes(Math.floor(+cell.dataset.cell / size), +cell.dataset.cell % size)
  })
  table.addEventListener('pointerleave', () => highlightAxes(Math.floor(selection / size), selection % size))
  table.addEventListener('keydown', event => {
    const cell = event.target.closest('[data-cell]')
    if (!cell) return
    let row = Math.floor(+cell.dataset.cell / size)
    let col = +cell.dataset.cell % size
    switch (event.key) {
      case 'ArrowDown': row++; break
      case 'ArrowUp': row--; break
      case 'ArrowRight': col++; break
      case 'ArrowLeft': col--; break
      case 'Home': col = 0; break
      case 'End': col = size - 1; break
      default: return
    }
    event.preventDefault()
    if (row >= 0 && row < size && col >= 0 && col < size) selectCell(row * size + col, { focus: true, reveal: true })
  })

  renderMode()
  selectCell(selection)
}

async function start() {
  const [meta, data] = await Promise.all([json('data/meta.json'), json('data/capital-matrix.json')])
  const cities = new Map(meta.capitals.map(city => [city.id, city]))
  const order = data.cityIds.map(id => cities.get(id))
  const size = order.length
  if (data.weekStart !== meta.weekStart || size < 2 || order.some(city => !city) ||
      [data.direct, data.unlimited].some(matrix => matrix.length !== size || matrix.some(row => row.length !== size))) {
    throw new Error('Inconsistent capital matrix')
  }
  showMatrix(meta, order, data)
}

start().catch(() => {
  app.innerHTML = `${siteHeader('capitals')}<main class="wrap"><p class="loading" role="alert">暂时无法读取省会互通时间，请刷新后重试。</p></main>`
})
