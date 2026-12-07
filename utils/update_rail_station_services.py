"""Summarize scheduled passenger calls at stations in the trip catalog."""

from __future__ import annotations

import argparse
import csv
import io
import json
import shutil
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone
from pathlib import Path
from tempfile import NamedTemporaryFile, TemporaryFile
from urllib.parse import urlencode
from urllib.request import Request, urlopen
from zipfile import BadZipFile, ZipFile


DATA_DIR = Path(__file__).resolve().parents[1] / "data"
OUTPUT = DATA_DIR / "rail_station_services.json"
SOURCE = "https://github.com/wensimehrp/chinese-railway-gtfs"
GTFS_URL = f"{SOURCE}/releases/latest/download/output_gtfs.zip"
STATION_CODES_URL = "https://www.12306.cn/en/js/core/framework/station_name.js"
STATION_TIMETABLE_URL = "https://mobile.12306.cn/wxxcx/wechat/bigScreen/queryTrainByStation"


def china_today():
    return datetime.now(timezone(timedelta(hours=8))).date()


def visited_stations(trips):
    return {
        place["name"]
        for trip in trips if trip["mode"] == "train"
        for place in (trip["origin"], trip["destination"])
        if place.get("country") in {"中国", "China", "Hong Kong (China)"} and place.get("name")
    }


def gtfs_rows(feed, filename):
    with io.TextIOWrapper(feed.open(f"{filename}.txt"), encoding="utf-8-sig", newline="") as rows:
        yield from csv.DictReader(rows)


def gtfs_date(value):
    return datetime.strptime(value, "%Y%m%d").date()


