const assert = require('node:assert/strict');
const achievements = require('../static/js/achievement-core.js');

const place = (name, city, country = '中国', extra = {}) => ({name, city, country, ...extra});
const trips = [
  {id: 'train-1', mode: 'train', date: null, service: 'G1111', model: 'CRH380A',
    origin: place('香港西九龙', '香港'), destination: place('深圳北', '深圳'),
    departureTime: '08:00', arrivalTime: '09:00'},
  {id: 'air-1', mode: 'air', date: '2025-01-02', departureDate: '2025-01-02', arrivalDate: '2025-01-02',
    service: 'HU100', model: 'A321-200', origin: place('香港', '香港', 'Hong Kong (China)', {code: 'HKG'}),
    destination: place('深圳宝安', '深圳', 'China', {code: 'SZX'}), departureTime: '10:00', arrivalTime: '11:00'},
  {id: 'train-2', mode: 'train', date: '2025-01-03', service: 'G2222', model: 'CRH380AL',
    origin: place('深圳北', '深圳'), destination: place('深圳北', '深圳'),
    departureTime: '12:00', arrivalTime: '13:00'},
];
const result = achievements.build(trips, [{model: 'CRH380A'}, {model: 'CRH380AL'}, {model: 'CRH3A'}]);
assert.equal(result.counts.city, 2, '香港和深圳在火车与飞机之间共享计数');
assert.equal(result.entries.city.find(row => row.name === '香港').count, 2);
assert.equal(result.entries.city.find(row => row.name === '香港').when.date, null);
assert.equal(result.entries.station.find(row => row.name === '深圳北').count, 2, '同一行程两端相同车站只算一次');
assert.equal(result.counts.airport, 2);
assert.deepEqual(result.repeatedServices.map(row => row.display), ['G1111', 'G2222']);
assert.equal(result.collections.find(row => row.prefix === 'CRH380A').completed, true);
assert.equal(result.collections.find(row => row.prefix === 'CRH3').total, 1, 'CRH3 系列不包含 CRH380');
assert.ok(result.unlocked.some(row => row.title === 'CRH380A 全收集'));
assert.equal(achievements.nextMilestone('station', 100), 150);
assert.equal(achievements.nextMilestone('station', 195), 200);
assert.equal(achievements.nextMilestone('aircraft-model', 200), 250);
assert.equal(achievements.isMilestone('station', 150), true);
assert.equal(achievements.isMilestone('station', 175), false);

const manyTrips = Array.from({length: 199}, (_, index) => ({
  id: `many-${index}`, mode: 'train', date: '2025-02-01', service: `G${index + 3000}`, model: 'CRH1A',
  origin: place('总站', '总站城'), destination: place(`车站${index + 1}`, `城市${index + 1}`),
  departureTime: '08:00', arrivalTime: '09:00',
}));
const many = achievements.build(manyTrips);
assert.deepEqual(many.unlocked.filter(row => row.category === 'station').map(row => row.threshold), [1, 5, 10, 50, 100, 150, 200]);
assert.deepEqual(achievements.groupUnlocked(many.unlocked).find(group => group.category === 'station').items.map(row => row.threshold), [200, 150, 100, 50, 10, 5, 1]);

