import { formatValue } from './scale'
import type { ChartLayout, CartLayout, PieLayout } from './layout'
import { pieSeries, seriesColor, type VizModel } from './model'

/** Canvas 绘制层：只认「模型 + 几何 + 主题」，不碰 DOM 事件与状态。 */

export interface VizTheme {
  background: string
  text: string
  textMuted: string
  gridLine: string
  axisLine: string
  fontFamily: string
  fontSize: number
  tooltipBg: string
  tooltipText: string
}

export const DEFAULT_VIZ_THEME: VizTheme = {
  background: 'transparent',
  text: '#1d2333',
  textMuted: '#6b7280',
  gridLine: '#f0f0f0',
  axisLine: '#d9d9d9',
  fontFamily: '-apple-system, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif',
  fontSize: 12,
  tooltipBg: 'rgba(35, 41, 61, 0.92)',
  tooltipText: '#ffffff',
}

export interface PaintState {
  hoverSeries: number | null
  hoverData: number | null
  width: number
  height: number
}

/** 没有可绘制 2D 上下文（jsdom/无 GPU）时返回 false，由上层降级。 */
export type Ctx2D = CanvasRenderingContext2D

export function paint(
  ctx: Ctx2D,
  model: VizModel,
  layout: ChartLayout,
  state: PaintState,
  theme: VizTheme = DEFAULT_VIZ_THEME,
): void {
  const { width, height } = state
  ctx.clearRect(0, 0, width, height)
  if (theme.background !== 'transparent') {
    ctx.fillStyle = theme.background
    ctx.fillRect(0, 0, width, height)
  }
  ctx.font = `${theme.fontSize}px ${theme.fontFamily}`
  ctx.textBaseline = 'middle'
  paintLegend(ctx, model, layout, width, theme)
  if (layout.kind === 'pie' && layout.pie) {
    paintPie(ctx, model, layout.pie, state, theme)
  } else if (layout.cart) {
    paintCartesian(ctx, model, layout.cart, state, theme)
  }
}

function paintLegend(
  ctx: Ctx2D,
  model: VizModel,
  layout: ChartLayout,
  width: number,
  theme: VizTheme,
): void {
  if (!model.legend || layout.legendHeight <= 8) return
  const items = model.series.map((s, i) => ({ label: s.name, color: seriesColor(model, i) }))
  if (items.length === 0) return
  ctx.font = `${theme.fontSize}px ${theme.fontFamily}`
  let total = 0
  const widths = items.map((item) => {
    const w = 12 + 6 + ctx.measureText(item.label).width + 18
    total += w
    return w
  })
  let x = Math.max(8, (width - total) / 2)
  const y = layout.legendHeight / 2
  items.forEach((item, i) => {
    ctx.fillStyle = item.color
    ctx.beginPath()
    ctx.arc(x + 5, y, 5, 0, Math.PI * 2)
    ctx.fill()
    ctx.fillStyle = theme.text
    ctx.textAlign = 'left'
    ctx.fillText(item.label, x + 14, y)
    x += widths[i] ?? 0
  })
}

