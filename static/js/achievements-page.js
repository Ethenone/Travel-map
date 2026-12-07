(() => {
  'use strict';
  const $ = selector => document.querySelector(selector);
  const api = window.TravelAchievements;
  const state = {data: null, captions: {}, view: null, selected: null, deferredHistory: [],
    trainModels: new Map(), aircraftModels: new Map(), airlines: new Map()};
  const drawer = $('#achievementDrawer');
  const drawerBody = $('#achievementDrawerBody');
  const escapeHtml = value => String(value ?? '').replace(/[&<>"']/g, char => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));
  const safeTripLink = tripId => `TravelAtlasTrips.html?trip=${encodeURIComponent(tripId)}`;
  const displayWhen = when => `${when?.date || '日期未记录'}${when?.time ? ` · ${when.time}` : ''}${when?.zone ? ` ${when.zone}` : ''}`;
  const tier = count => count >= 100 ? 5 : count >= 50 ? 4 : count >= 25 ? 3 : count >= 10 ? 2 : count >= 5 ? 1 : 0;
  const placeLabels = {country: '国家', city: '城市', station: '车站', airport: '机场',
    'rail-lines': '线路', 'train-model': '车型', 'aircraft-model': '机型', airline: '航司'};
  const labelOf = key => placeLabels[key];
  const rarityClasses = {普通: 'common', 稀有: 'rare', 史诗: 'epic', 传说: 'legendary'};
  const shareFormat = new Intl.NumberFormat('zh-CN', {style: 'percent', minimumFractionDigits: 2, maximumFractionDigits: 2});
  const trainModelRarity = row => {
    const model = state.trainModels.get(row.name);
    if (!model) return '';
    const label = model.rarity ? `<span class="model-rarity-badge ${rarityClasses[model.rarity] || ''}">${escapeHtml(model.rarity)}</span>` : '';
    const share = Number.isFinite(model.survivalShare) ? `<span class="meta">现存比例 ${shareFormat.format(model.survivalShare)}</span>` : '';
    return label || share ? `<div class="model-rarity">${label}${share}</div>` : '';
  };
  const englishName = (category, row) => {
    if (category === 'city') return row.place?.cityEn;
    if (category === 'airline') return state.airlines.get(row.name)?.airlineEn;
    return row.place?.nameEn;
  };
  const categoryMeta = (category, row) => {
    const place = row.place || {};
    if (category === 'city') return [place.country, place.province].filter(Boolean).join(' · ');
    if (category === 'station') return [place.province, place.city].filter(Boolean).join(' · ');
    if (category === 'airport') return [place.code, place.city, place.country].filter(Boolean).join(' · ');
    if (category === 'airline') {
      const airline = state.airlines.get(row.name);
      return [airline?.airlineCode, airline?.airlineCountry, airline?.alliance].filter(Boolean).join(' · ');
    }
    if (category === 'aircraft-model') {
      const aircraft = state.aircraftModels.get(row.name);
      return [aircraft?.aircraftType && `机型系列 ${aircraft.aircraftType}`,
        aircraft?.aircraftCompany && `制造商 ${aircraft.aircraftCompany}`].filter(Boolean).join(' · ');
    }
    return '';
  };
  const airlineDetails = airline => {
    if (!airline) return '';
    const logo = airline.allianceLogo ? `<img class="alliance-logo" src="${escapeHtml(airline.allianceLogo)}" alt="" loading="lazy">` : '';
    return `${airline.airlineCountry ? `<span class="meta">${escapeHtml(airline.airlineCountry)}</span>` : ''}
      ${airline.alliance ? `<span class="meta airline-alliance">${logo}<span>${escapeHtml(airline.alliance)}</span></span>` : ''}`;
  };
  const nextThreshold = category => api.nextMilestone(category, state.data.counts[category]);
  const seriesHref = (theme, id) => `#series/${theme}${id ? `/${encodeURIComponent(id)}` : ''}`;
  const railLineHref = key => `#rail-lines/${encodeURIComponent(key)}`;
  const stationHref = key => `#station/${encodeURIComponent(key)}`;
  let stationMetrics = [];
  const isTheme = key => Object.hasOwn(api.themes, key);
  const seriesItems = key => state.data.atlas.filter(item => item.theme === key);
  const litCount = items => items.filter(item => item.lit).length;

  const awardLink = event => event?.tripId
    ? `<a href="${safeTripLink(event.tripId)}">查看行程 <i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>`
    : '';
  function tripEndpoint(label, place, date, time) {
    const name = place?.name || place?.code || '地点未记录';
    const offset = time ? place?.utcOffset : '';
    return `<div class="drawer-trip-endpoint">
      <span class="drawer-trip-label">${label}</span>
      <strong>${escapeHtml(name)}${place?.code && place.code !== name ? ` <span class="drawer-trip-code">${escapeHtml(place.code)}</span>` : ''}</strong>
      <span class="drawer-trip-time"><span>${escapeHtml(date || '日期未记录')}</span>
        <span>${escapeHtml(time || '时间未记录')}${offset ? ` ${escapeHtml(offset)}` : ''}</span></span>
    </div>`;
  }

  function tripHistoryLine(event, result, id) {
    const {trip} = event;
    const departureDate = trip.departureDate || trip.date;
    const arrivalDate = trip.arrivalDate || trip.date;
    const achievementDay = event.when?.date;
    return `<li class="drawer-trip"${id ? ` id="${escapeHtml(id)}" tabindex="-1"` : ''}>
      <div class="drawer-trip-head">
        <div>
          ${result ? `<strong class="drawer-trip-result">${escapeHtml(result)}</strong>` : ''}
          <span class="drawer-trip-service">${trip.mode === 'train' ? '车次' : '航班号'} ${escapeHtml(trip.service || '未记录')}</span>
          ${id || (achievementDay && achievementDay !== departureDate && achievementDay !== arrivalDate)
            ? `<small>达成时间 · ${escapeHtml(displayWhen(event.when))}</small>` : ''}
        </div>
        ${awardLink(event)}
      </div>
      <div class="drawer-trip-route">
        ${tripEndpoint('出发', trip.origin, departureDate, trip.departureTime)}
        <span class="drawer-trip-arrow" aria-hidden="true">→</span>
        ${tripEndpoint('到达', trip.destination, arrivalDate, trip.arrivalTime)}
      </div>
    </li>`;
  }

  function moreHistory(rows, render, unit = '段行程', compact = false) {
    const deferred = compact ? '' : ` data-trip-list="${state.deferredHistory.push({rows, render}) - 1}"`;
    return `<details class="drawer-more-trips"${deferred}>
      <summary>展开其余 ${rows.length} ${unit}</summary><ul class="atlas-history">${compact ? rows.map(render).join('') : ''}</ul>
    </details>`;
  }

  function compactHistoryLine(item) {
    return `<li><div><strong>${escapeHtml(item.detail)}</strong>${
      item.event ? `<small>${escapeHtml(displayWhen(item.event.when))}</small>` : ''
    }</div>${item.count === undefined ? awardLink(item.event) : `<span>${item.count} 次</span>`}</li>`;
  }

  function historyLine(item) {
    const related = [...new Map((item.related || []).map(event => [event.tripId, event])).values()];
    if (related.length > 1) {
      let rows;
      if (related.length > 5) {
        const remaining = related.filter(event => event.tripId !== item.event.tripId);
        rows = `<ul class="atlas-history">${tripHistoryLine(item.event)}</ul>
          ${moreHistory(remaining, event => tripHistoryLine(event))}`;
      } else {
        rows = `<ul class="atlas-history">${related.map(event => tripHistoryLine(event)).join('')}</ul>`;
      }
      return `<li class="drawer-trip-group">
        <strong class="drawer-trip-result">${escapeHtml(item.detail)}</strong>
        ${item.event?.when?.date ? `<small>达成时间 · ${escapeHtml(displayWhen(item.event.when))}</small>` : ''}
        ${rows}
      </li>`;
    }
    if (item.event?.trip) return tripHistoryLine(item.event, item.detail);
    return compactHistoryLine(item);
  }

  function achievementHistory(item, renderLine, compact) {
    if (item.serviceHistory) return serviceHistory(item, compact);
    if (!item.history?.length) return '';
    let visible = item.history;
    let extra = '';
    if (item.type === 'achieved' && item.history.every(entry => entry.event?.trip)) {
      const [latest, ...earlier] = item.history.filter(entry => !entry.isUpgrade);
      if (earlier.length) {
        visible = [...item.history.filter(entry => entry.isUpgrade), latest];
        const unit = earlier.some(entry => entry.related?.length > 1) ? '条记录' : '段行程';
        extra = moreHistory(earlier, renderLine, unit, compact);
      }
    }
    const isRecord = item.type === 'highest' || item.type === 'lowest';
    return `<section class="drawer-section"><h3>${isRecord ? '其他档位' : '达成记录'}</h3>
      <ul class="atlas-history">${visible.map(renderLine).join('')}</ul>${extra}</section>`;
  }

  function achievementBody(item, compact = false) {
    const renderLine = compact ? compactHistoryLine : (entry, index) => item.progress && entry.event?.trip
      ? tripHistoryLine(entry.event, entry.detail, milestoneId(item, index)) : historyLine(entry);
    const collection = item.items?.length ? `<section class="drawer-section"><h3>收集进度</h3><ul class="atlas-collection">${item.items.map(entry =>
      `<li class="${entry.count ? 'collected' : ''}"><span>${escapeHtml(entry.name)}${entry.description ? `<span class="collection-item-description">${escapeHtml(entry.description)}</span>` : ''}</span><small>${entry.count} 次${entry.extra ? ` · ${escapeHtml(entry.extra)}` : ''}</small></li>`).join('')}</ul></section>` : '';
    const best = item.best ? `<section class="drawer-section"><h3>${item.type === 'lowest' ? '最低纪录' : '最高纪录'}</h3><ul class="atlas-history">${renderLine(item.best)}</ul></section>` : '';
    return best + achievementHistory(item, renderLine, compact) + collection;
  }

  const milestoneId = (item, index) => `milestone-${item.id}-${index}`;

  function progressChart(item) {
    if (!item.progress?.points.length && !item.history.length) return '';
    const {initial, points, unit} = item.progress;
    const number = new Intl.NumberFormat('zh-CN', {maximumFractionDigits: 1});
    const shortValue = amount => unit === 'elapsed' ? `${number.format(amount / 1440)} 天` : `${number.format(amount)} ${unit}`;
    const firstDated = points.findIndex(point => Number.isFinite(point.stamp));
    let chart = '';
    if (firstDated >= 0) {
      const dated = points.slice(firstDated);
      const first = dated[0];
      const last = dated.at(-1);
      const baseline = points[firstDated - 1]?.value ?? initial;
      const maximum = Math.max(last.value, 1);
      const x = stamp => first.stamp === last.stamp ? 360 : 14 + 372 * (stamp - first.stamp) / (last.stamp - first.stamp);
      const y = value => 111 - 101 * value / maximum;
      const path = `M 14 ${y(baseline)} ${dated.map(point => `H ${x(point.stamp)} V ${y(point.value)}`).join(' ')} H 386`;
      const valuesByStamp = new Map(dated.map(point => [point.stamp, point.value]));
      const markers = item.history.map(entry => {
        const stamp = entry.event?.stamp;
        if (!valuesByStamp.has(stamp)) return '';
        const value = entry.threshold ?? valuesByStamp.get(stamp);
        return `<circle cx="${x(stamp)}" cy="${y(value)}" r="3.4"><title>${escapeHtml(`${entry.detail} · ${displayWhen(entry.event.when)}`)}</title></circle>`;
      }).join('');
      chart = `<div class="progress-plot"><div class="progress-plot-row"><div class="progress-scale" aria-hidden="true"><span>${escapeHtml(shortValue(last.value))}</span><span>0</span></div>
        <div class="progress-frame"><svg viewBox="0 0 400 121" role="img" aria-label="${escapeHtml(`${first.date} 至 ${last.date}，累计至 ${item.value}`)}">
        <path class="progress-grid" d="M 14 10 H 386 M 14 60.5 H 386 M 14 111 H 386"/>
        <path class="progress-line" d="${path}"/>${markers}</svg>
        <div class="progress-axis"><span>${escapeHtml(first.date)}</span><span>${escapeHtml(first.date === last.date ? '' : last.date)}</span></div></div></div>
        ${firstDated ? `<p class="progress-undated">未记录日期的累计进度 · ${escapeHtml(shortValue(baseline))}</p>` : ''}</div>`;
    }
    const tiers = item.history.map((entry, index) => {
      const label = `<strong>${escapeHtml(entry.detail)}</strong><span>${escapeHtml(entry.event ? displayWhen(entry.event.when) : '初始进度')}</span>`;
      return entry.event?.trip ? `<button type="button" data-milestone="${escapeHtml(milestoneId(item, index))}">${label}</button>` : `<div>${label}</div>`;
    }).reverse().join('');
    return `<section class="drawer-section progress-section"><h3>累计趋势</h3>${chart}${tiers ? `<div class="progress-milestones">${tiers}</div>` : ''}</section>`;
  }

  function serviceHistory(item, compact) {
    const groups = item.serviceHistory;
    if (!groups.length) return '';
    const repeated = new Set(item.history.map(entry => entry.event.tripId));
    return `<section class="drawer-section"><h3>过往行程</h3>${groups.map(group => `
      <div class="drawer-service">
        <h4>${escapeHtml(group.service)} <span>${group.mode === 'train' ? '火车' : '航班'} · ${group.trips.length} 次</span></h4>
        <ul class="atlas-history">${group.trips.map(event => {
          const detail = repeated.has(event.tripId) ? '重复乘坐' : '首次乘坐该行程';
          return compact ? compactHistoryLine({event, detail}) : tripHistoryLine(event, detail);
        }).join('')}</ul>
      </div>`).join('')}</section>`;
  }

  function achievementRow(item) {
    const title = item.lit ? '已点亮' : '未点亮';
    return `<details class="atlas-row${item.lit ? ' lit' : ''}" data-overview-achievement="${escapeHtml(item.id)}">
      <summary class="atlas-row-line">
      <span class="atlas-indicator" title="${title}" aria-label="${title}"></span>
      <span class="atlas-name">${escapeHtml(item.title)}</span><span class="atlas-rarity" aria-hidden="true"></span>
      <span class="atlas-value">${escapeHtml(item.value)}</span><span class="atlas-row-arrow" aria-hidden="true"></span>
      </summary>
      <div class="atlas-inline-content"></div>
    </details>`;
  }

  function renderOverview() {
    $('#achievementView').innerHTML = `<div class="atlas-columns">${Object.entries(api.themes).map(([key, theme]) => {
      const items = seriesItems(key);
      return `<section class="atlas-theme theme-${key}" aria-labelledby="theme-${key}">
        <header><h2 id="theme-${key}"><a class="atlas-theme-link" href="${seriesHref(key)}">
          <span><i class="bi bi-${theme.icon}" aria-hidden="true"></i>${theme.title}</span>
          <span class="atlas-theme-count">${litCount(items)} / ${items.length}<span aria-hidden="true">›</span></span>
        </a></h2></header>
        <div class="atlas-rows">${items.map(achievementRow).join('')}</div>
      </section>`;
    }).join('')}</div>`;
  }

  $('#achievementView').addEventListener('toggle', ({target}) => {
    if (!target.matches('details[data-overview-achievement][open]')) return;
    const content = target.lastElementChild;
    if (content.firstElementChild) return;
    const item = state.data.atlas.find(entry => entry.id === target.dataset.overviewAchievement);
    content.innerHTML = `<p>${escapeHtml(item.description)}</p>
      ${item.page ? `<a class="atlas-inline-place" href="#${item.page}">查看打卡列表 <span aria-hidden="true">↗</span></a>` : ''}
      ${achievementBody(item, true)}`;
  }, true);

  function renderSeries(key) {
    const theme = api.themes[key];
    const items = seriesItems(key);
    const cards = items.map(item => `<a class="series-card${item.lit ? ' lit' : ''}" href="${seriesHref(key, item.id)}"
      data-achievement="${escapeHtml(item.id)}" aria-haspopup="dialog">
      <span class="series-card-top"><span class="series-status"><span class="atlas-indicator" aria-hidden="true"></span>
        ${item.lit ? '已点亮' : '未点亮'}</span><span class="series-card-arrow" aria-hidden="true">↗</span></span>
      <strong class="series-card-name">${escapeHtml(item.title)}</strong>
      <span class="series-card-value">${escapeHtml(item.value)}</span>
    </a>`).join('');
    $('#achievementView').innerHTML = `<section class="series-view theme-${key}" aria-labelledby="seriesTitle">
      <header class="series-heading">
        <div>
          <a class="series-back" href="#overview"><span aria-hidden="true">←</span> 成就图鉴</a>
          <h2 id="seriesTitle">${theme.title}</h2>
        </div>
        <span class="series-progress"><strong>${litCount(items)} / ${items.length}</strong> 已点亮</span>
      </header>
      <div class="series-grid">${cards}</div>
    </section>`;
  }

  const summaryLabels = {cumulative: '当前进度', highest: '最高成绩', lowest: '最低速度', achieved: '达成次数', collection: '收集进度'};

  function renderDrawer(item) {
    if (!item) {
      if (drawer.open) drawer.close();
      state.selected = null;
      return;
    }
    if (drawer.open && state.selected === item.id) return;
    state.selected = item.id;
    drawer.className = `achievement-drawer theme-${item.theme}`;
    $('#achievementDrawerTheme').textContent = api.themes[item.theme].title;
    $('#achievementDrawerTitle').textContent = item.title;
    const caption = state.captions?.[item.theme]?.[item.id]?.caption;
    state.deferredHistory = [];
    drawerBody.innerHTML = `
      ${typeof caption === 'string' && caption.trim() ? `<p class="drawer-caption">${escapeHtml(caption.trim())}</p>` : ''}
      <div class="drawer-summary${item.lit ? ' lit' : ''}">
        <div><span>${summaryLabels[item.type]}</span><strong>${escapeHtml(item.value)}</strong></div>
        <span class="drawer-status">${item.lit ? '已点亮' : '未点亮'}</span>
      </div>
      <section class="drawer-section"><h3>达成条件</h3><p>${escapeHtml(item.description)}</p></section>
      ${item.page ? `<a class="drawer-place-link" href="#${item.page}">查看打卡列表 <span aria-hidden="true">↗</span></a>` : ''}
      ${item.progress ? progressChart(item) : ''}
      ${achievementBody(item)}`;
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
  }

  function renderRailLineDrawer(line) {
    const selection = railLineHref(line.key);
    if (drawer.open && state.selected === selection) return;
    state.selected = selection;
    drawer.className = 'achievement-drawer theme-geography';
    $('#achievementDrawerTheme').textContent = api.categories['rail-lines'].title;
    $('#achievementDrawerTitle').textContent = line.name;
    drawerBody.innerHTML = `<section class="drawer-section rail-line-trips"><h3>全部行程 · ${line.count} 段</h3>
      <ul class="atlas-history">${line.trips.slice().reverse().map(event => tripHistoryLine(event)).join('')}</ul></section>`;
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
  }

  function renderStationDrawer(entry) {
    const selection = stationHref(entry.key);
    if (drawer.open && state.selected === selection) return;
    state.selected = selection;
    drawer.className = 'achievement-drawer theme-geography';
    $('#achievementDrawerTheme').textContent = '车站详情';
    $('#achievementDrawerTitle').textContent = entry.name;
    const ranking = state.data.rankedStation(entry.place);
    const links = ranking ? stationMetrics.map(({key, title, metric, measure, mode}) => {
      const rank = ranking.ranks[key];
      const color = rank === 1 ? ' gold' : rank <= 10 ? ' purple' : rank <= 100 ? ' blue' : '';
      const params = new URLSearchParams({id: ranking.id, metric});
      if (measure !== undefined) params.set('measure', measure);
      if (mode !== undefined) params.set('mode', mode);
      return `<a class="station-rank${color}" href="rail-ranking/stations.html?${escapeHtml(params.toString())}">
        <span>${title}</span><strong>第 ${rank} 名 <i class="bi bi-arrow-up-right" aria-hidden="true"></i></strong></a>`;
    }).join('') : '';
    const meta = categoryMeta('station', entry);
    drawerBody.innerHTML = `<section class="drawer-section"><h3>车站排名</h3>
      ${links ? `<div class="station-ranks">${links}</div>` : '<p>本站暂无铁路排行榜数据。</p>'}
      </section><section class="drawer-section station-visit"><h3>我的打卡</h3>
      <p>${meta ? `${escapeHtml(meta)} · ` : ''}${entry.count} 次打卡</p>
      <p>首次打卡 · ${escapeHtml(displayWhen(entry.when))}</p>
      ${entry.tripId ? `<a href="${safeTripLink(entry.tripId)}">查看首次行程 <span aria-hidden="true">↗</span></a>` : ''}</section>`;
    if (!drawer.open) drawer.showModal();
    drawer.scrollTop = 0;
  }

  drawerBody.addEventListener('toggle', ({target}) => {
    if (!target.matches('details[data-trip-list][open]')) return;
    const list = target.lastElementChild;
    if (list.firstElementChild) return;
    const {rows, render} = state.deferredHistory[Number(target.dataset.tripList)];
    list.innerHTML = rows.map(render).join('');
  }, true);

  drawerBody.addEventListener('click', ({target}) => {
    const button = target.closest('[data-milestone]');
    const entry = button && document.getElementById(button.dataset.milestone);
    if (!entry) return;
    entry.focus({preventScroll: true});
    entry.scrollIntoView({block: 'center'});
  });

  function renderPlaceRows(category) {
    const query = $('#placeSearch').value.normalize('NFKC').trim().toLowerCase();
    const sort = $('#placeSort').value;
    const rows = state.data.entries[category].filter(row => `${row.name} ${englishName(category, row) || ''} ${categoryMeta(category, row)}`.normalize('NFKC').toLowerCase().includes(query));
    if (sort === 'visits') rows.sort((a, b) => b.count - a.count || a.name.localeCompare(b.name, 'zh-CN'));
    else if (sort === 'name') rows.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    else rows.sort((a, b) => a.stamp - b.stamp || a.order - b.order);
    $('#placeResult').textContent = `显示 ${rows.length} / ${state.data.counts[category]} ${api.categories[category].unit}`;
    $('#placeCards').innerHTML = rows.length ? rows.map(row => {
      if (category === 'rail-lines') {
        return `<a class="place-card rail-line-card tier-${tier(row.count)}" href="${railLineHref(row.key)}" aria-haspopup="dialog">
          <div class="place-top"><span class="kind">线路</span><span class="count">${row.count} 段行程</span></div>
          <h3>${escapeHtml(row.name)}</h3><span class="first">首次打卡 · ${escapeHtml(displayWhen(row.when))}</span>
          <span class="rail-line-card-action">查看全部行程 <span aria-hidden="true">↗</span></span></a>`;
      }
      const english = englishName(category, row);
      const meta = categoryMeta(category, row);
      const airline = category === 'airline' ? state.airlines.get(row.name) : null;
      const code = airline?.airlineCode ? `<span class="airline-code">${escapeHtml(airline.airlineCode)}</span>` : '';
      const heading = `<h3>${escapeHtml(row.name)}${code}</h3>${english && english !== row.name ? `<span class="place-english" lang="en">${escapeHtml(english)}</span>` : ''}`;
      return `<article class="place-card tier-${tier(row.count)}"><div class="place-top"><span class="kind">${labelOf(category)}</span><span class="count">${row.count} 次打卡</span></div>
        ${airline?.logo ? `<div class="airline-card-heading"><img class="airline-card-logo" src="${escapeHtml(airline.logo)}" alt="" loading="lazy"><div>${heading}</div></div>` : heading}
        ${category === 'train-model' ? trainModelRarity(row) : ''}
        ${category === 'airline' ? airlineDetails(airline) : meta ? `<span class="meta">${escapeHtml(meta)}</span>` : ''}
        <span class="first">首次打卡 · ${escapeHtml(displayWhen(row.when))}</span>
        ${category === 'station' ? `<a class="station-detail-link" href="${stationHref(row.key)}" aria-haspopup="dialog">查看车站详情 <i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>` : ''}
        ${row.tripId ? `<a href="${safeTripLink(row.tripId)}">查看首次行程 <i class="bi bi-arrow-up-right" aria-hidden="true"></i></a>` : ''}</article>`;
    }).join('') : '<div class="empty">没有匹配的打卡记录。</div>';
  }

  function renderPlaces(category) {
    const {counts} = state.data;
    const title = category === 'station' ? '火车站' : api.categories[category].title;
    const next = nextThreshold(category);
    $('#achievementView').innerHTML = `<div class="place-head"><div><h2>${title}</h2><p>距离 ${next} ${api.categories[category].unit}里程碑，还差 ${next - counts[category]}。</p></div><strong class="place-total">${counts[category]}</strong></div>
      <div class="place-tools"><label><i class="bi bi-search" aria-hidden="true"></i><input id="placeSearch" type="search" placeholder="搜索${labelOf(category)}" aria-label="搜索${labelOf(category)}" autocomplete="off"></label><select id="placeSort" aria-label="排序方式"><option value="first">按首次打卡</option><option value="visits">按打卡次数</option><option value="name">按名称</option></select></div><div class="place-legend" aria-label="打卡次数颜色门槛"><span>5 次</span><span>10 次</span><span>25 次</span><span>50 次</span><span>100 次</span></div><p class="place-result" id="placeResult"></p><div class="place-grid" id="placeCards"></div>`;
    $('#placeSearch').addEventListener('input', () => renderPlaceRows(category));
    $('#placeSort').addEventListener('change', () => renderPlaceRows(category));
    renderPlaceRows(category);
  }

  function readRoute() {
    const [page, theme, id] = location.hash.slice(1).split('/');
    if ((page === 'rail-lines' || page === 'station') && theme) {
      try {
        return {view: page, placeKey: decodeURIComponent(theme)};
      } catch {
        return {view: page};
      }
    }
    if (page === 'series' && isTheme(theme)) {
      try {
        return {view: theme, id: id ? decodeURIComponent(id) : null};
      } catch {
        return {view: theme, id: null};
      }
    }
    return {view: Object.hasOwn(placeLabels, page) ? page : 'overview', id: null};
  }

  function syncRoute() {
    const {view, id, placeKey} = readRoute();
    const series = isTheme(view);
    if (view !== state.view) {
      const activeTab = series ? 'overview' : view;
      document.querySelectorAll('.view-switch button').forEach(button => {
        const selected = button.dataset.view === activeTab;
        button.setAttribute('aria-selected', String(selected));
        button.tabIndex = selected ? 0 : -1;
      });
      if (!state.data) return;
      state.view = view;
      $('#atlasHero').hidden = series;
      if (series) renderSeries(view);
      else if (view === 'overview') renderOverview();
      else renderPlaces(view);
    }
    const place = placeKey && state.data.entries[view].find(entry => entry.key === placeKey);
    if (place) {
      if (view === 'station') renderStationDrawer(place);
      else renderRailLineDrawer(place);
      return;
    }
    const item = series && id ? seriesItems(view).find(achievement => achievement.id === id) : null;
    renderDrawer(item);
  }

  function dismissDrawer() {
    if (history.state?.openedFromAchievementCard) {
      history.back();
    } else {
      history.replaceState(null, '', isTheme(state.view) ? seriesHref(state.view) : `#${state.view}`);
      syncRoute();
    }
  }

  $('#achievementView').addEventListener('click', event => {
    const card = event.target.closest('.series-card, .rail-line-card, .station-detail-link');
    if (!card || event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    history.pushState({openedFromAchievementCard: true}, '', card.getAttribute('href'));
    syncRoute();
  });
  drawer.querySelector('.drawer-close').addEventListener('click', dismissDrawer);
  drawer.addEventListener('cancel', event => {
    event.preventDefault();
    dismissDrawer();
  });
  drawer.addEventListener('click', event => {
    if (event.target === drawer) dismissDrawer();
  });

  const selectTab = view => { location.hash = view; };
  document.querySelectorAll('.view-switch button').forEach(button => button.addEventListener('click', () => selectTab(button.dataset.view)));
  $('.view-switch').addEventListener('keydown', event => {
    if (!['ArrowLeft', 'ArrowRight'].includes(event.key)) return;
    const buttons = [...document.querySelectorAll('.view-switch button')];
    const current = buttons.findIndex(button => button === document.activeElement);
    if (current < 0) return;
    event.preventDefault();
    const next = buttons[(current + (event.key === 'ArrowRight' ? 1 : buttons.length - 1)) % buttons.length];
    selectTab(next.dataset.view);
    next.focus();
  });
  window.addEventListener('hashchange', syncRoute);
  window.addEventListener('popstate', syncRoute);
  syncRoute();
  Promise.all([
    fetch('data/trip_catalog.json').then(response => response.ok ? response.json() : Promise.reject(Error('行程数据读取失败'))),
    fetch('data/train_model_roster.json').then(response => response.ok ? response.json() : Promise.reject(Error('车型列表读取失败'))),
    fetch('data/achievement_captions.json').then(response => response.ok ? response.json() : {}).catch(() => ({})),
    import('../../rail-ranking/station-ranks.mjs?v=20261208-station-transfers').then(ranking => {
      stationMetrics = ranking.stationMetrics;
      return ranking.loadStationRanks();
    }).catch(() => []),
  ]).then(([trips, roster, captions, rankings]) => {
    const domesticModels = new Set(trips.filter(trip => trip.id.startsWith('cn-rail-') && trip.model)
      .map(trip => String(trip.model).trim()));
    state.trainModels = new Map(roster.filter(row => domesticModels.has(row.model)).map(row => [row.model, row]));
    for (const trip of trips) {
      if (trip.mode !== 'air') continue;
      if (trip.airline) state.airlines.set(String(trip.airline).trim(), trip);
      if (!trip.model || !(trip.aircraftType || trip.aircraftCompany)) continue;
      const name = String(trip.model).trim();
      if (!state.aircraftModels.has(name)) state.aircraftModels.set(name, trip);
    }
    state.data = api.build(trips, roster, rankings);
    state.captions = captions;
    $('#unlockedCount').textContent = state.data.atlas.filter(item => item.lit).length;
    $('#atlasCount').textContent = `${state.data.atlas.length} 项成就`;
    syncRoute();
  }).catch(error => {
    $('#achievementView').innerHTML = `<div class="empty">${escapeHtml(error.message)}。请通过本地服务器打开页面。</div>`;
  });
})();
