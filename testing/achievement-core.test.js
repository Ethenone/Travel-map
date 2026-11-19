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
assert.deepEqual(awardTrips('遍历八方'), ['first', 'longest'], '走过的重复轨道不增加进度');
assert.deepEqual(goal('rail-coverage').history.map(item => item.threshold), [500, 100]);
assert.deepEqual(goal('rail-coverage').history[0].related.map(event => event.tripId), ['first', 'longest']);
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
console.log('achievement-core: OK');
