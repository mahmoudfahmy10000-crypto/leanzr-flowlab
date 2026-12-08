#!/usr/bin/env python3
"""The path a line engineer walks on the SaaS build, driven in real Chromium.

Sign up, create a line, open the studio, change a task time, save, reload the page, and
read the value back from the API. The suite starts its own API server on a free loopback
port against a throwaway in-memory database, and closes only what it started.
Installs nothing; needs Python Playwright with Chromium, like the Phase 1 suite.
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

from playwright.sync_api import sync_playwright

ROOT = Path(__file__).resolve().parents[2]


def free_port() -> int:
    with socket.socket() as sock:
        sock.bind(('127.0.0.1', 0))
        return int(sock.getsockname()[1])


def wait_for_health(base: str, timeout: float = 60.0) -> None:
    import urllib.request
    deadline = time.time() + timeout
    while time.time() < deadline:
        try:
            with urllib.request.urlopen(f'{base}/api/health', timeout=2) as response:
                if response.status == 200:
                    return
        except Exception:
            time.sleep(0.4)
    raise SystemExit('the API did not answer /api/health in time')


def main() -> int:
    port = free_port()
    base = f'http://127.0.0.1:{port}'
    env = dict(os.environ)
    env.update({
        'PORT': str(port),
        'JWT_SECRET': 'ui-smoke-secret',
        'SITE_DIR': str(ROOT / 'dist-site'),
        'DATABASE_URL': 'pglite:memory://',
    })
    # Build what Docker serves, so this suite cannot pass on a bundle production never ships.
    subprocess.run(['npm', 'run', 'site'], cwd=str(ROOT), check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    server = subprocess.Popen(
        ['npx', 'tsx', 'server/index.ts'], cwd=str(ROOT), env=env,
        stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True,
    )
    failures: list[str] = []
    try:
        wait_for_health(base)
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(args=['--no-sandbox'])
            except Exception:
                # A workstation without Playwright's own Chromium uses the installed Chrome.
                browser = playwright.chromium.launch(channel='chrome', args=['--no-sandbox'])
            page = browser.new_context(viewport={'width': 414, 'height': 900}).new_page()
            page.goto(base + '/')
            page.wait_for_timeout(1200)
            page.get_by_role('button', name='معندكش حساب؟ اعمل حساب المصنع').click()
            page.wait_for_timeout(400)
            fields = page.locator('input')
            for index, value in enumerate(['محمود', 'مصنع الوردية', 'ui-smoke@nour.test', 'strong-pass-1']):
                fields.nth(index).fill(value)
            page.get_by_role('button', name='إنشاء الحساب', exact=True).click()
            page.wait_for_timeout(3000)

            page.get_by_role('button', name='مشروع جديد').first.click()
            page.wait_for_timeout(500)
            page.locator('input').first.fill('خط الاختبار')
            page.get_by_role('button', name='إنشاء المشروع').click()
            page.wait_for_timeout(2500)
            if '/p/' not in page.url:
                failures.append(f'the new line did not open: {page.url}')
            project_id = page.url.split('/p/')[1].split('/')[0]

            page.goto(f'{base}/#/p/{project_id}/studio')
            page.wait_for_timeout(2500)
            page.locator('button[aria-label^="تعديل OP-010"]').first.click(timeout=5000)
            page.wait_for_timeout(700)
            page.locator('input[type=number]').first.fill('33')
            page.get_by_role('button', name='حفظ المهمة').click()
            page.wait_for_timeout(3000)

            read = ("async (id) => { const r = await (await fetch('/api/projects/' + id, "
                    "{cache: 'no-store'})).json(); const t = (r.project.data.tasks || []).find(x => x.code === 'OP-010'); "
                    "return {revision: r.project.revision, duration: t ? t.duration : null}; }")
            after_save = page.evaluate(read, project_id)
            page.reload()
            page.wait_for_timeout(2800)
            after_reload = page.evaluate(read, project_id)
            browser.close()

        if after_save['duration'] != 33:
            failures.append(f'the save did not reach the server: {after_save}')
        if after_save['revision'] < 2:
            failures.append(f'the revision did not move: {after_save}')
        if after_reload['duration'] != 33:
            failures.append(f'the saved value did not survive a reload: {after_reload}')
        print(json.dumps({'afterSave': after_save, 'afterReload': after_reload}, ensure_ascii=False))
    finally:
        try:
            os.killpg(os.getpgid(server.pid), signal.SIGTERM)
        except ProcessLookupError:
            pass
        server.wait(timeout=20)

    if failures:
        for failure in failures:
            print('FAIL: ' + failure, file=sys.stderr)
        return 1
    print('the SaaS UI path holds: sign in, open a line, save, reload, value still there')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
