<template>
    <svg :width="width" :height="height" class="overflow-visible flex-shrink-0">
        <defs v-if="filled">
            <linearGradient :id="gradientId" x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" :style="{stopColor: strokeColor}" stop-opacity="0.3" />
                <stop offset="100%" :style="{stopColor: strokeColor}" stop-opacity="0.03" />
            </linearGradient>
        </defs>
        <template v-if="filled">
            <polygon
                v-for="(segment, index) in segments"
                :key="index"
                :points="segment.area"
                :fill="`url(#${gradientId})`"
            />
        </template>
        <polyline
            v-for="(segment, index) in segments"
            :key="index"
            :points="segment.line"
            fill="none"
            :style="{stroke: strokeColor}"
            stroke-width="1.5"
            stroke-linejoin="round"
            stroke-linecap="round"
        />
    </svg>
</template>

<script setup lang="ts">
import {computed} from 'vue';

import {chartColors} from '@/helpers/chartUtils';

const props = withDefaults(
    defineProps<{
        data: number[];
        width?: number;
        height?: number;
        color?: string;
        filled?: boolean;
    }>(),
    {
        width: 120,
        height: 32,
        color: '',
        filled: true
    }
);

// Resolve the brand-blue fallback at render time (not as a prop default), so the
// design token is read once the document's computed styles are available.
const strokeColor = computed(() => props.color || chartColors.primary);

const gradientId = `spark-grad-${Math.random().toString(36).slice(2, 8)}`;

// One point per 2 px is all a sparkline can show; each keeps its bucket's peak.
const points = computed(() => {
    const max = Math.max(2, Math.floor(props.width / 2));
    const d = props.data;
    if (d.length <= max || d.some((value) => !Number.isFinite(value))) return d;
    const size = Math.ceil(d.length / max);
    const out: number[] = [];
    for (let i = 0; i < d.length; i += size)
        out.push(Math.max(...d.slice(i, i + size)));
    return out;
});

const segments = computed(() => {
    const d = points.value;
    const finite = d.filter(Number.isFinite);
    if (!finite.length) return [];
    const max = Math.max(...finite, 1);
    const min = Math.min(...finite, 0);
    const range = max - min || 1;
    const pad = 1; // padding from edges
    const w = props.width - pad * 2;
    const h = props.height - pad * 2;
    const step = d.length > 1 ? w / (d.length - 1) : 0;

    const bottom = props.height - pad;
    const output: {line: string; area: string}[] = [];
    let current: {x: string; point: string}[] = [];
    const flush = () => {
        if (!current.length) return;
        const line = current.map(({point}) => point).join(' ');
        output.push({
            line,
            area: `${current[0].x},${bottom} ${line} ${current.at(-1)?.x},${bottom}`
        });
        current = [];
    };
    d.forEach((value, index) => {
        if (!Number.isFinite(value)) {
            flush();
            return;
        }
        const x = (pad + index * step).toFixed(1);
        const y = (pad + h - ((value - min) / range) * h).toFixed(1);
        current.push({x, point: `${x},${y}`});
    });
    flush();
    return output;
});
</script>
