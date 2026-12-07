export function rankRows(rows, score, secondary = () => 0) {
  const sorted = [...rows].sort((a, b) => score(b) - score(a) || secondary(a) - secondary(b) || a.name.localeCompare(b.name, 'zh-CN'))
  let position = 0
  return sorted.map((row, i) => {
    if (!i || score(row) !== score(sorted[i - 1]) || secondary(row) !== secondary(sorted[i - 1])) position = i + 1
    return { row, position }
  })
}

export const stationMetrics = [
  { key: 'calls', title: '停站车次', metric: 'calls', score: row => row.calls },
  { key: 'reach', title: '直达通达程度', metric: 'reach', score: row => row.reach[0] },
  { key: 'threeHours', title: '3 小时可达车站数（不限换乘）', metric: 'speed', measure: 1, mode: 1, score: row => row.speed[1][1] },
  { key: 'capitals', title: '直达各省会最快到达', metric: 'speed', measure: 4,
    score: row => row.capital[0][0], secondary: row => row.capital[0][1] ?? Infinity },
]

export function stationRanks(rows) {
  const stations = rows.map(row => ({ ...row, ranks: {} }))
  for (const { key, score, secondary } of stationMetrics) {
    for (const { row, position } of rankRows(stations, score, secondary)) row.ranks[key] = position
  }
  return stations
}

export async function loadStationRanks() {
  const response = await fetch(new URL('./data/stations.json', import.meta.url))
  if (!response.ok) throw new Error(`HTTP ${response.status}`)
  return stationRanks(await response.json())
}