const train = (id, date, origin, destination, fields) => ({
  id, date, mode: 'train', origin, destination, service: 'G100', model: 'CRH380A', ...fields,
});
const shanghai = place('上海虹桥', '上海');
const terminal = place('青岛', '青岛');
const fixture = [
  train('first', '2025-03-01', shanghai, terminal, {
    distanceKm: 525, speedKmh: 100, newRailKm: 100, departureTime: '08:00', arrivalTime: '11:00', cabin: '二等座', seat: '2车18F',
  }),
  train('second', '2025-03-02', shanghai, terminal, {distanceKm: 620, speedKmh: 215, newRailKm: 0}),
  train('longest', '2025-03-03', terminal, shanghai, {distanceKm: 1150, speedKmh: 290.2, newRailKm: 400}),
  train('before-transfer', '2025-03-04', shanghai, terminal, {departureTime: '06:00', arrivalTime: '10:00', speedKmh: 0}),
  train('after-transfer', '2025-03-04', place('济南西', '济南'), shanghai, {
    departureTime: '10:29', arrivalTime: '13:00', service: 'D200', speedKmh: 50,
  }),
  {id: 'diversion', date: '2025-03-05', mode: 'air', service: 'MU100', model: 'A320',
    origin: place('浦东', '上海', 'China'), destination: place('仁川', '首尔', 'South Korea'), flightStatus: ['备降']},
  {id: 'arrival-home', date: '2025-03-06', mode: 'air', service: 'MU200', model: 'A320',
    origin: place('仁川', '首尔', 'South Korea'), destination: place('浦东', '上海', 'China')},
];
const atlas = achievements.build(fixture);
const goal = id => atlas.atlas.find(item => item.id === id);
const awardTrips = title => atlas.unlocked.filter(item => item.title === title).map(item => item.tripId);
assert.deepEqual(awardTrips('足迹千里'), ['longest'], '旧纪录和低档成绩不能在行程中显示该最高类成就');
assert.deepEqual(goal('rail-longest').history.map(({threshold, count}) => [threshold, count]), [[500, 3]]);
assert.deepEqual(goal('rail-fastest').history.map(({threshold, count}) => [threshold, count]),
  [[200, 2], [100, 3], [0, 4]], '速度记录计入每个已达阈值，达标临界值计入，零速记录跳过');
assert.equal(goal('rail-slowest').value, '50 km/h');
assert.deepEqual(awardTrips('龟速爬行'), ['after-transfer']);
const operatorTrips = [
  train('abbreviated-operator', '2025-05-01', shanghai, terminal, {operator: '上局'}),
  train('expanded-operator', '2025-05-02', shanghai, terminal, {operator: '上海局'}),
  train('xian-operator', '2025-05-03', shanghai, terminal, {operator: '西安局'}),
  train('abbreviated-xian-operator', '2025-05-04', shanghai, terminal, {operator: '西局'}),
  train('qinghai-operator', '2025-05-05', shanghai, terminal, {operator: '中国铁路青藏集团有限公司'}),
  train('local-operator', '2025-05-06', shanghai, terminal, {operator: '广东城际'}),
  train('hong-kong-operator', '2025-05-07', shanghai, terminal, {operator: '港铁'}),
];
const operatorGoal = achievements.build(operatorTrips).atlas.find(item => item.id === 'operators');
assert.equal(operatorGoal.value, '3 / 18');
assert.deepEqual(operatorGoal.items.filter(item => item.count).map(({name, count}) => [name, count]),
  [['西安局', 2], ['上海局', 2], ['青藏公司', 1]], '新旧局属名称合并，地方运营方不计入全收集');
assert.equal(achievements.railOperator(operatorTrips.at(-1)), '港铁公司', '地方运营方仍可在单次行程打卡');
const slowTrips = [60, 40, 20, 10, 9, 9, 0, null].map((speedKmh, index) =>
  train(`slow-${index}`, `2025-04-0${index + 1}`, shanghai, terminal, {speedKmh}));
const slowest = records => achievements.build(records).atlas.find(item => item.id === 'rail-slowest');
assert.equal(slowest(slowTrips.slice(0, 1)).lit, false, '60 km/h 恰好等于首档边界');
assert.equal(slowest(slowTrips.slice(0, 4)).history[0].threshold, 40, '10 km/h 未达到严格小于 10 的档位');
const slowRecord = slowest(slowTrips);
assert.equal(slowRecord.best.event.tripId, 'slow-4', '最低速度并列时取最早的行程，忽略零速和缺失值');
assert.deepEqual(slowRecord.history.map(({detail, count}) => [detail, count]),
  [['< 20 km/h', 3], ['< 40 km/h', 4], ['< 60 km/h', 5]], '按严格小于分别统计各档累计次数');
