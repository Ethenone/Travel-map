(function (root, factory) {
  const api = factory();
  if (typeof module === 'object' && module.exports) module.exports = api;
  else root.TravelAchievements = api;
})(typeof globalThis !== 'undefined' ? globalThis : this, function () {
  'use strict';

  const milestones = {
    city: [1, 5, 10, 50, 100],
    station: [1, 5, 10, 50, 100],
    airport: [1, 5, 10, 50, 100],
    'train-model': [1, 5, 10, 50, 100],
    'aircraft-model': [1, 5, 10, 50, 100],
    airline: [1, 5, 10, 50, 100],
    country: [1, 2, 3, 4],
  };
  const categories = {
    city: {title: '城市巡礼', unit: '座城市', icon: 'buildings'},
    station: {title: '车站巡礼', unit: '座车站', icon: 'train-front'},
    airport: {title: '机场巡礼', unit: '座机场', icon: 'airplane'},
    'train-model': {title: '列车图鉴', unit: '种车型', icon: 'train-lightrail-front'},
    'aircraft-model': {title: '机型图鉴', unit: '种机型', icon: 'airplane-engines'},
    airline: {title: '航司图鉴', unit: '家航司', icon: 'airplane-engines'},
    country: {title: '国家巡礼', unit: '个国家', icon: 'globe2'},
  };
  const themes = {
    milestone: {title: '里程碑', icon: 'flag'},
    challenge: {title: '挑战记录', icon: 'lightning-charge'},
    collection: {title: '图鉴收集', icon: 'collection'},
    geography: {title: '巡游四方', icon: 'globe-asia-australia'},
    fun: {title: '趣味旅程', icon: 'stars'},
  };
  const clean = value => String(value ?? '').trim();
  const china = value => ['China', '中国', 'Hong Kong (China)'].includes(clean(value));
  const cityName = place => {
    const value = clean(place?.city);
    if (value === '香港特别行政区' || value === '香港') return '香港';
    return china(place?.country) ? value.replace(/市$/, '') : value;
  };
  const countryKey = place => china(place?.country) ? '中国' : clean(place?.country);
  const flightCountry = place => ['China', '中国'].includes(clean(place?.country)) ? '中国' : clean(place?.country);
  const operatorRoster = ['哈局', '沈局', '京局', '太局', '呼局', '郑局', '武局', '西局', '济局',
    '上局', '南局', '广铁', '宁局', '成局', '昆局', '兰局', '乌局', '青藏公司', '港铁', '广东城际'];
  const capitalCities = ['北京', '天津', '上海', '重庆', '石家庄', '太原', '呼和浩特', '沈阳', '长春', '哈尔滨',
    '南京', '杭州', '合肥', '福州', '南昌', '济南', '郑州', '武汉', '长沙', '广州', '南宁', '海口',
    '成都', '贵阳', '昆明', '拉萨', '西安', '兰州', '西宁', '银川', '乌鲁木齐', '香港', '澳门', '台北'];
  const moment = (trip, arrival = false) => {
    const day = clean((arrival ? trip.arrivalDate : trip.departureDate) || trip.date);
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(day);
    if (!match) return Number.NEGATIVE_INFINITY;
    const clock = clean(arrival ? trip.arrivalTime : trip.departureTime);
    const parts = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clock);
    const minutes = parts ? Number(parts[1]) * 60 + Number(parts[2]) + Number(parts[3] || 0) / 60 : 12 * 60;
    const zoneMinutes = offsetMinutes((arrival ? trip.destination : trip.origin)?.utcOffset) ?? 0;
    return Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 0, minutes) - zoneMinutes * 60000;
  };
  const when = (trip, arrival = false) => ({
    date: clean((arrival ? trip.arrivalDate : trip.departureDate) || trip.date) || null,
    time: clean(arrival ? trip.arrivalTime : trip.departureTime) || null,
    zone: clean((arrival ? trip.destination : trip.origin)?.utcOffset) || null,
  });
  const repeatedService = value => {
    const match = /^([A-Za-z]*)(\d)\2{3}$/.exec(clean(value).toUpperCase());
    return match ? match[0] : null;
  };
  const collectionSpecs = [
    {prefix: 'CRH380A', title: 'CRH380A 全收集'},
    {prefix: 'CRH380B', title: 'CRH380B 全收集'},
    {prefix: 'CR400AF', title: 'CR400AF 全收集'},
    {prefix: 'CR400BF', title: 'CR400BF 全收集'},
    {prefix: 'CRH380', title: 'CRH380 全收集'},
    {prefix: 'CRH1', title: 'CRH1 全收集'},
    {prefix: 'CRH2', title: 'CRH2 全收集'},
    {prefix: 'CRH3', excludePrefix: 'CRH380', title: 'CRH3 全收集'},
    {prefix: 'CRH5', title: 'CRH5 全收集'},
    {prefix: 'CRH6', title: 'CRH6 全收集'},
  ];
  const isMilestone = (category, count) => milestones[category].includes(count) ||
    (category === 'country' ? count > 4 && Number.isInteger(count) : count > 100 && count % 50 === 0);
  const nextMilestone = (category, count) =>
    milestones[category].find(value => value > count) ?? (category === 'country' ? count + 1 : 100 + 50 * (Math.floor((count - 100) / 50) + 1));
  const achievementOrder = [...Object.keys(milestones), 'consecutive', 'collection'];
  const groupUnlocked = items => achievementOrder.map(category => ({
    category,
    items: items.filter(item => item.category === category).sort((a, b) =>
      a.stamp === b.stamp ? a.order - b.order || (a.threshold || 0) - (b.threshold || 0) : a.stamp - b.stamp).reverse(),
  })).filter(group => group.items.length);

  const byTime = (a, b) => a.stamp - b.stamp || a.order - b.order || a.slot - b.slot;
  const positive = value => Number.isFinite(value) && value > 0;
  const tripEvent = (trip, order, arrival = false) => ({
    trip, tripId: trip.id, order, stamp: moment(trip, arrival), when: when(trip, arrival), slot: 0,
  });
  const levels = (values, step = 0) => ({values, step});
  function thresholds(targets, value) {
    const reached = targets.values.filter(threshold => threshold <= value);
    if (targets.step && reached.length === targets.values.length) {
      for (let next = reached.at(-1) + targets.step; next <= value; next += targets.step) reached.push(next);
    }
    return reached;
  }

  const number = value => new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1}).format(value);
  function formatValue(value, unit) {
    if (unit === 'elapsed') {
      const hours = Math.floor(value / 60);
      return `${Math.floor(hours / 24)} 天 ${hours % 24} 小时`;
    }
    if (unit === 'duration') {
      const minutes = Math.round(value);
      return `${Math.floor(minutes / 60)} 小时${minutes % 60 ? ` ${minutes % 60} 分` : ''}`;
    }
    return `${number(value)}${unit ? ` ${unit}` : ''}`;
  }

  function makeAtlas({starts, ends, events, firstVisits, collections}) {
    const atlas = [];
    const unlocked = [];
    const append = (spec, state, awards = []) => {
      atlas.push({...spec, ...state});
      const byTrip = new Map();
      for (const entry of awards) {
        const {event, detail, threshold} = entry;
        if (!event?.tripId) continue;
        byTrip.set(event.tripId, {
          category: spec.category || spec.id, theme: spec.theme, type: spec.type, title: spec.title,
          detail, threshold, tripId: event.tripId, when: event.when, stamp: event.stamp, order: event.order,
        });
      }
      unlocked.push(...byTrip.values());
    };

    const cumulative = (spec, targets, samples, unit, initial = 0) => {
      let total = initial;
      const history = thresholds(targets, initial).map(threshold => ({threshold, detail: formatValue(threshold, unit)}));
      let nextIndex = history.length;
      for (const [index, event] of samples.entries()) {
        total += event.amount;
        const reached = thresholds(targets, total);
        if (nextIndex >= reached.length) continue;
        const related = samples.slice(0, index + 1);
        for (; nextIndex < reached.length; nextIndex++) {
          const threshold = reached[nextIndex];
          history.push({event, related, threshold, detail: formatValue(threshold, unit)});
        }
      }
      append({...spec, type: 'cumulative'}, {
        lit: history.length > 0, value: formatValue(total, unit), history: history.slice().reverse(),
      }, history);
    };

    const highest = (spec, targets, samples, unit) => {
      let best = null;
      for (const sample of samples) {
        if (!best || sample.amount > best.amount ||
          (sample.amount === best.amount && byTime(sample.event, best.event) < 0)) best = sample;
      }
      const reached = best && targets ? thresholds(targets, best.amount) : [];
      const lit = Boolean(best) && (!targets || reached.length > 0);
      const bestEntry = best ? {
        event: best.event, related: best.related,
        detail: [best.detail, best.display || formatValue(best.amount, unit)].filter(Boolean).join(' · '),
      } : null;
      const history = reached.slice(0, -1).reverse().map(threshold => ({
        threshold,
        detail: `≥ ${formatValue(threshold, unit)}`,
        count: samples.filter(sample => sample.amount >= threshold).length,
      }));
      const value = best ? best.display || formatValue(best.amount, unit) : '—';
      append({...spec, type: 'highest'}, {lit, value, best: lit ? bestEntry : null, history},
        lit ? [bestEntry] : []);
    };

    const achieved = (spec, matches, additionalDetail = {}) => {
      append({...spec, type: 'achieved'}, {
        lit: matches.length > 0, value: formatValue(matches.length, '次'), history: matches.slice().reverse(),
        ...additionalDetail,
      }, matches);
    };

    const collection = (spec, items) => {
      const seen = items.filter(item => item.count > 0);
      const lit = seen.length > 0 && seen.length === items.length;
      const value = `${seen.length} / ${items.length}`;
      const related = lit ? seen.map(item => item.event).sort(byTime) : [];
      const finalEvent = related.at(-1);
      const history = finalEvent ? [{event: finalEvent, related, detail: `已集齐 ${value}`}] : [];
      append({...spec, type: 'collection'}, {lit, value, items, history}, history);
    };

    const matches = (spec, describe, samples = starts) => achieved(spec, samples.flatMap(event => {
      const detail = describe(event.trip, event);
      return detail ? [{event, detail}] : [];
    }));
    const itemCounts = (names, samples, key) => {
      const items = new Map(names.map(name => [name, {name, count: 0}]));
      for (const event of samples) {
        for (const name of new Set(key(event))) {
          const item = items.get(name);
          if (item && item.count++ === 0) item.event = event;
        }
      }
      return [...items.values()];
    };

    const milestone = (id, title, description) => ({id, title, description, theme: 'milestone'});
    const challenge = (id, title, description) => ({id, title, description, theme: 'challenge'});
    const trainStarts = starts.filter(({trip}) => trip.mode === 'train');
    const airStarts = starts.filter(({trip}) => trip.mode === 'air');
    const sample = (source, measure) => source.flatMap(event => {
      const amount = measure(event.trip);
      return positive(amount) ? [{event, amount}] : [];
    });
    const amounts = (source, measure) => sample(source, measure).map(({event, amount}) => ({...event, amount}));
    const kmMilestones = levels([100, 500, 1000, 5000, 10000, 15000], 5000);
    const countMilestones = levels([1, 5, 10, 50, 100, 150], 50);
    const minuteMilestones = levels([1, 5, 10, 50, 100, 150].map(days => days * 1440), 50 * 1440);
    cumulative(milestone('trip-count', '日积月累', '累计火车和飞机出行次数'),
      countMilestones, starts.map(event => ({...event, amount: 1})), '次');
    cumulative(milestone('rail-distance', '行万里路', '累计乘火车里程'),
      kmMilestones, amounts(trainStarts, trip => trip.distanceKm), 'km');
    cumulative(milestone('air-distance', '云游四海', '累计乘飞机里程'),
      levels([1000, 5000, 10000, 20000], 10000), amounts(airStarts, trip => trip.distanceKm), 'km');
    cumulative(milestone('rail-coverage', '遍历八方', '累计走过的不同铁路轨道长度'),
      kmMilestones, amounts(trainStarts, trip => trip.newRailKm), 'km');
    cumulative(milestone('travel-time', '寒来暑往', '累计在路上的时间'),
      minuteMilestones, amounts(starts, trip => trip.durationMinutes), 'elapsed');
    for (const id of ['country', 'city', 'station', 'airport', 'train-model', 'aircraft-model', 'airline']) {
      const {title, unit} = categories[id];
      const description = id === 'country' ? '累计跨国航班到达的不同国家，中国预置为第一个' : `累计打卡的不同${unit.slice(1)}`;
      cumulative({...milestone(id, title, description), category: id,
        page: ['country', 'city', 'station', 'airport'].includes(id) ? id : null},
      levels(milestones[id], id === 'country' ? 1 : 50), firstVisits[id], unit, id === 'country' ? 1 : 0);
    }

    const longRide = levels([360, 720, 1440, 2160], 720);
    highest(challenge('rail-longest', '足迹千里', '最高单次火车里程'),
      levels([500, 1000, 1500, 2000], 500), sample(trainStarts, trip => trip.distanceKm), 'km');
    highest(challenge('air-longest', '一梦万里', '最高单次飞机里程'),
      levels([1000, 5000, 10000, 15000, 20000]), sample(airStarts, trip => trip.distanceKm), 'km');
    highest(challenge('rail-fastest', '急速狂飙', '最高单次火车平均速度'),
      levels([0, 100, 200, 250, 300, 350]), sample(trainStarts, trip => trip.speedKmh), 'km/h');
    highest(challenge('rail-duration', '日月相随', '最高单次火车乘坐时长'),
      longRide, sample(trainStarts, trip => trip.durationMinutes), 'duration');
    highest(challenge('seat-duration', '锻炼身体', '硬座、二等座或经济舱的最长单次乘坐时长'),
      longRide, sample(starts, trip => (trip.mode === 'air' ? trip.cabin === '经济舱' :
        ['硬座', '二等座'].includes(trip.cabin)) ? trip.durationMinutes : null), 'duration');
    highest(challenge('air-duration', '一日三秋', '最高单次飞行时长'),
      levels([180, 360, 720, 1440]), sample(airStarts, trip => trip.durationMinutes), 'duration');
    const {dailyCounts, streaks} = travelDays(starts);
    highest(challenge('travel-streak', '四海漂泊', '连续出发、到达或在路上的最多天数'),
      levels([3, 4, 5], 1), streaks, '天');
    highest(challenge('busy-day', '舟车劳顿', '同一天出发或到达的最多行程数'),
      levels([3, 4, 5], 1), dailyCounts, '次');

    const visits = (category, targets, name, id) => highest(
      challenge(id, name, `单个${categories[category].unit.slice(1)}的最高打卡次数`), targets,
      groupedVisits(events.filter(event => event.category === category), event => event.key, event => event.name), '次');
    visits('city', levels([10, 20, 50, 100, 150], 50), '旅途不止', 'city-most');
    visits('station', levels([10, 20, 50, 100, 150], 50), '旅程起点', 'station-most');
    visits('airport', levels([5, 10, 20, 50, 100], 50), '梦之启程', 'airport-most');

    const short = (value, limit, unit) => positive(value) && value <= limit && formatValue(value, unit);
    matches(challenge('short-duration', '迷你出行', '单次旅程不超过 10 分钟'),
      trip => short(trip.durationMinutes, 10, '分钟'));
    matches(challenge('short-distance', '腹犹果然', '单次旅程不超过 20 km'),
      trip => short(trip.distanceKm, 20, 'km'));
    matches(challenge('short-flight', '大材小用', '单次飞行不超过 200 km'),
      trip => short(trip.distanceKm, 200, 'km'), airStarts);
    const connections = adjacentTrips(starts);
    const sameCity = ({from, to}) => {
      const a = from.trip.destination, b = to.trip.origin;
      const city = cityName(a);
      return city && city === cityName(b) && countryKey(a) === countryKey(b) ? city : null;
    };
    const stayMatches = (id, title, description, qualify) => achieved(challenge(id, title, description),
      connections.flatMap(pair => {
        const city = sameCity(pair);
        return city && qualify(pair) ? [{
          event: pair.to, related: [pair.from, pair.to], detail: `${city} · ${formatValue(pair.minutes, 'duration')}`,
        }] : [];
      }));
    stayMatches('day-visit', '当日探访', '在同一城市停留 6 至 18 小时，且未完整覆盖当地凌晨 00:00 至 06:00',
      ({from, to, minutes}) => minutes >= 360 && minutes <= 1080 && !coversEarlyMorning(from, to));
    stayMatches('short-visit', '极限游玩', '在同一城市停留满 3 小时、未满 6 小时',
      ({minutes}) => minutes >= 180 && minutes < 360);
    const transfers = connections.filter(({from, to}) => from.trip.mode === 'train' && to.trip.mode === 'train');
    const sameStop = ({from, to}) => placeKey(from.trip.destination) === placeKey(to.trip.origin);
    achieved(challenge('fast-transfer', '极限换乘', '同一火车站换乘少于 10 分钟'),
      transfers.filter(pair => sameStop(pair) && pair.minutes < 10).map(({from, to, minutes}) =>
        ({event: to, related: [from, to], detail: `${from.trip.destination.name} · ${formatValue(minutes, '分钟')}`})));
    achieved(challenge('different-stations', '同站异名', '在不同火车站间换乘少于 30 分钟'),
      transfers.filter(pair => !sameStop(pair) && pair.minutes < 30).map(({from, to, minutes}) =>
        ({event: to, related: [from, to], detail: `${from.trip.destination.name} → ${to.trip.origin.name} · ${formatValue(minutes, '分钟')}`})));

    const collectSpec = (id, title, description) => ({id, title, description, theme: 'collection', category: 'collection'});
    for (const series of collections) {
      collection(collectSpec(`series-${series.prefix}`, series.title, '打卡车型列表中的全部同系列车型'),
        series.models.map(({model, visit}) => ({name: model, count: visit?.count || 0, event: visit})));
    }
    collection(collectSpec('operators', '铁路局全收集', '打卡国铁 18 个铁路局集团、港铁和广东城际'),
      itemCounts(operatorRoster, trainStarts, ({trip}) => [trip.operator]));
    const serviceType = service => {
      const value = clean(service).toUpperCase();
      if (/^\d+$/.test(value)) return '纯数字';
      return /^([A-Z])\d+$/.exec(value)?.[1];
    };
    const oldServiceTypes = [...'GDCSZTKY', '纯数字'];
    for (const [version, names] of [['旧版', oldServiceTypes], ['新版', [...oldServiceTypes, ...'XNV']]]) {
      collection(collectSpec(`service-types-${version}`, `车次大全 · ${version}`, `乘坐全部 ${names.length} 类车次`),
        itemCounts(names, trainStarts, ({trip}) => [serviceType(trip.service)]));
    }
    const trainMatch = (id, title, description, describe) =>
      matches(collectSpec(id, title, description), describe, trainStarts);
    trainMatch('tourist-train', '流浪车箱', '乘坐 Y 字头旅游列车',
      trip => /^Y\d+$/i.test(trip.service) && trip.service);
    trainMatch('ordinary-train', '慢慢旅途', '乘坐四位纯数字车次',
      trip => /^\d{4}$/.test(trip.service) && trip.service);
    trainMatch('temporary-train', '临时补充', '乘坐 L 字头临时列车',
      trip => /^L\d+$/i.test(trip.service) && trip.service);
    trainMatch('maintenance-train', '顺风班车', '乘坐五位纯数字车次',
      trip => /^\d{5}$/.test(trip.service) && trip.service);
    trainMatch('extra-car', '临时加车', '乘坐标为加车的车厢',
      trip => /^加\s*\d+\s*车/.test(clean(trip.seat)) && trip.seat);

    for (const [id, title, model, vehicle] of [
      ['winter-olympics', '瑞雪迎春', 'CR400BF-C', '5162'],
      ['asian-games', '润泽江南', 'CR400BF-Z', '0524'],
      ['hot-axle', '轴温过高', 'CR400BF', '5033'],
      ['permanent-magnet', '永磁动力', 'CRH380AN'],
      ['vibrant-express', '动感之旅', 'CRH380A-HK'],
      ['double-decker', '高瞻远瞩', 'S25K'],
    ]) {
      const label = [model, vehicle].filter(Boolean).join(' · ');
      trainMatch(id, title, `乘坐 ${label}`, trip =>
        trip.model === model && (!vehicle || vehicleNumber(trip) === vehicle) && label);
    }
    const sleeperModels = ['CR400AF-AE', 'CRH1E', 'CRH2E', 'CRH5E'];
    const dreamTrips = itemCounts(sleeperModels, trainStarts, ({trip}) => [trip.model]);
    const dreamBerths = itemCounts(sleeperModels, trainStarts, ({trip}) => trip.cabin === '动卧' ? [trip.model] : []);
    const seenDreamTrips = dreamTrips.filter(item => item.count > 0).map(item => item.event).sort(byTime);
    const dreamHistory = [];
    if (seenDreamTrips.length) dreamHistory.push({event: seenDreamTrips[0], detail: '乘坐任一种卧铺高铁'});
    if (seenDreamTrips.length === sleeperModels.length) {
      dreamHistory.push({event: seenDreamTrips.at(-1), related: seenDreamTrips, detail: '集齐全部四种卧铺高铁'});
      if (dreamBerths.every(item => item.count > 0)) {
        const related = dreamBerths.map(item => item.event).sort(byTime);
        dreamHistory.push({event: related.at(-1), related, detail: '四种卧铺高铁均乘坐过动卧'});
      }
    }
    append({...collectSpec('sleeper-series', '梦之旅程', '依次完成首次乘坐、全车型乘坐和全车型动卧'), type: 'cumulative'}, {
      lit: dreamHistory.length > 0, value: `${dreamHistory.length} / 3 阶`, history: dreamHistory.slice().reverse(),
      items: dreamTrips.map((item, i) => ({...item, extra: `动卧 ${dreamBerths[i].count} 次`})),
    }, dreamHistory);
    collection(collectSpec('longitudinal-sleeper', '纵向动卧', '乘坐车号 2463、2464 和 2465 的 CRH2E'),
      itemCounts(['2463', '2464', '2465'], trainStarts, ({trip}) => trip.model === 'CRH2E' ? [vehicleNumber(trip)] : []));
    const secondClassSeats = [...Array.from({length: 18}, (_, i) => `第 ${i + 1} 排`), ...[...'ABCEF'].map(letter => `${letter} 座`)];
    collection(collectSpec('seat-grid', '矩阵填空', '坐遍二等座第 1 至 18 排和 A、B、C、E、F 座'),
      itemCounts(secondClassSeats, trainStarts, ({trip}) => {
        const seat = secondClassSeat(trip);
        return seat ? [`第 ${seat.row} 排`, `${seat.letter} 座`] : [];
      }));

    const geography = (id, title, description) => ({id, title, description, theme: 'geography'});
    const stopsIn = (trip, valid) => [trip.origin, trip.destination].filter(place => valid(place, trip)).map(place => place.name);
    const terminalStations = ['北京北', '延庆', '青岛', '珲春', '烟台', '荣成', '连云', '珠海', '营口', '厦门', '北京丰台', '香港西九龙'];
    const airportStations = ['大兴机场', '正定机场', '上海虹桥', '青岛机场', '观音机场', '白云机场北', '白云机场南', '深圳机场',
      '天河机场', '新郑机场', '吴圩机场', '美兰', '凤凰机场', '博鳌', '潮汕机场', '双流机场', '天府机场',
      '龙洞堡', '江北机场', '米林机场', '龙嘉', '河东机场', '吐鲁番北', '中川机场', '阜阳西', '三女河', '香格里拉'];
    const borderStations = ['阿拉山口', '二连', '满洲里', '绥芬河', '丹东', '崇左', '磨憨'];
    const stationChallenge = (spec, names, eligible = () => true) => {
      const matchNames = trip => stopsIn(trip, place => names.includes(place?.name) && eligible(place, trip));
      const normal = trainStarts.flatMap(event => {
        const detail = [...new Set(matchNames(event.trip))].join(' · ');
        return detail ? [{event, detail}] : [];
      });
      const items = itemCounts(names, trainStarts, ({trip}) => matchNames(trip));
      const completed = items.every(item => item.count > 0);
      const related = completed ? items.map(item => item.event).sort(byTime) : [];
      const final = related.at(-1);
      const upgrade = final ? {event: final, related, detail: '全打卡 · 进阶达成', isUpgrade: true} : null;
      append({...spec, type: 'achieved'}, {
        lit: normal.length > 0, value: `${normal.length} 次${completed ? ' · 进阶' : ''}`,
        history: [...normal, ...(upgrade ? [upgrade] : [])].reverse(), items,
      }, upgrade ? [...normal, {...upgrade, detail: `${normal.find(match => match.event === final).detail} · ${upgrade.detail}`}] : normal);
    };
    stationChallenge(geography('terminal-stations', '铁路末端', '打卡永久尽头式车站，全部打卡后进阶'),
      terminalStations, (place, trip) => place.name !== '北京丰台' || /^[GDC]\d+$/i.test(trip.service));
    stationChallenge(geography('airport-stations', '空铁联运', '打卡机场火车站，全部打卡后进阶'), airportStations);
    stationChallenge(geography('border-stations', '异域风情', '打卡国内口岸车站，全部打卡后进阶'), borderStations);
    const stationMatch = (id, title, name) =>
      matches(geography(id, title, `打卡${name}站`),
        trip => stopsIn(trip, place => place?.name === name).length > 0 && name, trainStarts);
    stationMatch('lanxi', '青空若现', '兰溪');
    stationMatch('tianyahaijiao', '天涯海角', '天涯海角');
    stationMatch('song', '宋', '宋');
    stationMatch('mangya', '渺无人烟', '茫崖');
    matches(geography('international-rail', '单车问边', '乘坐来往中国内地与境外的列车（含香港）'), trip => {
      const from = railBorderSide(trip.origin), to = railBorderSide(trip.destination);
      return from && to && from !== to && `${trip.origin.name} → ${trip.destination.name}`;
    }, trainStarts);
    const stationCollection = (id, title, description, names) => collection(geography(id, title, description),
      itemCounts(names, trainStarts, ({trip}) => stopsIn(trip, place => names.includes(place?.name))));
    stationCollection('sunrise-stations', '其道大光', '集齐东方红和太阳升', ['东方红', '太阳升']);
    stationCollection('literature-stations', '文韬武略', '集齐定西北和镇江南', ['定西北', '镇江南']);
    const poles = [
      {key: 'east', title: '东', station: '抚远', index: 0, sign: 1},
      {key: 'south', title: '南', station: '三亚', index: 1, sign: -1},
      {key: 'west', title: '西', station: '阿克陶', index: 0, sign: -1},
      {key: 'north', title: '北', station: '漠河', index: 1, sign: 1},
    ];
    const endpoints = [...starts.map(event => ({event, place: event.trip.origin})),
      ...ends.map(event => ({event, place: event.trip.destination}))];
    const domesticRailEndpoints = endpoints.filter(({event: {trip}}) =>
      trip.mode === 'train' && countryKey(trip.origin) === '中国' && countryKey(trip.destination) === '中国');
    for (const [scope, label, journeys, points] of [
      ['rail', '火车', '国内火车', domesticRailEndpoints], ['all', '人生', '全部行程', endpoints],
    ]) {
      for (const {key, title, index, sign} of poles) {
        highest(geography(`${scope}-pole-${key}`, `${label}四极·${title}`, `${journeys}出发和到达两端中最${title}的地点`),
          null, points.flatMap(({event, place}) => {
            const coordinate = place?.coordinates?.[index];
            if (!Number.isFinite(coordinate)) return [];
            const direction = index === 0 ? (coordinate >= 0 ? 'E' : 'W') : (coordinate >= 0 ? 'N' : 'S');
            return [{event, amount: sign * coordinate, display: `${Math.abs(coordinate).toFixed(2)}°${direction}`, detail: place.name}];
          }));
      }
    }
    for (const {key, title, station} of poles) stationMatch(`network-pole-${key}`, `路网四极·${title}`, station);
    stationCollection('network-poles', '遍览四极', '集齐抚远、三亚、阿克陶和漠河', poles.map(pole => pole.station));
    collection(geography('capital-cities', '纵横九州', '到达所有省会、自治区首府、直辖市及港澳台北'),
      itemCounts(capitalCities, ends, ({trip}) => [cityName(trip.destination).replace(/市$/, '')]));

    const fun = (id, title, description) => ({id, title, description, theme: 'fun'});
    matches(fun('wall-seat', '一墙障目', '乘坐二等座第 1 排或第 18 排'), trip => {
      const seat = secondClassSeat(trip);
      return seat && [1, 18].includes(seat.row) && trip.seat;
    }, trainStarts);
    matches(fun('overnight', '夕发朝至', '18:00 至午夜出发，次日 06:00 至 10:00 到达的卧铺车或航班'), trip => {
      const from = clockMinutes(trip.departureTime), to = clockMinutes(trip.arrivalTime);
      return (trip.mode === 'air' || sleeper(trip.cabin)) && from >= 1080 && from < 1440 &&
        to >= 360 && to <= 600 &&
        (trip.dayOffset === 1 || dayIndex(trip.arrivalDate) - dayIndex(trip.departureDate) === 1) &&
        `${trip.departureTime} → ${trip.arrivalTime}`;
    });
    matches(fun('night', '夜半钟声', '在当地 01:00 至 05:00 出发或到达'), trip =>
      [trip.departureTime, trip.arrivalTime].filter(time => {
        const minutes = clockMinutes(time);
        return minutes >= 60 && minutes <= 300;
      }).join(' · '));
    matches(fun('consecutive', '千篇一律', '乘坐数字部分为四位相同数字的车次'),
      trip => repeatedService(trip.service), trainStarts);
    matches(fun('short-business', '蹭吃蹭喝', '乘坐不超过 50 km 的商务座'),
      trip => trip.cabin === '商务座' && short(trip.distanceKm, 50, 'km'), trainStarts);
    const repeatedJourneys = repeatJourneyHistory(starts);
    achieved(fun('same-journey', '似曾相识', '同车型或机型、同班次、同起讫点的行程，从第二次起计'),
      repeatedJourneys.awards, {serviceHistory: repeatedJourneys.groups});
    matches(fun('turnback', '中途折返', '乘坐 F 字头折返列车，或乘坐标记为返航的航班'), trip =>
      trip.mode === 'train' ? /^F\d+$/i.test(trip.service) && trip.service : trip.flightStatus?.includes('返航') && '返航');
    matches(fun('diverted', '有备无患', '乘坐标记为备降的航班'),
      trip => trip.flightStatus?.includes('备降') && '备降', airStarts);
    const continuous = starts.slice(1).flatMap((to, index) => {
      const from = starts[index];
      const arrival = when(from.trip, true);
      if (from.trip.mode !== 'train' || to.trip.mode !== 'train' || !clean(to.trip.service) ||
        to.trip.service !== from.trip.service || !sameStop({from, to}) || !arrival.date || arrival.date !== to.when.date) return [];
      if (from.trip.arrivalTime && to.trip.departureTime && moment(from.trip, true) > to.stamp) return [];
      return [{event: to, related: [from, to], detail: `${to.trip.service} · ${to.trip.origin.name}`}];
    });
    achieved(fun('same-service-transfer', '多此一举', '在同一站连续乘坐相同车次'), continuous);
    matches(fun('substitute-seat', '物尽其用', '乘坐代用席'), trip => {
      const cabin = clean(trip.cabin);
      return /^(硬卧代硬座|软卧代软座|(?:二等)?卧代二等座|(?:一等)?卧代一等座)$/.test(cabin) && cabin;
    }, trainStarts);
    const repeatedTargets = levels([2, 3, 5, 10, 15], 5);
    highest(fun('route-variety', '多重选择', '同一对车站间乘坐过的不同车次数，往返合计'),
      repeatedTargets, routeVariety(trainStarts), '种车次');
    highest(fun('frequent-city-pair', '往来频繁', '两个不同城市间的最高出行次数，火车和飞机合计，去程和回程都计入'),
      levels([3, 5, 10, 15], 5), groupedVisits(starts, ({trip}) => cityPairKey(trip),
        ({trip}) => `${cityName(trip.origin)} ↔ ${cityName(trip.destination)}`), '次');
    matches(fun('one-yuan', '1元旅程', '乘坐票价为 1 元的旅程'), trip => trip.oneYuanFare && '1 元');
    highest(fun('familiar-train', '驾轻就熟', '同一车次的最高乘坐次数'),
      repeatedTargets, groupedVisits(trainStarts.filter(({trip}) => clean(trip.service)),
        ({trip}) => clean(trip.service).toUpperCase(), ({trip}) => trip.service), '次');
    matches(fun('short-sleeper', '还没睡够', '乘坐不足 6 小时的卧铺'), trip =>
      sleeper(trip.cabin) && positive(trip.durationMinutes) && trip.durationMinutes < 360 && formatValue(trip.durationMinutes, 'duration'), trainStarts);
    matches(fun('daytime-sleeper', '颠倒睡眠', '整段卧铺行程未与当地 00:00 至 06:00 重叠'), trip =>
      sleeper(trip.cabin) && avoidsEarlyMorning(trip) && `${trip.cabin} · ${trip.departureTime} → ${trip.arrivalTime}`, trainStarts);
    matches(fun('poor-sleep', '睡眠不佳', '非卧铺行程完整覆盖 00:00 至 06:00，航班按起飞地时间'), trip => {
      const air = trip.mode === 'air';
      if (!air && (!clean(trip.cabin) || sleeper(trip.cabin))) return false;
      const range = journeyClockRange(trip);
      return range && includesEarlyMorning(range.from, range.end) && (air ? '起飞地时间 · 00:00–06:00' : '当地时间 · 00:00–06:00');
    });
    return {atlas, unlocked};
  }

  function vehicleNumber(trip) {
    const value = clean(trip.vehicleNumber);
    return /^\d{1,4}$/.test(value) ? value.padStart(4, '0') : value;
  }

  function secondClassSeat(trip) {
    if (trip.cabin !== '二等座') return null;
    const seat = /(?:^|车)\s*(\d{1,2})\s*([ABCEF])(?:号|座)?$/i.exec(clean(trip.seat));
    return seat ? {row: Number(seat[1]), letter: seat[2].toUpperCase()} : null;
  }

  const sleeper = cabin => /^(硬卧|软卧|高级软卧|动卧|[一二]等卧)$/.test(clean(cabin));

  const placeKey = place => clean(place?.code) || `${countryKey(place)}|${clean(place?.name)}`;

  function cityPairKey(trip) {
    const keys = [trip.origin, trip.destination].map(place => {
      const city = cityName(place);
      return city ? JSON.stringify([countryKey(place), city]) : null;
    });
    return keys.every(Boolean) && keys[0] !== keys[1] ? JSON.stringify(keys.sort()) : null;
  }

  function repeatJourneyHistory(starts) {
    const identical = new Map();
    for (const event of starts) {
      const {trip} = event;
      const model = clean(trip.model);
      const service = clean(trip.service).toUpperCase();
      if (!model || !service) continue;
      const key = JSON.stringify([trip.mode, model, service, placeKey(trip.origin), placeKey(trip.destination)]);
      if (!identical.has(key)) identical.set(key, []);
      identical.get(key).push(event);
    }

    const services = new Map();
    const awards = [];
    for (const events of identical.values()) {
      if (events.length < 2) continue;
      const {mode, service} = events[0].trip;
      const key = JSON.stringify([mode, clean(service).toUpperCase()]);
      if (!services.has(key)) services.set(key, {mode, service, trips: []});
      services.get(key).trips.push(...events);
      awards.push(...events.slice(1).map(event => ({event, detail: event.trip.service})));
    }
    const groups = [...services.values()];
    for (const group of groups) group.trips.sort(byTime).reverse();
    groups.sort((a, b) => byTime(b.trips[0], a.trips[0]));
    awards.sort((a, b) => byTime(a.event, b.event));
    return {awards, groups};
  }

  function railBorderSide(place) {
    if (cityName(place) === '香港') return 'outside';
    const country = countryKey(place);
    return country && (country === '中国' ? 'mainland' : 'outside');
  }

  function routeVariety(starts) {
    const routes = new Map();
    for (const event of starts) {
      const {trip} = event;
      const service = clean(trip.service).toUpperCase();
      if (!service || placeKey(trip.origin) === placeKey(trip.destination)) continue;
      const key = JSON.stringify([placeKey(trip.origin), placeKey(trip.destination)].sort());
      if (!routes.has(key)) routes.set(key, {services: new Map(), detail: `${trip.origin.name} ↔ ${trip.destination.name}`});
      const route = routes.get(key);
      if (!route.services.has(service)) {
        route.services.set(service, event);
        route.event = event;
      }
    }
    return [...routes.values()].map(({services, event, detail}) => ({
      event, related: [...services.values()], amount: services.size, detail,
    }));
  }

  function adjacentTrips(starts) {
    return starts.slice(1).flatMap((to, index) => {
      const previous = starts[index];
      const from = tripEvent(previous.trip, previous.order, true);
      if (!from.when.date || !to.when.date || !Number.isFinite(clockMinutes(from.when.time)) ||
        !Number.isFinite(clockMinutes(to.when.time))) return [];
      const minutes = (to.stamp - from.stamp) / 60000;
      return minutes >= 0 ? [{from, to, minutes}] : [];
    });
  }

  function coversEarlyMorning(from, to) {
    const startLocal = dayIndex(from.when.date) * 1440 + clockMinutes(from.when.time);
    const endLocal = dayIndex(to.when.date) * 1440 + clockMinutes(to.when.time);
    return includesEarlyMorning(startLocal, endLocal);
  }

  function includesEarlyMorning(from, end) {
    const midnight = Math.ceil(from / 1440) * 1440;
    return end >= midnight + 360;
  }

  function offsetMinutes(value) {
    const zone = /^(?:UTC|GMT)(?:([+-])(\d{1,2})(?::(\d{2}))?)?$/.exec(clean(value));
    if (!zone) return null;
    if (!zone[1]) return 0;
    return (zone[1] === '+' ? 1 : -1) * (Number(zone[2]) * 60 + Number(zone[3] || 0));
  }

  function journeyClockRange(trip) {
    const from = clockMinutes(trip.departureTime);
    const to = clockMinutes(trip.arrivalTime);
    if (!(from >= 0 && from < 1440 && to >= 0 && to <= 1440)) return null;
    const departureDay = dayIndex(trip.departureDate || trip.date);
    const dateOffset = dayIndex(trip.arrivalDate) - departureDay;
    const dayOffset = Number.isFinite(dateOffset) ? dateOffset : (trip.dayOffset ?? Number(to < from));
    let end = to + dayOffset * 1440;
    if (trip.mode === 'air') {
      const arrivalOffset = offsetMinutes(trip.destination?.utcOffset);
      let departureZoneOffset = offsetMinutes(trip.origin?.utcOffset);
      if (arrivalOffset === null || departureZoneOffset === null) return null;
      // Use the departure city's offset at arrival, in case its clocks change during the flight.
      if (Number.isFinite(departureDay) && trip.origin.timezone) {
        const arrivalStamp = (departureDay * 1440 + end - arrivalOffset) * 60000;
        try {
          const formatter = new Intl.DateTimeFormat('en-US', {
            timeZone: trip.origin.timezone, timeZoneName: 'longOffset',
          });
          const offset = formatter.formatToParts(arrivalStamp).find(part => part.type === 'timeZoneName')?.value;
          departureZoneOffset = offsetMinutes(offset) ?? departureZoneOffset;
        } catch (error) {
          if (!(error instanceof RangeError)) throw error;
        }
      }
      end += departureZoneOffset - arrivalOffset;
    }
    return end > from ? {from, end} : null;
  }

  function avoidsEarlyMorning(trip) {
    const range = journeyClockRange(trip);
    // A trip may start at 06:00 or finish at midnight without overlapping the window.
    return range && range.from >= 360 && range.end <= 1440;
  }

  const dayIndex = day => day ? Date.parse(`${day}T00:00:00Z`) / 86400000 : NaN;
  const isoDay = index => new Date(index * 86400000).toISOString().slice(0, 10);
  function travelDays(starts) {
    const active = new Map();
    const daily = new Map();
    for (const start of starts) {
      const {trip, order} = start;
      const end = tripEvent(trip, order, true);
      const dates = new Map();
      for (const event of [start, end]) {
        const day = dayIndex(event.when.date);
        if (Number.isFinite(day) && !dates.has(day)) dates.set(day, event);
      }
      if (!dates.size) continue;
      for (const [day, event] of dates) {
        if (!daily.has(day)) daily.set(day, []);
        daily.get(day).push(event);
      }
      const days = [...dates.keys()].sort((a, b) => a - b);
      for (let day = days[0]; day <= days.at(-1); day++) {
        const event = dates.get(day) || {...end, when: {date: isoDay(day)}};
        if (!active.has(day)) active.set(day, {event, related: []});
        const bucket = active.get(day);
        if (byTime(event, bucket.event) < 0) bucket.event = event;
        bucket.related.push(event);
      }
    }
    const dailyCounts = [...daily.entries()].map(([day, events]) =>
      ({event: events.sort(byTime).at(-1), related: events, amount: events.length, detail: isoDay(day)}));
    const streaks = [];
    let startDay, previous;
    for (const day of [...active.keys()].sort((a, b) => a - b)) {
      if (day !== previous + 1) {
        if (previous !== undefined) streaks.push(streak(startDay, previous));
        startDay = day;
      }
      previous = day;
    }
    if (previous !== undefined) streaks.push(streak(startDay, previous));
    return {dailyCounts, streaks};

    function streak(start, end) {
      const related = [];
      for (let day = start; day <= end; day++) related.push(...active.get(day).related);
      return {event: active.get(end).event, related: related.sort(byTime), amount: end - start + 1,
        detail: `${isoDay(start)} 至 ${isoDay(end)}`};
    }
  }

  function groupedVisits(events, key, title) {
    const buckets = new Map();
    for (const event of events) {
      const id = key(event);
      if (id === null) continue;
      if (!buckets.has(id)) buckets.set(id, {related: []});
      const bucket = buckets.get(id);
      bucket.related.push(event);
      bucket.event = event;
      bucket.amount = bucket.related.length;
      bucket.detail = title(event);
    }
    return [...buckets.values()];
  }

  function clockMinutes(value) {
    const parts = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(clean(value));
    return parts ? Number(parts[1]) * 60 + Number(parts[2]) + Number(parts[3] || 0) / 60 : NaN;
  }

  function build(trips, trainRoster = []) {
    const events = [];
    const starts = trips.map((trip, order) => tripEvent(trip, order)).sort(byTime);
    const ends = trips.map((trip, order) => tripEvent(trip, order, true)).sort(byTime);
    for (const start of starts) {
      const {trip, order} = start;
      const once = new Set();
      const add = (category, name, key, place, arrival = false) => {
        if (!clean(name) || !clean(key)) return;
        const identity = `${category}\u0000${key}`;
        if (once.has(identity)) return;
        once.add(identity);
        events.push({...tripEvent(trip, order, arrival), category, name: clean(name), key, place, slot: events.length});
      };
      for (const [place, arrival] of [[trip.origin, false], [trip.destination, true]]) {
        const country = countryKey(place);
        if (trip.mode === 'train') add('station', place?.name, `${country}|${clean(place?.name)}`, place, arrival);
        else add('airport', place?.name, clean(place?.code) || `${country}|${clean(place?.name)}`, place, arrival);
        const city = cityName(place);
        add('city', city, `${country}|${city}`, place, arrival);
      }
      if (trip.mode === 'train') {
        add('train-model', trip.model, clean(trip.model), null);
        const service = repeatedService(trip.service);
        if (service) events.push({category: 'service', display: service, tripId: trip.id, order,
          slot: events.length, stamp: moment(trip), when: when(trip)});
      } else {
        add('aircraft-model', trip.model, clean(trip.model), null);
        add('airline', trip.airline, clean(trip.airline), null);
        const from = flightCountry(trip.origin), to = flightCountry(trip.destination);
        if (from && to && from !== to) add('country', to, to, trip.destination, true);
      }
    }
    events.sort(byTime);

    const entries = Object.fromEntries(Object.keys(milestones).map(key => [key, new Map()]));
    entries.country.set('中国', {name: '中国', key: '中国', count: 1, stamp: Number.NEGATIVE_INFINITY, order: -1});
    const firstVisits = Object.fromEntries(Object.keys(milestones).map(key => [key, []]));
    const seenServices = new Set();
    const repeatedServices = [];
    for (const event of events) {
      if (event.category === 'service') {
        if (!seenServices.has(event.display)) {
          seenServices.add(event.display);
          repeatedServices.push(event);
        }
        continue;
      }
      const categoryEntries = entries[event.category];
      const previous = categoryEntries.get(event.key);
      if (previous) {
        previous.count += 1;
        continue;
      }
      categoryEntries.set(event.key, {...event, count: 1});
      firstVisits[event.category].push({...event, amount: 1});
    }
    const collections = collectionSpecs.map(spec => {
      const names = [...new Set(trainRoster.map(row => clean(row.model)).filter(name =>
        name.startsWith(spec.prefix) && (!spec.excludePrefix || !name.startsWith(spec.excludePrefix))))];
      const models = names.map(model => ({model, visit: entries['train-model'].get(model) || null}));
      const seen = models.filter(item => item.visit).length;
      const completed = models.length > 0 && seen === models.length;
      return {...spec, models, seen, total: models.length, completed};
    });
    const {atlas, unlocked} = makeAtlas({starts, ends, events, firstVisits, collections});
    return {
      categories, milestones, entries: Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, [...value.values()]])),
      counts: Object.fromEntries(Object.entries(entries).map(([key, value]) => [key, value.size])),
      unlocked, collections, repeatedServices, atlas,
    };
  }
  return {build, categories, milestones, themes, isMilestone, nextMilestone, groupUnlocked, cityName, moment};
});
