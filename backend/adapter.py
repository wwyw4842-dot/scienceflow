"""Bridge trusted local computations and pure workflow transitions."""
import re
from time import perf_counter

from .project import Problem
from .stats import CONTROLS, analyze, generate_panel, inspect_csv


def evidence(result):
    if not result['agree'] or not all(result[k]['check']['agree'] for k in ('t2', 't3')):
        raise Problem(422, '两套统计结果不一致，无法采用')
    tables = {k: dict(result[k]['fields'], hash=result[k]['hash']) for k in ('t2', 't3')}
    if not result['t3']['curve']:
        raise Problem(422, '缺少拟合曲线')
    if result['t3']['u']['supported'] is not tables['t3']['supported']:
        raise Problem(422, '检验与表 3 结论不一致')
    return tables


def measurement(state):
    value = next(a['value'] for a in state['anchors'] if a['id'] == 'measure').strip()
    # The original measure describes X. Explicit outcome names describe Y instead.
    names = {'数字经济指数': 'dig_index', '绿色专利申请数': 'green_pat',
             '绿色发明专利数': 'green_inv', '绿色发明专利申请数': 'green_inv'}
    field = names.get(value, value)
    if field in ('green_pat', 'green_inv'):
        return value, field, 'dig_index'
    if re.fullmatch('[A-Za-z_][A-Za-z0-9_]*', field) and field not in (
            *CONTROLS, 'year', 'firm_id', 'dig_index_sq'):
        return value, 'green_pat', field
    raise Problem(422, f'无法将核心测度“{value}”映射到字段，请明确指定变量名')


class Demo:
    @staticmethod
    def inspect(data, state):
        value, y, x = measurement(state)
        info = inspect_csv(data, y=y, x=x)
        return dict(info, measure=value)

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
        tables = None
        if action['type'] == 'runUTest':
            _, y, x = measurement(state)
            variables = state['analysis']['dataset']['variables']
            if (variables['y'], variables['x']) != (y, x) or (
                    action.get('y', y), action.get('x', x)) != (y, x):
                raise Problem(422, '当前变量与模拟面板计算不符，不能复用结果')
            tables = evidence(state['analysis'])
        try:
            return self.workflow.apply_action(state, action, action['as'], stats=tables)
        except ValueError as error:
            raise Problem(422, str(error)) from error
