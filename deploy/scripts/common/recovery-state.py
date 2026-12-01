#!/usr/bin/env python3
"""Seal and validate scoped deployment recovery points without reverting shared state."""
import fcntl
import hashlib
import json
import os
from pathlib import Path
import re
import stat
import subprocess
import sys
import tempfile


OWNED_BINDS = {'fm-runtime.env', 'fm-ui.env', 'index.html', 'index.html.tmpl', 'runtime.json'}
PROTECTED_ENV_KEYS = ('FM_SECRET_KDF_SALT', 'FM_SECRET_ENCRYPTION_KEY', 'FM_SECRET_ENCRYPTION_KEY_ID',
                      'FM_SECRET_ENCRYPTION_KEY_PREVIOUS', 'FM_SECRET_ENCRYPTION_KEY_PREVIOUS_ID',
                      'JWT_SECRET', 'FM_JWT_KID_CURRENT', 'FM_JWT_SECRET_PREVIOUS', 'FM_JWT_KID_PREVIOUS',
                      'FM_DEVICE_INGRESS_TOKEN_PEPPER', 'FM_NOTIFICATION_RECEIPT_SIGNING_SECRET',
                      'POSTGRES_DB', 'POSTGRES_USER', 'POSTGRES_PASSWORD',
                      'REDIS_PASSWORD', 'REDIS_ADMIN_PASSWORD', 'REDIS_FM_PASSWORD')


def require(condition):
    if not condition:
        raise ValueError('invalid recovery state')


def plain(path):
    path = Path(os.path.abspath(path))
    for component in [*reversed(path.parents), path]:
        require(not component.is_symlink())
    return path


def beneath(path, parent):
    path = plain(path)
    require(path != parent and parent in path.parents)
    return path


def digest(path):
    with path.open('rb') as stream:
        checksum = hashlib.sha256()
        for chunk in iter(lambda: stream.read(1024 * 1024), b''):
            checksum.update(chunk)
        return checksum.hexdigest()


def atomic(path, data, mode=0o600, owner=None):
    plain(path)
    fd, staged = tempfile.mkstemp(prefix='.' + path.name + '.', dir=path.parent)
    try:
        with os.fdopen(fd, 'wb') as stream:
            stream.write(data)
            stream.flush()
            os.fsync(stream.fileno())
            os.fchmod(stream.fileno(), mode)
            if owner is not None:
                os.fchown(stream.fileno(), *owner)
        os.replace(staged, path)
    finally:
        Path(staged).unlink(missing_ok=True)


def encoded(value):
    return (json.dumps(value, sort_keys=True, indent=2, allow_nan=False) + '\n').encode()


def load(path):
    require(plain(path).is_file())
    return json.loads(path.read_bytes())


def private_file(path):
    require(plain(path).is_file() and stat.S_IMODE(path.stat().st_mode) == 0o600)


def protected_environment(path):
    require(plain(path).is_file())
    reader = str(Path(__file__).with_name('envfile.sh'))
    result = subprocess.run(['bash', '-c',
                             'source "$1"; file="$2"; shift 2; for key in "$@"; do '
                             'envfile_get "$file" "$key" || exit 1; printf "\\0"; done',
                             'recovery', reader, str(path), *PROTECTED_ENV_KEYS],
                            check=True, capture_output=True)
    return hashlib.sha256(result.stdout).hexdigest()


def inventory(directory):
    result = {}
    for path in sorted(directory.rglob('*')):
        plain(path)
        require(path.is_dir() or path.is_file())
        if path.is_dir():
            require(stat.S_IMODE(path.stat().st_mode) == 0o700)
        else:
            private_file(path)
            if path != directory / 'receipt.json':
                result[str(path.relative_to(directory))] = {'sha256': digest(path), 'sizeBytes': path.stat().st_size}
    return result


