<template>
    <div class="w-full tsc__host" :style="{height: height + 'px'}">
        <div ref="chartEl" class="tsc__fill" />
    </div>
</template>

<script setup lang="ts">
import {computed, ref} from 'vue';

import {useEChart} from '@/composables/useEChart';
import {hexToRgba} from '@/helpers/chartUtils';
import {escapeHtml} from '@/helpers/texts';
import echarts from '@/tools/echarts';

export interface Threshold {
    value: number;
    color: string;
    label: string;
}

const props = withDefaults(
    defineProps<{
        data: number[];
        timestamps: number[];
        label: string;
        color: string;
        unit?: string;
        height?: number;
        thresholds?: Threshold[];
        showArea?: boolean;
    }>(),
    {
        unit: '',
        height: 180,
        thresholds: () => [],
        showArea: true
    }
);

const chartEl = ref<HTMLElement | null>(null);

const option = computed(() => {
    const points = props.data.flatMap((value, index) => {
        const timestamp = props.timestamps[index];
        return Number.isFinite(timestamp)
            ? [[timestamp, Number.isFinite(value) ? value : null]]
            : [];
    });
    const values = points.flatMap(([, value]) =>
        typeof value === 'number' ? [value] : []
    );
    const thresholdMax = props.thresholds.length
        ? Math.max(...props.thresholds.map((t) => t.value))
        : 0;
    const dataMax = values.length ? Math.max(...values) : 0;
    const suggestedMax = Math.max(dataMax, thresholdMax, 1) * 1.1;

    const mainSeries: any = {
        type: 'line',
        data: points,
        smooth: 0.3,
        symbol: 'none',
        // Peak sampling drops isolated gaps in mixed buckets.
        sampling: points.some(([, value]) => value === null) ? 'none' : 'max',
        lineStyle: {color: props.color, width: 2},
        emphasis: {lineStyle: {width: 2}}
    };

    if (props.showArea) {
        mainSeries.areaStyle = {
            color: new echarts.graphic.LinearGradient(0, 0, 0, 1, [
                {offset: 0, color: hexToRgba(props.color, 0.12)},
                {offset: 1, color: hexToRgba(props.color, 0)}
            ])
        };
    }

    if (props.thresholds.length) {
        mainSeries.markLine = {
            silent: true,
            symbol: 'none',
            data: props.thresholds.map((t) => ({
                yAxis: t.value,
                lineStyle: {color: t.color, type: 'dashed', width: 1},
                label: {
                    formatter: t.label,
                    position: 'end' as const,
                    fontSize: 10
                }
            }))
        };
    }

    return {
        grid: {top: 8, right: 8, bottom: 20, left: 40},
        xAxis: {
            type: 'time',
            axisLabel: {interval: 'auto', fontSize: 9, fontFamily: 'monospace'}
        },
        yAxis: {
            type: 'value',
            min: Math.min(...values, 0),
            max: suggestedMax,
            axisLabel: {
                fontSize: 9,
                fontFamily: 'monospace',
                formatter: (v: number) => `${v}${props.unit}`
            }
        },
        tooltip: {
            trigger: 'axis',
            axisPointer: {type: 'cross'},
            formatter: (params: any) => {
                const p = Array.isArray(params) ? params[0] : params;
                const [timestamp, value] = p.value;
                return `${escapeHtml(new Date(timestamp).toLocaleString())}<br/>${escapeHtml(props.label)}: ${escapeHtml(value === null ? 'Unavailable' : String(value))}${value === null ? '' : escapeHtml(props.unit)}`;
            }
        },
        series: [mainSeries]
    };
});

useEChart(chartEl, option);
</script>

<style scoped>
.tsc__fill {
    width: 100%;
    height: 100%;
}
</style>