assert.deepEqual(awardTrips('遍历八方'), ['first', 'longest'], '走过的重复轨道不增加进度');
assert.deepEqual(goal('rail-coverage').history.map(item => item.threshold), [500, 100]);
assert.deepEqual(goal('rail-coverage').history.map(item => item.event.tripId), ['longest', 'first']);
assert.ok(goal('rail-coverage').history.every(item => !item.related), '每档只保留跨过门槛的行程');
assert.deepEqual(goal('rail-coverage').progress.points.map(({date, value}) => [date, value]),
  [['2025-03-01', 100], ['2025-03-03', 500]], '折线保留每次累计进度变化');
const lineNames = Array.from({length: 26}, (_, index) => `线路 ${index + 1}`);
const railLineTrips = [
  train('more-lines', '2025-06-03', shanghai, terminal, {railLines: [lineNames[4], ...lineNames.slice(5)]}),
  train('return-lines', '2025-06-02', terminal, shanghai, {railLines: [` ${lineNames[0]} `, lineNames[1]]}),
  train('first-lines', '2025-06-01', shanghai, terminal, {railLines: [...lineNames.slice(0, 5), lineNames[0], '']}),
];
const railLineResult = achievements.build(railLineTrips);
const railLineGoal = railLineResult.atlas.find(item => item.id === 'rail-lines');
assert.equal(railLineGoal.value, '26 条线路', '同一线路重复乘坐或列出多次均只计一次');
assert.equal(railLineGoal.page, 'rail-lines');
assert.equal(achievements.nextMilestone('rail-lines', 26), 30);
const firstRailLine = railLineResult.entries['rail-lines'].find(item => item.name === lineNames[0]);
assert.equal(firstRailLine.count, 2, '图鉴记录每条线路的乘坐次数');
assert.deepEqual(firstRailLine.trips.map(event => event.tripId), ['first-lines', 'return-lines'],
  '图鉴保留往返行程，同一段行程中重复列出线路只计一次');
assert.deepEqual(railLineGoal.history.map(({threshold}) => threshold), [25, 20, 15, 10, 5]);
assert.deepEqual(railLineResult.unlocked.filter(item => item.category === 'rail-lines').map(item => [item.tripId, item.threshold]),
  [['first-lines', 5], ['more-lines', 25]], '按行程时间解锁档位，重复行程不触发里程碑');
assert.deepEqual(awardTrips('似曾相识'), ['second', 'before-transfer']);
assert.deepEqual(goal('same-journey').serviceHistory.map(group => [group.service, group.trips.map(event => event.tripId)]),
  [['G100', ['before-transfer', 'second', 'first']]], '同车次合并首次和重复次数，单独一次的逆向行程不进入列表');
assert.deepEqual(awardTrips('铁路末端'), ['first', 'second', 'longest', 'before-transfer']);
assert.equal(goal('terminal-stations').items.find(item => item.name === '青岛').count, 4);
assert.deepEqual(awardTrips('同站异名'), ['after-transfer'], '不同城市的车站仍可匹配 30 分钟内的换乘');
assert.deepEqual(goal('different-stations').history[0].related.map(event => event.tripId),
  ['before-transfer', 'after-transfer'], '换乘详情可追溯两段行程');
assert.deepEqual(goal('familiar-train').best.related.map(event => event.tripId),
  ['first', 'second', 'longest', 'before-transfer'], '同车次纪录保留每次乘坐的行程');
assert.deepEqual(awardTrips('有备无患'), ['diversion']);
assert.equal(goal('turnback').lit, false);
assert.equal(atlas.counts.country, 2, '中国预置，其后回国不增加国家数');
assert.equal(atlas.entries.country.find(entry => entry.name === '中国').count, 2, '回国只增加打卡次数');
assert.deepEqual(awardTrips('国家巡礼'), ['diversion']);
assert.deepEqual(goal('seat-grid').items.filter(item => item.count).map(item => item.name), ['第 18 排', 'F 座']);

