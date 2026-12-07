"""Build the static trip catalog from the workbooks in ../database.

Run from anywhere with: python utils/build_trip_catalog.py
Missing workbook cells remain null in the published catalog.
"""

from __future__ import annotations

import csv
import json
import pickle
import re
from collections import Counter, defaultdict
from datetime import date, datetime, time, timedelta, timezone
from math import asin, cos, radians, sin, sqrt
from pathlib import Path
from zoneinfo import ZoneInfo

from openpyxl import load_workbook
from pypinyin import lazy_pinyin
from timezonefinder import TimezoneFinder


ROOT = Path(__file__).resolve().parents[1]
DATABASE = ROOT.parent / "database"
OUTPUT = ROOT / "data" / "trip_catalog.json"
MODEL_OUTPUT = ROOT / "data" / "train_model_roster.json"
SCENERY_ACHIEVEMENTS = {
    "unique-scenery": "独一无二的风景",
    "forgotten-scenery": "被遗忘的风景",
}
TIMEZONES = TimezoneFinder(in_memory=True)
CITY_ENGLISH_NAMES = {
    "六安": "Lu'an", "厦门": "Xiamen", "乌兰察布": "Ulanqab", "呼和浩特": "Hohhot",
    "香港": "Hong Kong", "香港特别行政区": "Hong Kong", "澳门": "Macao", "澳门特别行政区": "Macao",
    "台北": "Taipei", "新加坡": "Singapore", "吉隆坡": "Kuala Lumpur", "亚庇": "Kota Kinabalu",
    "大阪": "Osaka", "白滨": "Shirahama", "太地": "Taiji", "京都": "Kyoto", "东京": "Tokyo",
    "首尔": "Seoul", "清州": "Cheongju", "洛杉矶": "Los Angeles", "休斯敦": "Houston",
    "亚特兰大": "Atlanta", "奥兰多": "Orlando", "达拉斯": "Dallas", "夏洛特": "Charlotte",
    "阿布扎比": "Abu Dhabi", "曼谷": "Bangkok",
}


def english_city_name(place):
    name = (place.get("city") or "").strip().removesuffix("市")
    if not name:
        return None
    if name in CITY_ENGLISH_NAMES:
        return CITY_ENGLISH_NAMES[name]
    if name.isascii():
        return name
    if place.get("country") in {"中国", "China"}:
        syllables = lazy_pinyin(name)
        return (syllables[0] + "".join(("'" if syllable[0] in "aeo" else "") + syllable
                                      for syllable in syllables[1:])).capitalize()
    return None


def city_english_key(place):
    name = (place.get("city") or "").strip().removesuffix("市")
    country = place.get("country")
    if name in {"香港", "香港特别行政区"}:
        return "中国", "香港"
    return ("中国" if country in {"China", "Hong Kong (China)"} else country), name


def value(item):
    if item is None or item == "":
        return None
    if isinstance(item, (datetime, date)):
        return item.strftime("%Y-%m-%d")
    if isinstance(item, time):
        return item.strftime("%H:%M")
    if isinstance(item, str):
        return item.strip() or None
    return item


def rows(filename, sheet, *, optional=False):
    book = load_workbook(DATABASE / filename, read_only=True, data_only=True)
    if optional and sheet not in book.sheetnames:
        book.close()
        return []
    iterator = book[sheet].iter_rows(values_only=True)
    headers = list(next(iterator))
    result = []
    for line in iterator:
        row = {key: value(line[index]) for index, key in enumerate(headers) if key and index < len(line)}
        result.append(row)
    book.close()
    return result


def rail_journey_key(service, origin, destination):
    return str(service), origin, destination


def one_yuan_fare(row):
    return row.get("价格") in (1, "1", "1.0", "1.00")


def track_pairs(coordinates):
    points = [tuple(point) for point in coordinates]
    for a, b in zip(points, points[1:]):
        if a != b:
            yield (a, b) if a < b else (b, a)


