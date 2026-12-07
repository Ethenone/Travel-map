"""Collect 12306 booking groups with one public lookup per identifiable city."""

import argparse
import csv
import json
import re
import shutil
import ssl
import subprocess
import time
from collections import defaultdict
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlencode
from urllib.request import Request, urlopen


ROOT = Path(__file__).resolve().parents[1]
STATION_URL = "https://kyfw.12306.cn/otn/resources/js/framework/station_name.js"
GROUP_URL = "https://www.12306.cn/index/otn/index12306/queryScSname"


def short_name(name):
    return re.sub(r"(特别行政区|自治州|地区|林区|市|盟)$", "", name)


def station_directory(path):
    rows = (entry.split("|") for entry in path.read_text(encoding="utf-8-sig").split("@")[1:])
    return {row[2]: (row[1], row[6], row[7]) for row in rows if len(row) >= 9}


def named_seeds(directory, boundaries, reference):
    groups = defaultdict(list)
    for code, (name, city_code, city_name) in directory.items():
        if city_code:
            groups[city_name].append((name, code, city_code))
    with reference.open(encoding="utf-8-sig", newline="") as handle:
        aliases = defaultdict(set)
        for row in csv.DictReader(handle):
            name = short_name((row["市"] or "").strip())
            if name:
                aliases[name].add(row["车站"])
    for feature in boundaries["features"]:
        props = feature["properties"]
        city = short_name(props["name"])
        candidates = groups.get(city, [])
        if props["code"] == "810000":
            candidates = [(n, s, g) for s, (n, g, _) in directory.items() if n == "香港西九龙"]
        # A booking city can lack a namesake station (e.g. 武汉). In that case
        # choose a listed member with the same official city code and name.
        if candidates:
            candidates = sorted(candidates, key=lambda row: (row[0] != city, row[0] not in aliases[city], len(row[0]), row[0]))
            yield props["code"], candidates[0][1]


def lookup(code, context, curl=None):
    form = urlencode({"station_telecode": code})
    if curl:
        response = subprocess.run([curl, "--silent", "--show-error", "--max-time", "12", "--data", form,
                                   "--write-out", "\n%{http_code}", GROUP_URL], capture_output=True, check=False)
        body, status = response.stdout.rsplit(b"\n", 1)
        if response.returncode:
            raise URLError(response.stderr.decode(errors="replace").strip())
        if int(status) >= 400:
            raise HTTPError(GROUP_URL, int(status), "Station-group lookup failed", None, None)
        payload = json.loads(body)
    else:
        request = Request(GROUP_URL, data=form.encode())
        with urlopen(request, timeout=12, context=context) as response:
            payload = json.load(response)
    if payload.get("status") is not True or not isinstance(payload.get("data"), list):
        return []
    return sorted({item.split(",", 1)[0] for item in payload["data"] if "," in item})


def save_groups(path, result):
    pending = path.with_suffix(path.suffix + ".tmp")
    pending.write_text(json.dumps(result, ensure_ascii=False, sort_keys=True), encoding="utf-8")
    pending.replace(path)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--directory", type=Path, required=True)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    context = ssl.create_default_context()
    curl = shutil.which("curl")
    if not args.directory.exists():
        with urlopen(STATION_URL, timeout=30, context=context) as response:
            args.directory.write_bytes(response.read())
    directory = station_directory(args.directory)
    boundaries = json.loads((ROOT / "data/china_city_boundaries.geojson").read_text(encoding="utf-8"))
    result = json.loads(args.output.read_text(encoding="utf-8")) if args.output.exists() else {}
    seeds = sorted(named_seeds(directory, boundaries, ROOT / "reference-data/stations_data.csv"), key=lambda item: (item[0][2:] not in {"0000", "0100"}, item[0]))
    failures = 0
    try:
        for city, station in seeds:
            if city in result:
                continue
            try:
                codes = lookup(station, context, curl)
                if station in codes:
                    result[city] = codes
                    if len(result) % 25 == 0:
                        save_groups(args.output, result)
                        print(f"Verified {len(result)} city groups.", flush=True)
                failures = 0
            except HTTPError as error:
                if error.code in (403, 429):
                    raise
                print(f"{city} {station}: HTTP {error.code}", flush=True)
                failures += 1
            except (URLError, TimeoutError, ValueError) as error:
                print(f"{city} {station}: {error}", flush=True)
                failures += 1
            if failures >= 5:
                raise RuntimeError("Stopped after five consecutive failed 12306 lookups.")
            time.sleep(0.35)
    finally:
        save_groups(args.output, result)
        print(f"Saved {len(result)} verified groups from {len(seeds)} booking-city seeds.", flush=True)


if __name__ == "__main__":
    main()
