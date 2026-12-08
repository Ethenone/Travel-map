import { createMap } from './map.js'
import { duration, escape, json, siteHeader, timeColor, timeLegend } from './ui.js'
import { rankRows, stationMetrics } from './station-ranks.mjs'

const scope = document.body.dataset.scope
const cityView = scope === 'cities'
const itemLabel = cityView ? '城市' : '车站'
const PAGE_SIZE = 18
const number = new Intl.NumberFormat('zh-CN')
const metrics = [
  { id: 'calls', name: '停站车次' },
  { id: 'reach', name: '通达程度' },
  { id: 'speed', name: '通达速度' },
]
const measureNames = ['1 小时内', '3 小时内', '8 小时内', '24 小时内', '各省会最快到达']
const rankTiers = [
  { through: 1, id: 'legendary', name: '传说' },
  { through: 10, id: 'epic', name: '史诗' },
  { through: 100, id: 'rare', name: '稀有' },
  { through: Infinity, id: 'common', name: '普通' },
]
const state = { metric: 'calls', includeWeekendSleepers: true, modes: { reach: 0, speed: 0 }, measure: 2, page: 0, query: '', selected: null, detail: null, issue: false }
const initialParams = new URLSearchParams(location.search)
const initialMetric = initialParams.get('metric')
const initialMeasure = initialParams.get('measure')
if (metrics.some(({ id }) => id === initialMetric)) state.metric = initialMetric
if (/^[0-4]$/.test(initialMeasure ?? '')) state.measure = Number(initialMeasure)
if (Object.hasOwn(state.modes, state.metric) && initialParams.get('mode') === '1') state.modes[state.metric] = 1
const cache = new Map()
const app = document.querySelector('#app')

async function detailShard(shard) {
  const path = `data/detail-${scope}-${shard}.json.gz`
  const response = await fetch(path)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  const bytes = await response.arrayBuffer()
  if (new Uint8Array(bytes, 0, 1)[0] !== 31) return JSON.parse(new TextDecoder().decode(bytes))
  const decompressed = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))
  return new Response(decompressed).json()
}

function isCapitalView() {
  return state.metric === 'speed' && state.measure === 4
}

function stopCalls(row) {
  return state.includeWeekendSleepers ? row.calls : row.callsWithoutWeekendSleepers
}

function score(row) {
  if (state.metric === 'calls') return stopCalls(row)
  if (state.metric === 'reach') return row.reach[state.modes.reach]
  if (state.measure < 4) return row.speed[state.modes.speed][state.measure]
  return row.capital[state.modes.speed][0]
}

function secondary(row) {
  return isCapitalView() ? row.capital[state.modes.speed][1] ?? Infinity : 0
}

function reached(byte) {
  if (state.metric === 'reach') return Boolean(byte & (1 << state.modes.reach))
  if (state.metric === 'speed' && state.measure < 4) return ((byte >> (2 + 3 * state.modes.speed)) & 7) <= state.measure
  return false
}

function farthestReachable(origin, rows, reachBits) {
  if (!origin.xy) return null
  const radians = Math.PI / 180
  const [lon, lat] = origin.xy.map(value => value * radians)
  let farthest = null
  let maxHaversine = -1
  for (const [i, row] of rows.entries()) {
    if (row === origin || !row.xy || !reached(reachBits[i])) continue
    const [targetLon, targetLat] = row.xy.map(value => value * radians)
    const haversine = Math.sin((targetLat - lat) / 2) ** 2 +
      Math.cos(lat) * Math.cos(targetLat) * Math.sin((targetLon - lon) / 2) ** 2
    if (haversine > maxHaversine) {
      farthest = row
      maxHaversine = haversine
    }
  }
  return farthest && { row: farthest, distance: 2 * 6371 * Math.asin(Math.sqrt(Math.min(1, maxHaversine))) }
}

function metricText() {
  if (state.metric === 'calls') return '停站车次'
  if (state.metric === 'reach') return `可达${itemLabel}`
  return state.measure === 4 ? '可达省会' : `${measureNames[state.measure]}可达${itemLabel}`
}