def track_length_km(pair):
    (lon_a, lat_a), (lon_b, lat_b) = ([radians(value) for value in point] for point in pair)
    chord = sin((lat_b - lat_a) / 2) ** 2 + cos(lat_a) * cos(lat_b) * sin((lon_b - lon_a) / 2) ** 2
    return 12742.0176 * asin(min(1, sqrt(chord)))


def attach_unique_rail_distance(catalog):
    routes_path = ROOT / "data" / "rail_routes_real.geojson"
    graph_path = DATABASE / "railway_route" / "rail_network_v3.pkl"
    if not (routes_path.exists() and graph_path.exists()):
        print("Rail coverage unavailable: regenerate the railway routes and local graph first.")
        return

    routes = {feature["properties"]["trip_id"]: feature
              for feature in json.loads(routes_path.read_text(encoding="utf-8"))["features"]}
    matched_trips = []
    for trip in catalog:
        feature = routes.get(trip.get("routeId"))
        if not feature:
            continue
        route = feature["properties"]
        identity = route["train"], route["from"], route["to"]
        if identity != (trip["service"], trip["origin"]["name"], trip["destination"]["name"]):
            continue
        if route.get("date") and trip["date"] and str(route["date"])[:10] != trip["date"]:
            continue
        matched_trips.append((trip, set(track_pairs(feature["geometry"]["coordinates"]))))

    # Geometry also contains straight fallback links and station connectors.
    # Count only pairs present in the OSM graph, regardless of travel direction.
    candidates = set().union(*(pairs for _, pairs in matched_trips))
    existing = set()
    with graph_path.open("rb") as file:
        graph = pickle.load(file)
    for edge in graph["edges"]:
        existing.update(pair for pair in track_pairs(edge["coords"]) if pair in candidates)

    # Keep the same order as the achievement engine for domestic and undated trips.
    matched_trips.sort(key=lambda item: (item[0]["date"] or "",
                                        (item[0]["departureTime"] or "12:00") if item[0]["date"] else ""))
    for trip, pairs in matched_trips:
        fresh = existing.intersection(pairs)
        existing.difference_update(fresh)
        trip["newRailKm"] = round(sum(track_length_km(pair) for pair in sorted(fresh)), 6)


def read_rail_details(sheet, first_detail):
    records = sheet.iter_rows(values_only=True)
    headers = list(next(records))
    number_col, date_col, service_col, origin_col, destination_col, detail_col = (
        headers.index(label) for label in ("序号", "日期", "车次", "上车站", "下车站", first_detail)
    )
    by_journey = defaultdict(list)
    for cells in records:
        service, origin, destination = (value(cells[i]) for i in (service_col, origin_col, destination_col))
        if not all((service, origin, destination)):
            continue
        details = tuple(name for name in map(value, cells[detail_col:]) if isinstance(name, str))
        key = rail_journey_key(service, origin, destination)
        by_journey[key].append((value(cells[number_col]), value(cells[date_col]), details))
    return by_journey


def rail_details_for_trip(row, by_journey):
    key = rail_journey_key(row["车次"], row["上车站"], row["下车站"])
    candidates = by_journey.get(key, ())
    number, day = row.get("序号"), row.get("日期")
    same_day = [(candidate_number, details) for candidate_number, date, details in candidates if date == day]
    same_number = [details for candidate_number, details in same_day if number is not None and candidate_number == number]
    if same_number:
        matches = set(same_number)
    elif same_day:
        matches = {details for _, details in same_day}
    else:
        # A date can be filled in on just one sheet. Require the same number and journey in that case.
        matches = {details for candidate_number, date, details in candidates
                   if number is not None and candidate_number == number and (not day or not date)}
    return list(matches.pop()) if len(matches) == 1 else []


