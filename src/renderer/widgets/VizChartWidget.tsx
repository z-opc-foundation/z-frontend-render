import type { WidgetOption } from '../../contract/view'
import { VizChart } from '../../viz/VizChart'
import { WidgetShell } from '../WidgetShell'

/**
 * 自研图表部件：与 ChartWidget 同形（接收同一份 WidgetOption），但走 ./viz 引擎而非 ECharts。
 * 需要替换内置图表引擎的消费方通过 `widgetRenderers={{ LINE: VizChartWidget, ... }}` 注入。
 */
export default function VizChartWidget({ option }: { option: WidgetOption }) {
  return (
    <WidgetShell title={option._title} testId="viz-chart" bodyStyle={{ padding: 8 }}>
      <VizChart option={option} title={option._title} />
    </WidgetShell>
  )
}
