"""One local demonstration project. Each successful command owns one immutable revision."""
import json
import sqlite3
from contextlib import closing
from datetime import datetime, timezone
from time import perf_counter_ns
from typing import Protocol


class Engine(Protocol):
    def stage(self, index: int) -> dict: ...
    def apply(self, state: dict, action: dict) -> dict: ...
    def inspect(self, data: bytes, state: dict) -> dict: ...


class Problem(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


ROLES = ('jia', 'yi', 'pi')
ACCESS = {
    'jia': 'say markHypothesis draftHandoff editHandoff sendHandoff rewrite applyNote',
    'yi': 'declineRun addUTest runUTest returnHandoff approveDraft rejudge',
    'pi': 'hold changeAnchor decide signoff decideAnchor restoreAnchors',
    'jia yi': 'proposeAnchor',
    'jia yi pi': ('relay settleStale resolveCard addNode renameNode removeNode '
                  'moveNode addEdge removeEdge jump'),
}
ALLOWED = {name: roles.split() for roles, names in ACCESS.items() for name in names.split()}


def encode(value):
    return json.dumps(value, ensure_ascii=False, allow_nan=False, sort_keys=True)


def validate(role, command):
    if not isinstance(command, dict) or set(command) != {'key', 'version', 'action'}:
        raise Problem(400, '需要 key、version 和 action')
    key, version, action = command['key'], command['version'], command['action']
    if not isinstance(key, str) or not 1 <= len(key.strip()) <= 128 or type(version) != int:
        raise Problem(400, '请求编号或版本无效')
    if not isinstance(action, dict) or not isinstance(action.get('type'), str):
        raise Problem(400, '动作格式无效')
    name = action['type']
    if name not in ALLOWED:
        raise Problem(400, '未知动作')
    if role not in ALLOWED[name] or action.get('as', role) != role:
        raise Problem(403, '当前角色无权执行该动作')
    if name == 'jump':
        if type(action.get('stage')) != int or not 0 <= action['stage'] <= 9:
            raise Problem(400, '演示进度应为 0 到 9')
    return key, version, dict(action, **{'as': role})


class Project:
    def __init__(self, path, engine: Engine):
        self.path = path
        self.engine = engine
        with closing(sqlite3.connect(path)) as db, db:
            db.execute('PRAGMA journal_mode=WAL')
            db.executescript("""
                CREATE TABLE IF NOT EXISTS users(role TEXT PRIMARY KEY);
                CREATE TABLE IF NOT EXISTS runs(
                    version INTEGER PRIMARY KEY, key TEXT UNIQUE, actor TEXT REFERENCES users,
                    action TEXT, started TEXT, elapsed_ns INTEGER, snapshot TEXT);
            """)
            for table in ('nodes', 'utterances', 'cards', 'steps', 'skill_decisions', 'artifacts'):
                db.execute(f"""CREATE TABLE IF NOT EXISTS {table}(
                    version INTEGER REFERENCES runs, item TEXT, payload TEXT,
                    PRIMARY KEY(version,item))""")
            db.execute('BEGIN IMMEDIATE')
            db.executemany('INSERT OR IGNORE INTO users VALUES (?)', [(r,) for r in ROLES])
            if not db.execute('SELECT 1 FROM runs LIMIT 1').fetchone():
                self._record(db, 0, None, None, {'type': 'jump', 'stage': 0}, {})

    @staticmethod
    def _latest(db):
        version, raw = db.execute('SELECT version,snapshot FROM runs ORDER BY version DESC LIMIT 1').fetchone()
        return {'version': version, 'state': json.loads(raw)}

    def read(self, version=None):
        with closing(sqlite3.connect(self.path)) as db:
            if version is None:
                return self._latest(db)
            row = db.execute('SELECT snapshot FROM runs WHERE version=?', (version,)).fetchone()
            if not row:
                raise Problem(404, '没有该版本')
            return {'version': version, 'state': json.loads(row[0])}

    def history(self, after):
        with closing(sqlite3.connect(self.path)) as db:
            rows = db.execute("""SELECT version,actor,action,started,elapsed_ns FROM runs
                                 WHERE version>? ORDER BY version LIMIT 100""", (after,))
            return [dict(version=v, actor=r, action=json.loads(a), started=t, elapsedNs=n)
                    for v, r, a, t, n in rows]

    def submit(self, role, command):
        key, expected, action = validate(role, command)
        with closing(sqlite3.connect(self.path, timeout=30)) as db, db:
            db.execute('BEGIN IMMEDIATE')
            previous = db.execute('SELECT version,action FROM runs WHERE key=?', (key,)).fetchone()
            if previous:
                if previous != (expected + 1, encode(action)):
                    raise Problem(409, '请求编号已用于其他操作')
                return self._latest(db)
            current = self._latest(db)
            if current['version'] != expected:
                raise Problem(409, '其他窗口已更新课题，请核对后重试')
            self._record(db, expected + 1, key, role, action, current['state'])
            return self._latest(db)

    def _record(self, db, version, key, role, action, before):
        started = datetime.now(timezone.utc).isoformat()
        start = perf_counter_ns()
        reset = action['type'] == 'jump'
        state = self.engine.stage(action['stage']) if reset else self.engine.apply(before, action)
        elapsed = perf_counter_ns() - start
        if not reset and state == before:
            raise Problem(422, '当前步骤无法执行该动作')
        state['epoch'] = version if reset else before['epoch']
        db.execute('INSERT INTO runs VALUES (?,?,?,?,?,?,?)',
                   (version, key, role, encode(action), started, elapsed, encode(state)))

        # Full snapshots preserve deletions, edges and anchors. Index changed objects for audit.
        old = {} if reset else before
        def put(table, item, payload):
            db.execute(f'INSERT INTO {table} VALUES (?,?,?)', (version, item, encode(payload)))

        for field, table in [('nodes', 'nodes'), ('cards', 'cards'), ('utterances', 'utterances'),
                             ('trace', 'steps'), ('drafts', 'artifacts')]:
            prior = {x['id']: x for x in old.get(field, [])}
            for obj in state.get(field, []):
                if prior.get(obj['id']) == obj:
                    continue
                put(table, obj['id'], obj)
                if field == 'drafts':
                    for decision in obj['decisions']:
                        put('skill_decisions', obj['id'] + '/' + decision['snippet'], decision)
        if state.get('ruleDecisions') != old.get('ruleDecisions'):
            for decision in state['ruleDecisions'] or []:
                put('skill_decisions', 'rule/' + decision['snippet'], decision)
        if state.get('analysis') != old.get('analysis'):
            put('artifacts', 'analysis', state.get('analysis'))
        if state.get('stats') != old.get('stats'):
            put('artifacts', 'stats', state.get('stats'))
