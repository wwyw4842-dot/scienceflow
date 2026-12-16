import { statistics, U, U_ESTIMATE, num } from '../domain/stats'

const VIEW = { w: 380, h: 250, left: 34, right: 372, top: 18, bottom: 206 }
const X_MAX = 1.65
const { b1, b2, xMin, xMax } = U_ESTIMATE
const y = (x: number) => b1 * x + b2 * x * x
const Y_MAX = 0.25
const px = (x: number) => VIEW.left + (x / X_MAX) * (VIEW.right - VIEW.left)
const py = (v: number) => VIEW.bottom - (v / Y_MAX) * (VIEW.bottom - VIEW.top)
const line = (from: number, to: number) =>
  Array.from({ length: 41 }, (_, i) => from + ((to - from) * i) / 40).map((x) => `${px(x).toFixed(1)},${py(y(x)).toFixed(1)}`).join(' ')
// 分箱均值是示意点：在拟合线上加固定的小偏移
const BINS = [0.14, 0.27, 0.4, 0.53, 0.66, 0.79, 0.92, 1.05, 1.18, 1.29].map((x, i) => [x, y(x) + [4, -5, 6, -3, 5, -6, 3, 5, -4, -5][i] / 1000])

/** 曲线、阴影和拐点都由同一组估计值画出；样本范围以外一律虚线 */
export function UChart() {
  if (statistics) {
    const { curve, fields } = statistics.t3
    const left = curve[0][0], right = curve[curve.length - 1][0]
    const min = Math.min(...curve.map((p) => p[1]))
    const max = Math.max(...curve.map((p) => p[1]))
    const x = (v: number) => 34 + 338 * (v - left) / (right - left)
    const y = (v: number) => 206 - 180 * (v - min) / (max - min || 1)
    const { ciLow, ciHigh, turning } = fields
    return <svg viewBox="0 0 380 250" width="100%" role="img" aria-label={String(fields.conclusion)}>
      {typeof ciLow === 'number' && typeof ciHigh === 'number' &&
        <rect x={x(Math.max(left, ciLow))} y={20} width={Math.max(0, x(Math.min(right, ciHigh)) - x(Math.max(left, ciLow)))} height={186} fill="rgba(0,113,227,.08)" />}
      <path d="M34 20V206H372" stroke="#999" fill="none" />
      <polyline points={curve.map(([a, b]) => x(a) + ',' + y(b)).join(' ')} fill="none" stroke="#0071E3" strokeWidth={2} />
      {typeof turning === 'number' && fields.inRange === true && <g>
        <path d={'M' + x(turning) + ' 20V206'} stroke="#0071E3" strokeDasharray="3 3" />
        <text x={x(turning)} y={14} textAnchor="middle">拐点 {num('t3.turning')}</text>
      </g>}
      <text x={30} y={30} textAnchor="end">{max.toFixed(2)}</text>
      <text x={30} y={206} textAnchor="end">{min.toFixed(2)}</text>
      <text x={200} y={230} textAnchor="middle">样本取值 {num('t3.xMin')} – {num('t3.xMax')}</text>
    </svg>
  }
  return (
    <svg viewBox={`0 0 ${VIEW.w} ${VIEW.h}`} width="100%" role="img" aria-label={`倒 U 型拟合曲线，拐点 ${num('t3.turning')}，95% 置信区间 ${num('t3.ciLow')} 至 ${num('t3.ciHigh')}`}>
      <rect x={px(U.ciLow)} y={VIEW.top} width={px(U.ciHigh) - px(U.ciLow)} height={VIEW.bottom - VIEW.top} fill="rgba(0,113,227,.08)" />
      {[0.05, 0.1, 0.15, 0.2, 0.25].map((v) => <g key={v}><path d={`M${VIEW.left} ${py(v)}H${VIEW.right}`} stroke="rgba(0,0,0,.06)" /><text x={VIEW.left - 6} y={py(v) + 3.5} textAnchor="end">{v.toFixed(2)}</text></g>)}
      <path d={`M${VIEW.left} ${VIEW.bottom}H${VIEW.right}`} stroke="rgba(0,0,0,.25)" />
      <g fill="none" stroke="#0071E3" strokeLinecap="round">
        <polyline points={line(0, xMin)} strokeWidth="1.6" strokeDasharray="3 4" opacity=".5" />
        <polyline points={line(xMin, xMax)} strokeWidth="2.2" />
        <polyline points={line(xMax, X_MAX)} strokeWidth="1.6" strokeDasharray="3 4" opacity=".5" />
        <path d={`M${px(U.turning)} ${py(y(U.turning))}V${VIEW.bottom}`} strokeDasharray="3 3" />
      </g>
      <g fill="#1D1D1F" opacity=".34">{BINS.map(([x, v]) => <circle key={x} cx={px(x)} cy={py(v)} r="3" />)}</g>
      <circle cx={px(U.turning)} cy={py(y(U.turning))} r="4.5" fill="#fff" stroke="#0071E3" strokeWidth="2" />
      <text x={px(U.turning)} y={VIEW.top - 5} textAnchor="middle" className="hl">拐点 {num('t3.turning')}</text>
      <text x={(px(U.ciLow) + px(U.ciHigh)) / 2} y={VIEW.bottom - 8} textAnchor="middle" className="hl">95% 区间</text>
      {[0, 0.4, 0.8, 1.2, 1.6].map((v) => <text key={v} x={px(v)} y={VIEW.bottom + 15} textAnchor="middle">{v}</text>)}
      <rect x={px(xMin)} y={VIEW.bottom + 22} width={px(xMax) - px(xMin)} height="4" rx="2" fill="rgba(0,0,0,.16)" />
      <text x={px((xMin + xMax) / 2)} y={VIEW.bottom + 39} textAnchor="middle">样本取值 {num('t3.xMin')} – {num('t3.xMax')}</text>
    </svg>
  )
}
