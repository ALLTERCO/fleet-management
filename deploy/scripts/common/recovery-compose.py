#!/usr/bin/env python3
"""Render one inspected Linux Fleet container as a standalone recovery Compose file."""
import json
import re
import sys


DEFAULT_MASKED = ['/proc/acpi', '/proc/asound', '/proc/interrupts', '/proc/kcore', '/proc/keys',
                  '/proc/latency_stats', '/proc/sched_debug', '/proc/scsi', '/proc/timer_list',
                  '/proc/timer_stats', '/sys/devices/virtual/powercap', '/sys/firmware']
DEFAULT_READONLY = ['/proc/bus', '/proc/fs', '/proc/irq', '/proc/sys', '/proc/sysrq-trigger']


def require(condition, field):
    if not condition:
        raise ValueError('unsupported or invalid inspect field: ' + field)


def defaults_only(values, handled, defaults, section):
    for key, value in values.items():
        if key in handled:
            continue
        if key in defaults:
            require(value == defaults[key], section + '.' + key)
        else:
            require(value in (None, False, 0, '', [], {}), section + '.' + key)


def escaped(value):
    # Compose interpolates values, never mapping keys.
    if isinstance(value, str):
        return value.replace('$', '$$')
    if isinstance(value, list):
        return [escaped(item) for item in value]
    if isinstance(value, dict):
        return {key: escaped(item) for key, item in value.items()}
    return value


