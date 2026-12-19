/**
 * 自研零依赖图表引擎（./viz 子路径）：
 *   - scale.ts   nice tick 算术 / 线性映射 / 数值格式化
 *   - model.ts   ECharts 宽松 option → 内部归一模型
 *   - layout.ts  模型 → 像素几何（直角/环形）+ 指针命中测试
 *   - paint.ts   Canvas 2D 绘制 + tooltip 模型
 *   - VizChart.tsx  React 组件（Canvas + ResizeObserver + DOM tooltip）
 *
 * 与根入口（z-render 的 UniversalRenderer / ChartWidget 走 ECharts）并存：
 * 需要自研引擎的消费方从 '@yuku123/z-frontend-render/viz' 引入。
 */
export { VizChart } from './VizChart'
export type { VizChartProps } from './VizChart'
export { niceScale, niceStep, linearMap, formatTick, formatValue } from './scale'
export type { NiceScale } from './scale'
export { normalizeOption, seriesColor, pieSliceColor, pieSeries } from './model'
export type { VizModel, VizSeries, VizSeriesPoint, VizAxis } from './model'
export {
  layoutChart,
  legendHeight,
  pieLayout,
  arcPath,
  hitTestCartesian,
  hitTestPie,
} from './layout'
export type {
  ChartLayout,
  CartLayout,
  CartBar,
  CartPoint,
  CartSeriesLayout,
  PieLayout,
  PieSliceLayout,
  PlotRect,
  HitResult,
  LayoutSize,
} from './layout'
export { paint, DEFAULT_VIZ_THEME, tooltipModel } from './paint'
export type { VizTheme, PaintState, VizTooltipModel } from './paint'