const lanxi = place('兰溪', '兰溪');
const foshan = place('佛山', '佛山');
const songjiang = place('松江', '上海');
const stationAwards = achievements.build([
  train('lanxi-departure', '2025-04-01', lanxi, shanghai, {
    departureTime: '07:08',
  }),
  train('two-forgotten-stations', '2024-05-13', songjiang, place('嘉善', '嘉兴'), {
    railAchievements: {'forgotten-corners': {details: ['松江 · 拆除', '嘉善 · 改造中'], atArrival: true}},
  }),
  train('lanxi-arrival', '2025-04-02', shanghai, lanxi, {
    arrivalTime: '18:31',
  }),
  train('unmarked-trip', '2026-07-02', shanghai, foshan, {railLines: ['峰福线', '外南线']}),
  train('marked-trip', '2023-08-29', shanghai, foshan, {railAchievements: {
    'unique-scenery': {details: ['峰福线 · 横峰-福州']},
    'forgotten-scenery': {details: ['外南线 · 延平西-延平东']},
  }}),
], [], [
  {id: 'A', name: '兰溪', maxDailyCalls: 2, ranks: {calls: 200}},
  {id: 'B', name: shanghai.name, maxDailyCalls: 100, ranks: {calls: 1, reach: 1}},
  {id: 'C', name: '佛山', maxDailyCalls: 3, ranks: {calls: 300, threeHours: 1}},
]);
const stationHistory = id => stationAwards.atlas.find(item => item.id === id).history;
assert.deepEqual(stationHistory('forgotten-corners').map(({event}) => event.tripId),
  ['two-forgotten-stations'], '只使用从工作表读取的达成记录');
assert.match(stationHistory('forgotten-corners')[0].detail, /松江.*嘉善/);
assert.deepEqual(stationHistory('lonely-stations').map(({event}) => [event.tripId, event.when.time]),
  [['lanxi-arrival', '18:31'], ['lanxi-departure', '07:08']], '保留对应的上车或下车时间');
const topStations = stationAwards.atlas.find(item => item.id === 'top-stations');
assert.deepEqual(topStations.items.map(item => item.name), [shanghai.name, '佛山'], '同一车站的多个第一名只收集一次');
assert.ok(topStations.history[0].isUpgrade, '打卡全部榜首后进阶');
for (const id of ['unique-scenery', 'forgotten-scenery']) {
  assert.deepEqual(stationHistory(id).map(({event}) => event.tripId), ['marked-trip'], '线路成就读取行程标记');
}

const taihangGoal = trips => achievements.build(trips).atlas.find(item => item.id === 'taihang-passes');
const excluded = train('excluded-boundaries', '2026-11-01', place('榆次', '晋中'), place('石家庄', '石家庄'),
  {railStops: ['榆次', '太原', '石家庄', '下花园北']});
const through = train('through-stations', '2026-11-02', place('太原', '太原'), place('石家庄', '石家庄'),
  {railStops: ['太原东', '阳泉北', '井陉北']});
assert.equal(taihangGoal([excluded]).value, '0 / 8', '排除指定端点及区间外车站');
assert.equal(taihangGoal([excluded, through]).items.find(item => item.name === '井陉').count, 1, '途经多座站只打卡一次');
const completedTaihang = taihangGoal([through,
  ...['济源', '月山', '壶关', '磁山', '涞源', '灵丘', '怀来'].map((name, index) =>
    train(`pass-${index}`, `2026-11-1${index}`, place(name, name), shanghai)),
]);
assert.equal(completedTaihang.value, '8 / 8');
assert.equal(completedTaihang.lit, true);
assert.equal(completedTaihang.history[0].event.tripId, 'pass-6');

