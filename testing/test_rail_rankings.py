import sys
import unittest
from collections import defaultdict
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "utils"))

from build_rail_rankings import DAY, UNREACHED, WEEK, apply_timetable_supplements, merge_station_codes, normalize_arrivals, scan_reachability, shortest_journey_times, speed_buckets, weekend_sleeper


def connection(run, origin, destination, departure, arrival, segment=0, final=True):
    return departure, run, segment, arrival, origin, destination, True, True, final


class RailRankingsTest(unittest.TestCase):
    def test_timetable_supplement_extends_a_trip_without_counting_it_twice(self):
        trips = {'inbound': ('V6520', {0, 4, 7})}
        stops = {'inbound': [(1, 0, 840, 840, True, True), (2, 1, 900, 900, True, True)]}
        supplements = [{'code': 'V6520', 'replaces': 'inbound',
                        'stops': [('A', '14:00:00', '14:00:00'), ('B', '15:00:00', '15:00:00'), ('C', '17:00:00', '17:00:00')]},
                       {'code': 'V6518', 'weekdays': [0, 6],
                        'stops': [('C', '08:00:00', '08:00:00'), ('B', '10:00:00', '10:00:00'), ('A', '11:00:00', '11:00:00')]}]
        self.assertEqual(apply_timetable_supplements(supplements, {'A': 0, 'B': 1, 'C': 2}, trips, stops, set()), 2)
        self.assertEqual(trips['inbound'], ('V6520', {7}))
        self.assertEqual(trips['supplement:V6520:0'], ('V6520', {0, 4}))
        self.assertEqual(trips['supplement:V6518:2'], ('V6518', {0, 6}))
        self.assertEqual([entry[1] for entry in stops['supplement:V6520:0']], [0, 1, 2])

    def test_cross_midnight_arrival_is_assigned_to_the_previous_day(self):
        entries = [(1, 0, 22 * 60 + 48, 22 * 60 + 51, True, True),
                   (2, 1, 47 * 60 + 53, DAY + 15, True, True),
                   (3, 2, 26 * 60 + 10, 26 * 60 + 13, True, True)]
        expected = [entries[0], (2, 1, 23 * 60 + 53, DAY + 15, True, True), entries[2]]
        self.assertEqual(normalize_arrivals(entries), expected)
        self.assertEqual(normalize_arrivals(expected), expected)
        self.assertIsNone(normalize_arrivals([entries[0], (2, 1, 23 * 60 + 53, 23 * 60 + 15, True, True)]))
        self.assertIsNone(normalize_arrivals([entries[0], (2, 1, 46 * 60 + 30, DAY + 15, True, True)]))

    def test_same_train_and_same_station_transfers(self):
        events = [
            connection(0, 0, 1, 480, 510, final=False),
            connection(0, 1, 6, 510, 530, segment=1),
            connection(1, 1, 2, 524, 539),
            connection(2, 1, 3, 525, 540),
            connection(3, 3, 4, 555, 570),
            connection(4, 5, 2, 525, 535),
        ]
        events.sort()
        direct, once = scan_reachability(events, 7)
        quickest_direct, quickest_transfer = shortest_journey_times(events, 7, [(i,) for i in range(7)], 1440)
        self.assertTrue(direct[6, 0])
        self.assertEqual(quickest_direct[6, 0], 50)
        self.assertEqual(quickest_transfer[2, 0], UNREACHED)
        self.assertTrue(once[3, 0])
        self.assertFalse(once[4, 0])
        self.assertEqual(quickest_transfer[4, 0], 90)

    def test_first_boarding_windows_and_overnight_transfer(self):
        events = [connection(0, 0, 1, 420, 470), connection(1, 0, 2, 1420, 1450),
                  connection(2, 2, 3, 1465, 1490), connection(3, 4, 3, 1500, 1520)]
        direct, once = scan_reachability(events, 5)
        quickest_direct, quickest_transfer = shortest_journey_times(events, 5, [(i,) for i in range(5)], 1440)
        self.assertTrue(direct[1, 0])
        self.assertEqual(quickest_direct[1, 0], 50)
        self.assertTrue(once[3, 0])
        self.assertEqual(quickest_transfer[3, 0], 70)
        self.assertFalse(direct[3, 4])
        self.assertEqual(quickest_direct[3, 4], UNREACHED)
        self.assertEqual(list(speed_buckets(quickest_transfer[:, 0])), [0, 0, 0, 1, 4])

    def test_shortest_trip_can_arrive_later_and_includes_transfer_wait(self):
        events = [connection(0, 0, 2, 300, 425), connection(1, 0, 1, 650, 680),
                  connection(2, 1, 2, 694, 700), connection(3, 1, 2, 695, 710),
                  connection(4, 0, 2, 820, 900)]
        quickest_direct, quickest_transfer = shortest_journey_times(events, 3, [(2,)], 1440)
        self.assertEqual(quickest_direct[0, 0], 80)
        self.assertEqual(quickest_transfer[0, 0], 60)
        self.assertEqual(list(speed_buckets(quickest_transfer[0])), [0, 0, 0])

    def test_weekend_departure_and_capital_journey_over_72_hours(self):
        departure = WEEK - 60
        late_departure = departure + 3 * DAY + 5
        events = [connection(0, 0, 1, departure, departure + 30),
                  connection(1, 2, 1, WEEK + 15, WEEK + 60),
                  connection(2, 1, 3, late_departure, late_departure + 30)]
        direct, once = scan_reachability(events[:1], 4, WEEK, events)
        self.assertTrue(direct[1, 0])
        self.assertTrue(once[3, 0])
        self.assertFalse(once[3, 2])
        reduced = shortest_journey_times(events, 4, [(1,), (3,)], DAY, WEEK)
        unlimited = shortest_journey_times(events, 4, [(1,), (3,)], None, WEEK)
        self.assertEqual(reduced[0, 0, 0], 30)
        self.assertEqual(reduced[1, 1, 0], UNREACHED)
        self.assertEqual(unlimited[1, 1, 0], 3 * DAY + 35)
        self.assertEqual(unlimited[1, 1, 2], UNREACHED)

    def test_weekend_sleeper_requires_an_overnight_weekend_service(self):
        overnight = [(1, 0, 1260, 1260, True, True), (2, 1, 1900, 1900, True, True)]
        self.assertTrue(weekend_sleeper('D902', overnight, {0, 4, 5, 6}))
        self.assertTrue(weekend_sleeper('G897', overnight, {4, 6}))
        self.assertFalse(weekend_sleeper('D902', overnight, set(range(7))))
        self.assertFalse(weekend_sleeper('D902', overnight, {1, 2}))
        self.assertFalse(weekend_sleeper('D902', overnight[:1], {4, 6}))
        self.assertFalse(weekend_sleeper('G10', overnight, {4, 6}))

    def test_same_station_codes_allow_transfer_and_deduplicate_calls(self):
        same_station = {"name": "Central", "city": "A", "xy": [120, 30]}
        rows = [{"id": "A", "name": "A"}, dict(same_station, id="OLD"),
                dict(same_station, id="NEW"), {"id": "B", "name": "B"}]
        for row in (rows[0], rows[-1]):
            row.update(city=None, xy=None)
        calls = [{2}, {0, 1}, {0, 2}, {3}]
        daily = [defaultdict(set), defaultdict(set, {0: {0, 1}}),
                 defaultdict(set, {0: {0}, 1: {2}}), defaultdict(set)]
        events = [connection(0, 0, 1, 480, 510), connection(1, 2, 3, 525, 545)]
        events = merge_station_codes(rows, calls, events, {"NEW": ("Central", "A", "A")}, daily)
        direct, once = scan_reachability(events, len(rows))
        _, quickest_transfer = shortest_journey_times(events, len(rows), [(3,)], 1440)
        self.assertEqual(calls[2], {0, 1, 2})
        self.assertFalse(calls[1])
        self.assertEqual(daily[2], {0: {0, 1}, 1: {2}})
        self.assertFalse(daily[1])
        self.assertFalse(direct[3, 0])
        self.assertTrue(once[3, 0])
        self.assertEqual(quickest_transfer[0, 0], 65)


if __name__ == "__main__":
    unittest.main()
