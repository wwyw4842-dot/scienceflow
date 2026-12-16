"""Bridge trusted local computations and pure workflow transitions."""
from time import perf_counter

from .project import Problem
from .stats import analyze, generate_panel, inspect_csv


def evidence(result):
    if not result['agree'] or not all(result[k]['check']['agree'] for k in ('t2', 't3')):
        raise Problem(422, '两套统计结果不一致，无法采用')
    tables = {k: dict(result[k]['fields'], hash=result[k]['hash']) for k in ('t2', 't3')}
    if not result['t3']['curve']:
        raise Problem(422, '缺少拟合曲线')
    if result['t3']['u']['supported'] is not tables['t3']['supported']:
        raise Problem(422, '检验与表 3 结论不一致')
    return tables


class Demo:
    inspect = staticmethod(inspect_csv)

    def __init__(self, workflow=None):
        if workflow is None:
            from . import workflow
        self.workflow = workflow

    def stage(self, index):
        start = perf_counter()
        result = analyze(generate_panel())
        tables = evidence(result)
        elapsed = (perf_counter() - start) * 1000
        try:
            state = self.workflow.state_at(index, stats=tables)
        except ValueError as error:
            raise Problem(422, str(error)) from error
        state['analysis'] = result
        for event in state['trace']:
            if event['node'] == 'baseline' and event['kind'] == 'code':
                event['durationMs'] += elapsed
                break
        return state

    def apply(self, state, action):
        # Both estimates were computed together. Only runUTest releases t3 to the workflow.
        tables = evidence(state['analysis']) if action['type'] == 'runUTest' else None
        try:
            return self.workflow.apply_action(state, action, action['as'], stats=tables)
        except ValueError as error:
            raise Problem(422, str(error)) from error