function paintCartesian(
  ctx: Ctx2D,
  model: VizModel,
  cart: CartLayout,
  state: PaintState,
  theme: VizTheme,
): void {
  const { plot, yTicks, xLabels, series } = cart

  // 横向网格线 + y 轴标签
  ctx.strokeStyle = theme.gridLine
  ctx.lineWidth = 1
  ctx.textAlign = 'right'
  ctx.fillStyle = theme.textMuted
  for (const tick of yTicks) {
    const y = Math.round(tick.y) + 0.5
    ctx.beginPath()
    ctx.moveTo(plot.left, y)
    ctx.lineTo(plot.right, y)
    ctx.stroke()
    ctx.fillText(tick.label, plot.left - 8, tick.y)
  }

  // 基线
  ctx.strokeStyle = theme.axisLine
  ctx.beginPath()
  ctx.moveTo(plot.left, Math.round(plot.bottom) + 0.5)
  ctx.lineTo(plot.right, Math.round(plot.bottom) + 0.5)
  ctx.stroke()

  // x 轴标签：多了就抽稀，保证不互相压住
  ctx.fillStyle = theme.textMuted
  ctx.textAlign = 'center'
  const maxLabels = Math.max(1, Math.floor(plot.width / 56))
  const step = Math.max(1, Math.ceil(xLabels.length / maxLabels))
  xLabels.forEach((item, i) => {
    if (i % step !== 0 && i !== xLabels.length - 1) return
    const label = item.label.length > 12 ? item.label.slice(0, 11) + '…' : item.label
    ctx.fillText(label, item.x, plot.bottom + 16)
  })

  // lookups：hitTest 返回 dataIndex / seriesIndex
  ctx.save()
  ctx.beginPath()
  ctx.rect(plot.left, plot.top - 4, plot.width, plot.height + 8)
  ctx.clip()

  const hoveredSeries = state.hoverSeries
  const hoveredData = state.hoverData
  // 先画非高亮，再画高亮，保证 hover 的系列盖在最上层
  series.forEach((sl) => {
    const s = model.series[sl.index]
    if (!s) return
    const color = seriesColor(model, sl.index)
    const dim = hoveredSeries != null && hoveredSeries !== sl.index && hoveredData != null
    ctx.globalAlpha = dim ? 0.35 : 1
    if (s.type === 'bar') {
      ctx.fillStyle = color
      sl.bars.forEach((b, i) => {
        if (hoveredData === i && hoveredSeries === sl.index) {
          ctx.fillStyle = color
          ctx.globalAlpha = 1
        } else if (hoveredData === i) {
          ctx.fillStyle = color
          ctx.globalAlpha = 0.75
        } else {
          ctx.fillStyle = color
        }
        roundRect(ctx, b.x, b.y, b.width, b.height, Math.min(4, b.width / 2))
        ctx.fill()
      })
      ctx.globalAlpha = 1
    } else if (s.type === 'scatter') {
      ctx.fillStyle = color
      for (const p of sl.points) {
        ctx.beginPath()
        ctx.arc(p.x, p.y, 4, 0, Math.PI * 2)
        ctx.fill()
      }
      ctx.globalAlpha = 1
    } else {
      // 折线（可选平滑 / 面积）
      if (sl.points.length === 0) return
      if (s.areaStyle) {
        ctx.beginPath()
        ctx.moveTo(sl.points[0]!.x, plot.bottom)
        drawLinePath(ctx, sl.points, s.smooth)
        ctx.lineTo(sl.points[sl.points.length - 1]!.x, plot.bottom)
        ctx.closePath()
        ctx.globalAlpha = (dim ? 0.35 : 1) * 0.16
        ctx.fillStyle = color
        ctx.fill()
        ctx.globalAlpha = dim ? 0.35 : 1
      }
      ctx.strokeStyle = color
      ctx.lineWidth = 2
      ctx.lineJoin = 'round'
      ctx.lineCap = 'round'
      ctx.beginPath()
      drawLinePath(ctx, sl.points, s.smooth)
      ctx.stroke()
      if (model.showSymbol || sl.points.length <= 24) {
        sl.points.forEach((p, i) => {
          if (hoveredSeries === sl.index && hoveredData === i) return
          ctx.beginPath()
          ctx.arc(p.x, p.y, 3, 0, Math.PI * 2)
          ctx.fillStyle = '#fff'
          ctx.fill()
          ctx.lineWidth = 1.5
          ctx.strokeStyle = color
          ctx.stroke()
        })
      }
      ctx.globalAlpha = 1
    }
  })

  // hover 高亮点与竖向指示线
  if (hoveredData != null) {
    const xLabel = xLabels[hoveredData]
    if (xLabel) {
      ctx.strokeStyle = theme.axisLine
      ctx.lineWidth = 1
      ctx.setLineDash([4, 3])
      ctx.beginPath()
      ctx.moveTo(Math.round(xLabel.x) + 0.5, plot.top)
      ctx.lineTo(Math.round(xLabel.x) + 0.5, plot.bottom)
      ctx.stroke()
      ctx.setLineDash([])
    }
    const target = series.find((sl) => sl.index === (hoveredSeries ?? series[0]?.index))
    const point = target?.points[hoveredData]
    if (target && point) {
      const s = model.series[target.index]
      const color = seriesColor(model, target.index)
      if (s?.type === 'bar') {
        const bar = target.bars[hoveredData]
        if (bar) {
          ctx.fillStyle = color
          ctx.globalAlpha = 0.9
          roundRect(ctx, bar.x, bar.y, bar.width, bar.height, Math.min(4, bar.width / 2))
          ctx.fill()
          ctx.globalAlpha = 1
        }
      } else {
        ctx.beginPath()
        ctx.arc(point.x, point.y, 5.5, 0, Math.PI * 2)
        ctx.fillStyle = '#fff'
        ctx.fill()
        ctx.lineWidth = 2.5
        ctx.strokeStyle = color
        ctx.stroke()
      }
    }
  }
  ctx.restore()
}