const poles = achievements.build([
  train('domestic', '2025-04-01', place('国内甲', '甲', '中国', {coordinates: [120, 30]}),
    place('国内乙', '乙', '中国', {coordinates: [118, 36]})),
  train('abroad', '2025-04-02', place('境外甲', '甲', 'Japan', {coordinates: [140, 40]}),
    place('境外乙', '乙', 'Japan', {coordinates: [141, 42]})),
]);
assert.equal(poles.atlas.find(item => item.id === 'rail-pole-east').best.detail, '国内甲 · 120.00°E');
assert.equal(poles.atlas.find(item => item.id === 'rail-pole-north').best.detail, '国内乙 · 36.00°N');
assert.equal(poles.atlas.find(item => item.id === 'all-pole-east').best.detail, '境外乙 · 141.00°E');

const cityPair = achievements.build([
  ...Array.from({length: 25}, (_, i) => i % 2
    ? train(`return-${i}`, '2025-05-01', terminal, shanghai)
    : {id: `outbound-${i}`, mode: 'air', date: '2025-05-01', origin: place('浦东', '上海市', 'China'),
      destination: place('胶东', '青岛市', 'China')}),
  ...Array.from({length: 5}, (_, i) => train(`other-pair-${i}`, '2025-04-01', shanghai, place('杭州东', '杭州'))),
  ...Array.from({length: 26}, (_, i) => train(`same-city-${i}`, '2025-05-01', shanghai, place('上海南', '上海市'))),
]);
const frequentPair = cityPair.atlas.find(item => item.id === 'frequent-city-pair');
assert.equal(frequentPair.best.related.length, 25, '来回方向和两种交通方式合并，市内行程不计');
assert.deepEqual(frequentPair.history.map(({threshold, count}) => [threshold, count]),
  [[20, 1], [15, 1], [10, 1], [5, 2], [3, 2]]);
assert.equal(cityPair.unlocked.filter(item => item.title === '往来频繁').length, 1);

const daytimeSleeper = (id, departureTime, arrivalTime, fields = {}) =>
  train(id, '2025-06-01', shanghai, terminal, {cabin: '硬卧', departureTime, arrivalTime, ...fields});
const sleeperTrips = achievements.build([
  daytimeSleeper('starts-at-six', '06:00', '10:00'),
  daytimeSleeper('ends-at-midnight', '19:00', '00:00', {arrivalDate: '2025-06-02'}),
  daytimeSleeper('crosses-midnight', '19:00', '00:01', {dayOffset: 1}),
  daytimeSleeper('starts-too-early', '05:59', '11:00'),
  daytimeSleeper('runs-overnight', '19:00', '06:00', {arrivalDate: '2025-06-02'}),
  daytimeSleeper('seat-only', '08:00', '11:00', {cabin: '硬座'}),
  daytimeSleeper('missing-time', null, '11:00'),
]);
assert.deepEqual(sleeperTrips.unlocked.filter(item => item.title === '颠倒睡眠').map(item => item.tripId),
  ['starts-at-six', 'ends-at-midnight']);

const flight = (id, arrivalTime, destinationOffset, fields = {}) => ({
  id, mode: 'air', date: '2025-06-01', arrivalDate: '2025-06-02', departureTime: '23:00', arrivalTime,
  origin: place('浦东', '上海', 'China', {utcOffset: 'UTC+8'}),
  destination: place('目的地机场', '目的地', 'Other', {utcOffset: destinationOffset}), ...fields,
});
const sleep = achievements.build([
  daytimeSleeper('seated-all-night', '21:00', '06:00', {cabin: '硬座', dayOffset: 1}),
  daytimeSleeper('already-after-midnight', '00:01', '07:00', {cabin: '硬座'}),
  daytimeSleeper('sleeper-all-night', '21:00', '06:00', {dayOffset: 1}),
  flight('lands-after-six-origin', '05:05', 'UTC+7'),
  flight('lands-before-six-origin', '06:15', 'UTC+9'),
  flight('departure-zone-dst', '10:00', 'UTC+0', {
    date: '2025-03-08', arrivalDate: '2025-03-09',
    origin: place('纽约机场', '纽约', 'United States', {utcOffset: 'UTC-5', timezone: 'America/New_York'}),
  }),
]);
assert.deepEqual(sleep.unlocked.filter(item => item.title === '睡眠不佳').map(item => item.tripId).sort(),
  ['departure-zone-dst', 'lands-after-six-origin', 'seated-all-night']);