def station_services(feed, names, checked_on):
    info = next(gtfs_rows(feed, "feed_info"), None)
    if not info:
        raise ValueError("The timetable has no feed information.")
    version = gtfs_date(info["feed_version"])
    end = min(version, checked_on)
    start = end - timedelta(days=6)
    if gtfs_date(info["feed_start_date"]) > start or gtfs_date(info["feed_end_date"]) < end:
        raise ValueError("The timetable does not cover a full week.")

    dates_by_service = defaultdict(set)
    for row in gtfs_rows(feed, "calendar_dates"):
        if row["exception_type"] == "1":
            dates_by_service[row["service_id"]].add(gtfs_date(row["date"]))
    if not dates_by_service:
        raise ValueError("The timetable contains no scheduled trains.")

    service_by_trip = {row["trip_id"]: row["service_id"] for row in gtfs_rows(feed, "trips")}
    stations = {row["stop_id"]: row["stop_name"] for row in gtfs_rows(feed, "stops") if row["stop_name"] in names}
    calls = defaultdict(lambda: defaultdict(set))
    for row in gtfs_rows(feed, "stop_times"):
        name = stations.get(row["stop_id"])
        if name is None or (row.get("pickup_type") == "1" and row.get("drop_off_type") == "1"):
            continue
        arrival, departure = row["arrival_time"], row["departure_time"]
        if not (arrival or departure):
            continue
        # GTFS uses hours past 24:00 for calls after the train's start date.
        day_offset = timedelta(days=int((arrival or departure).split(":")[0]) // 24)
        # GTFS trip IDs identify physical services even when their train number changes en route.
        trip_id = row["trip_id"]
        for service_date in dates_by_service[service_by_trip[trip_id]]:
            day = service_date + day_offset
            if start <= day <= end:
                calls[name][day].add((trip_id, row["stop_sequence"]))

    return {
        "source": SOURCE,
        "feedDate": version.isoformat(),
        "windowStart": start.isoformat(),
        "windowEnd": end.isoformat(),
        "checkedOn": checked_on.isoformat(),
        "maxDailyTrains": {name: max(map(len, calls[name].values()), default=None) for name in sorted(names)},
    }


def station_codes():
    with urlopen(STATION_CODES_URL, timeout=20) as response:
        stations = response.read().decode("utf-8-sig")
    entries = (entry.split("|") for entry in stations.split("@")[1:])
    return {row[1]: row[2] for row in entries if len(row) >= 3}


def station_timetable(code, day):
    query = urlencode({"train_start_date": day.strftime("%Y%m%d"), "train_station_code": code})
    request = Request(f"{STATION_TIMETABLE_URL}?{query}", data=b"", method="POST")
    with urlopen(request, timeout=20) as response:
        result = json.load(response)
    rows = result.get("data")
    if result.get("status") is not True or not isinstance(rows, list):
        raise ValueError("12306 did not return a station timetable.")
    # The same physical service may use multiple numbers along its route.
    trains = {row["train_no"]: row["station_train_code"] for row in rows}
    return sorted(trains.values())


def check_station_timetable(code, start):
    busiest = []
    busiest_day = start
    for offset in range(7):
        day = start + timedelta(days=offset)
        trains = station_timetable(code, day)
        if len(trains) > len(busiest):
            busiest = trains
            busiest_day = day
        if len(busiest) > 2:
            # One day above the threshold is enough to rule out this station.
            break
    return {
        "windowStart": start.isoformat(),
        "windowEnd": day.isoformat(),
        "observedOn": busiest_day.isoformat(),
        "dailyTrains": len(busiest),
        "trainNumbers": busiest,
    }


def write_summary(summary):
    with NamedTemporaryFile(mode="w", encoding="utf-8", dir=OUTPUT.parent, delete=False) as pending:
        pending_path = Path(pending.name)
        try:
            json.dump(summary, pending, ensure_ascii=False, indent=2)
            pending.write("\n")
            pending.close()
            pending_path.replace(OUTPUT)
        finally:
            pending_path.unlink(missing_ok=True)


def refresh_station_services(trips, local_feed=None, checked_on=None, verify_stations=None):
    checked_on = checked_on or china_today()
    names = visited_stations(trips)
    try:
        previous = json.loads(OUTPUT.read_text(encoding="utf-8"))
    except (FileNotFoundError, ValueError):
        previous = {}

    if local_feed is not None:
        with ZipFile(local_feed) as feed:
            summary = station_services(feed, names, checked_on)
        write_summary(summary)
        print(f"Checked {len(names)} rail stations against the {summary['feedDate']} timetable.")
        return

    if verify_stations and (unknown := set(verify_stations) - names):
        raise ValueError(f"Stations absent from the trip catalog: {', '.join(sorted(unknown))}")
    if (not verify_stations and previous.get("checkedOn") == checked_on.isoformat()
            and previous.get("stationTimetablesCheckedOn") == checked_on.isoformat()
            and names == previous.get("maxDailyTrains", {}).keys()):
        print(f"Rail station services already checked today ({previous['feedDate']} GTFS timetable).")
        return

    summary = previous.copy()
    if not verify_stations:
        try:
            with TemporaryFile() as download, urlopen(GTFS_URL, timeout=20) as response:
                shutil.copyfileobj(response, download)
                with ZipFile(download) as feed:
                    summary = station_services(feed, names, checked_on)
        except (OSError, ValueError, KeyError, BadZipFile) as error:
            if not previous:
                raise
            print(f"GTFS timetable not updated: {error}. Checking 12306 for candidate stations.")

    gtfs = summary.get("maxDailyTrains", {})
    checks = {name: record for name, record in previous.get("stationTimetables", {}).items() if name in names}
    # Missing and low GTFS counts both need checking. Previous checks expire when a newer
    # GTFS snapshot takes over, unless the station still needs verification.
    candidates = set(verify_stations) if verify_stations else {name for name in names if (gtfs.get(name) or 0) <= 2}
    checks = {name: record for name, record in checks.items()
              if name in candidates or record["observedOn"] >= summary.get("feedDate", "")}
    if candidates:
        try:
            codes = station_codes()
            for name in sorted(candidates):
                if name not in codes or checks.get(name, {}).get("windowStart") == checked_on.isoformat():
                    continue
                checks[name] = check_station_timetable(codes[name], checked_on)
        except (OSError, ValueError, KeyError) as error:
            print(f"12306 station timetables partially updated: {error}")
        else:
            if not verify_stations:
                summary["stationTimetablesCheckedOn"] = checked_on.isoformat()
        summary["stationTimetableSource"] = STATION_TIMETABLE_URL
        summary["stationTimetables"] = dict(sorted(checks.items()))
    write_summary(summary)
    print(f"Saved 12306 checks for {len(checks)} visited stations.")
    if verify_stations:
        missing = [name for name in verify_stations if checks.get(name, {}).get("windowStart") != checked_on.isoformat()]
        if missing:
            raise ValueError(f"No current 12306 timetable verification for: {', '.join(missing)}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    sources = parser.add_mutually_exclusive_group()
    sources.add_argument("--gtfs", type=Path, help="Read a local copy of the published GTFS ZIP.")
    sources.add_argument("--station", action="append", help="Verify a visited station with 12306. Can be repeated.")
    parser.add_argument("--as-of", type=date.fromisoformat, help="Use this date instead of today (YYYY-MM-DD).")
    args = parser.parse_args()
    try:
        catalog = json.loads((DATA_DIR / "trip_catalog.json").read_text(encoding="utf-8"))
        refresh_station_services(catalog, local_feed=args.gtfs, checked_on=args.as_of, verify_stations=args.station)
    except (OSError, ValueError, KeyError, BadZipFile) as error:
        parser.exit(1, f"Rail station services not updated: {error}\n")
