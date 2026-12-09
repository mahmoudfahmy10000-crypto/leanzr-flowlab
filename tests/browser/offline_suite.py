#!/usr/bin/env python3
"""What the app does with no connection, driven in real Chromium.

Three promises, checked one by one: a line change is attempted, refused visibly and leaves the
server untouched, an absentee tap is not pretended to be saved, and a time study recorded offline
is held in the queue and pushed when the connection returns. The suite starts its own API on a
free port against a throwaway in-memory database and closes only what it started.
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
SAVE_PAUSED = 'مفيش اتصال بالسيرفر'
# The device reports no network, so the save is attempted and comes back with no answer at all.
NETWORK_LOST = 'مش قادر أوصل للسيرفر'
ABSENCE_NOT_SAVED = 'قايمة الغياب ماتحفظتش'
QUEUED_BADGE = 'في الطابور على الموبايل'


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


CREATE_STUDY = """async ({pid}) => {
  const element = {id: 'el-1', name: 'عنصر', taskId: null, rating: 100, allowance: 0, frequency: 1, cycles: [4.2]};
  const r = await fetch('/api/projects/' + pid + '/studies', {method: 'POST', headers: {'content-type': 'application/json'}, body: JSON.stringify({name: 'دراسة أوفلاين', elements: [element]})});
  const body = await r.json();
  return body.study ? body.study.id : null;
}"""

QUEUE_SIZE = """async () => {
  if (typeof indexedDB === 'undefined') return -1;
  return await new Promise((resolve) => {
    const req = indexedDB.open('leanzr-offline', 1);
    req.onupgradeneeded = () => { const db = req.result; if (!db.objectStoreNames.contains('study-queue')) db.createObjectStore('study-queue', {keyPath: 'studyId'}); };
    req.onerror = () => resolve(-2);
    req.onsuccess = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('study-queue')) { db.close(); resolve(0); return; }
      const tx = db.transaction('study-queue', 'readonly');
      const count = tx.objectStore('study-queue').count();
      count.onsuccess = () => { db.close(); resolve(count.result); };
      count.onerror = () => { db.close(); resolve(-3); };
    };
  });
}"""

PROJECT_REVISION = """async (pid) => {
  const r = await (await fetch('/api/projects/' + pid, {cache: 'no-store'})).json();
  return r.project ? r.project.revision : null;
}"""

STUDY_REVISION = """async (id) => {
  const r = await (await fetch('/api/studies/' + id, {cache: 'no-store'})).json();
  return r.study ? r.study.revision : null;
}"""


def main() -> int:
    port = free_port()
    base = f'http://127.0.0.1:{port}'
    env = dict(os.environ)
    env.update({'PORT': str(port), 'JWT_SECRET': 'offline-suite', 'SITE_DIR': str(ROOT / 'dist-site'), 'DATABASE_URL': 'pglite:memory://'})
    # Build what Docker serves, so this suite cannot pass on a bundle production never ships.
    subprocess.run(['npm', 'run', 'site'], cwd=str(ROOT), check=True,
                   stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT)
    server = subprocess.Popen(['npx', 'tsx', 'server/index.ts'], cwd=str(ROOT), env=env,
                              stdout=subprocess.DEVNULL, stderr=subprocess.STDOUT, start_new_session=True)
    failures: list[str] = []
    try:
        wait_for_health(base)
        with sync_playwright() as playwright:
            try:
                browser = playwright.chromium.launch(args=['--no-sandbox'])
            except Exception:
                # A workstation without Playwright's own Chromium uses the installed Chrome.
                browser = playwright.chromium.launch(channel='chrome', args=['--no-sandbox'])
            context = browser.new_context(viewport={'width': 414, 'height': 900})
            page = context.new_page()
            page.goto(base + '/')
            page.wait_for_timeout(1200)
            page.get_by_role('button', name='معندكش حساب؟ اعمل حساب المصنع').click()
            page.wait_for_timeout(400)
            fields = page.locator('input')
            for index, value in enumerate(['محمود', 'مصنع الأوفلاين', 'offline@nour.test', 'strong-pass-1']):
                fields.nth(index).fill(value)
            page.get_by_role('button', name='إنشاء الحساب', exact=True).click()
            page.wait_for_timeout(3000)

            page.get_by_role('button', name='مشروع جديد').first.click()
            page.wait_for_timeout(500)
            page.locator('input').first.fill('خط أوفلاين')
            page.get_by_role('button', name='إنشاء المشروع').click()
            page.wait_for_timeout(2500)
            project_id = page.url.split('/p/')[1].split('/')[0]

            page.goto(f'{base}/#/p/{project_id}/studio')
            page.wait_for_timeout(2500)
            context.set_offline(True)
            page.wait_for_timeout(800)
            page.locator('button[aria-label^="تعديل OP-010"]').first.click(timeout=5000)
            page.wait_for_timeout(700)
            save = page.get_by_role('button', name='حفظ المهمة').first
            # The device's offline flag is a hint, not a verdict: the edit is not blocked before
            # the request has even been tried.
            if save.is_disabled():
                failures.append('the device offline flag alone blocked the save button')
            save.click()
            page.wait_for_timeout(1500)
            body = page.inner_text('body')
            if NETWORK_LOST not in body:
                failures.append('a save with no connection did not say the server could not be reached')
            if SAVE_PAUSED not in body:
                failures.append('after a save failed at the network layer the studio banner did not appear')
            page.keyboard.press('Escape')
            page.wait_for_timeout(400)
            context.set_offline(False)
            page.wait_for_timeout(900)
            if SAVE_PAUSED in page.inner_text('body'):
                failures.append('the connection banner stayed after the connection returned')
            revision = page.evaluate(PROJECT_REVISION, project_id)
            if revision != 1:
                failures.append(f'an offline save changed the server copy: revision {revision}')

            context.set_offline(False)
            page.wait_for_timeout(600)
            page.goto(f'{base}/#/p/{project_id}/morning')
            page.wait_for_timeout(2500)
            context.set_offline(True)
            page.wait_for_timeout(600)
            page.get_by_role('button', name='محمد علي').first.click()
            page.wait_for_timeout(2000)
            if ABSENCE_NOT_SAVED not in page.inner_text('body'):
                failures.append('an absentee tap offline did not say the list was not saved')

            context.set_offline(False)
            page.wait_for_timeout(800)
            study_id = page.evaluate(CREATE_STUDY, {'pid': project_id})
            if not study_id:
                failures.append('the study fixture was not created')
            else:
                page.goto(f'{base}/#/p/{project_id}/study/{study_id}')
                page.wait_for_timeout(2500)
                context.set_offline(True)
                page.wait_for_timeout(600)
                field = page.locator('input[aria-label="عنصر"], input[aria-label="Element"]').first
                field.fill('عنصر أوفلاين')
                page.wait_for_timeout(2800)
                if page.evaluate(QUEUE_SIZE) != 1:
                    failures.append('the offline study was not held in the queue')
                page.goto(f'{base}/#/p/{project_id}/study')
                page.wait_for_timeout(2500)
                if 'مستنية تتزامن' not in page.inner_text('body'):
                    failures.append('with no connection the studies screen did not show what is waiting')
                context.set_offline(False)
                page.wait_for_timeout(1500)
                if QUEUED_BADGE not in page.inner_text('body'):
                    failures.append('the studies list did not mark the queued study')
                page.get_by_role('button', name='زامن دلوقتي').first.click()
                page.wait_for_timeout(2500)
                revision = page.evaluate(STUDY_REVISION, study_id)
                if revision != 2:
                    failures.append(f'the queued study did not reach the server: revision {revision}')
                if page.evaluate(QUEUE_SIZE) != 0:
                    failures.append('the queue was not drained after the push')
                if QUEUED_BADGE in page.inner_text('body'):
                    failures.append('the pending badge stayed after the push')
            browser.close()
        print(json.dumps({'failures': failures}, ensure_ascii=False))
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
    print('offline paths hold: saves refused visibly, absence not faked, studies queued and pushed')
    return 0


if __name__ == '__main__':
    raise SystemExit(main())
