import {Injectable} from '@nestjs/common';
import {OTLPTraceExporter} from '@opentelemetry/exporter-trace-otlp-http';
import {resourceFromAttributes} from '@opentelemetry/resources';
import {
    BatchSpanProcessor,
    NodeTracerProvider
} from '@opentelemetry/sdk-trace-node';
import {
    ATTR_SERVICE_NAME,
    ATTR_SERVICE_VERSION
} from '@opentelemetry/semantic-conventions';

import {readAppVersion} from '../../config/services/configAppVersion.service';
import {
    otelServiceName,
    otelTracesEnabled
} from '../../config/utils/configOtel.util';

/** What ObservabilityTracing offers its takers. */
export interface ObservabilityTracingContract
    extends Pick<ObservabilityTracing, 'startTracing' | 'stopTracing'> {}

@Injectable()
export class ObservabilityTracing implements ObservabilityTracingContract {
    private provider: NodeTracerProvider | undefined;

    /** Starts the exporter when OTEL_* names a collector; true when it started. */
    startTracing(): boolean {
        if (this.provider || !otelTracesEnabled()) return false;
        this.provider = new NodeTracerProvider({
            resource: resourceFromAttributes({
                [ATTR_SERVICE_NAME]: otelServiceName(),
                [ATTR_SERVICE_VERSION]: readAppVersion()
            }),
            spanProcessors: [new BatchSpanProcessor(new OTLPTraceExporter())]
        });
        this.provider.register();
        return true;
    }

    /** Flushes buffered spans; safe to call when tracing never started. */
    async stopTracing(): Promise<void> {
        const running = this.provider;
        this.provider = undefined;
        await running?.shutdown();
    }
}