function layout(meta) {
  const week = `${escape(meta.weekStart)} 至 ${escape(meta.weekEnd)}`
  app.innerHTML = `
    ${siteHeader(scope)}
    <main class="wrap">
      <section class="intro"><div><h1>${itemLabel}铁路排行榜</h1><p>比较停站车次、直达覆盖和换乘后的到达时间</p></div>
        <p class="snapshot">${week} · ${number.format(cityView ? meta.cityCount : meta.stationCount)} 个${itemLabel}</p>
      </section>
      <div class="metrics" aria-label="排名指标">${metrics.map(m => `<button type="button" class="metric" data-metric="${m.id}" aria-pressed="${m.id === state.metric}">${m.name}</button>`).join('')}</div>
      <div class="layout">
        <section class="card" aria-label="${itemLabel}排行榜">
          <div class="controls"><div class="options">
            <select id="mode" aria-label="乘车方式" hidden></select>
            <select id="measure" aria-label="通达速度指标" hidden>${measureNames.map((name, i) => `<option value="${i}">${name}</option>`).join('')}</select>
            <select id="weekend-sleepers" aria-label="是否统计周末动卧"><option value="1">含周末动卧</option><option value="0">不含周末动卧</option></select>
          </div><input type="search" id="search" placeholder="搜索${itemLabel}或省份" aria-label="搜索${itemLabel}或省份"></div>
          <table class="ranking"><thead><tr><th scope="col">名次</th><th scope="col">${itemLabel}</th><th scope="col" id="metric-head"></th></tr></thead><tbody id="rows"></tbody></table>
          <div class="pagination">
            <div class="page-navigation"><button type="button" class="soft-button" id="prev">上一页</button><span id="page" aria-live="polite"></span><button type="button" class="soft-button" id="next">下一页</button></div>
            <form class="page-jump" id="page-jump">
              <label for="page-number">页码</label><input id="page-number" type="number" inputmode="numeric" min="1" step="1" required>
              <button type="submit" class="soft-button" id="page-jump-button">跳转</button>
            </form>
          </div>
        </section>
        <section class="card map-card" aria-labelledby="map-title">
          <div class="map-head"><div><h2 id="map-title">全国分布</h2><p id="map-note">点选地图或榜单中的${itemLabel}</p></div><button type="button" class="soft-button" id="clear" hidden>返回全国</button></div>
          <div class="map-area"><canvas id="map" role="img" aria-label="铁路${itemLabel}排名分布地图，可从排行榜选择地点"></canvas><div class="map-zoom"><button type="button" id="zoom-in" aria-label="放大地图">+</button><button type="button" id="zoom-out" aria-label="缩小地图">−</button></div></div>
          <div id="legend" class="map-legend"></div>
          <div class="selection" id="selection" hidden></div>
        </section>
      </div>
      <section class="notes"><details><summary>数据来源与排名口径</summary>
        <p>时刻表为 RailGo-Parser 采集的 12306 数据，由 China Railway Timetable GTFS 于 ${escape(meta.feedDate)} 发布。本页统计 ${week} 的完整一周。<a href="${escape(meta.source)}">数据与许可（CC BY 4.0）</a></p>
        <p>城市榜优先用 12306 购票同城组，与行政归属交叉核对。覆盖 ${number.format(meta.officialGroups)} 个城市。同城组未匹配到有效车站时，用该行政区内的全部时刻表车站。站点坐标优先用 Travel Atlas 车站表，其余参考 GTFS。城市点取同名站坐标或行政区内代表点。同名同城且同坐标、可对应到唯一 12306 电报码的站点合并统计。</p>
        <p>停站车次统计一周内有停靠的运行班次。同一班车在同城停靠多个纳入统计的站，计一次。周末动卧根据车次号、跨夜运行和开行日期识别，停站车次榜可选择是否计入。</p>
        ${meta.supplementedTimetables ? `<p>本周用公开运行时刻补全或增补了 ${number.format(meta.supplementedTimetables)} 条列车时刻表，涵盖部分线上购票时刻表缺失的乘降所。<a href="timetable-supplements.json">补充记录和来源</a></p>` : ''}
        <p>通达程度和通达速度均使用全周班次，首次上车可在一周内任意一天。换乘仅限同站，前后车次至少间隔 ${meta.transferMinutes} 分钟。时刻表未注明上下客限制的停站按可乘降处理。最远可达地点按地图坐标之间的直线距离计算。</p>
        <p>通达速度从首班发车算到末班到达，包含途中换乘等待。各级时限的可达数量扣除出发地。省会榜先按可达的省会数量排序，再比较最短用时均值。省会榜可使用开行日历截至 ${escape(meta.scheduleEnd)} 所列的所有接续班次，行程用时没有额外上限。出发地属于该省会的目的地站组时计为 0 分钟。</p>
        <p>${meta.correctedTimetables ? `已修正 ${number.format(meta.correctedTimetables)} 条可通过相邻停站时间确认的跨午夜到站日期错位。` : ''}${meta.excludedTimetables ? `时序异常或缺少停站数据的 ${number.format(meta.excludedTimetables)} 条时刻表记录未计入。` : ''}${meta.unmappedStations.length ? `共有 ${number.format(meta.unmappedStations.length)} 个有班次的站点因未归入中国行政区而未列入榜单。` : ''}</p>
      </details></section>
    </main>
    <dialog id="capital-dialog" aria-labelledby="capital-title"><div class="dialog-head"><h2 id="capital-title"></h2><select id="capital-mode" aria-label="省会查询乘车方式"><option value="0">仅直达</option><option value="1">不限换乘</option></select><form method="dialog"><button type="submit" class="soft-button">关闭</button></form></div><table class="capital-list"><thead><tr><th scope="col">省会</th><th scope="col">最短用时</th></tr></thead><tbody id="capital-times"></tbody></table></dialog>`
}