def rail_stops_for_trip(row, by_journey):
    stops = rail_details_for_trip(row, by_journey)
    origin, destination = row["上车站"], row["下车站"]
    if not stops or (stops[0], stops[-1]) == (origin, destination):
        return stops
    # Some rows include stations before boarding or after alighting.
    if origin in stops and destination in stops:
        start = stops.index(origin)
        end = len(stops) - 1 - stops[::-1].index(destination)
        if start < end:
            return stops[start:end + 1]
    return []


def achievement_station_name(name):
    return str(name or "").removesuffix("站")


def read_rail_achievement_rules(sheet):
    records = sheet.iter_rows(values_only=True)
    headers = list(next(records))
    forgotten_col, date_col, status_col = (headers.index(name) for name in ("被遗忘的角落", "停运时间", "状态"))
    line_cols = {title: headers.index(title) for title in SCENERY_ACHIEVEMENTS.values()}
    forgotten = {}
    intervals = {title: {} for title in line_cols}
    for cells in records:
        if name := achievement_station_name(value(cells[forgotten_col])):
            forgotten[name] = (value(cells[status_col]), value(cells[date_col]))
        for title, col in line_cols.items():
            if (line := value(cells[col])) and (interval := value(cells[col + 1])):
                intervals[title][line] = interval
    return forgotten, intervals


def rail_achievements(row, rules):
    forgotten, intervals = rules
    service = str(row["车次"])
    conventional = re.match(r"^[ZTKYNVL]?\d+(?=$|[/／])", service, re.IGNORECASE)
    matches = {}
    for column, at_arrival in (("上车站", False), ("下车站", True)):
        name = achievement_station_name(row[column])
        if name in forgotten:
            status, stopped_on = forgotten[name]
            if status != "停运普速" or conventional:
                match = matches.setdefault("forgotten-corners", {"details": []})
                match["details"].append(" · ".join(filter(None, (name, status, stopped_on))))
                match["atArrival"] = at_arrival
    for key, title in SCENERY_ACHIEVEMENTS.items():
        if mark := row.get(title):
            lines = (line.strip() for line in re.split(r"[,，、;；\n]", str(mark)))
            details = []
            for line in filter(None, lines):
                interval = intervals.get(title, {}).get(line)
                details.append(f"{line} · {interval}" if interval else line)
            if details:
                matches[key] = {"details": details, "atArrival": False}
    return matches


def csv_lookup(filename, key):
    with (ROOT / "reference-data" / filename).open(encoding="utf-8-sig", newline="") as handle:
        return {row[key]: row for row in csv.DictReader(handle) if row.get(key)}


STATIONS = csv_lookup("stations_data.csv", "车站")
AIRPORTS = csv_lookup("airports_data.csv", "iata")


def coordinates(record, lon="经度", lat="纬度"):
    try:
        return [round(float(record[lon]), 6), round(float(record[lat]), 6)]
    except (TypeError, ValueError, KeyError):
        return None


def station(name, city=None, country=None, foreign=None):
    record = (foreign or {}).get(name) or STATIONS.get(name) or {}
    point = coordinates(record, "lon", "lat") if foreign else coordinates(record)
    zone = TIMEZONES.timezone_at(lng=point[0], lat=point[1]) if point else None
    place = {
        "name": name,
        "country": country or ("中国" if name in STATIONS else None),
        "province": record.get("省"),
        "city": city or record.get("市"),
        "timezone": zone,
        "coordinates": point,
    }
    if record.get("车站（英语）"):
        place["nameEn"] = record["车站（英语）"]
    return place


def duration_minutes(row):
    number = row.get("时长.1")
    if isinstance(number, (float, int)):
        return round(number)
    clock = row.get("时长") or row.get("飞行时间")
    if isinstance(clock, str) and ":" in clock:
        parts = clock.split(":")
        try:
            return int(parts[0]) * 60 + int(parts[1])
        except ValueError:
            pass
    return None


