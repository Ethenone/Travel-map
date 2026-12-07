"""Build static city and station rankings from a dated passenger GTFS feed."""

import argparse
import base64
import csv
import gzip
import json
from collections import defaultdict
from datetime import date, timedelta
from pathlib import Path
from zipfile import ZipFile

import numpy as np
from shapely.geometry import Point, shape
from shapely.ops import unary_union
from shapely.prepared import prep

from collect_rail_city_stations import ROOT, short_name, station_directory
from update_rail_station_services import GTFS_URL, SOURCE, gtfs_date, gtfs_rows


TRANSFER = 15
DAY = 24 * 60
WEEK = 7 * DAY
LIMITS = (60, 180, 480, 1440)
UNREACHED = 1_000_000
SHARD_SIZE = 32
CONNECTION = np.dtype([(name, np.int32) for name in ('departure', 'run', 'sequence', 'arrival', 'origin', 'dest')]
                      + [(name, np.bool_) for name in ('pickup', 'dropoff', 'final')])
CAPITAL_CODES = "110000 120000 130100 140100 150100 210100 220100 230100 310000 320100 330100 340100 350100 360100 370100 410100 420100 430100 440100 450100 460100 500000 510100 520100 530100 540100 610100 620100 630100 640100 650100".split()


def minute(value):
    hour, minutes, seconds = map(int, value.split(":"))
    return hour * 60 + minutes + (seconds >= 30)


def weekend_sleeper(code, stops, start_days):
    number = code[1:]
    recognised = number.isdecimal() and (
        (code.startswith('D') and 900 <= int(number) <= 999)
        or (code.startswith('G') and 895 <= int(number) <= 900)
    )
    return (recognised and stops[-1][2] // DAY > stops[0][3] // DAY
            and 0 < len(start_days) < 7 and any(day >= 4 for day in start_days))