async function start() {
  const [meta, rows] = await Promise.all([json('data/meta.json'), json(`data/${scope}.json`)])
  layout(meta)
  const element = id => document.getElementById(id)
  const index = new Map(rows.map((row, i) => [row.id, i]))
  const detailRanks = new Map()
  let outlines = []
  let ranked = []
  let max = 1
  const map = createMap(element('map'), select)

  function rank() {
    ranked = rankRows(rows, score, secondary)
    max = Math.max(1, score(ranked[0].row))
    element('metric-head').textContent = metricText()
  }

  function table() {
    const matches = ranked.filter(({ row }) => `${row.name} ${row.region ?? ''} ${row.cityName ?? ''} ${row.id} ${(row.aliases || []).join(' ')}`.toLowerCase().includes(state.query))
    const pages = Math.max(1, Math.ceil(matches.length / PAGE_SIZE))
    state.page = Math.min(state.page, pages - 1)
    const capitalView = isCapitalView()
    element('rows').innerHTML = matches.slice(state.page * PAGE_SIZE, (state.page + 1) * PAGE_SIZE).map(({ row, position }) => {
      const value = score(row)
      const subtitle = cityView ? `${row.region} · ${row.stations.length} 站` : [row.region, row.cityName].filter(Boolean).join(' · ')
      const unit = state.metric === 'calls' ? ' 趟' : capitalView ? ' / ' + meta.capitals.length : ` ${cityView ? '城' : '站'}`
      const meanTime = capitalView ? row.capital[state.modes.speed][1] : null
      const average = meanTime == null ? '' : `<span class="cell-sub">均值 ${duration(meanTime)}</span>`
      const barColor = capitalView ? `;background:${timeColor(meanTime)}` : ''
      return `<tr data-id="${escape(row.id)}" ${state.selected?.id === row.id ? 'class="selected"' : ''}><td class="rank-number ${position <= 3 ? 'rank-primary' : ''}">${position}</td><td><button type="button" class="row-name">${escape(row.name)}</button><span class="cell-sub">${escape(subtitle)}</span></td><td><span class="value">${number.format(value)}${unit}</span>${average}<span class="mini-bar" aria-hidden="true"><i style="width:${value / max * 100}%${barColor}"></i></span></td></tr>`
    }).join('') || '<tr><td class="empty" colspan="3">没有找到匹配地点</td></tr>'
    element('page').textContent = `${state.page + 1} / ${pages} 页 · ${number.format(matches.length)} 个${itemLabel}`
    element('prev').disabled = state.page === 0
    element('next').disabled = state.page + 1 >= pages
    const pageNumber = element('page-number')
    pageNumber.max = pages
    pageNumber.value = state.page + 1
    pageNumber.disabled = element('page-jump-button').disabled = pages === 1
  }

  function renderSelectionRanks(selected) {
    const meanCapitalTime = selected.capital[0][1]
    const cards = stationMetrics.map(({ key, title, score, secondary }) => {
      const isCalls = key === 'calls'
      const metricScore = isCalls ? stopCalls : score
      const rankingKey = isCalls && !state.includeWeekendSleepers ? 'callsWithoutWeekendSleepers' : key
      if (!detailRanks.has(rankingKey)) {
        const entries = rankRows(rows, metricScore, secondary)
        detailRanks.set(rankingKey, new Map(entries.map(({ row, position }) => [row.id, position])))
      }
      const rank = detailRanks.get(rankingKey).get(selected.id)
      const tier = rankTiers.find(({ through }) => rank <= through)
      const value = number.format(metricScore(selected))
      const detail = {
        calls: `整周共 ${value} 趟`,
        reach: `直达 ${value} 个${itemLabel}`,
        threeHours: `可达 ${value} 个${itemLabel}`,
        capitals: `直达 ${value} / ${meta.capitals.length} 个省会`,
      }[key]
      const average = key === 'capitals' && meanCapitalTime != null ?
        `<span class="selection-rank-detail">最快用时均值 ${duration(meanCapitalTime)}</span>` : ''
      const label = key === 'threeHours' ? '不限换乘 3 小时可达' : title
      return `<div class="selection-rank" data-rarity="${tier.id}"><dt>${label}</dt>
        <dd><strong>第 ${number.format(rank)} 名</strong><span class="selection-rank-tier">${tier.name}</span>
          <span class="selection-rank-detail">${detail}</span>${average}</dd></div>`
    })
    return `<dl class="selection-ranks" aria-label="全国${itemLabel}排名">${cards.join('')}</dl>`
  }

  function displayMap() {
    const selected = state.selected
    const capitalView = isCapitalView()
    const showCapital = selected && capitalView
    const showRange = selected && state.metric !== 'calls'
    const points = showCapital ? meta.capitals.map((capital, i) => {
      const elapsed = state.detail?.[1 + state.modes.speed][i]
      return { ...capital, id: null, weight: 0, reached: elapsed != null, color: timeColor(elapsed), title: `${capital.name} · ${duration(elapsed)}` }
    }) : rows.map((row, i) => {
      const inRange = showRange && state.detail && reached(state.detail[0][i])
      if (capitalView) {
        const [count, meanTime] = row.capital[state.modes.speed]
        const title = `${row.name} · ${count} / ${meta.capitals.length} 个省会 · 均值 ${duration(meanTime)}`
        return { ...row, weight: Math.sqrt(count / max), color: timeColor(meanTime), title }
      }
      return { ...row, selected: row === selected, weight: Math.sqrt(score(row) / max), reached: inRange,
        dim: selected && (showRange ? !inRange : true), title: inRange ? `${row.name} · 可达` : `${row.name} · ${metricText()} ${number.format(score(row))}` }
    })
    if (showCapital) points.push({ ...selected, selected: true, weight: 1, title: selected.name })
    points.sort((a, b) => Number(Boolean(a.selected)) - Number(Boolean(b.selected)) || Number(Boolean(a.reached)) - Number(Boolean(b.reached)) || a.weight - b.weight)
    map.set(outlines, points)
    element('map-title').textContent = selected ? (showRange ? `${selected.name}的通达范围` : `${selected.name}在全国的位置`) : '全国分布'
    if (capitalView) {
      element('map-note').textContent = showCapital ? '到各省会的最短用时' : '到可达省会的平均最短用时'
      element('legend').innerHTML = timeLegend()
    } else {
      element('map-note').textContent = showRange ? `${metricText()} · 高亮可达地点` : `点选地图或榜单中的${itemLabel} · 滚轮缩放`
      element('legend').innerHTML = showRange ? '<span class="destination-color"></span> 可达地点' : '<span>较少</span><span class="color-scale"></span><span>较多</span>'
    }
    element('clear').hidden = !selected
    const selection = element('selection')
    selection.hidden = !selected
    if (!selected) return
    const local = cityView ? `<p>${selected.official ? '12306 同城主要站' : '行政区内全部统计站'} · ${selected.stations.length} / ${selected.totalStations} 站</p><p>${escape(selected.stations.join('、'))}</p>` : `<p>${escape([selected.region, selected.cityName].filter(Boolean).join(' · '))}</p>`
    const status = state.issue ? '<p role="status">通达详情加载失败，可重新选择该地点。</p>' : state.detail ? '' : '<p role="status">正在读取通达详情…</p>'
    let farthestLine = ''
    if (showRange && !capitalView && state.detail) {
      const farthest = farthestReachable(selected, rows, state.detail[0])
      const result = farthest ? `<strong>${escape(farthest.row.name)}</strong> · 直线 ${number.format(Math.round(farthest.distance))} 公里` :
        (score(selected) ? '缺少可用于计算距离的坐标' : '无可达地点')
      farthestLine = `<p>最远可达${itemLabel} · ${result}</p>`
    }
    const capitalButton = state.detail ? '<button type="button" class="soft-button" id="open-capitals">查看各省会最快到达</button>' : ''
    selection.innerHTML = `<h3>${escape(selected.name)}</h3>${local}${renderSelectionRanks(selected)}${farthestLine}${status}${capitalButton}`
    element('open-capitals')?.addEventListener('click', openCapitals)
  }

  function renderCapitals() {
    const elapsed = state.detail[1 + Number(element('capital-mode').value)]
    element('capital-title').textContent = `${state.selected.name} · 各省会最快到达`
    element('capital-times').innerHTML = meta.capitals.map((city, i) => `<tr><th scope="row">${escape(city.name)}</th><td>${duration(elapsed[i])}</td></tr>`).join('')
  }

  function openCapitals() {
    element('capital-mode').value = state.modes.speed
    renderCapitals()
    element('capital-dialog').showModal()
  }

  async function select(id) {
    const i = index.get(id)
    const selected = rows[i]
    if (!selected) return
    state.selected = selected
    state.detail = null
    state.issue = false
    const url = new URL(location.href)
    url.searchParams.set('id', id)
    history.replaceState(null, '', url)
    table()
    displayMap()
    const shard = Math.floor(i / meta.shardSize)
    if (!cache.has(shard)) cache.set(shard, detailShard(shard).catch(error => {
      cache.delete(shard)
      throw error
    }))
    try {
      const pack = await cache.get(shard)
      if (state.selected !== selected) return
      const [encoded, direct, unlimited] = pack[i % meta.shardSize]
      state.detail = [Uint8Array.from(atob(encoded), char => char.charCodeAt(0)), direct, unlimited]
    } catch {
      if (state.selected !== selected) return
      state.issue = true
    }
    displayMap()
  }

  function changeMetric() {
    for (const button of document.querySelectorAll('[data-metric]')) button.setAttribute('aria-pressed', button.dataset.metric === state.metric)
    const mode = element('mode')
    mode.hidden = state.metric === 'calls'
    mode.innerHTML = `<option value="0">仅直达</option><option value="1">${state.metric === 'reach' ? '最多换乘 1 次' : '不限换乘'}</option>`
    mode.value = state.modes[state.metric] ?? 0
    element('weekend-sleepers').hidden = state.metric !== 'calls'
    element('measure').hidden = state.metric !== 'speed'
    element('measure').value = state.measure
    state.page = 0
    rank()
    table()
    displayMap()
  }

  document.querySelector('.metrics').addEventListener('click', event => {
    const metric = event.target.closest('[data-metric]')?.dataset.metric
    if (!metric) return
    state.metric = metric
    changeMetric()
  })
  element('mode').addEventListener('change', event => { state.modes[state.metric] = +event.target.value; changeMetric() })
  element('measure').addEventListener('change', event => { state.measure = +event.target.value; changeMetric() })
  element('weekend-sleepers').addEventListener('change', event => { state.includeWeekendSleepers = event.target.value === '1'; changeMetric() })
  element('search').addEventListener('input', event => { state.query = event.target.value.trim().toLowerCase(); state.page = 0; table() })
  element('rows').addEventListener('click', event => {
    const id = event.target.closest('tr[data-id]')?.dataset.id
    if (!id) return
    select(id)
    if (matchMedia('(max-width: 900px)').matches) element('map-title').scrollIntoView({ block: 'start' })
    else element('rows').querySelector(`tr[data-id="${CSS.escape(id)}"] .row-name`)?.focus({ preventScroll: true })
  })
  element('capital-mode').addEventListener('change', renderCapitals)
  element('prev').addEventListener('click', () => { state.page--; table() })
  element('next').addEventListener('click', () => { state.page++; table() })
  element('page-jump').addEventListener('submit', event => {
    event.preventDefault()
    state.page = element('page-number').valueAsNumber - 1
    table()
  })
  element('zoom-in').addEventListener('click', () => map.changeZoom(1.45))
  element('zoom-out').addEventListener('click', () => map.changeZoom(1 / 1.45))
  element('clear').addEventListener('click', () => {
    state.selected = state.detail = null
    const url = new URL(location.href)
    url.searchParams.delete('id')
    history.replaceState(null, '', url)
    map.reset()
    table()
    displayMap()
  })

  changeMetric()
  json('data/map.json').then(data => { outlines = data; displayMap() }).catch(() => {})
  const initial = initialParams.get('id')
  const selectedIndex = ranked.findIndex(({ row }) => row.id === initial)
  if (selectedIndex >= 0) {
    state.page = Math.floor(selectedIndex / PAGE_SIZE)
    select(initial)
  }
}

start().catch(() => { app.innerHTML = '<p class="loading" role="alert">暂时无法读取铁路排名数据，请刷新后重试。</p>' })
