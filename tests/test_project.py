import json
import sqlite3
import tempfile
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from http.client import HTTPConnection
from pathlib import Path

from backend.adapter import Demo, evidence
from backend.project import Problem, Project
from backend.server import Server


class Fixture:
    """Only the state shape needed to exercise transaction and transport boundaries."""

    @staticmethod
    def stage(index):
        return dict(stage=index, trace=[], utterances=[], nodes=[dict(id='n')], cards=[],
                    anchors=[dict(id='measure', value='数字经济指数')], edges=[], drafts=[])

    @staticmethod
    def apply(state, action):
        if state['utterances']:
            return state
        text = action['text']
        return dict(state, utterances=[dict(id='u', text=text)],
                    trace=[dict(id='t', node='n')], cards=[dict(id='c')],
                    drafts=[dict(id='A', decisions=[dict(snippet='s')])])

    inspect = staticmethod(Demo.inspect)


def say(text='原话！\n  ', key='1'):
    return dict(key=key, version=0, action=dict(type='say', text=text))


class ProjectTests(unittest.TestCase):
    def setUp(self):
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        self.path = Path(folder.name) / 'test.sqlite3'
        self.project = Project(self.path, Fixture())

    def test_restart_history_jump_and_reset(self):
        saved = self.project.submit('jia', say())
        restarted = Project(self.path, Fixture())
        self.assertEqual(saved, restarted.read())
        self.assertEqual(saved, restarted.submit('jia', say()))
        self.assertEqual(saved['state']['utterances'][0]['text'], '原话！\n  ')
        for v, index in enumerate([9, 0], 1):
            result = restarted.submit('yi', dict(version=v, key=f'jump{v}',
                                                  action=dict(type='jump', stage=index)))
            self.assertEqual(result['state'], dict(Fixture.stage(index), epoch=v+1))
        self.assertEqual(restarted.read(1), saved)
        self.assertEqual(restarted.submit('jia', say()), result)
        history = restarted.history(0)
        self.assertEqual([r['actor'] for r in history], ['jia', 'yi', 'yi'])
        self.assertGreater(history[0]['elapsedNs'], 0)
        db = sqlite3.connect(self.path)
        self.addCleanup(db.close)
        for table in ('artifacts', 'steps', 'utterances', 'cards', 'skill_decisions'):
            self.assertEqual(db.execute(f'SELECT count(*) FROM {table}').fetchone(), (1,))

    def test_role_key_timing_and_bad_stage(self):
        self.project.submit('jia', say())
        for role, command, code in [
            ('pi', say(), 403),
            ('jia', dict(say(), action={'type': 'say', 'as': 'pi'}), 403),
            ('jia', say('modified'), 409),
            ('jia', dict(say(key='2'), version=1), 422),
            ('jia', dict(say(), action={'type': 'jump', 'stage': True}), 400),
        ]:
            with self.assertRaises(Problem) as failure:
                self.project.submit(role, command)
            self.assertEqual(failure.exception.status, code)
        self.assertEqual(self.project.read()['version'], 1)

    def test_simultaneous_writers(self):
        sync = threading.Barrier(2)

        def attempt(text):
            sync.wait()
            try:
                self.project.submit('jia', say(text, text))
                return text
            except Problem as error:
                return error.status

        with ThreadPoolExecutor(2) as pool:
            results = list(pool.map(attempt, ['a', 'b']))
        current = self.project.read()
        self.assertEqual(current['version'], 1)
        self.assertCountEqual(results, [409, current['state']['utterances'][0]['text']])

    def test_http_three_subscribers(self):
        server = Server(self.project, 0)
        self.addCleanup(server.server_close)
        thread = threading.Thread(target=server.serve_forever, daemon=True)
        thread.start()
        self.addCleanup(server.shutdown)

        def request(path, body=None, kind='application/json'):
            client = HTTPConnection(*server.server_address, timeout=5)
            self.addCleanup(client.close)
            client.request('GET' if body is None else 'POST', '/api/' + path, body,
                           {'Content-Type': kind})
            response = client.getresponse()
            self.addCleanup(response.close)
            return response

        def event(stream):
            line = stream.readline()
            self.assertEqual(stream.readline(), b'\n')
            return json.loads(line.removeprefix(b'data: '))

        streams = [request('events') for _ in range(3)]
        for stream in streams:
            self.assertEqual(event(stream)['version'], 0)
        payload = json.dumps(say())
        for query in ['', '?as=yi', '?as=pi&as=jia']:
            self.assertEqual(request('action' + query, payload).status, 403)
        self.assertEqual(request('action?as=jia', '{').status, 400)
        result = json.load(request('action?as=jia', payload))
        for stream in streams:
            self.assertEqual(event(stream), result)
        self.assertEqual(json.load(request('state?version=1')), result)
        self.assertEqual(len(json.load(request('history?after=0'))), 1)
        info = json.load(request('inspect?as=yi', b'firm_id,year\n1,2012', 'application/octet-stream'))
        self.assertIn('lev', info['missing'])
        self.assertEqual(request('inspect?as=jia', b'x').status, 403)