def utc_offset(day, clock, zone, day_offset=0):
    if not day or not zone:
        return None
    try:
        local = datetime.fromisoformat(f"{day}T{clock or '12:00'}") + timedelta(days=day_offset)
        minutes = round(local.replace(tzinfo=ZoneInfo(zone)).utcoffset().total_seconds() / 60)
    except (ValueError, KeyError, AttributeError):
        return None
    sign = "+" if minutes >= 0 else "-"
    hours, remainder = divmod(abs(minutes), 60)
    return f"UTC{sign}{hours}{f':{remainder:02d}' if remainder else ''}"


def shifted_date(day, day_offset):
    if not day:
        return None
    return (date.fromisoformat(day) + timedelta(days=day_offset)).isoformat()


def inferred_day_offset(day, departure_time, arrival_time, duration, departure_zone, arrival_zone):
    if not all((day, departure_time, arrival_time, departure_zone, arrival_zone)) or duration is None:
        return 0
    departure = datetime.fromisoformat(f"{day}T{departure_time}").replace(tzinfo=ZoneInfo(departure_zone))
    candidates = []
    for offset in range(-1, 3):
        arrival_day = shifted_date(day, offset)
        arrival = datetime.fromisoformat(f"{arrival_day}T{arrival_time}").replace(tzinfo=ZoneInfo(arrival_zone))
        elapsed = (arrival.astimezone(timezone.utc) - departure.astimezone(timezone.utc)).total_seconds() / 60
        if elapsed >= 0:
            candidates.append((abs(elapsed - duration), abs(offset), offset))
    return min(candidates)[2] if candidates else 0


def airport(code, name, english_name, city, country, city_provinces, day, clock, day_offset=0):
    record = AIRPORTS.get(code) or {}
    point = coordinates(record, "lon", "lat")
    province = city_provinces.get(city) if country == "China" else None
    zone = TIMEZONES.timezone_at(lng=point[0], lat=point[1]) if point else None
    return {
        "name": name or record.get("name") or code,
        "nameEn": english_name or record.get("name"),
        "code": code,
        "country": country or record.get("country"),
        "province": province,
        "city": city,
        "timezone": zone,
        "utcOffset": utc_offset(day, clock, zone, day_offset),
        "coordinates": point,
    }