def recovery_document(container):
    require(isinstance(container, dict), 'container')
    cfg, host = container['Config'], container['HostConfig']
    require(isinstance(cfg, dict) and isinstance(host, dict), 'Config/HostConfig')
    image, name = container['Image'], container['Name'].removeprefix('/')
    require(isinstance(image, str) and re.fullmatch(r'sha256:[a-f0-9]{64}', image), 'Image')
    require(bool(re.fullmatch(r'[a-zA-Z0-9][a-zA-Z0-9_.-]*', name)), 'Name')
    require(container.get('Platform', 'linux') == 'linux', 'Platform')
    require(not container.get('MountLabel') and not container.get('ProcessLabel'), 'SELinux labels')
    require(container.get('AppArmorProfile', '') in ('', 'docker-default') or
            any(str(item).startswith('apparmor=') for item in host.get('SecurityOpt') or []), 'AppArmorProfile')
    service = {'image': image, 'pull_policy': 'never', 'container_name': name,
               'command': cfg.get('Cmd'), 'entrypoint': cfg.get('Entrypoint'), 'environment': {}}
    document = {'services': {'fleet-manager': service}}
    for field in ('Cmd', 'Entrypoint'):
        value = cfg.get(field)
        require(value is None or (isinstance(value, list) and all(isinstance(item, str) for item in value)), 'Config.' + field)
    require(cfg.get('Env') is None or isinstance(cfg['Env'], list), 'Config.Env')
    for entry in cfg.get('Env') or []:
        require(isinstance(entry, str) and '=' in entry and '\x00' not in entry, 'Config.Env')
        key, value = entry.split('=', 1)
        require(bool(key) and key not in service['environment'], 'Config.Env duplicate/empty key')
        service['environment'][key] = value
    cfg_fields = {'Env', 'Cmd', 'Entrypoint', 'Labels', 'Healthcheck', 'Volumes', 'Image', 'ExposedPorts'}
    for source, target in {'Hostname': 'hostname', 'Domainname': 'domainname', 'User': 'user',
                           'WorkingDir': 'working_dir', 'StopSignal': 'stop_signal',
                           'Tty': 'tty', 'OpenStdin': 'stdin_open'}.items():
        cfg_fields.add(source)
        if cfg.get(source):
            service[target] = cfg[source]
    if 'StopTimeout' in cfg:
        require(isinstance(cfg['StopTimeout'], int) and cfg['StopTimeout'] >= 0, 'Config.StopTimeout')
        service['stop_grace_period'] = str(cfg['StopTimeout']) + 's'
    cfg_fields.add('StopTimeout')
    defaults_only(cfg, cfg_fields, {'AttachStdin': False, 'AttachStdout': True, 'AttachStderr': True}, 'Config')
    service['labels'] = {key: value for key, value in (cfg.get('Labels') or {}).items()
                         if not key.startswith('com.docker.compose.')}
    if cfg.get('Healthcheck'):
        check = cfg['Healthcheck']
        defaults_only(check, {'Test', 'Interval', 'Timeout', 'StartPeriod', 'StartInterval', 'Retries'}, {}, 'Config.Healthcheck')
        require(isinstance(check.get('Test'), list), 'Config.Healthcheck.Test')
        service['healthcheck'] = {'test': check['Test']}
        for field, target in {'Interval': 'interval', 'Timeout': 'timeout', 'StartPeriod': 'start_period', 'StartInterval': 'start_interval'}.items():
            if check.get(field):
                service['healthcheck'][target] = str(check[field]) + 'ns'
        if check.get('Retries'):
            service['healthcheck']['retries'] = check['Retries']

    mapped = {'CapAdd': 'cap_add', 'CapDrop': 'cap_drop', 'ReadonlyRootfs': 'read_only',
              'SecurityOpt': 'security_opt', 'GroupAdd': 'group_add', 'ShmSize': 'shm_size',
              'Runtime': 'runtime', 'IpcMode': 'ipc', 'CgroupnsMode': 'cgroup', 'Dns': 'dns',
              'DnsOptions': 'dns_opt', 'DnsSearch': 'dns_search', 'ExtraHosts': 'extra_hosts',
              'Sysctls': 'sysctls', 'StorageOpt': 'storage_opt', 'Init': 'init',
              'Memory': 'mem_limit', 'MemoryReservation': 'mem_reservation', 'MemorySwap': 'memswap_limit',
              'MemorySwappiness': 'mem_swappiness', 'OomKillDisable': 'oom_kill_disable', 'OomScoreAdj': 'oom_score_adj',
              'CpuShares': 'cpu_shares', 'CpuPeriod': 'cpu_period', 'CpuQuota': 'cpu_quota',
              'CpusetCpus': 'cpuset', 'PidsLimit': 'pids_limit', 'CgroupParent': 'cgroup_parent'}
    for source, target in mapped.items():
        value = host.get(source)
        if value is not None and value != '' and value != [] and value != {}:
            service[target] = value
    for field, allowed in {'IpcMode': ('', 'private'), 'CgroupnsMode': ('', 'private', 'host'), 'Runtime': ('', 'runc')}.items():
        require(host.get(field, '') in allowed, 'HostConfig.' + field)
    if host.get('NanoCpus'):
        service['cpus'] = host['NanoCpus'] / 1_000_000_000
    if host.get('Ulimits'):
        service['ulimits'] = {}
        for limit in host['Ulimits']:
            require(set(limit) == {'Name', 'Soft', 'Hard'} and limit['Name'] not in service['ulimits'], 'HostConfig.Ulimits')
            service['ulimits'][limit['Name']] = {'soft': limit['Soft'], 'hard': limit['Hard']}
    policy = host.get('RestartPolicy') or {}
    defaults_only(policy, {'Name', 'MaximumRetryCount'}, {}, 'HostConfig.RestartPolicy')
    restart = policy.get('Name') or 'no'
    require(restart in ('no', 'always', 'unless-stopped', 'on-failure'), 'HostConfig.RestartPolicy.Name')
    retries = policy.get('MaximumRetryCount') or 0
    require(isinstance(retries, int) and retries >= 0 and (restart == 'on-failure' or retries == 0), 'HostConfig.RestartPolicy.MaximumRetryCount')
    service['restart'] = restart + (':' + str(retries) if retries else '')
    log = host.get('LogConfig') or {}
    defaults_only(log, {'Type', 'Config'}, {}, 'HostConfig.LogConfig')
    if log.get('Type'):
        service['logging'] = {'driver': log['Type'], 'options': log.get('Config') or {}}
    if host.get('Tmpfs'):
        service['tmpfs'] = [path + (':' + options if options else '') for path, options in host['Tmpfs'].items()]
    handled = set(mapped) | {'Binds', 'NetworkMode', 'PortBindings', 'RestartPolicy', 'LogConfig', 'Tmpfs', 'NanoCpus', 'Ulimits', 'Mounts'}
    defaults_only(host, handled, {'ConsoleSize': [0, 0], 'MaskedPaths': DEFAULT_MASKED, 'ReadonlyPaths': DEFAULT_READONLY}, 'HostConfig')

    engine_mounts = {}
    for configured in host.get('Mounts') or []:
        target = configured['Target']
        require(target not in engine_mounts, 'HostConfig.Mounts.Target')
        defaults_only(configured, {'Type', 'Source', 'Target', 'ReadOnly', 'Consistency', 'BindOptions', 'VolumeOptions'}, {}, 'HostConfig.Mounts')
        engine_mounts[target] = configured
    mounts, destinations = [], set()
    for mount in container.get('Mounts') or []:
        kind, target = mount['Type'], mount['Destination']
        require(target not in destinations and isinstance(target, str) and target.startswith('/'), 'Mounts.Destination')
        destinations.add(target)
        require(kind in ('bind', 'volume'), 'Mounts.Type')
        defaults_only(mount, {'Type', 'Name', 'Source', 'Destination', 'Driver', 'Mode', 'RW', 'Propagation'}, {}, 'Mounts')
        require(isinstance(mount.get('RW'), bool), 'Mounts.RW')
        modes = set(filter(None, mount.get('Mode', '').split(',')))
        require(modes <= {'ro', 'rw', 'rprivate', 'private', 'rshared', 'shared', 'rslave', 'slave', 'z', 'Z', 'nocopy', 'cached', 'delegated', 'consistent'}, 'Mounts.Mode')
        configured = engine_mounts.get(target)
        if configured is not None:
            require(configured['Type'] == kind and configured.get('ReadOnly', False) == (not mount['RW']), 'HostConfig.Mounts')
            source = configured.get('Source', '')
            require(source == mount['Source'] if kind == 'bind' else not source or source == mount['Name'], 'HostConfig.Mounts.Source')
        item = {'type': kind, 'target': target, 'read_only': not mount['RW']}
        if kind == 'bind':
            require(mount.get('Propagation', '') in ('', 'rprivate', 'private', 'rshared', 'shared', 'rslave', 'slave'), 'Mounts.Propagation')
            require(isinstance(mount.get('Source'), str) and mount['Source'].startswith('/'), 'Mounts.Source')
            item['source'] = mount['Source']
            item['bind'] = {'propagation': mount.get('Propagation') or 'rprivate', 'create_host_path': False}
            for label in ('z', 'Z'):
                if label in modes:
                    item['bind']['selinux'] = label
            require('nocopy' not in modes, 'Mounts.Mode')
            if configured is not None:
                require(not configured.get('VolumeOptions'), 'HostConfig.Mounts.VolumeOptions')
                options = configured.get('BindOptions') or {}
                defaults_only(options, {'Propagation', 'CreateMountpoint'}, {}, 'HostConfig.Mounts.BindOptions')
                require((options.get('Propagation') or 'rprivate') == item['bind']['propagation'], 'HostConfig.Mounts.BindOptions.Propagation')
                require(options.get('CreateMountpoint', False) in (True, False), 'HostConfig.Mounts.BindOptions.CreateMountpoint')
        else:
            require(bool(mount.get('Name')), 'Mounts.Name')
            require(not (modes & {'z', 'Z', 'rshared', 'shared', 'rslave', 'slave'}), 'Mounts.Mode')
            volumes = document.setdefault('volumes', {})
            key = 'volume' + str(len(volumes))
            volumes[key] = {'external': True, 'name': mount['Name']}
            item['source'] = key
            no_copy = 'nocopy' in modes
            if configured is not None:
                require(not configured.get('BindOptions'), 'HostConfig.Mounts.BindOptions')
                options = configured.get('VolumeOptions') or {}
                defaults_only(options, {'NoCopy'}, {}, 'HostConfig.Mounts.VolumeOptions')
                require(isinstance(options.get('NoCopy', False), bool), 'HostConfig.Mounts.VolumeOptions.NoCopy')
                require(not no_copy or options.get('NoCopy', False), 'HostConfig.Mounts.VolumeOptions.NoCopy')
                no_copy = options.get('NoCopy', False)
            item['volume'] = {'nocopy': no_copy}
        consistency = modes & {'cached', 'delegated', 'consistent'}
        if configured is not None and configured.get('Consistency'):
            requested = configured['Consistency']
            require(requested in ('default', 'consistent', 'cached', 'delegated'), 'HostConfig.Mounts.Consistency')
            require(not consistency or consistency == {requested} or (requested == 'default' and consistency == {'consistent'}), 'HostConfig.Mounts.Consistency')
            if requested != 'default':
                consistency.add(requested)
        require(len(consistency) <= 1, 'Mounts.Mode')
        if consistency:
            item['consistency'] = consistency.pop()
        mounts.append(item)
    require(set(engine_mounts) <= destinations, 'HostConfig.Mounts.Target')
    if mounts:
        service['volumes'] = mounts
    require(set(cfg.get('Volumes') or {}) <= destinations, 'Config.Volumes')

    settings = container['NetworkSettings']
    networks = settings.get('Networks') or {}
    mode = host.get('NetworkMode') or 'default'
    if mode in ('host', 'none', 'bridge', 'default'):
        require(set(networks) <= {mode, 'bridge'}, 'NetworkSettings.Networks')
        service['network_mode'] = 'bridge' if mode == 'default' else mode
        for network in networks.values():
            require(not network.get('Aliases') and not network.get('IPAMConfig') and not network.get('DriverOpts'), 'NetworkSettings.Networks')
    else:
        require(any(mode in (name, network.get('NetworkID')) for name, network in networks.items()), 'HostConfig.NetworkMode')
        service['networks'] = {}
        for name, network in networks.items():
            defaults_only(network, {'Aliases', 'IPAMConfig', 'DriverOpts', 'GwPriority', 'MacAddress',
                                    'NetworkID', 'EndpointID', 'Gateway', 'IPAddress', 'IPPrefixLen',
                                    'IPv6Gateway', 'GlobalIPv6Address', 'GlobalIPv6PrefixLen', 'DNSNames'}, {}, 'NetworkSettings.Networks')
            key = 'network' + str(len(service['networks']))
            document.setdefault('networks', {})[key] = {'external': True, 'name': name}
            endpoint = {'aliases': network.get('Aliases') or []}
            for source, target in {'DriverOpts': 'driver_opts', 'GwPriority': 'gw_priority', 'MacAddress': 'mac_address'}.items():
                if network.get(source):
                    endpoint[target] = network[source]
            ipam = network.get('IPAMConfig') or {}
            defaults_only(ipam, {'IPv4Address', 'IPv6Address', 'LinkLocalIPs'}, {}, 'NetworkSettings.IPAMConfig')
            for source, target in {'IPv4Address': 'ipv4_address', 'IPv6Address': 'ipv6_address', 'LinkLocalIPs': 'link_local_ips'}.items():
                if ipam.get(source):
                    endpoint[target] = ipam[source]
            service['networks'][key] = endpoint
    bindings = host.get('PortBindings') or {}
    ports = settings.get('Ports') or {}
    require(set(bindings) <= set(ports) and all(ports.get(port) for port in bindings), 'HostConfig.PortBindings')
    require(set(cfg.get('ExposedPorts') or {}) <= set(ports), 'Config.ExposedPorts')
    for port, addresses in ports.items():
        target, protocol = port.split('/')
        require(target.isdigit() and protocol in ('tcp', 'udp', 'sctp'), 'NetworkSettings.Ports')
        if addresses is None:
            service.setdefault('expose', []).append(port)
        for address in addresses or []:
            require(set(address) == {'HostIp', 'HostPort'} and address['HostPort'].isdigit() and int(address['HostPort']) > 0, 'NetworkSettings.Ports')
            service.setdefault('ports', []).append({'target': int(target), 'published': address['HostPort'], 'host_ip': address['HostIp'], 'protocol': protocol})
    require(not bindings or any(ports.values()), 'NetworkSettings.Ports')
    return escaped(document)


def main():
    try:
        inspected = json.load(sys.stdin)
        require(isinstance(inspected, list) and len(inspected) == 1, 'container count')
        document = recovery_document(inspected[0])
        encoded = json.dumps(document, indent=2, allow_nan=False)
    except (ValueError, KeyError, TypeError, AttributeError, IndexError):
        # Inspect data can contain secrets, so never echo values or parser diagnostics.
        print('Cannot capture supported container configuration for recovery', file=sys.stderr)
        return 1
    sys.stdout.write(encoded + '\n')
    return 0


if __name__ == '__main__':
    sys.exit(main())
