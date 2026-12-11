#!/usr/bin/env python3
"""Phase 1 regressions, driven through the studio the app ships today.

The suite starts its own API on a free loopback port against a throwaway in-memory database,
serves the same bundle Docker serves (`npm run site`), registers one account, and seeds three
lines through the API: a valid one, one whose station runs over the customer takt, and one with
a precedence cycle. Every assertion is a promise Phase 1 made and the current screens must keep:

* a line that passes is reported as valid, and nothing on the page claims certification;
* a line over takt is reported as infeasible, not silently balanced;
* a cyclic line is reported as invalid and the screen keeps working;
* an import with a bad row is refused, row by row, and changes nothing;
* the API refuses an invalid project body instead of storing it;
* a line with nothing assigned shows a dash, never a zero.

It installs nothing, touches no project outside the throwaway database, and closes only the
server, browser and context it started.
"""

from __future__ import annotations

import json
import os
from pathlib import Path
import signal
import socket
import subprocess
import sys
import time
import unittest
import urllib.error
import urllib.request

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]
EMAIL = 'phase1-browser@nour.test'
PASSWORD = 'strong-pass-1'

STATIONS = [
    {'id': 's1', 'code': 'ST-01', 'name': 'Preparation', 'operatorCount': 1},
    {'id': 's2', 'code': 'ST-02', 'name': 'Machine cell', 'operatorCount': 1},
]
TASKS = [
    {'id': 't1', 'code': 'OP-010', 'name': 'Prepare fixture', 'duration': 20, 'category': 'VA',
     'predecessors': [], 'assignedStationId': 's1', 'ergonomics': 'low'},
    {'id': 't2', 'code': 'OP-020', 'name': 'Machine dwell', 'duration': 30, 'category': 'NVAR',
     'predecessors': ['t1'], 'assignedStationId': 's2', 'ergonomics': 'moderate'},
]


def line(name: str, tasks=None, stations=None, params=None) -> dict:
    """A complete project body. One hour of one shift for 60 units puts the takt at 60 s."""
    return {
        'id': 'browser-' + name,
        'name': name,
        'partNumber': 'REG-001',
        'plantLocation': 'Test facility',
        'lastModified': '2026-01-01T00:00:00.000Z',
        'operatingParams': params or {
            'demandUnitsPerPeriod': 60, 'demandPeriodDays': 1, 'shiftsPerDay': 1,
            'hoursPerShift': 1, 'plannedDowntimeMinutesPerShift': 0,
            'oeeTargetPercent': 85, 'targetBufferPercent': 10,
        },
        'stations': stations if stations is not None else STATIONS,
        'tasks': tasks if tasks is not None else TASKS,
        'workers': [], 'models': [], 'scenarios': [],
    }


class Api:
    """The small part of the HTTP API the suite seeds and checks with."""

    def __init__(self, base: str) -> None:
        self.base = base
        self.cookie = ''

    def call(self, path: str, payload=None, method: str | None = None):
        data = json.dumps(payload).encode() if payload is not None else None
        request = urllib.request.Request(
            self.base + path, data=data, method=method,
            headers={'content-type': 'application/json'} if data else {},
        )
        if self.cookie:
            request.add_header('cookie', self.cookie)
        with urllib.request.urlopen(request, timeout=30) as response:
            return response.status, json.loads(response.read() or b'{}')

    def register(self) -> None:
        request = urllib.request.Request(
            self.base + '/api/auth/register',
            data=json.dumps({'orgName': 'Phase 1 factory', 'name': 'Reviewer',
                             'email': EMAIL, 'password': PASSWORD}).encode(),
            headers={'content-type': 'application/json'},
        )
        with urllib.request.urlopen(request, timeout=30) as response:
            self.cookie = response.headers['set-cookie'].split(';')[0]

    def create(self, name: str, data: dict) -> str:
        _, body = self.call('/api/projects', {'name': name, 'data': data})
        return body['project']['id']

    def project(self, project_id: str) -> dict:
        _, body = self.call('/api/projects/' + project_id)
        return body['project']

    def refuse(self, project_id: str, payload: dict) -> tuple[int, str]:
        """Send a write the API must reject, and say with what status and error."""
        try:
            self.call('/api/projects/' + project_id, payload, method='PUT')
        except urllib.error.HTTPError as error:
            return error.code, error.read().decode()
        return 200, ''


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return int(sock.getsockname()[1])


def wait_for_health(base: str, timeout: float = 90.0) -> None:
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(base + '/api/health', timeout=2) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(0.4)
    raise SystemExit('the API did not answer /api/health in time')