class Recovery:
    def __init__(self):
        self.state = plain(os.environ['RECOVERY_STATE_DIR'])
        self.backups = plain(self.state / 'backups')
        require(self.state.is_dir())
        self.manifest = plain(os.environ['RECOVERY_MANIFEST_PATH'])
        require(self.state in self.manifest.parents)

    def manifest_data(self):
        value = load(self.manifest)
        require(isinstance(value.get('deployment_id'), str) and bool(value['deployment_id']))
        return value

    def scope(self, scope):
        require(scope == 'fleet_manager' or bool(re.fullmatch(r'client:[a-zA-Z0-9][a-zA-Z0-9_-]*', scope)))

    def merge(self, action):
        lock = plain(self.manifest.parent / '.recovery.lock')
        fd = os.open(lock, os.O_CREAT | os.O_RDWR | os.O_NOFOLLOW, 0o600)
        with os.fdopen(fd, 'r+') as stream:
            fcntl.flock(stream, fcntl.LOCK_EX)
            value = self.manifest_data()
            action(value)
            atomic(self.manifest, encoded(value), stat.S_IMODE(self.manifest.stat().st_mode))

    def point(self, scope):
        self.scope(scope)
        point = self.manifest_data().get('recovery_points', {}).get(scope)
        require(isinstance(point, dict) and isinstance(point.get('reference'), dict) and isinstance(point.get('active'), bool))
        return point

    def validate(self, scope, reference, authoritative=True):
        self.scope(scope)
        require(isinstance(reference, dict) and set(reference) == {'path', 'sha256', 'image', 'scope'})
        require(reference['scope'] == scope)
        path = beneath(reference['path'], self.backups)
        require(path.name == 'receipt.json')
        private_file(path)
        directory = path.parent
        require(stat.S_IMODE(directory.stat().st_mode) == 0o700)
        require(digest(path) == reference['sha256'])
        receipt = load(path)
        manifest = self.manifest_data()
        require(receipt['scope'] == scope and receipt['deployment_id'] == manifest['deployment_id'])
        require(receipt['image'] == reference['image'] and re.fullmatch(r'sha256:[a-f0-9]{64}', receipt['image']))
        require(inventory(directory) == receipt['files'])
        model = load(directory / 'compose.json')
        require(list(model['services']) == ['fleet-manager'])
        service = model['services']['fleet-manager']
        require(service['image'] == receipt['image'] and service['container_name'] == receipt['container'])
        require(re.fullmatch(r'[a-z0-9][a-z0-9_-]*', receipt['project']))
        if authoritative:
            point = self.point(scope)
            require(point['reference'] == reference)
        for protected in receipt['protected']:
            target = plain(protected['path'])
            require(target.is_file() and digest(target) == protected['sha256'])
        if receipt.get('protected_environment'):
            require(protected_environment(self.state / '.env') == receipt['protected_environment'])
        for entry in receipt['owned']:
            target = beneath(entry['target'], self.state)
            require(not target.exists() or target.is_file())
            require(entry['snapshot'] in receipt['files'])
        subprocess.run(['docker', 'image', 'inspect', receipt['image']], check=True,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        return receipt

    def capture(self, scope, container, existing=''):
        self.scope(scope)
        manifest = self.manifest_data()
        self.backups.mkdir(mode=0o700, exist_ok=True)
        plain(self.backups)
        directory = beneath(existing, self.backups) if existing else Path(tempfile.mkdtemp(prefix='recovery-', dir=self.backups))
        require(directory.is_dir() and not (directory / 'receipt.json').exists())
        for path in [directory, *directory.rglob('*')]:
            plain(path)
            require(path.is_dir() or path.is_file())
            path.chmod(0o700 if path.is_dir() else 0o600)
        inspected = subprocess.run(['docker', 'inspect', container], check=True, capture_output=True)
        items = json.loads(inspected.stdout)
        require(isinstance(items, list) and len(items) == 1)
        item = items[0]
        labels = item['Config'].get('Labels') or {}
        require(labels.get('com.docker.compose.service') == 'fleet-manager')
        project = labels.get('com.docker.compose.project', '')
        require(re.fullmatch(r'[a-z0-9][a-z0-9_-]*', project))
        actual_name = item['Name'].removeprefix('/')
        require(container == actual_name or (len(container) >= 12 and item['Id'].startswith(container)))
        if scope.startswith('client:'):
            require(project == 'fm-' + scope.split(':', 1)[1])
        rendered = subprocess.run([sys.executable, str(Path(__file__).with_name('recovery-compose.py'))],
                                  input=inspected.stdout, check=True, capture_output=True)
        atomic(directory / 'compose.json', rendered.stdout)
        subprocess.run(['docker', 'compose', '--env-file', '/dev/null', '-p', project, '-f', str(directory / 'compose.json'), 'config', '--quiet'],
                       check=True, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
        atomic(directory / 'deployment-manifest.json', encoded(manifest))
        owned, protected = [], []
        for mount in item.get('Mounts') or []:
            if mount['Type'] != 'bind':
                continue
            source = Path(mount['Source'])
            if not source.exists() and str(source).startswith('/host_mnt/'):
                source = Path(str(source).removeprefix('/host_mnt'))
            source = plain(source)
            parts = set(source.parts) | set(Path(mount['Destination']).parts)
            security = bool(parts & {'secrets', 'machinekey', 'machinekeys'}) or 'key' in source.name.lower()
            if security:
                candidates = [source] if source.is_file() else list(source.rglob('*')) if source.is_dir() else []
                require(source.exists())
                for key in candidates:
                    plain(key)
                    require(key.is_file() or key.is_dir())
                    if key.is_file():
                        protected.append({'path': str(key), 'sha256': digest(key)})
                continue
            if scope != 'fleet_manager' or self.state not in source.parents or not source.is_file():
                continue
            if parts & {'tls', 'contract', 'backups'} or source.name.endswith('.journal'):
                continue
            require(source.name in OWNED_BINDS)
            relative = 'owned-' + str(len(owned))
            metadata = source.stat()
            atomic(directory / relative, source.read_bytes())
            owned.append({'target': str(source), 'snapshot': relative, 'mode': stat.S_IMODE(metadata.st_mode),
                          'uid': metadata.st_uid, 'gid': metadata.st_gid})
        receipt = {'version': 1, 'scope': scope, 'deployment_id': manifest['deployment_id'],
                   'image': item['Image'], 'container': actual_name, 'project': project,
                   'database': {'service': os.environ.get('RECOVERY_DB_SERVICE', ''), 'name': os.environ.get('RECOVERY_DB_NAME', '')},
                   'owned': owned, 'protected': protected, 'files': inventory(directory)}
        if scope == 'fleet_manager' and (self.state / '.env').exists():
            receipt['protected_environment'] = protected_environment(self.state / '.env')
        atomic(directory / 'receipt.json', encoded(receipt))
        reference = {'path': str(directory / 'receipt.json'), 'sha256': digest(directory / 'receipt.json'), 'image': item['Image'], 'scope': scope}
        self.validate(scope, reference, authoritative=False)
        def publish(value):
            require(value['deployment_id'] == manifest['deployment_id'])
            points = value.setdefault('recovery_points', {})
            active = bool(points.get(scope, {}).get('active', False))
            points[scope] = {'reference': reference, 'backup': None, 'active': active}
        self.merge(publish)
        return reference

    def bind_backup(self, scope, backup):
        reference = self.point(scope)['reference']
        receipt = self.validate(scope, reference)
        artifact = self.verify_backup(scope, reference, receipt, backup)
        def bind(value):
            point = value['recovery_points'][scope]
            require(point['reference'] == reference)
            point['backup'] = str(artifact)
        self.merge(bind)

    def verify_backup(self, scope, reference, receipt, backup):
        artifact = beneath(backup, self.backups)
        private_file(artifact)
        sidecar = beneath(str(artifact) + '.manifest.json', self.backups)
        private_file(sidecar)
        metadata = load(sidecar)
        require(metadata.get('kind') == 'fleet-manager-update-db-backup' and metadata.get('recovery') == reference)
        expected = metadata['artifact']
        require(expected['path'] == str(artifact) and expected['sha256'] == digest(artifact) and expected['sizeBytes'] == artifact.stat().st_size)
        database = metadata['database']
        require(database.get('name') and database.get('service'))
        for field, env in [('name', 'RECOVERY_DB_NAME'), ('service', 'RECOVERY_DB_SERVICE')]:
            require(database[field] == (receipt['database'].get(field) or os.environ.get(env)))
        return artifact

    def set_active(self, scope, active, reference=None):
        if active:
            self.validate(scope, reference)
        def change(value):
            point = value.get('recovery_points', {}).get(scope)
            require(isinstance(point, dict))
            if reference is not None:
                require(point['reference'] == reference)
            point['active'] = active
        self.merge(change)

    def restore(self, scope, reference):
        receipt = self.validate(scope, reference)
        directory = Path(reference['path']).parent
        for entry in receipt['owned']:
            target = beneath(entry['target'], self.state)
            atomic(target, (directory / entry['snapshot']).read_bytes(), entry['mode'], (entry['uid'], entry['gid']))


def main():
    try:
        recovery = Recovery()
        command, *args = sys.argv[1:]
        if command == 'capture':
            print(json.dumps(recovery.capture(*args)))
        elif command in ('lookup', 'active'):
            scope, = args
            if command == 'active':
                recovery.scope(scope)
                point = recovery.manifest_data().get('recovery_points', {}).get(scope)
                if point is None:
                    return 0
            reference = recovery.point(scope)['reference']
            if command == 'active' and not point['active']:
                return 0
            recovery.validate(scope, reference)
            print(json.dumps(reference))
        elif command == 'deactivate':
            scope, = args
            recovery.scope(scope)
            recovery.set_active(scope, False)
        elif command == 'bind-backup':
            recovery.bind_backup(*args)
        elif command == 'image':
            reference, = map(json.loads, args)
            recovery.validate(reference['scope'], reference)
            print(reference['image'])
        else:
            scope, reference, *remaining = args
            reference = json.loads(reference)
            receipt = recovery.validate(scope, reference)
            if command == 'validate':
                require(not remaining)
            elif command == 'restore':
                require(not remaining)
                recovery.restore(scope, reference)
            elif command == 'activate':
                require(not remaining)
                recovery.set_active(scope, True, reference)
            elif command == 'compose':
                require(remaining and remaining[0] in ('up', 'run', 'stop', 'rm', 'restart', 'ps', 'config', 'logs', 'exec'))
                result = subprocess.run(['docker', 'compose', '--env-file', '/dev/null', '-p', receipt['project'],
                                         '-f', str(Path(reference['path']).parent / 'compose.json'), *remaining])
                return result.returncode
            else:
                raise ValueError('unknown command')
        return 0
    except (OSError, ValueError, KeyError, TypeError, AttributeError, subprocess.SubprocessError):
        print('Recovery state validation or operation failed; no configuration values are shown', file=sys.stderr)
        return 1


if __name__ == '__main__':
    sys.exit(main())
