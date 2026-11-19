import csv
import sys
import tempfile
import unittest
from pathlib import Path

from openpyxl import Workbook

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))
from build_real_rail_routes import astar, load_stations


class RailMatchingTests(unittest.TestCase):
    def test_overlapping_snap_candidates_do_not_skip_station_leg(self):
        network = {
            "nodes": [(114, 36), (114.01, 36), (114, 36.02)],
            "edges": [{"length_km": 0.9, "line_key": "马磁"}],
            "adjacency": [[(1, 0)], [(0, 0)], []],
        }
        path = astar(network, [0, 2], [1, 2], (114, 36), (114.01, 36), require_rail_path=True)
        self.assertEqual(path, [(0, 1, 0)])

    def test_workbook_fills_missing_stops_without_replacing_reference(self):
        with tempfile.TemporaryDirectory() as folder:
            reference = Path(folder) / "stations.csv"
            with reference.open("w", encoding="utf-8", newline="") as file:
                writer = csv.writer(file)
                writer.writerow(["车站", "经度", "纬度", "省", "市"])
                writer.writerow(["邯郸", 114.46, 36.60, "河北省", "邯郸市"])
            workbook = Workbook()
            sheet = workbook.active
            sheet.title = "车站列表"
            sheet.append(["车站", "经度", "纬度", "省", "市"])
            sheet.append(["邯郸", 0, 0, "", ""])
            sheet.append(["马头", 114.426981, 36.476102, "河北省", "邯郸市"])
            sheet.append(["无坐标站", None, None, "", ""])
            path = Path(folder) / "trips.xlsx"
            workbook.save(path)
            stations = load_stations(reference, path)
            self.assertEqual(stations["邯郸"]["coord"], (114.46, 36.60))
            self.assertEqual(stations["马头"]["coord"], (114.426981, 36.476102))
            self.assertNotIn("无坐标站", stations)


if __name__ == "__main__":
    unittest.main()