class EvidenceTests(unittest.TestCase):
    def test_measurement_mapping(self):
        header = "firm_id,year,green_pat,dig_index,size,lev,roa,age"
        def inspect(value, cols=header):
            return Demo.inspect((cols + "\n1,2011,1,2,3,4,5,6").encode(),
                                {"anchors": [{"id": "measure", "value": value}]})

        self.assertEqual(inspect("数字经济指数")["variables"]["x"], "dig_index")
        self.assertEqual(inspect("digital_alt")["missing"], ["digital_alt"])
        mapped = inspect("digital_alt", header.replace("dig_index", "digital_alt"))
        self.assertTrue(mapped["ok"])
        self.assertEqual(mapped["variables"]["x"], "digital_alt")
        self.assertEqual(inspect("绿色发明专利数")["missing"], ["green_inv"])
        mapped = inspect("green_inv", header.replace("green_pat", "green_inv"))
        self.assertEqual(mapped["variables"]["y"], "green_inv")
        for invalid in ("未知测度", "size", "firm_id", ""):
            with self.assertRaisesRegex(Problem, "无法将核心测度"):
                inspect(invalid)

    def test_real_analysis(self):
        class Seed:
            @staticmethod
            def state_at(index, stats):
                return dict(stats=stats, trace=[])

        state = Demo(Seed).stage(0)
        result = state['analysis']
        state['anchors'] = [dict(id='measure', value='数字经济指数')]
        with self.assertRaisesRegex(Problem, '不能复用'):
            Demo().apply(state, {'type': 'runUTest', 'as': 'yi', 'y': 'green_inv'})
        state['anchors'][0]['value'] = 'other_index'
        with self.assertRaisesRegex(Problem, '不能复用'):
            Demo().apply(state, {'type': 'runUTest', 'as': 'yi'})
        self.assertTrue(state['stats']['t3']['supported'])
        self.assertEqual(state['stats']['t2']['b'], result['t2']['fields']['b'])
        self.assertGreater(len(result['t3']['curve']), 1)
        result['t3']['u']['supported'] = False
        with self.assertRaises(Problem):
            evidence(result)
        result['t3']['fields']['supported'] = False
        self.assertFalse(evidence(result)['t3']['supported'])
        result['agree'] = False
        with self.assertRaises(Problem):
            evidence(result)

    def test_restart_between_handoff_and_rewrite(self):
        import subprocess
        import sys

        with tempfile.TemporaryDirectory() as tmp:
            path = Path(tmp) / 'restart.sqlite3'
            # Exit the interpreter that generated the panel and sent the handoff.
            subprocess.run([sys.executable, '-c', """
import sys
from backend.adapter import Demo
from backend.project import Project
project = Project(sys.argv[1], Demo())
project.submit('jia', dict(version=0, key='stage', action=dict(type='jump', stage=4)))
""", str(path)], check=True, cwd=Path(__file__).resolve().parents[1])
            project = Project(path, Demo())
            state = project.read()['state']
            self.assertEqual(state['utest'], 'done')
            self.assertEqual(state['stats']['t3']['hash'], state['analysis']['t3']['hash'])
            rewrite = dict(version=1, key='rewrite', action=dict(type='rewrite'))
            with self.assertRaisesRegex(Problem, '回传'):
                project.submit('jia', rewrite)
            project.submit('yi', dict(version=1, key='return', action=dict(type='returnHandoff')))
            result = project.submit('jia', dict(rewrite, version=2))
            self.assertEqual(result['state']['phase'], 'passed')
            self.assertEqual(result['state']['drafts'][0], state['drafts'][0])
            # The pre-recorded literature example predates the session and has no measured duration.
            unmeasured = [step['id'] for step in result['state']['trace'] if 'durationMs' not in step]
            self.assertEqual(unmeasured, ['t-l1'])

    def test_opposite_shape_cannot_close(self):
        from unittest.mock import patch
        from backend.stats import generate_panel

        rows = generate_panel().decode().splitlines()[:2001]
        reversed_outcome = [rows[0]]
        for line in rows[1:]:
            values = line.split(',')
            values[2] = str(100 - int(values[2]))
            reversed_outcome.append(','.join(values))
        demo = Demo()
        with patch('backend.adapter.generate_panel', return_value='\n'.join(reversed_outcome).encode()):
            state = demo.stage(3)
        self.assertFalse(state['analysis']['t3']['u']['supported'])
        for actor, op in [('yi', 'addUTest'), ('yi', 'runUTest'), ('yi', 'returnHandoff'), ('jia', 'rewrite')]:
            state = demo.apply(state, {'type': op, 'as': actor})
        self.assertEqual(state['phase'], 'blocked')
        self.assertTrue(any(not check['ok'] for check in state['drafts'][-1]['checks']))
        with self.assertRaises(Problem):
            demo.apply(state, {'type': 'signoff', 'as': 'pi'})
