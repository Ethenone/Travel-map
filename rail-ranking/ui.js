const pages = [
  ['cities', 'index.html', '城市榜'],
  ['stations', 'stations.html', '车站榜'],
  ['capitals', 'capitals.html', '省会互通热图'],
]

export function siteHeader(currentPage) {
  return `<header class="site-header"><div class="wrap nav">
    <a class="brand" href="index.html"><span class="brand-mark" aria-hidden="true"></span>铁路通达榜</a>
    <nav class="nav-links" aria-label="铁路通达榜">
      ${pages.map(([page, path, name]) =>
        `<a href="${path}"${currentPage === page ? ' aria-current="page"' : ''}>${name}</a>`).join('')}
      <a href="https://github.com/Ethenone/Travel-map/blob/main/rail-ranking/README.md">GitHub</a>
    </nav>
  </div></header>`
}

const TIME_STOPS = [
  [0, [117, 169, 238]],
  [3, [108, 199, 233]],
  [6, [87, 214, 187]],
  [8, [240, 213, 112]],
  [12, [249, 164, 92]],
  [24, [238, 116, 119]],
  [48, [218, 136, 185]],
  [72, [183, 160, 240]],
  [96, [143, 130, 230]],
]
const NO_TIME_COLOR = '#789290'

export function escape(value) {
  return String(value ?? '').replace(/[&<>"']/g, char => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]))
}

export async function json(path) {
  const response = await fetch(path)
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return response.json()
}

export function duration(minutes) {
  if (minutes == null) return '未查到'
  const rounded = Math.round(minutes)
  const hours = Math.floor(rounded / 60)
  const remaining = rounded % 60
  return hours ? `${hours} 小时${remaining ? ` ${remaining} 分` : ''}` : `${remaining} 分钟`
}

export function timeColor(minutes) {
  if (!Number.isFinite(minutes)) return NO_TIME_COLOR
  const hours = minutes / 60
  const upperIndex = TIME_STOPS.findIndex(([limit]) => hours <= limit)
  if (upperIndex <= 0) return `rgb(${TIME_STOPS.at(upperIndex)[1].join(',')})`
  const [lowHours, low] = TIME_STOPS[upperIndex - 1]
  const [highHours, high] = TIME_STOPS[upperIndex]
  const fraction = (hours - lowHours) / (highHours - lowHours)
  return `rgb(${low.map((value, i) => Math.round(value + (high[i] - value) * fraction)).join(',')})`
}

export function timeLegend() {
  const gradient = TIME_STOPS.map(([hours]) => timeColor(hours * 60)).join(', ')
  const ticks = TIME_STOPS.map(([hours], i) => `<span>${hours}${i === TIME_STOPS.length - 1 ? '+' : ''}</span>`).join('')
  return `<div class="time-scale" aria-label="最短用时色标，96 小时以上使用末端颜色">
    <span class="time-scale-bar" style="background:linear-gradient(90deg, ${gradient})"></span>
    <span class="time-scale-ticks">${ticks}</span>
  </div><span>小时</span><span class="time-scale-missing"><i style="background:${NO_TIME_COLOR}"></i>未查到</span>`
}