def main():
    province_by_city = {}
    for record in STATIONS.values():
        city, province = record.get("市"), record.get("省")
        if city and province:
            province_by_city[city] = province
            province_by_city[city.removesuffix("市")] = province

    rarity = {}
    # Keep the summary sheet as a fallback for models absent from the manual list.
    book = load_workbook(DATABASE / "火车乘坐记录.xlsx", read_only=True, data_only=True)
    for line in book["车型"].iter_rows(min_row=2, values_only=True):
        if line[0] and len(line) > 3 and isinstance(line[3], str):
            rarity[str(line[0]).strip()] = line[3].strip()
    # Columns C and D of 车型列表 contain the surviving share and assigned rarity.
    model_roster = []
    for line in book["车型列表"].iter_rows(min_row=2, values_only=True):
        if line[0] and isinstance(line[0], str):
            name = line[0].strip()
            level = line[3].strip() if len(line) > 3 and isinstance(line[3], str) else None
            model_roster.append({"model": name, "rarity": level, "survivalShare": value(line[2])})
            if level:
                rarity[name] = level
    rail_lines = read_rail_details(book["线路"], "主要途径线路")
    rail_stops = read_rail_details(book["1"], "路线") if "1" in book.sheetnames else {}
    achievement_rules = (read_rail_achievement_rules(book["车站线路成就"])
                         if "车站线路成就" in book.sheetnames else ({}, {}))
    book.close()
    MODEL_OUTPUT.write_text(json.dumps(model_roster, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    train_rarity_totals = Counter(rarity.values())

    plane_types = {record["type"]: record for record in rows("飞机乘坐记录.xlsx", "type") if record.get("type")}
    airport_names = {record["iata"]: record["name"] for record in rows("飞机乘坐记录.xlsx", "airports", optional=True)
                     if record.get("iata") and record.get("name")}
    foreign_stations = {}
    for record in rows("境外铁路乘坐记录.xlsx", "车站位置"):
        if record.get("车站"):
            foreign_stations[record["车站"]] = record

    catalog = []
    for index, row in enumerate(rows("火车乘坐记录.xlsx", "乘坐列表"), 1):
        if not row.get("车次") or not row.get("上车站") or not row.get("下车站"):
            continue
        model = row.get("车型")
        model_key = str(model).strip() if model is not None else None
        model_rarity = rarity.get(model_key)
        origin = station(row["上车站"], row.get("上车城市"))
        destination = station(row["下车站"], row.get("下车城市"))
        day_offset = row.get("跨天") if isinstance(row.get("跨天"), int) else inferred_day_offset(row.get("日期"), row.get("上车时间"), row.get("下车时间"), duration_minutes(row), origin["timezone"], destination["timezone"])
        origin["utcOffset"] = utc_offset(row.get("日期"), row.get("上车时间"), origin["timezone"])
        destination["utcOffset"] = utc_offset(row.get("日期"), row.get("下车时间"), destination["timezone"], day_offset)
        achievements = rail_achievements(row, achievement_rules)
        catalog.append({
            "id": f"cn-rail-{index}", "mode": "train", "date": row.get("日期"),
            "sourceNumber": row.get("序号"),
            "departureDate": row.get("日期"), "arrivalDate": shifted_date(row.get("日期"), day_offset),
            "dayOffset": day_offset,
            "service": str(row["车次"]), "operator": row.get("局属"),
            "origin": origin, "destination": destination,
            "startTerminal": row.get("始发"), "endTerminal": row.get("终到"),
            "railLines": rail_details_for_trip(row, rail_lines),
            "railStops": rail_stops_for_trip(row, rail_stops),
            **({"railAchievements": achievements} if achievements else {}),
            "departureTime": row.get("上车时间"), "arrivalTime": row.get("下车时间"),
            "seat": row.get("座位"), "cabin": row.get("席位"),
            "fareCny": row.get("价格"),
            "durationMinutes": duration_minutes(row), "distanceKm": row.get("里程"), "speedKmh": row.get("速度"),
            "model": model, "vehicleNumber": row.get("车号"), "oneYuanFare": one_yuan_fare(row), "rarity": model_rarity,
            "rarityTotal": train_rarity_totals.get(model_rarity), "routeId": index,
        })

    for index, row in enumerate(rows("境外铁路乘坐记录.xlsx", "乘坐列表"), 1):
        if not row.get("车次") or not row.get("上车站") or not row.get("下车站"):
            continue
        origin = station(row["上车站"], row.get("上车城市"), row.get("上车国家"), foreign_stations)
        destination = station(row["下车站"], row.get("下车城市"), row.get("下车国家"), foreign_stations)
        origin["cityEn"] = row.get("上车城市（英语）")
        destination["cityEn"] = row.get("下车城市（英语）")
        day_offset = inferred_day_offset(row.get("日期"), row.get("上车时间"), row.get("下车时间"), duration_minutes(row), origin["timezone"], destination["timezone"])
        origin["utcOffset"] = utc_offset(row.get("日期"), row.get("上车时间"), origin["timezone"])
        destination["utcOffset"] = utc_offset(row.get("日期"), row.get("下车时间"), destination["timezone"], day_offset)
        catalog.append({
            "id": f"foreign-rail-{index}", "mode": "train", "date": row.get("日期"),
            "sourceNumber": row.get("序号"),
            "departureDate": row.get("日期"), "arrivalDate": shifted_date(row.get("日期"), day_offset),
            "dayOffset": day_offset,
            "service": str(row["车次"]), "operator": row.get("局属"),
            "origin": origin, "destination": destination,
            "startTerminal": None, "endTerminal": None,
            "departureTime": row.get("上车时间"), "arrivalTime": row.get("下车时间"),
            "seat": None, "cabin": None,
            "fareCny": row.get("价格"),
            "durationMinutes": duration_minutes(row), "distanceKm": row.get("里程"), "speedKmh": row.get("速度"),
            "model": row.get("车型"), "oneYuanFare": one_yuan_fare(row), "rarity": None, "routeId": None,
        })

    airline_images = {path.stem.casefold(): f"pic/{path.name}" for path in (ROOT / "pic").glob("*.png") if path.is_file()}
    for index, row in enumerate(rows("飞机乘坐记录.xlsx", "Sheet1"), 1):
        if not row.get("航班号") or not row.get("start") or not row.get("depart"):
            continue
        aircraft = plane_types.get(row.get("type"), {})
        code = row.get("pic")
        alliance = row.get("alliance")
        origin = airport(row["start"], row.get("起飞"), row.get("起飞EN") or airport_names.get(row["start"]),
                         row.get("起飞城市"), row.get("起飞国家"), province_by_city, row.get("日期"), row.get("起飞时间"))
        destination = airport(row["depart"], row.get("降落"), row.get("降落EN") or airport_names.get(row["depart"]),
                              row.get("降落城市"), row.get("降落国家"), province_by_city, row.get("日期"), row.get("降落时间"))
        origin["cityEn"] = row.get("起飞城市EN")
        destination["cityEn"] = row.get("降落城市EN")
        day_offset = row.get("跨天") if isinstance(row.get("跨天"), int) else inferred_day_offset(row.get("日期"), row.get("起飞时间"), row.get("降落时间"), duration_minutes(row), origin["timezone"], destination["timezone"])
        destination["utcOffset"] = utc_offset(row.get("日期"), row.get("降落时间"), destination["timezone"], day_offset)
        catalog.append({
            "id": f"air-{index}", "mode": "air", "date": row.get("日期"),
            "sourceNumber": row.get("序号"),
            "departureDate": row.get("日期"), "arrivalDate": shifted_date(row.get("日期"), day_offset),
            "dayOffset": day_offset,
            "service": str(row["航班号"]), "airline": row.get("航空公司") or row.get("airlines"),
            "airlineEn": row.get("airlines"), "airlineCode": code, "airlineCountry": row.get("nationality"),
            "alliance": alliance, "allianceLogo": airline_images.get(str(alliance or "").casefold()),
            "logo": airline_images.get(str(code or "").casefold()),
            "origin": origin,
            "destination": destination,
            "departureTime": row.get("起飞时间"), "arrivalTime": row.get("降落时间"),
            "durationMinutes": duration_minutes(row), "distanceKm": row.get("飞行距离"),
            "seat": row.get("座位号"), "cabin": row.get("席位"),
            "oneYuanFare": one_yuan_fare(row),
            "flightStatus": [
                status for status in ("返航", "备降") if status in str(row.get("备注") or "")
            ],
            "model": row.get("机型"),
            "aircraftType": aircraft.get("type"), "aircraftCompany": aircraft.get("company"),
            "rarity": aircraft.get("rarity"), "registration": row.get("飞机编号"),
        })

    # Undated trips precede dated trips and follow the workbook's 序号 column.
    # Stable sorting keeps source order for rows without a numeric 序号.
    catalog.sort(key=lambda row: (
        row["date"] is not None,
        row["date"] or "",
        row["sourceNumber"] if row["date"] is None and isinstance(row["sourceNumber"], (int, float)) else float("inf"),
    ))
    attach_unique_rail_distance(catalog)
    supplied_city_names = {}
    for trip in catalog:
        for place in (trip["origin"], trip["destination"]):
            key = city_english_key(place)
            if key[1] and place.get("cityEn"):
                supplied_city_names.setdefault(key, place["cityEn"])
    for trip in catalog:
        for place in (trip["origin"], trip["destination"]):
            place["cityEn"] = place.get("cityEn") or supplied_city_names.get(city_english_key(place)) or english_city_name(place)
    OUTPUT.write_text(json.dumps(catalog, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"Wrote {len(catalog)} trips to {OUTPUT}")


if __name__ == "__main__":
    main()