const midnightBell = sleep.atlas.find(item => item.id === 'night');
assert.equal(midnightBell.title, '夜半钟声');
assert.equal(midnightBell.theme, 'fun');

const fullDayTrips = achievements.build([
  daytimeSleeper('exact-workday', '09:00', '17:00'),
  daytimeSleeper('starts-too-late', '09:01', '17:00'),
  daytimeSleeper('ends-too-early', '08:00', '16:59'),
  daytimeSleeper('covers-next-day', '18:00', '17:00', {dayOffset: 1}),
  flight('covers-in-origin-zone', '16:30', 'UTC+7', {departureTime: '09:00', arrivalDate: '2025-06-01'}),
  flight('falls-short-in-origin-zone', '17:30', 'UTC+9', {departureTime: '09:00', arrivalDate: '2025-06-01'}),
]);
assert.deepEqual(fullDayTrips.unlocked.filter(item => item.title === '度日如年').map(item => item.tripId).sort(),
  ['covers-in-origin-zone', 'covers-next-day', 'exact-workday']);

const modelTrip = (id, model, vehicleNumber) =>
  train(id, '2025-06-01', shanghai, terminal, {model, vehicleNumber});
const rollingStock = achievements.build([
  modelTrip('seated-deck', 'SYZ25K'), modelTrip('old-deck', 'S25K'),
  modelTrip('jiangnan-1', 'RZ125K'), modelTrip('jiangnan-1-repeat', 'RZ125K'),
  modelTrip('jiangnan-2', 'RZ225K'), modelTrip('jiangnan-2-repeat', 'RZ225K'),
  modelTrip('wrong-vehicle', 'CR400BF-G', 21),
  modelTrip('first-gauge', 'CR400BF-G', 31), modelTrip('second-gauge', 'CR400BF-G', '0051'),
  modelTrip('third-gauge', 'CR400AF-G', '0021'),
  modelTrip('prototype-vehicle', 'CR400BF', 305),
  {...modelTrip('wrong-prototype-field', 'CR400AF'), service: '0207'},
  modelTrip('prototype-af-vehicle', 'CR400AF', 207),
  modelTrip('25dt', 'YW25DT'), modelTrip('nonsuffix', 'YW25DT2'),
], [{model: 'CR300AF'}, {model: 'CR300AF-H'}, {model: 'CR300BF'}]);
const stockGoal = id => rollingStock.atlas.find(item => item.id === id);
assert.deepEqual(stockGoal('double-decker').history.map(record => record.event.tripId), ['seated-deck']);
assert.deepEqual(stockGoal('dream-road').history.map(record => record.event.tripId), ['25dt']);
assert.equal(stockGoal('colorful-coaches').value, '2 / 6');
assert.equal(stockGoal('colorful-coaches').lit, false);
assert.equal(stockGoal('first-train-jiangnan').value, '4 次 · 进阶');
assert.deepEqual(stockGoal('first-train-jiangnan').history.filter(row => row.isUpgrade).map(row => row.event.tripId),
  ['jiangnan-2'], '最后一项首次打卡才进阶，重复乘坐依然只计普通达成');
assert.equal(stockGoal('variable-gauge-emu').value, '3 次 · 进阶', '同车型同车号才计入，兼容整数车号的前导零');
assert.deepEqual(stockGoal('revival-prototypes').history.map(record => record.event.tripId),
  ['prototype-af-vehicle', 'prototype-vehicle'], 'CR400AF 的 0207 按车号匹配');
assert.equal(stockGoal('series-CR300A').value, '0 / 2');
assert.equal(stockGoal('series-CR300').value, '0 / 3');
console.log('achievement-core: OK');