def normalize_arrivals(entries):
    """Correct cross-midnight arrivals encoded with the station's departure day."""
    normalized = []
    previous_departure = 0
    for sequence, station, arrival, departure, pickup, dropoff in entries:
        if (arrival > departure and normalized and arrival // DAY == departure // DAY
                and previous_departure // DAY + 1 == departure // DAY):
            arrival -= DAY
        if not previous_departure <= arrival <= departure:
            return None
        normalized.append((sequence, station, arrival, departure, pickup, dropoff))
        previous_departure = departure
    return normalized


def apply_timetable_supplements(supplements, station_index, trips, stops, invalid):
    """Use independently published times for this week without duplicating GTFS runs."""
    for supplement in supplements:
        source_trip = supplement.get('replaces')
        code = supplement['code']
        entries = [(i, station_index[station], minute(arrival), minute(departure), True, True)
                   for i, (station, arrival, departure) in enumerate(supplement['stops'])]
        if len(entries) < 2 or normalize_arrivals(entries) != entries:
            raise ValueError(f"Invalid supplemental timetable for {code}.")
        if source_trip:
            source_code, source_days = trips[source_trip]
            fragment = sorted(stops[source_trip])
            verified_stations = iter(stop[1] for stop in entries)
            if (source_code != code or source_trip in invalid or not fragment
                    or fragment[0][1:4] != entries[0][1:4]
                    or not all(stop[1] in verified_stations for stop in fragment)):
                raise ValueError(f"Supplemental timetable does not match GTFS trip {source_trip}.")
            days = source_days.intersection(range(7))
            trips[source_trip] = (source_code, source_days - days)
        else:
            days = set(supplement['weekdays'])
            if not days or not days.issubset(range(7)):
                raise ValueError(f"Invalid supplemental operating days for {code}.")
            for trip, (other_code, other_days) in trips.items():
                if other_code == code and days.intersection(other_days) and stops.get(trip):
                    first = min(stops[trip])
                    if first[1] == entries[0][1]:
                        raise ValueError(f"Supplemental train {code} overlaps GTFS trip {trip}.")
        if days:
            trip = f"supplement:{code}:{entries[0][1]}"
            trips[trip] = (code, days)
            stops[trip] = entries
    return sum(trip.startswith('supplement:') for trip in trips)


def read_schedule(feed, selected_date, supplements_path=None):
    info = next(gtfs_rows(feed, "feed_info"))
    version = gtfs_date(info["feed_version"])
    snapshot = selected_date or version + timedelta(days=(-version.weekday()) % 7)
    week_start = snapshot - timedelta(days=snapshot.weekday())
    service_days = defaultdict(set)
    for row in gtfs_rows(feed, "calendar_dates"):
        offset = (gtfs_date(row["date"]) - week_start).days
        if offset >= -3 and row["exception_type"] == "1":
            service_days[row["service_id"]].add(offset)
    observed_days = set().union(*service_days.values())
    if not set(range(7)).issubset(observed_days):
        raise ValueError("GTFS must cover the full Monday–Sunday ranking week.")

    supplements = {}
    if supplements_path:
        data = json.loads(supplements_path.read_text(encoding='utf-8'))
        if (data['feedDate'], data['weekStart']) == (version.isoformat(), week_start.isoformat()):
            supplements = data
    stations = list(gtfs_rows(feed, "stops"))
    known_stations = {row['stop_id'] for row in stations}
    for row in supplements.get('stations', []):
        if row['stop_id'] in known_stations:
            raise ValueError(f"Duplicate supplemental stop {row['stop_id']}.")
        known_stations.add(row['stop_id'])
        stations.append(row)
    stations.sort(key=lambda row: (row['stop_name'], row['stop_id']))
    station_index = {row["stop_id"]: i for i, row in enumerate(stations)}
    trips = {row["trip_id"]: (row["trip_short_name"], service_days[row["service_id"]])
             for row in gtfs_rows(feed, "trips") if row["service_id"] in service_days}
    stops = defaultdict(list)
    invalid = set()
    for row in gtfs_rows(feed, "stop_times"):
        train = row["trip_id"]
        if train not in trips:
            continue
        try:
            arrival, departure = minute(row["arrival_time"]), minute(row["departure_time"])
            stops[train].append((int(row["stop_sequence"]), station_index[row["stop_id"]], arrival, departure,
                                 row.get("pickup_type") != "1", row.get("drop_off_type") != "1"))
        except (ValueError, KeyError):
            invalid.add(train)

    supplemented = apply_timetable_supplements(supplements.get('trips', []), station_index, trips, stops, invalid)
    days_by_code = defaultdict(set)
    for code, days in trips.values():
        days_by_code[code].update(day for day in days if 0 <= day < 7)

    calls = [set() for _ in stations]
    daily_calls = [defaultdict(set) for _ in stations]
    sleeper_runs = set()
    corrected = set()
    weekly_runs = []
    latest_runs = []

    def connections():
        run = 0
        for train, raw_entries in stops.items():
            code, days = trips[train]
            if not days:
                continue
            raw_entries.sort()
            if train in invalid or len(raw_entries) < 2:
                invalid.add(train)
                continue
            entries = normalize_arrivals(raw_entries)
            if entries is None:
                invalid.add(train)
                continue
            if entries != raw_entries:
                corrected.add(train)
            sleeper = weekend_sleeper(code, entries, days_by_code[code])
            last_day = max(days)
            segments = list(zip(entries, entries[1:]))
            for day in sorted(days):
                shift = day * DAY
                weekly_runs.append(any(a[4] and 0 <= a[3] + shift < WEEK for a, _ in segments))
                latest_runs.append(day == last_day)
                if entries[0][2] + shift < WEEK and entries[-1][3] + shift >= 0:
                    for _, station, arrival, departure, pickup, dropoff in entries:
                        if (pickup or dropoff) and (0 <= arrival + shift < WEEK or 0 <= departure + shift < WEEK):
                            calls[station].add(run)
                            stop_day = max(0, (arrival + shift) // DAY)
                            daily_calls[station][stop_day].add(run)
                            if sleeper:
                                sleeper_runs.add(run)
                for index, (a, b) in enumerate(segments):
                    departure = a[3] + shift
                    if departure >= 0:
                        yield departure, run, index, b[2] + shift, a[1], b[1], a[4], b[5], index == len(segments) - 1
                run += 1

    events = np.fromiter(connections(), dtype=CONNECTION)
    events.sort(order=('departure', 'run', 'sequence'))
    return (stations, calls, events, np.asarray(weekly_runs), np.asarray(latest_runs), sleeper_runs,
            snapshot, version, week_start, week_start + timedelta(days=max(observed_days)), len(invalid), len(corrected), supplemented,
            daily_calls)


def scan_reachability(events, size, first_end=DAY, latest_events=None):
    """Find destinations reachable directly or with at most one transfer."""
    direct_all = np.full((size, size), UNREACHED, dtype=np.int32)
    onboard = {}
    for departure, run, _, arrival, origin, dest, pickup, dropoff, final in events:
        flags = onboard.get(run)
        if flags is None:
            flags = onboard[run] = np.zeros(size, dtype=np.bool_)
        if pickup and 0 <= departure < first_end:
            flags[origin] = True
        if dropoff:
            np.minimum(direct_all[dest], arrival, out=direct_all[dest], where=flags)
        if final:
            del onboard[run]
    direct = direct_all < UNREACHED
    once = direct.copy()
    onboard.clear()
    # A later run of the same scheduled trip offers the same stops. If an
    # origin can catch any run for its second leg, it can catch the last one.
    second_legs = events if latest_events is None else latest_events
    for departure, run, _, _, origin, dest, pickup, dropoff, final in second_legs:
        flags = onboard.get(run)
        if flags is None:
            flags = onboard[run] = np.zeros(size, dtype=np.bool_)
        if pickup:
            flags |= direct_all[origin] <= departure - TRANSFER
        if dropoff:
            once[dest] |= flags
        if final:
            del onboard[run]
    return direct, once


def next_boardings(events, station_count):
    """Index the first departure that can be caught after each arrival."""
    boardings = np.flatnonzero(events['pickup'])
    board_stations = events['origin'][boardings]
    boardings = boardings[np.argsort(board_stations, kind='stable')]
    board_offsets = np.r_[0, np.bincount(board_stations, minlength=station_count).cumsum()]
    alightings = np.flatnonzero(events['dropoff'])
    alight_stations = events['dest'][alightings]
    alightings = alightings[np.argsort(alight_stations, kind='stable')]
    alight_offsets = np.r_[0, np.bincount(alight_stations, minlength=station_count).cumsum()]
    onward = np.full(len(events), -1, dtype=np.int32)
    for station in range(station_count):
        boards = boardings[board_offsets[station]:board_offsets[station + 1]]
        alights = alightings[alight_offsets[station]:alight_offsets[station + 1]]
        positions = np.searchsorted(events['departure'][boards], events['arrival'][alights] + TRANSFER)
        valid = positions < len(boards)
        onward[alights[valid]] = boards[positions[valid]]
    return onward


def shortest_journey_times(events, station_count, destination_groups, duration_limit, first_end=DAY):
    """Return minimum elapsed minutes per mode, destination group and origin."""
    events = np.asarray(events, dtype=CONNECTION)
    if duration_limit is not None:
        events = events[events['arrival'] < first_end + duration_limit]
    onward_boardings = next_boardings(events, station_count)
    # Keep a departure's suffix until the last arrival that needs it in the reverse scan.
    event_count = len(events)
    first_use = np.full(event_count, event_count, dtype=np.int32)
    transfers = np.flatnonzero(onward_boardings >= 0).astype(np.int32)
    np.minimum.at(first_use, onward_boardings[transfers], transfers)
    del transfers

    destination_count = len(destination_groups)
    runs, run_by_event = np.unique(events['run'], return_inverse=True)
    run_count = len(runs)
    shortest = np.full((station_count, 2, destination_count), UNREACHED, dtype=np.int32)
    batch_size = 256
    departures = events['departure']
    arrivals_at_stop = events['arrival']
    origins, destinations = events['origin'], events['dest']
    pickups, dropoffs = events['pickup'], events['dropoff']
    for start in range(0, destination_count, batch_size):
        groups = destination_groups[start:start + batch_size]
        size = len(groups)
        destinations_at_station = [[] for _ in range(station_count)]
        for target, members in enumerate(groups):
            for station in members:
                destinations_at_station[station].append(target)

        onboard = np.full((run_count, 2, size), UNREACHED, dtype=np.int32)
        station_arrivals = np.full((station_count, size), UNREACHED, dtype=np.int32)
        boarding_suffix = {}
        best_elapsed = shortest[:, :, start:start + size]
        for index in range(event_count - 1, -1, -1):
            departure, run, arrival = departures[index], run_by_event[index], arrivals_at_stop[index]
            origin, dest = origins[index], destinations[index]
            arrivals = onboard[run]
            if dropoffs[index]:
                for target in destinations_at_station[dest]:
                    arrivals[:, target] = np.minimum(arrivals[:, target], arrival)
                onward = onward_boardings[index]
                if onward >= 0:
                    # This suffix contains the best arrivals across all departures
                    # from the transfer station at or after the required wait.
                    np.minimum(arrivals[1], boarding_suffix[onward], out=arrivals[1])
                    if first_use[onward] == index:
                        del boarding_suffix[onward]
            if pickups[index]:
                best_arrival = station_arrivals[origin]
                np.minimum(best_arrival, arrivals[1], out=best_arrival)
                if first_use[index] < event_count:
                    boarding_suffix[index] = best_arrival.copy()
                if 0 <= departure < first_end:
                    elapsed = np.where(arrivals == UNREACHED, UNREACHED, arrivals - departure)
                    if duration_limit is not None:
                        elapsed[elapsed > duration_limit] = UNREACHED
                    result = best_elapsed[origin]
                    np.minimum(result, elapsed, out=result)

        for target, members in enumerate(groups):
            best_elapsed[list(members), :, target] = 0
    return shortest.transpose(1, 2, 0)


def coordinates(lon, lat):
    try:
        lon, lat = float(lon), float(lat)
    except (ValueError, TypeError):
        return None
    return [round(lon, 5), round(lat, 5)] if 70 <= lon <= 140 and 15 <= lat <= 56 else None


def city_index(stations, directory, official_groups, boundary_path, reference_path):
    boundary = json.loads(boundary_path.read_text(encoding="utf-8"))
    cities = {}
    city_names = defaultdict(set)
    geometry_by_province = defaultdict(list)
    prepared = []
    for feature in boundary["features"]:
        props = feature["properties"]
        code, name, province = props["code"], props["name"], props["province"]
        geometry = shape(feature["geometry"]).buffer(0)
        if geometry.is_empty:
            continue
        center = max(geometry.geoms, key=lambda part: part.area).representative_point() if geometry.geom_type == "MultiPolygon" else geometry.representative_point()
        cities[code] = {"id": code, "name": short_name(name), "region": province, "xy": coordinates(center.x, center.y)}
        city_names[short_name(name)].add(code)
        geometry_by_province[province].append(geometry)
        prepared.append((code, geometry.bounds, prep(geometry)))

    with reference_path.open(encoding="utf-8-sig", newline="") as handle:
        reference = defaultdict(list)
        for row in csv.DictReader(handle):
            reference[row["车站"]].append(row)

    def spatial(xy):
        point = Point(xy)
        for code, (left, bottom, right, top), polygon in prepared:
            if left <= xy[0] <= right and bottom <= xy[1] <= top and polygon.covers(point):
                return code
        return None

    groups = defaultdict(list)
    station_rows = []
    for index, station in enumerate(stations):
        stop_id, name = station["stop_id"], station["stop_name"]
        booking_city = directory.get(stop_id, (None, None, ""))[2]
        gtfs_xy = coordinates(station["stop_lon"], station["stop_lat"])
        local = reference.get(name, [])
        if gtfs_xy and len(local) > 1:
            local = sorted(local, key=lambda row: sum((a-b)**2 for a, b in zip(coordinates(row["经度"], row["纬度"]) or (0, 0), gtfs_xy)))
        row = local[0] if local else {}
        xy = coordinates(row.get("经度"), row.get("纬度")) or gtfs_xy
        candidates = city_names.get(short_name(row.get("市", "")), set())
        city = next((code for code in sorted(candidates) if cities[code]["region"] == row.get("省")), None)
        if city is None and xy:
            city = spatial(xy)
        if city is None and len(matches := city_names.get(short_name(booking_city), ())) == 1:
            city = next(iter(matches))
        if city:
            groups[city].append(index)
        station_rows.append({"id": stop_id, "name": name, "city": city, "xy": xy,
                             "cityName": cities[city]["name"] if city else None,
                             "region": cities[city]["region"] if city else None})

    for code, members in groups.items():
        named_station = next((station_rows[i]["xy"] for i in members if station_rows[i]["name"] == cities[code]["name"] and station_rows[i]["xy"]), None)
        if named_station:
            cities[code]["xy"] = named_station

    outlines = []
    for parts in geometry_by_province.values():
        province = unary_union(parts).simplify(0.055, preserve_topology=True)
        polygons = province.geoms if province.geom_type == "MultiPolygon" else [province]
        outlines.extend([[round(x, 3), round(y, 3)] for x, y in poly.exterior.coords] for poly in polygons if poly.area > 0.013)

    def make_primary(active_groups):
        primary = {}
        for code, members in active_groups.items():
            official = set(official_groups.get(code, ()))
            included = [i for i in members if official.intersection([station_rows[i]["id"], *station_rows[i].get("aliases", [])])]
            primary[code] = included or members
            cities[code]["official"] = bool(included)
        return primary

    return cities, station_rows, groups, make_primary, outlines


def merge_station_codes(station_rows, calls, events, directory, daily_calls=None):
    """Merge operator aliases of the same station before counting or transferring."""
    colocated = defaultdict(list)
    canonical = list(range(len(station_rows)))
    for i, row in enumerate(station_rows):
        if row["city"] and row["xy"]:
            colocated[(row["city"], row["name"], *row["xy"])].append(i)
    for members in colocated.values():
        if len(members) == 1:
            continue
        official = [i for i in members if directory.get(station_rows[i]["id"], (None,))[0] == station_rows[i]["name"]]
        if len(official) != 1:
            continue
        target = official[0]
        aliases = [i for i in members if i != target]
        station_rows[target]["aliases"] = [station_rows[i]["id"] for i in aliases]
        for i in aliases:
            canonical[i] = target
            calls[target].update(calls[i])
            calls[i].clear()
            if daily_calls is not None:
                for day, runs in daily_calls[i].items():
                    daily_calls[target][day].update(runs)
                daily_calls[i].clear()
    events = np.asarray(events, dtype=CONNECTION)
    canonical = np.asarray(canonical, dtype=np.int32)
    events['origin'] = canonical[events['origin']]
    events['dest'] = canonical[events['dest']]
    return events


def speed_buckets(times):
    return np.searchsorted(LIMITS, times, side="left").astype(np.uint8)


def min_to_group(values, group, boolean=False):
    if not group:
        return np.full(values.shape[1], False if boolean else UNREACHED, dtype=values.dtype)
    subset = values[group]
    return subset.any(axis=0) if boolean else subset.min(axis=0)


def record(row, idx, values, capitals, calls):
    direct, once, quick, flex = (matrix.copy() for matrix in values)
    direct[idx] = once[idx] = False
    quick[idx] = flex[idx] = UNREACHED
    quick_bins, flex_bins = speed_buckets(quick), speed_buckets(flex)
    bits = direct.astype(np.uint8) | (once.astype(np.uint8) << 1) | (quick_bins << 2) | (flex_bins << 5)
    row.update(calls=calls, reach=[int(direct.sum()), int(once.sum())],
               speed=[[int((bins <= i).sum()) for i in range(4)] for bins in (quick_bins, flex_bins)])
    times = [[int(t) if t < UNREACHED else None for t in mode] for mode in capitals]
    row["capital"] = []
    for mode in times:
        known = [t for t in mode if t is not None]
        row["capital"].append([len(known), round(sum(known) / len(known), 1) if known else None])
    return [base64.b64encode(bits.tobytes()).decode("ascii"), *times]


def write_json(path, value):
    payload = json.dumps(value, ensure_ascii=False, separators=(",", ":")).encode("utf-8")
    raw = gzip.compress(payload, compresslevel=6, mtime=0) if path.suffix == ".gz" else payload
    temporary = path.with_suffix(path.suffix + ".tmp")
    temporary.write_bytes(raw)
    temporary.replace(path)


def write_capital_matrix(output, week_start, capital_times):
    missing_row = [None] * len(CAPITAL_CODES)
    direct, unlimited = zip(*(capital_times.get(code, (missing_row, missing_row)) for code in CAPITAL_CODES))
    write_json(output / "capital-matrix.json", {"weekStart": week_start.isoformat(), "cityIds": CAPITAL_CODES,
                                                 "direct": direct, "unlimited": unlimited})


def build(args):
    with ZipFile(args.gtfs) as feed:
        (stations, calls, events, weekly_runs, latest_runs, sleeper_runs,
         snapshot, version, week_start, schedule_end, invalid, corrected, supplemented, daily_calls) = read_schedule(feed, args.date, args.supplements)
    print(f"Loaded {len(events):,} connections through {schedule_end}.", flush=True)
    directory = station_directory(args.directory) if args.directory else {}
    official = json.loads(args.main_stations.read_text(encoding="utf-8")) if args.main_stations else {}
    cities, station_rows, all_groups, primary_groups, outlines = city_index(stations, directory, official, args.boundaries, args.stations)
    events = merge_station_codes(station_rows, calls, events, directory, daily_calls)
    direct, once = scan_reachability(events[weekly_runs[events['run']]], len(stations), WEEK,
                                    events[latest_runs[events['run']]])
    active = [i for i, stops in enumerate(calls) if stops or direct[:, i].any() or direct[i, :].any()]
    active_set = set(active)
    groups = {code: [i for i in members if i in active_set] for code, members in all_groups.items()}
    groups = {code: members for code, members in groups.items() if members}
    primary = primary_groups(groups)
    city_codes = sorted(groups, key=lambda code: (cities[code]["name"], code))
    station_ids = [i for i in active if station_rows[i]["city"]]
    capital_groups = [primary.get(code, []) for code in CAPITAL_CODES]
    print("Computing weekly shortest journeys within 24 hours.", flush=True)
    direct_time, transfer_time = shortest_journey_times(events, len(stations), [(i,) for i in active], LIMITS[-1], WEEK)
    print("Computing shortest journeys to capitals through the end of the published timetable.", flush=True)
    by_capital = shortest_journey_times(events, len(stations), capital_groups, None, WEEK)
    station_metrics = (direct, once, direct_time, transfer_time)

    args.output.mkdir(parents=True, exist_ok=True)
    time_index = {station: i for i, station in enumerate(active)}
    capital_times = {}
    for scope, sources in (("stations", station_ids), ("cities", city_codes)):
        rows, detail = [], []
        if scope == "cities":
            matrix = [np.stack([min_to_group(values, primary[code] if m < 2 else [time_index[i] for i in primary[code]], m < 2)
                                for code in city_codes]) for m, values in enumerate(station_metrics)]
        else:
            matrix = [values[station_ids if m < 2 else [time_index[i] for i in station_ids]]
                      for m, values in enumerate(station_metrics)]
        for idx, source in enumerate(sources):
            if scope == "stations":
                row = station_rows[source]
                members = [source]
                row["maxDailyCalls"] = max(map(len, daily_calls[source].values()), default=0)
            else:
                row = cities[source]
                members = primary[source]
                row["stations"] = [station_rows[i]["name"] for i in members]
                row["stationCodes"] = [station_rows[i]["id"] for i in members]
                row["totalStations"] = len(groups[source])
            served_runs = set().union(*(calls[i] for i in members))
            row['callsWithoutWeekendSleepers'] = len(served_runs - sleeper_runs)
            values = [part[:, members].any(axis=1) if m < 2 else part[:, members].min(axis=1) for m, part in enumerate(matrix)]
            entry = record(row, idx, values, [mode[:, members].min(axis=1) for mode in by_capital], len(served_runs))
            detail.append(entry)
            if scope == "cities" and source in CAPITAL_CODES:
                capital_times[source] = entry[1:]
            rows.append(row)
            if len(detail) == SHARD_SIZE or idx == len(sources) - 1:
                write_json(args.output / f"detail-{scope}-{idx // SHARD_SIZE}.json.gz", detail)
                detail = []
        write_json(args.output / f"{scope}.json", rows)

    metadata = {"date": snapshot.isoformat(), "feedDate": version.isoformat(), "source": SOURCE,
                "weekStart": week_start.isoformat(), "weekEnd": (week_start + timedelta(days=6)).isoformat(),
                "scheduleEnd": schedule_end.isoformat(), "weekendSleeperRuns": len(sleeper_runs),
                "download": GTFS_URL, "stationCount": len(station_ids), "cityCount": len(city_codes),
                "officialGroups": sum(cities[code]["official"] for code in city_codes),
                "unmappedStations": [station_rows[i]["name"] for i in active if not station_rows[i]["city"]],
                "excludedTimetables": invalid, "correctedTimetables": corrected, "supplementedTimetables": supplemented,
                "transferMinutes": TRANSFER,
                "thresholds": LIMITS, "shardSize": SHARD_SIZE,
                "capitals": [{key: cities[code][key] for key in ("id", "name", "xy")} for code in CAPITAL_CODES]}
    write_json(args.output / "map.json", outlines)
    write_capital_matrix(args.output, week_start, capital_times)
    write_json(args.output / "meta.json", metadata)
    print(f"{snapshot}: {len(station_ids)} stations, {len(city_codes)} cities, "
          f"{metadata['officialGroups']} verified city groups, {len(events)} timed connections.", flush=True)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--gtfs", type=Path, required=True)
    parser.add_argument("--directory", type=Path)
    parser.add_argument("--main-stations", type=Path)
    parser.add_argument("--date", type=date.fromisoformat)
    parser.add_argument("--supplements", type=Path, default=ROOT / "rail-ranking/timetable-supplements.json")
    parser.add_argument("--stations", type=Path, default=ROOT / "reference-data/stations_data.csv")
    parser.add_argument("--boundaries", type=Path, default=ROOT / "data/china_city_boundaries.geojson")
    parser.add_argument("--output", type=Path, default=ROOT / "rail-ranking/data")
    build(parser.parse_args())


if __name__ == "__main__":
    main()