class Phase1BrowserRegressions(unittest.TestCase):
    @classmethod
    def setUpClass(cls) -> None:
        cls.port = free_port()
        cls.base = f'http://127.0.0.1:{cls.port}'
        # Build what Docker serves, so this suite cannot pass on a bundle production never ships.
        subprocess.run(['npm', 'run', 'site'], cwd=str(ROOT), check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
        env = dict(os.environ)
        env.update({'PORT': str(cls.port), 'JWT_SECRET': 'phase1-browser',
                    'SITE_DIR': str(ROOT / 'dist-site'), 'DATABASE_URL': 'pglite:memory://'})
        cls.server = subprocess.Popen(['npx', 'tsx', 'server/index.ts'], cwd=str(ROOT), env=env,
                                      stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT,
                                      start_new_session=True)
        wait_for_health(cls.base)
        cls.api = Api(cls.base)
        cls.api.register()
        cls.valid_id = cls.api.create('Valid line', line('valid'))
        cls.over_id = cls.api.create('Over takt line', line('over', tasks=[TASKS[0], dict(TASKS[1], duration=200)]))
        cls.cycle_id = cls.api.create('Cyclic line', line('cycle', tasks=[dict(TASKS[0], predecessors=['t2']), TASKS[1]]))
        cls.playwright = sync_playwright().start()
        try:
            cls.browser = cls.playwright.chromium.launch(args=['--no-sandbox'])
        except Exception:
            # A workstation without Playwright's own Chromium uses the installed Chrome.
            cls.browser = cls.playwright.chromium.launch(channel='chrome', args=['--no-sandbox'])
        context = cls.browser.new_context(viewport={'width': 414, 'height': 900}, locale='ar-EG')
        name, value = cls.api.cookie.split('=', 1)
        context.add_cookies([{'name': name, 'value': value, 'domain': '127.0.0.1', 'path': '/'}])
        cls.page = context.new_page()
        cls.page_errors: list[str] = []
        cls.page.on('pageerror', lambda error: cls.page_errors.append(str(error)))

    @classmethod
    def tearDownClass(cls) -> None:
        try:
            cls.browser.close()
        finally:
            cls.playwright.stop()
            try:
                os.killpg(os.getpgid(cls.server.pid), signal.SIGTERM)
            except ProcessLookupError:
                pass
            cls.server.wait(timeout=20)

    def open_studio(self, project_id: str) -> None:
        self.page.goto(f'{self.base}/#/p/{project_id}/studio')
        self.page.wait_for_timeout(2500)

    def body_text(self) -> str:
        return self.page.locator('body').inner_text()

    def test_a_line_that_passes_is_reported_valid_and_never_certified(self) -> None:
        self.open_studio(self.valid_id)
        text = self.body_text()
        self.assertIn('الموديل الهندسي:سليم', text)
        self.assertIn('تقديرات نظرية بالتسلسل', text, 'The board must say what the estimate assumes.')
        self.assertIn('مفيش موافقة هندسية مسجّلة', text, 'A pass must not read as recorded approval.')
        for claim in ('معتمد', 'شهادة', 'Certified', 'approved'):
            self.assertNotIn(claim, text, f'The screen must not claim {claim}.')

    def test_a_line_over_takt_is_reported_infeasible(self) -> None:
        self.open_studio(self.over_id)
        text = self.body_text()
        self.assertIn('الموديل الهندسي:مش ممكن تنفيذه', text)
        self.assertIn('فوق التاكت', text, 'A station above the takt must be named as such.')
        self.assertIn('333% تاكت', text, 'The station runs at 200 s against a 60 s takt.')

    def test_a_precedence_cycle_is_reported_and_the_screen_survives(self) -> None:
        self.open_studio(self.cycle_id)
        self.assertIn('الموديل الهندسي:غير صحيح', self.body_text())
        self.page.get_by_role('button', name='تسلسل العمليات').click()
        self.page.wait_for_timeout(1500)
        text = self.body_text()
        self.assertIn('خريطة أولويات غير صحيحة', text)
        self.assertIn('Precedence cycle', text)
        self.assertIn('OP-010', text)
        self.assertEqual(self.page_errors, [], 'A cycle must not raise an uncaught page error.')

    def test_import_refuses_a_bad_row_and_changes_nothing(self) -> None:
        before = self.api.project(self.valid_id)['revision']
        self.open_studio(self.valid_id)
        self.page.get_by_role('button', name='استيراد').click()
        self.page.wait_for_timeout(1200)
        bad = Path('/tmp/phase1-bad-import.csv')
        bad.write_text('Code,Name,Duration_s,Category,Station_Code\nOP-010,Prepare,notanumber,VA,ST-01\n',
                       encoding='utf-8')
        self.page.locator('input[type=file]').first.set_input_files(str(bad))
        self.page.wait_for_timeout(1500)
        text = self.body_text()
        self.assertIn('سطر 2', text, 'The refused row must be named by its line number.')
        self.assertIn('لازم رقم أكبر من صفر', text)
        after = self.api.project(self.valid_id)['revision']
        self.assertEqual(before, after, 'A refused import must not write anything.')

    def test_the_api_refuses_an_invalid_project_body(self) -> None:
        before = self.api.project(self.valid_id)
        status, error = self.api.refuse(self.valid_id, {'revision': before['revision'],
                                                        'data': {'tasks': 'not-an-array'}})
        self.assertEqual(status, 400)
        self.assertIn('project_tasks_invalid', error)
        after = self.api.project(self.valid_id)
        self.assertEqual(before['revision'], after['revision'])
        self.assertEqual(before['data'], after['data'], 'A refused write must leave the line as it was.')

    def test_a_line_with_nothing_assigned_shows_a_dash_not_a_zero(self) -> None:
        # The trial plan holds three lines, so this re-plans the over-takt line with nothing
        # assigned instead of opening a fourth. It runs after that line's own assertion.
        unassigned = [dict(TASKS[0], assignedStationId=None), dict(TASKS[1], assignedStationId=None)]
        current = self.api.project(self.over_id)
        self.api.call('/api/projects/' + self.over_id,
                      {'revision': current['revision'], 'data': line('over', tasks=unassigned)},
                      method='PUT')
        self.page.goto(f'{self.base}/#/p/{self.over_id}')
        self.page.wait_for_timeout(2500)
        lines = [line.strip() for line in self.body_text().splitlines() if line.strip()]
        index = lines.index('الإنتاج المخطط في الوردية')
        self.assertEqual(lines[index + 1], '—', 'A line with no allocation must not print a number.')

    def test_zz_no_uncaught_page_errors_during_the_walk(self) -> None:
        self.assertEqual(self.page_errors, [], 'Uncaught page errors: ' + ' | '.join(self.page_errors))


if __name__ == '__main__':
    unittest.main(verbosity=2)