function drawLinePath(ctx: Ctx2D, points: Array<{ x: number; y: number }>, smooth: boolean): void {
  if (points.length === 0) return
  ctx.moveTo(points[0]!.x, points[0]!.y)
  if (!smooth || points.length < 3) {
    for (let i = 1; i < points.length; i++) {
      ctx.lineTo(points[i]!.x, points[i]!.y)
    }
    return
  }
  // 中点二次贝塞尔：曲线经过每段中点，无需张力参数
  for (let i = 1; i < points.length - 1; i++) {
    const cur = points[i]!
    const next = points[i + 1]!
    const mx = (cur.x + next.x) / 2
    const my = (cur.y + next.y) / 2
    ctx.quadraticCurveTo(cur.x, cur.y, mx, my)
  }
  const last = points[points.length - 1]!
  ctx.lineTo(last.x, last.y)
}

function paintPie(
  ctx: Ctx2D,
  model: VizModel,
  pie: PieLayout,
  state: PaintState,
  theme: VizTheme,
): void {
  const series = pieSeries(model)
  const hovered = state.hoverData
  for (const slice of pie.slices) {
    const active = hovered === slice.index
    const color = model.palette[slice.index % model.palette.length] ?? '#1677ff'
    const offset = active ? 6 : 0
    const mid = (slice.startAngle + slice.endAngle) / 2
    const ox = Math.cos(mid) * offset
    const oy = Math.sin(mid) * offset
    ctx.save()
    ctx.translate(ox, oy)
    ctx.beginPath()
    slice.path.forEach((p, i) => {
      if (i === 0) ctx.moveTo(p.x, p.y)
      else ctx.lineTo(p.x, p.y)
    })
    ctx.closePath()
    ctx.fillStyle = color
    ctx.globalAlpha = hovered != null && !active ? 0.55 : 1
    ctx.fill()
    ctx.restore()
    ctx.globalAlpha = 1
  }
  // 中心文字：总量
  const total = series?.slices.reduce((sum, s) => sum + Math.max(0, s.value), 0) ?? 0
  if (pie.innerRadius > 0) {
    ctx.fillStyle = theme.text
    ctx.textAlign = 'center'
    ctx.font = `600 ${Math.max(12, Math.round(pie.innerRadius * 0.36))}px ${theme.fontFamily}`
    ctx.fillText(formatValue(total), pie.cx, pie.cy - 6)
    ctx.fillStyle = theme.textMuted
    ctx.font = `${theme.fontSize}px ${theme.fontFamily}`
    ctx.fillText(series?.name ?? '合计', pie.cx, pie.cy + 12)
  }
}

function roundRect(ctx: Ctx2D, x: number, y: number, w: number, h: number, r: number): void {
  if (w <= 0 || h <= 0) return
  const radius = Math.min(r, w / 2, h / 2)
  ctx.beginPath()
  ctx.moveTo(x + radius, y)
  ctx.arcTo(x + w, y, x + w, y + h, radius)
  ctx.arcTo(x + w, y + h, x, y + h, radius)
  ctx.arcTo(x, y + h, x, y, radius)
  ctx.arcTo(x, y, x + w, y, radius)
  ctx.closePath()
}

/** tooltip 文本模型（DOM 浮层渲染用）：标题 + 每系列一行。 */
export interface VizTooltipModel {
  title: string
  rows: Array<{ color: string; name: string; value: string }>
}

export function tooltipModel(
  model: VizModel,
  kind: 'cartesian' | 'pie',
  seriesIndex: number,
  dataIndex: number,
): VizTooltipModel | null {
  if (kind === 'pie') {
    const pie = pieSeries(model)
    const slice = pie?.slices[dataIndex]
    if (!pie || !slice) return null
    const total = pie.slices.reduce((sum, s) => sum + Math.max(0, s.value), 0)
    const percent = total > 0 ? ((slice.value / total) * 100).toFixed(1) : '0'
    return {
      title: slice.name,
      rows: [
        {
          color: model.palette[dataIndex % model.palette.length] ?? '#1677ff',
          name: pie.name,
          value: `${formatValue(slice.value)} (${percent}%)`,
        },
      ],
    }
  }
  const title = model.xAxis.data[dataIndex] ?? ''
  const rows: VizTooltipModel['rows'] = []
  model.series.forEach((s, i) => {
    if (s.type === 'pie') return
    if (seriesIndex !== i && seriesIndex != null) {
      // axis 触发：该列所有系列都列出来；散点只列命中的系列
      if (s.type === 'scatter') return
    }
    const raw = s.type === 'scatter' ? s.points[dataIndex]?.y : s.values[dataIndex]
    if (raw == null) return
    rows.push({ color: seriesColor(model, i), name: s.name, value: formatValue(raw) })
  })
  if (rows.length === 0) return null
  return { title, rows }
}
