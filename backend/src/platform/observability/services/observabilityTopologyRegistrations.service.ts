// Registers the platform's own modules in the topology on import.

import * as os from 'node:os';

import {
    BYTES_PER_MB,
    hostResourceStatus,
    registerModule
} from './observabilityTopology.service';
import {observabilityMetricStore} from './ports/metricStore.slot';
import {getLevel} from './samplers';

registerModule('observability', {
    stats: () => ({
        moduleCount: observabilityMetricStore().modules.size,
        edgeCounterCount: observabilityMetricStore().edgeCounters.length,
        level: getLevel()
    }),
    topology: {
        role: 'service',
        cluster: 'meta',
        label: 'Observability',
        description: 'Metrics, counters, and topology snapshot'
    }
});

registerModule('uiClients', {
    stats: () => ({status: 'healthy'}),
    topology: {
        role: 'source',
        zone: 'ui_clients',
        kind: 'client',
        label: 'UI / API Clients',
        description:
            'Operator browser sessions, API consumers, and live dashboard clients.',
        upstreams: ['events', 'observability'],
        downstreams: ['auth', 'wsCommands'],
        participatesIn: [
            'new_device_added',
            'device_status_report',
            'user_sends_command',
            'create_group',
            'user_login',
            'permission_check',
            'deploy_update',
            'metrics_scrape'
        ],
        route: '/monitoring/activity',
        owner: 'platform',
        criticality: 'high',
        order: 10,
        dataClasses: ['operator_activity']
    }
});

registerModule('deployManifest', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'source',
        zone: 'operations',
        kind: 'runtime',
        label: 'Deploy Manifest',
        description:
            'Machine-readable deployment contract, image identity, checks, and rollback metadata.',
        upstreams: ['authz'],
        downstreams: ['runtimeVersion'],
        participatesIn: ['deploy_update'],
        route: '/monitoring/runtime',
        owner: 'devops',
        criticality: 'critical',
        order: 20,
        dataClasses: ['deployment_contract']
    }
});

registerModule('runtimeVersion', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'service',
        zone: 'runtime',
        kind: 'runtime',
        label: 'Runtime Version',
        description:
            'Running Fleet Manager process identity, build commit, image tag, and deployment mode.',
        upstreams: ['deployManifest'],
        downstreams: ['deployChecks', 'observability'],
        participatesIn: ['deploy_update', 'metrics_scrape'],
        route: '/monitoring/runtime',
        owner: 'platform',
        criticality: 'critical',
        order: 10,
        dataClasses: ['runtime_identity']
    }
});

registerModule('hostResources', {
    stats: () => {
        const freeMemMb = Math.round(os.freemem() / BYTES_PER_MB);
        const totalMemMb = Math.round(os.totalmem() / BYTES_PER_MB);
        const freeMemPct = Math.round((freeMemMb / totalMemMb) * 100);
        const heapUsedMb = Math.round(
            process.memoryUsage().heapUsed / BYTES_PER_MB
        );
        return {
            status: hostResourceStatus(freeMemPct, heapUsedMb),
            freeMemMb,
            totalMemMb,
            freeMemPct,
            heapUsedMb,
            load1m: Number(os.loadavg()[0].toFixed(2))
        };
    },
    topology: {
        role: 'service',
        zone: 'runtime',
        kind: 'runtime',
        label: 'Host Resources',
        description:
            'OS free memory, process heap, and load average for the host.',
        downstreams: ['observability'],
        participatesIn: ['metrics_scrape'],
        route: '/monitoring/resources',
        owner: 'platform',
        criticality: 'critical',
        order: 20
    }
});

registerModule('deployChecks', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'transform',
        zone: 'operations',
        kind: 'runtime',
        label: 'Deploy Checks',
        description:
            'Migration, health, smoke, API, and browser checks tied to the deployed manifest.',
        upstreams: ['runtimeVersion'],
        downstreams: ['rollbackMetadata'],
        participatesIn: ['deploy_update'],
        route: '/monitoring/runtime',
        owner: 'devops',
        criticality: 'critical',
        order: 30,
        dataClasses: ['deployment_result']
    }
});

registerModule('rollbackMetadata', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'sink',
        zone: 'operations',
        kind: 'runtime',
        label: 'Rollback Metadata',
        description:
            'Rollback target and readiness information for the currently deployed revision.',
        upstreams: ['deployChecks'],
        participatesIn: ['deploy_update'],
        route: '/monitoring/runtime',
        owner: 'devops',
        criticality: 'high',
        order: 40,
        dataClasses: ['deployment_contract']
    }
});

registerModule('prometheus', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'external',
        zone: 'external_systems',
        kind: 'external',
        label: 'Prometheus Scraper',
        description:
            'External metrics scraper for /metrics and topology-derived monitoring data.',
        upstreams: ['observability'],
        downstreams: ['grafana'],
        participatesIn: ['metrics_scrape'],
        owner: 'devops',
        criticality: 'high',
        order: 40,
        externalSystem: 'prometheus',
        dataClasses: ['metrics']
    }
});

registerModule('grafana', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'external',
        zone: 'integrations',
        kind: 'external',
        label: 'Grafana',
        description:
            'Operational dashboards and alerting fed by Fleet Manager metrics.',
        upstreams: ['prometheus'],
        participatesIn: ['metrics_scrape'],
        route: '/graphs',
        owner: 'devops',
        criticality: 'medium',
        order: 50,
        externalSystem: 'grafana',
        dataClasses: ['metrics']
    }
});

registerModule('notificationDelivery', {
    stats: () => ({status: 'unknown'}),
    topology: {
        role: 'transform',
        zone: 'integrations',
        kind: 'module',
        label: 'Notification Delivery',
        description:
            'Notification routing, provider adapter delivery, result logging, and audit handoff.',
        upstreams: ['events'],
        downstreams: ['audit'],
        participatesIn: ['alert_triggered', 'notification_sent', 'audit_write'],
        route: '/monitoring/events',
        owner: 'backend',
        criticality: 'high',
        order: 60,
        dataClasses: ['notification_result']
    }
});
