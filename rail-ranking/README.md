# 铁路通达榜

[在线浏览铁路通达榜](https://ethenone.github.io/Travel-map/rail-ranking/)

`index.html` 是城市榜，`stations.html` 是车站榜，`capitals.html` 是省会互通热图。把此目录随 Travel Atlas 的静态文件一起发布即可使用。榜单首屏读取排名摘要，点选地点后再读取对应的通达明细分片。热图读取同次构建生成的 `data/capital-matrix.json`，矩阵的行和列分别对应出发、到达城市。

## 更新数据

首版使用 [2026-11-24 发布的 GTFS](https://github.com/wensimehrp/chinese-railway-gtfs/releases/tag/gtfs-20261124-112841)。更新时可下载 [项目最新的 output_gtfs.zip](https://github.com/wensimehrp/chinese-railway-gtfs/releases/latest/download/output_gtfs.zip)。该项目用 RailGo-Parser 采集 12306 时刻表，以 CC BY 4.0 发布。构建需要 Python、NumPy 和 Shapely。从仓库根目录运行下面的命令，路径可按本地文件位置调整。

```powershell
python utils/collect_rail_city_stations.py --directory ../database/rail-ranking-station-name.js --output ../database/rail-ranking-main-stations.json
python utils/build_rail_rankings.py --gtfs ../database/rail-ranking-gtfs.zip --directory ../database/rail-ranking-station-name.js --main-stations ../database/rail-ranking-main-stations.json --date 2026-12-03
python -m http.server 8000 --bind 127.0.0.1
```

预览地址为 [城市榜](http://localhost:8000/rail-ranking/)、[车站榜](http://localhost:8000/rail-ranking/stations.html)和[省会互通热图](http://localhost:8000/rail-ranking/capitals.html)。`--date YYYY-MM-DD` 选择统计日期所在的周一至周日。默认选 GTFS 发布当天或之后的第一个周一，输入的开行日历须覆盖完整一周。

## 统计口径

- 停站车次数统计一周内有停靠的运行班次，按 GTFS 班次 ID 和始发日期去重。同一班车停靠一个城市纳入统计的多站时只计一次。停站车次榜默认包含周末动卧，可独立切换。由于 GTFS 没有卧席字段，按公开车次号识别跨夜 D900–D999 和 G895–G900，限本周未每天开行且周五至周日至少有一次始发的车次。同一车次的周一等其他运行日随开关一起计入或排除。
- 车站摘要的 `maxDailyCalls` 是统计周内的单日最高停站班次，停站按实际到站日期归入统计周。成就图鉴用这个字段匹配「孤独之旅」，并与车站榜共享并列排名规则。
- 通达程度允许在统计周内任意时间首次上车，分别统计直达和最多一次换乘可达的地点。换乘仅限同站，前后至少间隔 15 分钟，接续可使用输入开行日历中之后的班次。
- 通达速度从统计周内所有可出发班次中选最短行程。用时从首班发车算到末班到达，包含中途换乘等待。按 1、3、8、24 小时内可达的目的地数量排名，可切换仅直达与不限换乘。各省会最快到达覆盖内地 31 个省会、自治区首府和直辖市，先按可达数量排序，再比较已到达省会的最短用时均值。省会榜使用日历中所有后续班次，行程用时没有额外上限。
- 通达程度和各小时速度榜选中地点后，在当前换乘选项和时限内，按地图坐标的球面直线距离显示最远可达车站或城市。
- 城市归属以仓库车站表和行政区为基础。12306 同城组在有效时作为城市的出发和目的地车站集合。没有有效同城组的城市回退到行政区内全站，页面会标注。换乘点仍可使用时刻表中有班次的任意站，车站之间不加入步行换乘边。
- 车站坐标优先取 `reference-data/stations_data.csv`。城市点优先用同名站坐标，其余取 `data/china_city_boundaries.geojson` 对应区域内代表点。同名、同城、同坐标且有唯一官方电报码的多个记录合并为一个站点。
- 若跨午夜停站的到站日期被填成发车日期，且往前移一天能与上一站发车、本次发车时间对齐，构建时会修正。其余时序异常的车次仍排除。到站停靠会计入停站车次，通达排名则从本周可上车的有效班次开始计算。
- 对只有到站记录的车站，先查该列车完整运行区间，再按反向的始发、终到和停站顺序核对邻近车次号。确认了公开时刻的补充记录存于 `timetable-supplements.json`，只适用于文件标明的 GTFS 版本与统计周。补全已有车次沿用该车次原定开行日，新增车次按公开运行日计算。同一趟车中途变号仍计为一次运行。
