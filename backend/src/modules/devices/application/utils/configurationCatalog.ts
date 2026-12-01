import type {JsonSchema} from '../../../../types/api/_schema';
import type {
    ConfigurationCatalogComponent,
    ConfigurationCatalogField
} from '../../../../types/api/device';

function field([path, label, section, description, schema, resetLabel]: [
    path: string,
    label: string,
    section: string,
    description: string,
    schema: JsonSchema,
    resetLabel?: string
]): ConfigurationCatalogField {
    return {
        path,
        label,
        section,
        description,
        ...(resetLabel ? {resetLabel} : {}),
        schema
    };
}

const OBJECT_SCHEMA: JsonSchema = {type: 'object'};
const BOOLEAN_SCHEMA: JsonSchema = {type: 'boolean'};
const READONLY_STRING_SCHEMA: JsonSchema = {readOnly: true, type: 'string'};
const STRING_SCHEMA: JsonSchema = {type: 'string'};
const STRING_NULL_SCHEMA: JsonSchema = {type: ['string', 'null']};
const DEVICE_BOOLEAN_SCHEMA: JsonSchema = {
    deviceSpecific: true,
    type: 'boolean'
};
const NUMBER_NULL_SCHEMA: JsonSchema = {type: ['number', 'null']};
const SECRET_STRING_NULL_SCHEMA: JsonSchema = {
    secret: true,
    type: ['string', 'null'],
    writeOnly: true
};
const READONLY_BOOLEAN_SCHEMA: JsonSchema = {readOnly: true, type: 'boolean'};
const ENUM_STRING_SCHEMA: JsonSchema = {
    enum: ['dhcp', 'static'],
    type: 'string'
};
const NUMBER_SCHEMA: JsonSchema = {type: 'number'};
const DEVICE_OBJECT_SCHEMA: JsonSchema = {deviceSpecific: true, type: 'object'};
const DEVICE_STRING_SCHEMA: JsonSchema = {deviceSpecific: true, type: 'string'};
const S_SCHEMA: JsonSchema = {minimum: 0, type: 'number', unit: 's'};
const DEVICE_NUMBER_NULL_SCHEMA: JsonSchema = {
    deviceSpecific: true,
    minimum: 0,
    type: ['number', 'null']
};
const DEVICE_NUMBER_SCHEMA: JsonSchema = {deviceSpecific: true, type: 'number'};
const BOUNDED_STRING_NULL_SCHEMA: JsonSchema = {
    maxLength: 64,
    type: ['string', 'null']
};
const BOUNDED_STRING_NULL_17_SCHEMA: JsonSchema = {
    maxLength: 100,
    type: ['string', 'null']
};
const BOUNDED_STRING_NULL_18_SCHEMA: JsonSchema = {
    maxLength: 20,
    type: ['string', 'null']
};
const PERCENT_SCHEMA: JsonSchema = {
    maximum: 100,
    minimum: 0,
    type: 'number',
    unit: '%'
};
const BOUNDED_ARRAY_SCHEMA: JsonSchema = {
    items: {pattern: '^(?:[01]?\\d|2[0-3]):[0-5]\\d$', type: 'string'},
    maxItems: 2,
    minItems: 2,
    type: 'array'
};
const DEVICE_NUMBER_21_SCHEMA: JsonSchema = {
    deviceSpecific: true,
    maximum: 5,
    minimum: 1,
    type: 'number'
};
const OBJECT_NULL_SCHEMA: JsonSchema = {type: ['object', 'null']};
const ENUM_STRING_23_SCHEMA: JsonSchema = {
    enum: ['off', 'on', 'restore_last'],
    type: 'string'
};
const PERCENT_24_SCHEMA: JsonSchema = {
    maximum: 100,
    minimum: 0,
    type: ['number', 'null'],
    unit: '%'
};
const BOUNDED_ARRAY_NULL_SCHEMA: JsonSchema = {
    items: {type: 'number'},
    type: ['array', 'null']
};
const PERCENT_26_SCHEMA: JsonSchema = {
    deviceSpecific: true,
    maximum: 100,
    minimum: 0,
    type: ['number', 'null'],
    unit: '%'
};
const BOUNDED_ARRAY_NULL_27_SCHEMA: JsonSchema = {
    items: {type: ['number', 'null']},
    maxItems: 2,
    minItems: 2,
    type: ['array', 'null']
};
const ENUM_STRING_28_SCHEMA: JsonSchema = {
    deviceSpecific: true,
    enum: ['none', 'reserved', 'digital_in', 'digital_out'],
    type: 'string'
};
const BOUNDED_NUMBER_SCHEMA: JsonSchema = {
    maximum: 100,
    minimum: 0,
    type: 'number'
};

const ENABLE_FIELD = field([
    'enable',
    'Enabled',
    'General',
    'Set true to enable.',
    BOOLEAN_SCHEMA
]);
const IN_LOCKED_FIELD = field([
    'in_locked',
    'Ignore physical inputs',
    'General',
    'If True, all changes to physical inputs are ignored, regardless of mode.',
    BOOLEAN_SCHEMA
]);
const AUTO_ON_FIELD = field([
    'auto_on',
    'Automatic on',
    'Timers',
    'True if the "Automatic ON" function is enabled, false otherwise',
    BOOLEAN_SCHEMA
]);
const AUTO_ON_DELAY_FIELD = field([
    'auto_on_delay',
    'Turn-on delay',
    'Timers',
    'Seconds to pass until the component is switched back on',
    S_SCHEMA
]);
const AUTO_OFF_FIELD = field([
    'auto_off',
    'Automatic off',
    'Timers',
    'True if the "Automatic OFF" function is enabled, false otherwise',
    BOOLEAN_SCHEMA
]);
const AUTO_OFF_DELAY_FIELD = field([
    'auto_off_delay',
    'Turn-off delay',
    'Timers',
    'Seconds to pass until the component is switched back off',
    S_SCHEMA
]);
const TRANSITION_DURATION_FIELD = field([
    'transition_duration',
    'Transition time',
    'General',
    'Transition time (in seconds) - time to change from 0% to 100% of brightness (if applicable)',
    {deviceSpecific: true, minimum: 0, type: 'number', unit: 's'}
]);
const MIN_BRIGHTNESS_ON_TOGGLE_FIELD = field([
    'min_brightness_on_toggle',
    'Minimum turn-on brightness',
    'General',
    'Brightness level (in percent) applied when there is a toggle and current brightness is lower than minbrightnessontoggle.',
    PERCENT_SCHEMA
]);
const NIGHT_MODE_ENABLE_FIELD = field([
    'night_mode.enable',
    'Enable night mode',
    'Night mode',
    'Enable or disable night mode',
    BOOLEAN_SCHEMA
]);
const NIGHT_MODE_ACTIVE_BETWEEN_FIELD = field([
    'night_mode.active_between',
    'Active hours',
    'Night mode',
    'Containing 2 elements of type string, the first element indicates the start of the period during which the night mode will be active, the second indicates the end of that period. Both start and end are strings in the format HH:MM, where HH and MM are hours and minutes with optinal leading zeros',
    BOUNDED_ARRAY_SCHEMA
]);
const BUTTON_FADE_RATE_FIELD = field([
    'button_fade_rate',
    'Button dimming speed',
    'General',
    'Controls how quickly the output level changes while a button is held down for dimming (if applicable). Default value 3. Range [1,5] where 5 is fastest, 1 is slowest',
    DEVICE_NUMBER_21_SCHEMA
]);
const BUTTON_PRESETS_FIELD = field([
    'button_presets',
    'Button presets',
    'Double-press preset',
    'Button presets config',
    OBJECT_SCHEMA
]);
const BUTTON_PRESETS_BUTTON_DOUBLEPUSH_FIELD = field([
    'button_presets.button_doublepush',
    'Double-press preset',
    'Double-press preset',
    'null disables buttondoublepush preset',
    OBJECT_NULL_SCHEMA,
    'Disable double-press preset'
]);
const RANGE_MAP_FIELD = field([
    'range_map',
    'Output range mapping',
    'Calibration',
    'Remaps output 0%-100% range to values in array (if applicable). First value in array is min setting, second value is max setting. Array elements are of type number. Accepted range for values is from 0% to 100%. Default values are [0, 100]. max must be greater than min.',
    {
        deviceSpecific: true,
        items: {maximum: 100, minimum: 0, type: 'number'},
        maxItems: 2,
        minItems: 2,
        orderedRange: 'strict',
        type: ['array', 'null']
    },
    'Clear output range mapping'
]);
const POWER_LIMIT_FIELD = field([
    'power_limit',
    'Maximum power',
    'Protection',
    'Limit (in Watts) over which overpower condition occurs (shown if applicable)',
    DEVICE_NUMBER_SCHEMA,
    'Clear maximum power'
]);
const VOLTAGE_LIMIT_FIELD = field([
    'voltage_limit',
    'Maximum voltage',
    'Protection',
    'Limit (in Volts) over which overvoltage condition occurs (shown if applicable)',
    DEVICE_NUMBER_SCHEMA,
    'Clear maximum voltage'
]);
const IN_MODE_FIELD = field([
    'in_mode',
    'Input behavior',
    'General',
    'Mode of the associated input. Range of values: follow, flip, activate, detached, dim',
    {
        deviceSpecific: true,
        enum: ['follow', 'flip', 'activate', 'detached', 'dim'],
        type: 'string'
    }
]);
const INITIAL_STATE_FIELD = field([
    'initial_state',
    'Power-on state',
    'General',
    'Output state to set on poweron. Range of values: off, on, restorelast',
    ENUM_STRING_23_SCHEMA
]);
const NIGHT_MODE_BRIGHTNESS_FIELD = field([
    'night_mode.brightness',
    'Brightness',
    'Night mode',
    'Brightness level limit (in percent) when night mode is active. null overrides nightmode.brightness with current brightness when night mode starts. Default value 50.',
    PERCENT_24_SCHEMA,
    'Use current brightness'
]);
const NIGHT_MODE_RGB_FIELD = field([
    'night_mode.rgb',
    'Color',
    'Night mode',
    'Color level when night mode is active. Red, Green, Blue [r,g,b] - each value represents level between 0..255. null overrides nightmode.rgb array with current rgb array when night mode starts. Default value 255 for each color',
    BOUNDED_ARRAY_NULL_SCHEMA,
    'Use current color'
]);
const BUTTON_PRESETS_BUTTON_DOUBLEPUSH_BRIGHTNESS_FIELD = field([
    'button_presets.button_doublepush.brightness',
    'Brightness',
    'Double-press preset',
    'Brightness level (in percent) set on double click (if applicable). null overrides brightness with current brightness when preset is applied. Default 100',
    PERCENT_26_SCHEMA,
    'Use current brightness'
]);
const BUTTON_PRESETS_BUTTON_DOUBLEPUSH_RGB_FIELD = field([
    'button_presets.button_doublepush.rgb',
    'Color',
    'Double-press preset',
    'Color level set on double click (if applicable). Red, Green, Blue [r,g,b] - each value represents level between 0..255. null overrides rgb array with current rgb array when preset is applied. Default value 255 for each color',
    {deviceSpecific: true, items: {type: 'number'}, type: ['array', 'null']},
    'Use current color'
]);
const NIGHT_MODE_CT_FIELD = field([
    'night_mode.ct',
    'Color temperature',
    'Night mode',
    'Color temperature level limit (in Kelvin) when night mode is active. null overrides nightmode.ct value with current ct value when night mode starts. Default value: 50% of ctrange. For DuoBulbG3: 4600',
    NUMBER_NULL_SCHEMA,
    'Use current color temperature'
]);
const ALARMS_FIELD = field([
    'alarms',
    'Alarm thresholds',
    'Alarm thresholds',
    'Settings for the alarm thresholds',
    OBJECT_NULL_SCHEMA,
    'Clear alarm thresholds'
]);
const CT_TYPE_FIELD = field([
    'ct_type',
    'Current transformer type',
    'General',
    'Select the type of Shelly current transformer attached to the device.',
    DEVICE_STRING_SCHEMA
]);
const ALARMS_VOLTAGE_FIELD = field([
    'alarms.voltage',
    'Voltage thresholds',
    'Alarm thresholds',
    "['under','over'] thresholds",
    BOUNDED_ARRAY_NULL_27_SCHEMA,
    'Clear voltage thresholds'
]);
const ALARMS_CURRENT_FIELD = field([
    'alarms.current',
    'Current thresholds',
    'Alarm thresholds',
    "['under','over'] thresholds",
    BOUNDED_ARRAY_NULL_27_SCHEMA,
    'Clear current thresholds'
]);
const ALARMS_POWER_FIELD = field([
    'alarms.power',
    'Power thresholds',
    'Alarm thresholds',
    "['under','over'] thresholds",
    BOUNDED_ARRAY_NULL_27_SCHEMA,
    'Clear power thresholds'
]);

export const CONFIGURATION_CATALOG: readonly ConfigurationCatalogComponent[] = [
    {
        key: 'sys',
        namespace: 'Sys',
        indexed: false,
        label: 'System',
        category: 'General',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Sys/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'device',
                'Device settings',
                'Device',
                'Information about the device',
                OBJECT_SCHEMA
            ]),
            field([
                'device.name',
                'Device name',
                'Device',
                'Name of the device',
                {type: ['string', 'null'], deviceSpecific: true},
                'Clear device name'
            ]),
            field([
                'device.eco_mode',
                'Power saving',
                'Device',
                'Experimental Decreases power consumption when set to true, at the cost of reduced execution speed and increased network latency',
                BOOLEAN_SCHEMA
            ]),
            field([
                'device.mac',
                'MAC address',
                'Device',
                'Read-only base MAC address of the device',
                READONLY_STRING_SCHEMA
            ]),
            field([
                'device.fw_id',
                'Firmware build',
                'Device',
                'Read-only build identifier of the current firmware image',
                READONLY_STRING_SCHEMA
            ]),
            field([
                'device.profile',
                'Device profile',
                'Device',
                'Name of the device profile (only applicable for multi-profile devices)',
                STRING_SCHEMA
            ]),
            field([
                'device.discoverable',
                'Allow discovery',
                'Device',
                "If true, device is shown in 'Discovered devices'. If false, the device is hidden.",
                BOOLEAN_SCHEMA
            ]),
            field([
                'device.addon_type',
                'Add-on type',
                'Device',
                'Enable/disable addon board (if supported). Range of values: sensor(SensorAddon), sensor(ProSensorAddon), prooutput, LoRa, RS485; null to disable.',
                STRING_NULL_SCHEMA,
                'Disable add-on'
            ]),
            field([
                'device.sys_btn_toggle',
                'Control outputs with device button',
                'Device',
                'Enable/disable outputs toggle when the system (reset) button is pressed (shown if applicable).',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'device.tls_check_cert_validity_time',
                'Check certificate dates',
                'Security',
                '(Since 2.0.0) When true, TLS certificate date/time validation is enforced for outbound connections. Can only be set to false when enhancedsecurity is false. This is a temporary option for users experiencing certificate validation issues due to time synchronization problems; subject to deprecation in future releases.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'device.enhanced_security',
                'Enhanced security',
                'Security',
                '(Since 2.0.0) Read-only on devices shipped with firmware 2.0.0+ from factory (always true). On devices with factory firmware prior to 2.0.0, can be set to true but can only be reset to false via factory reset. When enabled, enforces additional security measures (see Enhanced Security section below).',
                {type: 'boolean', deviceSpecific: true, enum: [true]}
            ]),
            field([
                'location',
                'Location',
                'Location and time',
                'Information about the current location of the device',
                OBJECT_SCHEMA
            ]),
            field([
                'location.tz',
                'Time zone',
                'Location and time',
                'Timezone (null if unavailable)',
                STRING_NULL_SCHEMA,
                'Clear time zone'
            ]),
            field([
                'location.lat',
                'Latitude',
                'Location and time',
                'Latitude in degrees (null if unavailable)',
                NUMBER_NULL_SCHEMA,
                'Clear latitude'
            ]),
            field([
                'location.lon',
                'Longitude',
                'Location and time',
                'Longitude in degrees (null if unavailable)',
                NUMBER_NULL_SCHEMA,
                'Clear longitude'
            ]),
            field([
                'debug',
                'Logging',
                'Logging',
                "Configuration of the device's debug logs. See more about the debug logs and how to read them here",
                OBJECT_SCHEMA
            ]),
            field([
                'debug.mqtt',
                'MQTT logging',
                'Logging',
                'Configuration of logs streamed over MQTT',
                OBJECT_SCHEMA
            ]),
            field([
                'debug.mqtt.enable',
                'Send logs over MQTT',
                'Logging',
                'True if enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'debug.websocket',
                'WebSocket logging',
                'Logging',
                'Configuration of logs streamed over websocket.',
                OBJECT_SCHEMA
            ]),
            field([
                'debug.websocket.enable',
                'Send logs over WebSocket',
                'Logging',
                'True if enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'debug.udp',
                'UDP logging',
                'Logging',
                'Configuration of logs streamed over UDP',
                OBJECT_SCHEMA
            ]),
            field([
                'debug.udp.addr',
                'UDP log destination',
                'Logging',
                'Address that the device log is streamed to (null to disable logs)',
                STRING_NULL_SCHEMA,
                'Disable UDP logging'
            ]),
            field([
                'debug.file_log',
                'File logging',
                'Logging',
                'Configuration of log files stored on device.',
                OBJECT_SCHEMA
            ]),
            field([
                'debug.file_log.enable',
                'Save logs on device',
                'Logging',
                'True if enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'ui_data',
                'Interface data',
                'Interface',
                'User interface data',
                OBJECT_SCHEMA
            ]),
            field([
                'rpc_udp',
                'UDP remote control',
                'Remote control',
                'Configuration for the RPC over UDP',
                OBJECT_SCHEMA
            ]),
            field([
                'rpc_udp.dst_addr',
                'UDP destination address',
                'Remote control',
                '',
                STRING_SCHEMA
            ]),
            field([
                'rpc_udp.listen_port',
                'UDP listening port',
                'Remote control',
                'Port number for inbound UDP RPC channel, null disables. Restart is required for changes to apply',
                NUMBER_NULL_SCHEMA,
                'Disable UDP remote control'
            ]),
            field([
                'sntp',
                'Time server',
                'Location and time',
                'Configuration for the sntp server',
                OBJECT_SCHEMA
            ]),
            field([
                'sntp.server',
                'Time server address',
                'Location and time',
                'Name of the sntp server. Supports host:port format; default port is 123',
                STRING_SCHEMA
            ]),
            field([
                'cfg_rev',
                'Configuration revision',
                'Device',
                'Configuration revision. This number will be incremented for every configuration change of a device component. If the new config value is the same as the old one there will be no change of this property. Can not be modified explicitly by a call to Sys.SetConfig',
                {type: 'number', readOnly: true}
            ])
        ]
    },
    {
        key: 'wifi',
        namespace: 'Wifi',
        indexed: false,
        label: 'Wi-Fi',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/WiFi/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'sta',
                'Primary network',
                'Primary network',
                'Information about the sta configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'sta.ssid',
                'Network name',
                'Primary network',
                'SSID of the network.',
                STRING_NULL_SCHEMA,
                'Clear network name'
            ]),
            field([
                'sta.pass',
                'Network password',
                'Primary network',
                'Password for the SSID, writeonly. Must be provided if you provide ssid',
                SECRET_STRING_NULL_SCHEMA,
                'Remove network password'
            ]),
            field([
                'sta.is_open',
                'Open network',
                'Primary network',
                'True if the network is open, i.e. no password is set, false otherwise, readonly',
                READONLY_BOOLEAN_SCHEMA
            ]),
            field([
                'sta.enable',
                'Enable network',
                'Primary network',
                'True if the configuration is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'sta.ipv4mode',
                'IP assignment',
                'Primary network',
                'IPv4 mode. Range of values: dhcp, static',
                ENUM_STRING_SCHEMA
            ]),
            field([
                'sta.ip',
                'IP address',
                'Primary network',
                'Ip to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear ip address'
            ]),
            field([
                'sta.netmask',
                'Subnet mask',
                'Primary network',
                'Netmask to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear subnet mask'
            ]),
            field([
                'sta.gw',
                'Gateway',
                'Primary network',
                'Gateway to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear gateway'
            ]),
            field([
                'sta.nameserver',
                'DNS server',
                'Primary network',
                'Nameserver to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear dns server'
            ]),
            field([
                'sta1',
                'Backup network',
                'Backup network',
                'Identical to sta. It will be used as fallback when the device is unable to connect to the sta network.',
                OBJECT_SCHEMA
            ]),
            field([
                'sta1.ssid',
                'Network name',
                'Backup network',
                'SSID of the network.',
                STRING_NULL_SCHEMA,
                'Clear network name'
            ]),
            field([
                'sta1.pass',
                'Network password',
                'Backup network',
                'Password for the SSID, writeonly. Must be provided if you provide ssid',
                SECRET_STRING_NULL_SCHEMA,
                'Remove network password'
            ]),
            field([
                'sta1.is_open',
                'Open network',
                'Backup network',
                'True if the network is open, i.e. no password is set, false otherwise, readonly',
                READONLY_BOOLEAN_SCHEMA
            ]),
            field([
                'sta1.enable',
                'Enable network',
                'Backup network',
                'True if the configuration is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'sta1.ipv4mode',
                'IP assignment',
                'Backup network',
                'IPv4 mode. Range of values: dhcp, static',
                ENUM_STRING_SCHEMA
            ]),
            field([
                'sta1.ip',
                'IP address',
                'Backup network',
                'Ip to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear ip address'
            ]),
            field([
                'sta1.netmask',
                'Subnet mask',
                'Backup network',
                'Netmask to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear subnet mask'
            ]),
            field([
                'sta1.gw',
                'Gateway',
                'Backup network',
                'Gateway to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear gateway'
            ]),
            field([
                'sta1.nameserver',
                'DNS server',
                'Backup network',
                'Nameserver to use when ipv4mode is static',
                STRING_NULL_SCHEMA,
                'Clear dns server'
            ]),
            field([
                'ap',
                'Device hotspot',
                'Device hotspot',
                'Information about the access point',
                OBJECT_SCHEMA
            ]),
            field([
                'ap.ssid',
                'Hotspot name',
                'Device hotspot',
                'SSID of the access point (up to 29 symbols). Default is the deviceID, set to null to restore default. optional',
                {type: ['string', 'null'], maxLength: 29},
                'Use default hotspot name'
            ]),
            field([
                'ap.pass',
                'Hotspot password',
                'Device hotspot',
                'Password for the AP network, writeonly. Default is open network, set to null to restore default. optional',
                SECRET_STRING_NULL_SCHEMA,
                'Remove hotspot password'
            ]),
            field([
                'ap.is_open',
                'Open hotspot',
                'Device hotspot',
                'True if the access point is open, false otherwise',
                READONLY_BOOLEAN_SCHEMA
            ]),
            field([
                'ap.enable',
                'Enable hotspot',
                'Device hotspot',
                'True if the access point is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'ap.range_extender',
                'Range extender',
                'Device hotspot',
                'Range extender configuration object, available only when range extender functionality is present.',
                OBJECT_SCHEMA
            ]),
            field([
                'ap.range_extender.enable',
                'Enable range extender',
                'Device hotspot',
                'True if range extender functionality is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'roam',
                'Roaming',
                'Roaming',
                'WiFi roaming configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'roam.rssi_thr',
                'Signal threshold',
                'Roaming',
                'Rssi threshold - when reached will trigger the access point roaming. Default value: -80',
                NUMBER_SCHEMA
            ]),
            field([
                'roam.interval',
                'Scan interval',
                'Roaming',
                'Interval at which to scan for better access points. Enabled if set to positive number, disabled if set to 0. Default value: 60',
                NUMBER_SCHEMA
            ])
        ]
    },
    {
        key: 'ws',
        namespace: 'WS',
        indexed: false,
        label: 'WebSocket',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Ws/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'true if websocket outbound connection is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'server',
                'Server address',
                'General',
                'Name of the server to which the device is connected. When prefixed with wss:// a TLS socket will be used',
                STRING_SCHEMA
            ]),
            field([
                'ssl_ca',
                'Certificate verification',
                'General',
                'Type of the TCP sockets TLS with disabled certificate validation TLS connection verified by the user-provided CA TLS connection verified by the built-in CA bundle',
                STRING_SCHEMA
            ])
        ]
    },
    {
        key: 'mqtt',
        namespace: 'Mqtt',
        indexed: false,
        label: 'MQTT',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Mqtt/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'True if MQTT connection is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'server',
                'Server address',
                'General',
                'Host name of the MQTT server. Can be followed by port number - host:port',
                STRING_NULL_SCHEMA,
                'Clear server address'
            ]),
            field([
                'client_id',
                'Client ID',
                'General',
                'Identifies each MQTT client that connects to an MQTT brokers Device id is used as clientid',
                STRING_NULL_SCHEMA,
                'Clear client id'
            ]),
            field([
                'user',
                'Username',
                'General',
                'Username',
                STRING_NULL_SCHEMA,
                'Clear username'
            ]),
            field([
                'ssl_ca',
                'Certificate verification',
                'General',
                'Type of the TCP sockets Plain TCP connection TLS with disabled certificate validation TLS connection verified by the user-provided CA TLS connection verified by the built-in CA bundle',
                STRING_NULL_SCHEMA,
                'Clear certificate verification'
            ]),
            field([
                'topic_prefix',
                'Topic prefix',
                'General',
                'Prefix of the topics on which device publish/subscribe. Limited to 300 characters. Could not start with $ and #, +, %, ? are not allowed. Device id is used as topic prefix',
                STRING_NULL_SCHEMA,
                'Clear topic prefix'
            ]),
            field([
                'rpc_ntf',
                'Publish device events',
                'General',
                'Enables RPC notifications (NotifyStatus and NotifyEvent) to be published on &lt;deviceid|topicprefix&gt;/events/rpc (&lt;topicprefix&gt; when a custom prefix is set, &lt;deviceid&gt; otherwise). Default value: true.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'status_ntf',
                'Publish device status',
                'General',
                'Enables publishing the complete component status on &lt;deviceid|topicprefix&gt;/status/&lt;component&gt;:&lt;id&gt; (&lt;topicprefix&gt; when a custom prefix is set, &lt;deviceid&gt; otherwise). The complete status will be published if a signifficant change occurred. Default value: false',
                BOOLEAN_SCHEMA
            ]),
            field([
                'use_client_cert',
                'Use client certificate',
                'General',
                'Enable or diable usage of client certifactes to use MQTT with encription, default: false',
                BOOLEAN_SCHEMA
            ]),
            field([
                'enable_control',
                'Allow device control',
                'General',
                'Enable the MQTT control feature. Defalut value: true',
                BOOLEAN_SCHEMA
            ]),
            field([
                'pass',
                'Password',
                'Basic',
                'MQTT user password. Only accepted by SetConfig and never returned by GetConfig. Supply with the intended user.',
                {type: 'string', writeOnly: true, secret: true}
            ]),
            field([
                'enable_rpc',
                'Allow remote commands',
                'General',
                'Enable the MQTT RPC channel. Availability depends on the target firmware.',
                DEVICE_BOOLEAN_SCHEMA
            ])
        ]
    },
    {
        key: 'ble',
        namespace: 'BLE',
        indexed: false,
        label: 'Bluetooth',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/BLE/',
        reviewed: true,
        aliases: ['bluetooth'],
        fields: [
            field([
                'rpc',
                'Remote control',
                'Remote control',
                'Configuration of the rpc service',
                OBJECT_SCHEMA
            ]),
            field([
                'rpc.enable',
                'Enable Bluetooth remote control',
                'Remote control',
                'True if rpc service is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'keep_running',
                'Keep Bluetooth running',
                'General',
                'When set to true changing configuration will require restart. When set to false or absent change will be applied runtime',
                BOOLEAN_SCHEMA
            ]),
            field([
                'observer',
                'Bluetooth scanning',
                'Bluetooth scanning',
                'Legacy setting, obsoleted since 1.5.0-beta1. Configuration of the BT LE observer',
                DEVICE_OBJECT_SCHEMA
            ]),
            field([
                'observer.enable',
                'Enable Bluetooth scanning',
                'Bluetooth scanning',
                'Legacy setting, obsoleted since 1.5.0-beta1. True if BT LE observer is enabled, false otherwise. Not applicable for battery-operated devices.',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'enable',
                'Enabled',
                'Advanced',
                'Only on firmware before 2.0.0. Removed in 2.0.0; use rpc.enable for Bluetooth RPC.',
                DEVICE_BOOLEAN_SCHEMA
            ])
        ]
    },
    {
        key: 'cloud',
        namespace: 'Cloud',
        indexed: false,
        label: 'Cloud',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Cloud/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'True if cloud connection is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'server',
                'Server address',
                'General',
                'Name of the server to which the device is connected',
                STRING_NULL_SCHEMA,
                'Clear server address'
            ])
        ]
    },
    {
        key: 'eth',
        namespace: 'Eth',
        indexed: false,
        label: 'Ethernet',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Eth/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'true if the connection is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'server_mode',
                'Server mode',
                'General',
                'true if the inerface is configured to operate in server mode, false if in client mode',
                BOOLEAN_SCHEMA
            ]),
            field([
                'ipv4mode',
                'IP assignment',
                'General',
                'IPv4 mode. Range of values: dhcp, static. Applicable only for client mode. Can be omitted if once set',
                ENUM_STRING_SCHEMA
            ]),
            field([
                'ip',
                'IP address',
                'General',
                'IP in the network for client mode static and for server mode enabled. Required if not already set',
                STRING_NULL_SCHEMA,
                'Clear ip address'
            ]),
            field([
                'netmask',
                'Subnet mask',
                'General',
                'Netmask of the network for client mode static and for server mode enabled. Optional, defaults to 255.255.255.0',
                STRING_NULL_SCHEMA,
                'Clear subnet mask'
            ]),
            field([
                'gw',
                'Gateway',
                'General',
                'Gateway of the network for client mode static and for server mode enabled. Optional, set to null to clear',
                STRING_NULL_SCHEMA,
                'Clear gateway'
            ]),
            field([
                'nameserver',
                'DNS server',
                'General',
                'Nameserver to use for client mode static and for server mode enabled. Optional, set to null to clear',
                STRING_NULL_SCHEMA,
                'Clear dns server'
            ]),
            field([
                'dhcp_start',
                'First DHCP address',
                'General',
                'DHCP range starting IP address for the DHCP server in server mode. Applicable only for server mode. Required if not already set',
                STRING_SCHEMA
            ]),
            field([
                'dhcp_end',
                'Last DHCP address',
                'General',
                'DHCP range ending IP address for the DHCP server in server mode. Applicable only for server mode. Required if not already set',
                STRING_SCHEMA
            ])
        ]
    },
    {
        key: 'modbus',
        namespace: 'Modbus',
        indexed: false,
        label: 'Modbus',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Modbus/',
        reviewed: true,
        aliases: [],
        fields: [ENABLE_FIELD]
    },
    {
        key: 'serial',
        namespace: 'Serial',
        indexed: true,
        label: 'Serial',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Serial/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'mode',
                'Operating mode',
                'General',
                'Operating mode for the serial port. Supported modes are listed in the modes attribute.',
                DEVICE_STRING_SCHEMA
            ]),
            field([
                'serial',
                'Serial port',
                'Serial port',
                'Serial port parameters, used as applicable for the selected mode.',
                OBJECT_SCHEMA
            ]),
            field([
                'serial.baud',
                'Baud rate',
                'Serial port',
                'Baud rate',
                {type: 'integer'}
            ]),
            field([
                'serial.format',
                'Frame format',
                'Serial port',
                'A 3-character string indicating the serial frame format to use, e.g. 8N1',
                {
                    type: 'string',
                    pattern: '^[78][NEO][12x]$',
                    minLength: 3,
                    maxLength: 3
                }
            ]),
            field([
                'serial.hd',
                'Half-duplex communication',
                'Serial port',
                'Optional. Half-duplex mode. Only present on devices where the underlying hardware supports it. true = enabled, false = disabled.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'serial.de_al',
                'Driver enable active level',
                'Serial port',
                'Optional. Driver Enable (DE) active level. Only present on devices where the underlying hardware supports it. true = active high, false = active low.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'mb_server',
                'Modbus server',
                'Modbus server',
                'Modbus RTU Server configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'mb_server.addr',
                'Server address',
                'Modbus server',
                'RTU Server Address, between 1 and 247',
                {type: 'integer', minimum: 1, maximum: 247}
            ]),
            field([
                'mb_client',
                'Modbus client',
                'Modbus client',
                'Modbus RTU Client configuration. Reserved for future use.',
                OBJECT_SCHEMA
            ])
        ]
    },
    {
        key: 'switch',
        namespace: 'Switch',
        indexed: true,
        label: 'Relay',
        category: 'Outputs',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Switch/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the switch instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'in_mode',
                'Input behavior',
                'General',
                'Mode of the associated input. Range of values: momentary, follow, flip, detached, cycle (if applicable), activate (if applicable)',
                {
                    type: 'string',
                    deviceSpecific: true,
                    enum: [
                        'momentary',
                        'follow',
                        'flip',
                        'detached',
                        'cycle',
                        'activate'
                    ]
                }
            ]),
            IN_LOCKED_FIELD,
            field([
                'initial_state',
                'Power-on state',
                'General',
                'Output state to set on poweron. Range of values: off, on, restorelast, matchinput',
                {
                    type: 'string',
                    enum: ['off', 'on', 'restore_last', 'match_input']
                }
            ]),
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            field([
                'autorecover_voltage_errors',
                'Restore output after voltage fault',
                'General',
                'True if switch output state should be restored after over/undervoltage error is cleared, false otherwise (shown if applicable)',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'input_id',
                'Controlling input',
                'General',
                'Id of the Input component which controls the Switch. Applicable only to Pro1, Pro1PM and 1LG3 devices. Valid values: 0, 1',
                NUMBER_SCHEMA
            ]),
            field([
                'power_limit',
                'Maximum power',
                'Protection',
                'Limit (in Watts) over which overpower condition occurs (shown if applicable)',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear maximum power'
            ]),
            field([
                'voltage_limit',
                'Maximum voltage',
                'Protection',
                'Limit (in Volts) over which overvoltage condition occurs (shown if applicable)',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear maximum voltage'
            ]),
            field([
                'undervoltage_limit',
                'Minimum voltage',
                'Protection',
                'Limit (in Volts) under which undervoltage condition occurs (shown if applicable)',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear minimum voltage'
            ]),
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Number, limit (in Amperes) over which overcurrent condition occurs (shown if applicable)',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear maximum current'
            ]),
            field([
                'reverse',
                'Reverse measurement direction',
                'General',
                'Reverse measurement direction of active power and energy. setting the reverse option requires restart (shown if applicable)',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'counts.enable',
                'Enable counters',
                'Counters',
                'Enable or disable the switch counters (shown if applicable)',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'counts.power_thr',
                'Counter power threshold',
                'Counters',
                'Active power threshold (in Watts) over which onabovethr counter is incremented. Default value 100. (shown if applicable)',
                DEVICE_NUMBER_SCHEMA
            ])
        ]
    },
    {
        key: 'cover',
        namespace: 'Cover',
        indexed: true,
        label: 'Roller shutter',
        category: 'Outputs',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Cover/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Cover component instance',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'in_mode',
                'Input behavior',
                'General',
                "One of single, dual or detached, only present if there is at least one input associated with the Cover instance: Cover operation in both open and close directions is controlled via a single input. In this mode, only input0 is used to open/close/stop the Cover. It doesn't matter if input0 has intype=switch or intype=button, the behavior is the same: each switch toggle or button press cycles between open/stop/close/stop/... In single mode, input1 is free to be used as a safety switch (e.g. end-of-motion limit switch, emergency-stop, etc.), see below Cover operation is controlled via two inputs, one for open and one for close. In this mode, input0 is used to open the Cover, input1 is used to close the Cover.The exact behavior depends on the intype of the inputs: if intype = switch: toggle the switch to ON to move in the associated direction; toggle the switch to OFF to stop, if intype = button: press the button to move in the associated direction; press the button again to stop. Cover operation is controlled via two inputs, one for open and one for close. In this mode, input0 is used to open the Cover, input1 is used to close the Cover.The exact behavior depends on the intype of the inputs: if intype = switch: toggle the switch to ON to move in the associated direction; toggle the switch to OFF to stop, if intype = button: short push moves slats in open or close direction by cover.config.slat.step percent when cover is idle or stops if cover is in motion; long push moves whole cover in open or close direction. Cover operation via the input/inputs is prohibited",
                {type: 'string', enum: ['single', 'dual', 'detached']}
            ]),
            IN_LOCKED_FIELD,
            field([
                'initial_state',
                'Power-on state',
                'General',
                'Defines Cover target state on power-on, one of open (Cover will fully open), closed (Cover will fully close) or stopped (Cover will not change its position)',
                {type: 'string', enum: ['open', 'closed', 'stopped']}
            ]),
            field([
                'power_limit',
                'Maximum power',
                'Protection',
                'Watts, a limit that must be exceeded to trigger an overpower error',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear maximum power'
            ]),
            field([
                'voltage_limit',
                'Maximum voltage',
                'Protection',
                'Volts, a limit that must be exceeded to trigger an overvoltage error',
                {
                    type: ['number', 'null'],
                    minimum: 0,
                    deviceSpecific: true,
                    greaterThanField: 'undervoltage_limit'
                },
                'Clear maximum voltage'
            ]),
            field([
                'undervoltage_limit',
                'Minimum voltage',
                'Protection',
                'Volts, a limit that must be subceeded to trigger an undervoltage error',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear minimum voltage'
            ]),
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Amperes, a limit that must be exceeded to trigger an overcurrent error',
                DEVICE_NUMBER_NULL_SCHEMA,
                'Clear maximum current'
            ]),
            field([
                'motor',
                'Motor settings',
                'Motor',
                'configuration of the Cover motor. The exact contents depend on the type of motor used. The descriptions below are valid when an AC motor is used',
                OBJECT_SCHEMA
            ]),
            field([
                'motor.idle_power_thr',
                'Stopped motor power threshold',
                'Motor',
                'Watts, threshold below which the motor is considered stopped',
                {type: 'number', minimum: 0, maximum: 50}
            ]),
            field([
                'motor.idle_confirm_period',
                'Stopped motor confirmation time',
                'Motor',
                'Seconds, the minimum period of time in idle state before the state is confirmed',
                {type: 'number', minimum: 0.25, maximum: 2}
            ]),
            field([
                'maxtime_open',
                'Maximum opening time',
                'Timers',
                'Default timeout after which Cover will stop moving in open direction',
                {minimum: 0.1, type: 'number', unit: 's', maximum: 300}
            ]),
            field([
                'maxtime_close',
                'Maximum closing time',
                'Timers',
                'Default timeout after which Cover will stop moving in a close direction',
                {minimum: 0.1, type: 'number', unit: 's', maximum: 300}
            ]),
            field([
                'swap_inputs',
                'Swap input functions',
                'General',
                'Only present if there are two inputs associated with the Cover instance, defines whether the functions of the two inputs are swapped. The effect of swapinputs is observable only when inmode != detached: When swapinputs is false: If inmode = dual: input0 is used to open, input1 is used to close. If inmode = single: input0 is used to open/close/stop, input1 is used as a safety switch or is not used at all When swapinputs is true: If inmode = dual: input0 is used to close, input1 is used to open. If inmode = single: input0 is used as a safety switch or is not used at all, input1 is used to open/close/stop',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'invert_directions',
                'Reverse motor direction',
                'General',
                'Defines the motor rotation for open and close directions (changing this parameter requires a reboot): On open motor rotates clockwise, on close motor rotates counter-clockwise On open motor rotates counter-clockwise, on close motor rotates clockwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'maintenance_mode',
                'Maintenance mode',
                'General',
                'Can be used to temporarily freeze all motions for maintenance: Normal mode, the device is operational. Maintenance mode, the device will not respond to any movement commands or inputs.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'obstruction_detection',
                'Obstruction detection',
                'Obstruction detection',
                'Defines the behavior of the obstruction detection safety feature',
                OBJECT_SCHEMA
            ]),
            field([
                'obstruction_detection.enable',
                'Enable obstruction detection',
                'Obstruction detection',
                'true when obstruction detection is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'obstruction_detection.direction',
                'Monitored direction',
                'Obstruction detection',
                'The direction of motion for which the safety switch should be monitored, one of open, close, both',
                {type: 'string', enum: ['open', 'close', 'both']}
            ]),
            field([
                'obstruction_detection.action',
                'Response to obstruction',
                'Obstruction detection',
                'The recovery action that should be performed if the safety switch is engaged while moving in a monitored direction, one of the: Immediately stop Cover Immediately stop Cover, then move in the opposite direction until a fully open or fully closed position is reached. If Cover encounters a new obstruction while reversing from a previous one, it will unconditionally stop',
                {type: 'string', enum: ['stop', 'reverse']}
            ]),
            field([
                'obstruction_detection.power_thr',
                'Obstruction power threshold',
                'Obstruction detection',
                'Watts, power consumption above this threshold should be interpreted as objects obstructing Cover movement. This property is editable at any time, but note that during the cover calibration procedure (Cover.Calibrate), powerthr will be automatically set to the peak power consumption + 15%, overwriting the current value. The automatic setup of powerthr during calibration will only start tracking power values when the holdoff time (see below) has elapsed',
                {type: 'number', minimum: 0, deviceSpecific: true}
            ]),
            field([
                'obstruction_detection.holdoff',
                'Detection delay',
                'Obstruction detection',
                'Seconds, time to wait after Cover starts moving before obstruction detection is activated (to avoid false detections because of the initial power consumption spike)',
                {type: 'number', minimum: 0.1, maximum: 300}
            ]),
            field([
                'safety_switch',
                'Safety switch',
                'Safety switch',
                'Defines the behavior of the safety switch feature, only present if there are two inputs associated with the Cover instance. The safetyswitch feature will only work when inmode=single',
                OBJECT_SCHEMA
            ]),
            field([
                'safety_switch.enable',
                'Enable safety switch',
                'Safety switch',
                'true when the safety switch is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'safety_switch.direction',
                'Monitored direction',
                'Safety switch',
                'The direction of motion for which the safety switch should be monitored, one of open, close, both',
                {type: 'string', enum: ['open', 'close', 'both']}
            ]),
            field([
                'safety_switch.action',
                'Response to safety switch',
                'Safety switch',
                'The recovery action which should be performed if the safety switch is engaged while moving in a monitored direction, is one of the: Immediately stop Cover, then wait for a command to move in an allowed direction (see below) Immediately stop Cover, then move in the opposite direction until a fully open or fully closed position is reached. action = reverse requires that allowedmove = reverse Immediately stop Cover, then either: wait for a command to move in an allowed direction (see below) or automatically continue movement in the same direction (i.e. the one that was interrupted) when the safety switch is disengaged',
                {type: 'string', enum: ['stop', 'reverse', 'pause']}
            ]),
            field([
                'safety_switch.allowed_move',
                'Allowed movement',
                'Safety switch',
                "Allowed movement direction when the safety switch is engaged while moving in a monitored direction: null means Cover can't be moved in either open nor closed directions while the safety switch is engaged The only other option is reverse, which means Cover can only be moved in the direction opposite to the one that was interrupted (for example, if the safety switch was hit while opening, Cover can only be commanded to close if the switch is not disengaged)",
                {type: ['string', 'null'], enum: [null, 'reverse']},
                'Block all movement'
            ]),
            field([
                'slat',
                'Slat settings',
                'Slats',
                'Defines the behavior of slat control (venetian blinds), only present if slat control is supported',
                OBJECT_SCHEMA
            ]),
            field([
                'slat.enable',
                'Enable slat control',
                'Slats',
                'true when slat control is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ]),
            field([
                'slat.open_time',
                'Slat opening time',
                'Slats',
                'Time it takes for slats to move from fully closed (0%) to fully open (100%) position, seconds. Must be manually configured by the user. Accepted range: [0.5..30]s',
                {type: 'number', minimum: 0.5, maximum: 30}
            ]),
            field([
                'slat.close_time',
                'Slat closing time',
                'Slats',
                'Time it takes for slats to move from fully open (100%) to fully closed (100%) position, seconds. Must be manually configured by the user. Accepted range: [0.5..30]s',
                {type: 'number', minimum: 0.5, maximum: 30}
            ]),
            field([
                'slat.step',
                'Slat movement step',
                'Slats',
                'Single step movement spread, represented as % from the full range (used only when slats are controlled via inputs). Accepted range: [1..100]%',
                {type: 'number', minimum: 1, maximum: 100}
            ]),
            field([
                'slat.retain_pos',
                'Keep slat position',
                'Slats',
                'Whether to retain slat position when cover (vertical) position is changed',
                BOOLEAN_SCHEMA
            ]),
            field([
                'slat.precise_ctl',
                'Precise slat positioning',
                'Slats',
                'This property only applies when cover (vertical) position is less than one full slat rotation away from the fully closed position. If this condition is met, any slat movement will always go through fully closed position first. This improves slat positioning accuracy, yet is slower to execute.',
                BOOLEAN_SCHEMA
            ])
        ]
    },
    {
        key: 'input',
        namespace: 'Input',
        indexed: true,
        label: 'Input',
        category: 'Inputs',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Input/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the input instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'type',
                'Input type',
                'General',
                'Type of associated input. Range of values switch, button, analog, count (only if applicable).',
                {
                    type: 'string',
                    deviceSpecific: true,
                    enum: ['switch', 'button', 'analog', 'count']
                }
            ]),
            field([
                'enable',
                'Enabled',
                'General',
                "Global enable flag. When disabled, the input instance doesn't emit any events and reports status properties as null. Applies for all input types",
                BOOLEAN_SCHEMA
            ]),
            field([
                'invert',
                'Invert input',
                'General',
                '(only for type switch, button, analog) True if the logical state of the associated input is inverted, false otherwise. For the change to be applied, the physical switch has to be toggled once after invert is set. For type analog inverts percent range - 100% becomes 0% and 0% becomes 100%',
                BOOLEAN_SCHEMA
            ]),
            field([
                'factory_reset',
                'Allow factory reset from input',
                'General',
                '(only for type switch, button) True if input-triggered factory reset option is enabled, false otherwise (shown if applicable)',
                DEVICE_BOOLEAN_SCHEMA
            ]),
            field([
                'report_thr',
                'Report threshold',
                'General',
                '(only for type analog) Analog input report threshold in percent. The accepted range is device-specific, default [1.0..50.0]% unless specified otherwise',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'range_map',
                'Output range mapping',
                'Calibration',
                '(only for type analog) Remaps 0%-100% range to values in array. The first value in the array is the min setting, and the second value is the max setting. Array elements are of type number. Float values are supported. The accepted range for values is from 0% to 100%. Default values are [0, 100]. max must be greater than min. Equality is supported.',
                {
                    type: ['array', 'null'],
                    minItems: 2,
                    maxItems: 2,
                    items: {type: 'number', minimum: 0, maximum: 100},
                    orderedRange: 'inclusive'
                },
                'Clear output range mapping'
            ]),
            field([
                'range',
                'Input range',
                'General',
                '(only for type analog) Analog input range, which is device-specific. See the table below.',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'xpercent',
                'Percentage conversion',
                'Percentage conversion',
                '(only for type analog) Value transformation config for status.percent',
                OBJECT_SCHEMA
            ]),
            field([
                'xpercent.expr',
                'Conversion formula',
                'Percentage conversion',
                'JS expression containing x, where x is the raw value to be transformed (status.percent), for example "x+1". Accepted range: null or [0..100] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_17_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'xpercent.unit',
                'Display unit',
                'Percentage conversion',
                'Unit of the transformed value (status.xpercent), for example, "m/s". Accepted range: null or [0..20] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_18_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'count_rep_thr',
                'Pulse report threshold',
                'General',
                '(only for type count) Counts report threshold in number of pulses. Accepted range [1 - 2147483647]',
                {type: 'integer', minimum: 1, maximum: 2147483647}
            ]),
            field([
                'freq_window',
                'Frequency measurement window',
                'General',
                '(only for type count) Reference time in seconds for base of frequency measurement. Accepted range [1 - 3600]',
                {type: 'number', minimum: 1, maximum: 3600}
            ]),
            field([
                'freq_rep_thr',
                'Frequency report threshold',
                'General',
                '(only for type count) Frequency report threshold in percent. Accepted range [0 - 10000]',
                {type: 'number', minimum: 0, maximum: 10000}
            ]),
            field([
                'xcounts',
                'Pulse count conversion',
                'Pulse count conversion',
                '(only for type count) Value transformation config for status.counts.total and status.counts.byminute',
                OBJECT_SCHEMA
            ]),
            field([
                'xcounts.expr',
                'Conversion formula',
                'Pulse count conversion',
                'JS expression containing x, where x is the raw value to be transformed (status.counts.total and status.counts.byminute), for example "x+1". Accepted range: null or [0..100] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_17_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'xcounts.unit',
                'Display unit',
                'Pulse count conversion',
                'Unit of the transformed values (status.counts.xtotal and status.counts.xbyminute), for example, "m/s". Accepted range: null or [0..20] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_18_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'xfreq',
                'Frequency conversion',
                'Frequency conversion',
                '(only for type count) Value transformation config for status.freq',
                OBJECT_SCHEMA
            ]),
            field([
                'xfreq.expr',
                'Conversion formula',
                'Frequency conversion',
                'JS expression containing x, where x is the raw value to be transformed (status.freq), for example "x+1". Accepted range: null or [0..100] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_17_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'xfreq.unit',
                'Display unit',
                'Frequency conversion',
                'Unit of the transformed value (status.xfreq), for example, "m/s". Accepted range: null or [0..20] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_18_SCHEMA,
                'Disable conversion'
            ])
        ]
    },
    {
        key: 'light',
        namespace: 'Light',
        indexed: true,
        label: 'Dimmable light',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Light/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the light instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'in_mode',
                'Input behavior',
                'General',
                'Mode of the associated input. Range of values: follow, flip, activate, detached, dim (if applicable), dualdim (if applicable)',
                {
                    type: 'string',
                    deviceSpecific: true,
                    enum: [
                        'follow',
                        'flip',
                        'activate',
                        'detached',
                        'dim',
                        'dual_dim'
                    ]
                }
            ]),
            field([
                'op_mode',
                'Operating mode',
                'General',
                'Operational mode (if applicable), which is device-specific. See the table below.',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'initial_state',
                'Power-on state',
                'General',
                'Output state to set on poweron. Range of values: off, on, restorelast, toggle',
                {type: 'string', enum: ['off', 'on', 'restore_last', 'toggle']}
            ]),
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            TRANSITION_DURATION_FIELD,
            field([
                'gamma',
                'Brightness curve',
                'General',
                'Gamma correction (dimensionless) - adjusts light intensity for perceptual linearity. Range 0.4 to 4.0, default 1.0 (if applicable)',
                {type: 'number', deviceSpecific: true, minimum: 0.4, maximum: 4}
            ]),
            MIN_BRIGHTNESS_ON_TOGGLE_FIELD,
            NIGHT_MODE_ENABLE_FIELD,
            field([
                'night_mode.brightness',
                'Brightness',
                'Night mode',
                'Brightness level limit when night mode is active. Default value 50.',
                PERCENT_SCHEMA
            ]),
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD,
            BUTTON_FADE_RATE_FIELD,
            BUTTON_PRESETS_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_FIELD,
            field([
                'button_presets.button_doublepush.brightness',
                'Brightness',
                'Double-press preset',
                'Brightness level (in percent) set on double click (if applicable), default: 100',
                {
                    type: 'number',
                    deviceSpecific: true,
                    minimum: 0,
                    maximum: 100,
                    unit: '%'
                }
            ]),
            RANGE_MAP_FIELD,
            POWER_LIMIT_FIELD,
            VOLTAGE_LIMIT_FIELD,
            field([
                'undervoltage_limit',
                'Minimum voltage',
                'Protection',
                'Limit (in Volts) under which undervoltage condition occurs (shown if applicable)',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Limit (in Amperes) over which overcurrent condition occurs (shown if applicable). For PlusRGBWPM shown if device is calibrated.',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'warmup',
                'Lamp warm-up',
                'Lamp warm-up',
                'Warmup functionality configuration (shown if applicable)',
                DEVICE_OBJECT_SCHEMA
            ]),
            field([
                'warmup.enable',
                'Enable warm-up',
                'Lamp warm-up',
                'When enabled warmup is applied on toogle from off to on and brightness below 10%.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'warmup.brightness',
                'Warm-up brightness',
                'Lamp warm-up',
                'Warmup brightness in percent. Range 10-100%.',
                {type: 'number', minimum: 10, maximum: 100, unit: '%'}
            ]),
            field([
                'warmup.time_ms',
                'Warm-up time',
                'Lamp warm-up',
                'Time period during which warmupbrightness will be on. Range 20-1000 milliseconds.',
                {type: 'number', minimum: 20, maximum: 1000}
            ])
        ]
    },
    {
        key: 'rgb',
        namespace: 'RGB',
        indexed: true,
        label: 'Color light',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/RGB/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the RGB instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            IN_MODE_FIELD,
            INITIAL_STATE_FIELD,
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            field([
                'transition_duration',
                'Transition time',
                'General',
                'Transition time (in seconds) - time to change from 0% to 100% of brightness or RGB levels',
                S_SCHEMA
            ]),
            MIN_BRIGHTNESS_ON_TOGGLE_FIELD,
            NIGHT_MODE_ENABLE_FIELD,
            NIGHT_MODE_BRIGHTNESS_FIELD,
            NIGHT_MODE_RGB_FIELD,
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD,
            BUTTON_FADE_RATE_FIELD,
            BUTTON_PRESETS_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_BRIGHTNESS_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_RGB_FIELD,
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Limit (in Amperes) over which overcurrent condition occurs (shown if applicable). For specific devices applies for color channels, not RGB component',
                DEVICE_NUMBER_SCHEMA
            ]),
            POWER_LIMIT_FIELD,
            VOLTAGE_LIMIT_FIELD
        ]
    },
    {
        key: 'rgbw',
        namespace: 'RGBW',
        indexed: true,
        label: 'Color and white light',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/RGBW/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the RGBW instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            IN_MODE_FIELD,
            INITIAL_STATE_FIELD,
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            field([
                'transition_duration',
                'Transition time',
                'General',
                'Transition time (in seconds) - time to change from 0% to 100% of brightness, RGB or white',
                S_SCHEMA
            ]),
            MIN_BRIGHTNESS_ON_TOGGLE_FIELD,
            NIGHT_MODE_ENABLE_FIELD,
            NIGHT_MODE_BRIGHTNESS_FIELD,
            NIGHT_MODE_RGB_FIELD,
            field([
                'night_mode.white',
                'White level',
                'Night mode',
                'White level limit (in percent) when night mode is active. null overrides nightmode.white with current white when night mode starts. Default value 127.',
                {type: ['number', 'null'], deviceSpecific: true},
                'Use current white level'
            ]),
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD,
            BUTTON_FADE_RATE_FIELD,
            BUTTON_PRESETS_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_BRIGHTNESS_FIELD,
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_RGB_FIELD,
            field([
                'button_presets.button_doublepush.white',
                'White level',
                'Double-press preset',
                'White level 0.255 set on double click (if applicable). null overrides white with current white when preset is applied. Default 255',
                {type: ['number', 'null'], deviceSpecific: true},
                'Use current white level'
            ]),
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Limit (in Amperes) over which overcurrent condition occurs (shown if applicable)',
                DEVICE_NUMBER_SCHEMA
            ]),
            POWER_LIMIT_FIELD,
            VOLTAGE_LIMIT_FIELD
        ]
    },
    {
        key: 'cct',
        namespace: 'CCT',
        indexed: true,
        label: 'White temperature light',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/CCT/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the CCT instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            INITIAL_STATE_FIELD,
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            TRANSITION_DURATION_FIELD,
            MIN_BRIGHTNESS_ON_TOGGLE_FIELD,
            NIGHT_MODE_ENABLE_FIELD,
            field([
                'night_mode.brightness',
                'Brightness',
                'Night mode',
                'Brightness level limit when night mode is active. null overrides nightmode.brightness with current brightness when night mode starts. Default value 50.',
                PERCENT_24_SCHEMA,
                'Use current brightness'
            ]),
            NIGHT_MODE_CT_FIELD,
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD,
            BUTTON_FADE_RATE_FIELD,
            field([
                'button_presets',
                'Button presets',
                'Double-press preset',
                'Button presets config (if applicable)',
                DEVICE_OBJECT_SCHEMA
            ]),
            BUTTON_PRESETS_BUTTON_DOUBLEPUSH_FIELD,
            field([
                'button_presets.button_doublepush.brightness',
                'Brightness',
                'Double-press preset',
                'Brightness level (in percent) set on double click (if applicable). null overrides brightness with current brightness when preset is applied. Default: 100',
                PERCENT_26_SCHEMA,
                'Use current brightness'
            ]),
            field([
                'button_presets.button_doublepush.ct',
                'Color temperature',
                'Double-press preset',
                'Color temperature level (in Kelvin) set on double click (if applicable). null overrides ct with current ct when preset is applied. Default: max setting of ctrange (device specific)',
                {type: ['number', 'null'], deviceSpecific: true},
                'Use current color temperature'
            ]),
            RANGE_MAP_FIELD,
            field([
                'ct_range',
                'Color temperature range',
                'General',
                'Sets the color temperature operating range in Kelvin (if applicable). First value in array is min setting, second value is max setting. Array elements are of type number. Accepted range for values is from 1000K to 10000K. Default values are device specific. Default values for DuoBulbG3: [2700, 6500]. max must be greater than min.',
                {
                    deviceSpecific: true,
                    type: ['array', 'null'],
                    minItems: 2,
                    maxItems: 2,
                    items: {type: 'number', minimum: 1000, maximum: 10000},
                    orderedRange: 'strict'
                },
                'Clear color temperature range'
            ]),
            field([
                'current_limit',
                'Maximum current',
                'Protection',
                'Limit (in Amperes) over which overcurrent condition occurs (shown if applicable). For specific devices applies for color channels, not CCT component',
                DEVICE_NUMBER_SCHEMA
            ]),
            POWER_LIMIT_FIELD,
            VOLTAGE_LIMIT_FIELD
        ]
    },
    {
        key: 'rgbcct',
        namespace: 'RGBCCT',
        indexed: true,
        label: 'Color and white temperature light',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/RGBCCT/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the RGBCCT instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            INITIAL_STATE_FIELD,
            AUTO_ON_FIELD,
            AUTO_ON_DELAY_FIELD,
            AUTO_OFF_FIELD,
            AUTO_OFF_DELAY_FIELD,
            field([
                'transition_duration',
                'Transition time',
                'General',
                'Transition time (in seconds) - time to change from 0% to 100% of brightness, RGB levels or color temperature value',
                S_SCHEMA
            ]),
            MIN_BRIGHTNESS_ON_TOGGLE_FIELD,
            NIGHT_MODE_ENABLE_FIELD,
            NIGHT_MODE_BRIGHTNESS_FIELD,
            NIGHT_MODE_RGB_FIELD,
            NIGHT_MODE_CT_FIELD,
            field([
                'night_mode.mode',
                'Light mode',
                'Night mode',
                'Operating mode of the light output when night mode is active. Range of values: rgb, cct or null. null overrides nightmode.mode value with current mode when night mode starts. Default value: rgb',
                STRING_NULL_SCHEMA,
                'Use current light mode'
            ]),
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD
        ]
    },
    {
        key: 'em',
        namespace: 'EM',
        indexed: true,
        label: 'Three-phase energy meter',
        category: 'Energy',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/EM/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the energy meter instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'blink_mode_selector',
                'LED measurement',
                'General',
                'Select the electrical quantity that drives the LED. Range of values: activeenergy, apparentenergy',
                {type: 'string', enum: ['active_energy', 'apparent_energy']}
            ]),
            field([
                'phase_selector',
                'LED phase',
                'General',
                'Select witch phase controls the LED. Range of values: a, b, c, all',
                {type: 'string', enum: ['a', 'b', 'c', 'all']}
            ]),
            field([
                'monitor_phase_sequence',
                'Monitor phase order',
                'General',
                'Set this to show phasesequence error in GetStatus if three-phase power system is used and the wires are not connected correctly to the device.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'reverse',
                'Reverse measurement direction',
                'General',
                'Reverse CT measurement direction',
                OBJECT_SCHEMA
            ]),
            field([
                'reverse.a',
                'Reverse phase A measurement',
                'General',
                'When set to true reverse CT measurement direction of active power and energy for phase A. shown if true',
                BOOLEAN_SCHEMA
            ]),
            field([
                'reverse.b',
                'Reverse phase B measurement',
                'General',
                'When set to true reverse CT measurement direction of active power and energy for phase B. shown if true',
                BOOLEAN_SCHEMA
            ]),
            field([
                'reverse.c',
                'Reverse phase C measurement',
                'General',
                'When set to true reverse CT measurement direction of active power and energy for phase C. shown if true',
                BOOLEAN_SCHEMA
            ]),
            ALARMS_FIELD,
            field([
                'alarms.a',
                'Phase A thresholds',
                'Phase A alarms',
                'Alarm thresholds for phase A.',
                OBJECT_SCHEMA
            ]),
            field([
                'alarms.a.voltage',
                'Voltage thresholds',
                'Phase A alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear voltage thresholds'
            ]),
            field([
                'alarms.a.current',
                'Current thresholds',
                'Phase A alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear current thresholds'
            ]),
            field([
                'alarms.a.power',
                'Power thresholds',
                'Phase A alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear power thresholds'
            ]),
            field([
                'alarms.b',
                'Phase B thresholds',
                'Phase B alarms',
                'Alarm thresholds for phase B.',
                OBJECT_SCHEMA
            ]),
            field([
                'alarms.b.voltage',
                'Voltage thresholds',
                'Phase B alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear voltage thresholds'
            ]),
            field([
                'alarms.b.current',
                'Current thresholds',
                'Phase B alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear current thresholds'
            ]),
            field([
                'alarms.b.power',
                'Power thresholds',
                'Phase B alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear power thresholds'
            ]),
            field([
                'alarms.c',
                'Phase C thresholds',
                'Phase C alarms',
                'Alarm thresholds for phase C.',
                OBJECT_SCHEMA
            ]),
            field([
                'alarms.c.voltage',
                'Voltage thresholds',
                'Phase C alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear voltage thresholds'
            ]),
            field([
                'alarms.c.current',
                'Current thresholds',
                'Phase C alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear current thresholds'
            ]),
            field([
                'alarms.c.power',
                'Power thresholds',
                'Phase C alarms',
                "['under','over'] thresholds",
                BOUNDED_ARRAY_NULL_27_SCHEMA,
                'Clear power thresholds'
            ]),
            CT_TYPE_FIELD
        ]
    },
    {
        key: 'em1',
        namespace: 'EM1',
        indexed: true,
        label: 'Energy meter',
        category: 'Energy',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/EM1/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the EM1 instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'reverse',
                'Reverse measurement direction',
                'General',
                'Reverse CT measurement direction of active power and energy for the EM1 component. setting the reverse option requires restart',
                BOOLEAN_SCHEMA
            ]),
            CT_TYPE_FIELD,
            ALARMS_FIELD,
            ALARMS_VOLTAGE_FIELD,
            ALARMS_CURRENT_FIELD,
            ALARMS_POWER_FIELD
        ]
    },
    {
        key: 'pm1',
        namespace: 'PM1',
        indexed: true,
        label: 'Power meter',
        category: 'Energy',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/PM1/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the PM1 instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'reverse',
                'Reverse measurement direction',
                'General',
                'Reverse measurement direction of active power and energy for the PM1 component. setting the reverse option requires restart',
                BOOLEAN_SCHEMA
            ]),
            ALARMS_FIELD,
            ALARMS_VOLTAGE_FIELD,
            ALARMS_CURRENT_FIELD,
            ALARMS_POWER_FIELD
        ]
    },
    {
        key: 'temperature',
        namespace: 'Temperature',
        indexed: true,
        label: 'Temperature',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Temperature/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Temperature instance. name length should not exceed 64 chars',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'report_thr_C',
                'Temperature report threshold',
                'General',
                'Temperature report threshold in Celsius. Accepted range is device-specific, default [0.5..5.0]C unless specified otherwise',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'offset_C',
                'Temperature correction',
                'Calibration',
                'Offset in Celsius to be applied to the measured temperature. Accepted range is device-specific, default [-50.0 .. 50.0] unless specified otherwise',
                DEVICE_NUMBER_SCHEMA
            ])
        ]
    },
    {
        key: 'humidity',
        namespace: 'Humidity',
        indexed: true,
        label: 'Humidity',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Humidity/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Humidity instance. name length should not exceed 64 chars',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'report_thr',
                'Report threshold',
                'General',
                'Humidity report threshold in %. Accepted range is device-specific, default [1.0..20.0]% unless specified otherwise',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'offset',
                'Humidity correction',
                'Calibration',
                'Humidity offset in %. Value is applied to measured humidity. Accepted range is device-specific, default [-50.0..50.0]% unless specified otherwise',
                DEVICE_NUMBER_SCHEMA
            ])
        ]
    },
    {
        key: 'voltmeter',
        namespace: 'Voltmeter',
        indexed: true,
        label: 'Voltmeter',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Voltmeter/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Voltmeter instance. name length should not exceed 64 chars',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'report_thr',
                'Report threshold',
                'General',
                'Voltmeter report threshold in volts. Accepted range is device-specific',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'range',
                'Input range',
                'General',
                'Input range, which is device-specific. See the table below.',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'xvoltage',
                'Voltage conversion',
                'Voltage conversion',
                'Value transformation config for status.voltage',
                OBJECT_SCHEMA
            ]),
            field([
                'xvoltage.expr',
                'Conversion formula',
                'Voltage conversion',
                'JS expression containg x, where x is the raw value to be transformed (status.voltage), for example "x+1". Accepted range: null or [0..100] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_17_SCHEMA,
                'Disable conversion'
            ]),
            field([
                'xvoltage.unit',
                'Display unit',
                'Voltage conversion',
                'Unit of the transformed value (status.xvoltage), for example "m/s". Accepted range: null or [0..20] chars. Both null and "" mean value transformation is disabled.',
                BOUNDED_STRING_NULL_18_SCHEMA,
                'Disable conversion'
            ])
        ]
    },
    {
        key: 'illuminance',
        namespace: 'Illuminance',
        indexed: true,
        label: 'Light level',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Illuminance/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Illuminance instance. name length should not exceed 64 chars',
                {type: 'string', maxLength: 64}
            ]),
            field([
                'dark_thr',
                'Darkness threshold',
                'General',
                'Threshold in lux. Accepted range is device-specific',
                DEVICE_NUMBER_SCHEMA
            ]),
            field([
                'bright_thr',
                'Brightness threshold',
                'General',
                'bright threshold in lux. Accepted range is device-specific',
                DEVICE_NUMBER_SCHEMA
            ])
        ]
    },
    {
        key: 'button',
        namespace: 'Button',
        indexed: true,
        label: 'Button',
        category: 'Inputs',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'cury',
        namespace: 'Cury',
        indexed: true,
        label: 'Cury',
        category: 'General',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'matter',
        namespace: 'Matter',
        indexed: false,
        label: 'Matter',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Matter/',
        reviewed: true,
        aliases: [],
        fields: [ENABLE_FIELD]
    },
    {
        key: 'pill',
        namespace: 'Pill',
        indexed: false,
        label: 'Pill',
        category: 'General',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Pill/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'mode',
                'Device mode',
                'General',
                'Device mode. Range of values onewire, dht22, analogin, ssr, digitalio, jsuart, mbclient',
                {
                    type: 'string',
                    enum: [
                        'onewire',
                        'dht22',
                        'analog_in',
                        'ssr',
                        'digital_io',
                        'js_uart',
                        'mb_client'
                    ],
                    deviceSpecific: true
                }
            ]),
            field([
                'pin0_mode',
                'Pin 0 function',
                'General',
                'Pin 0 mode. Range of values none, reserved, digitalin, digitalout',
                ENUM_STRING_28_SCHEMA
            ]),
            field([
                'pin1_mode',
                'Pin 1 function',
                'General',
                'Pin 1 mode. Range of values none, reserved, digitalin, digitalout',
                ENUM_STRING_28_SCHEMA
            ]),
            field([
                'pin2_mode',
                'Pin 2 function',
                'General',
                'Pin 2 mode. Range of values none, reserved, digitalin, digitalout',
                ENUM_STRING_28_SCHEMA
            ])
        ]
    },
    {
        key: 'blugw',
        namespace: 'BluGw',
        indexed: false,
        label: 'BLU gateway',
        category: 'Connections',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'knx',
        namespace: 'KNX',
        indexed: false,
        label: 'KNX',
        category: 'Connections',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'flood',
        namespace: 'Flood',
        indexed: true,
        label: 'Flood',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Flood/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Flood instance. name length should not exceed 64 chars',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'alarm_mode',
                'Alarm sound mode',
                'Protection',
                'Configuration of sound made on alarm. Accepted values are disabled, normal, intense and rain. When cable is unplugged value is null',
                {
                    type: 'string',
                    enum: ['disabled', 'normal', 'intense', 'rain']
                }
            ]),
            field([
                'report_holdoff',
                'Reporting delay',
                'General',
                'Time waited before reporting flood status. For this period status must be steady. Accepted values are between 0-60 sec with step 5 sec',
                {
                    type: 'number',
                    enum: [0, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60],
                    minimum: 0,
                    maximum: 60,
                    unit: 's'
                }
            ])
        ]
    },
    {
        key: 'smoke',
        namespace: 'Smoke',
        indexed: true,
        label: 'Smoke',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Smoke/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the Smoke instance. name length should not exceed 64 chars',
                BOUNDED_STRING_NULL_SCHEMA,
                'Clear name'
            ])
        ]
    },
    {
        key: 'presence',
        namespace: 'Presence',
        indexed: false,
        label: 'Presence',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Presence/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enable tracking',
                'General',
                'Enable or disable tracking sensor',
                BOOLEAN_SCHEMA
            ]),
            field([
                'num_tracks',
                'Maximum tracked objects',
                'General',
                'Number of objects to track. Range [1..10]',
                {type: 'integer', minimum: 1, maximum: 10}
            ]),
            field([
                'zmin',
                'Minimum detection distance',
                'General',
                'Lower detection limit in meters',
                NUMBER_NULL_SCHEMA,
                'Clear minimum detection distance'
            ]),
            field([
                'zmax',
                'Maximum detection distance',
                'General',
                'Upper detection limit in meters',
                NUMBER_NULL_SCHEMA,
                'Clear maximum detection distance'
            ]),
            field([
                'sensor',
                'Sensor settings',
                'General',
                'Sensor configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'sensor.flipped',
                'Sensor mounted upside down',
                'Installation',
                'Sensor is flipped by 180 degrees',
                BOOLEAN_SCHEMA
            ]),
            field([
                'sensor.height',
                'Mounting height',
                'Installation',
                'Mount height of sensor (in meters)',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.tilt',
                'Mounting tilt',
                'Installation',
                'Sensor vertical tilt (see note)',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.points',
                'Object recognition threshold',
                'Detection',
                'Object recognition threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.velocity',
                'Velocity threshold',
                'Detection',
                'Velocity threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.snr',
                'Signal-to-noise threshold',
                'Detection',
                'SNR threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.max_velocity',
                'Maximum velocity difference',
                'Detection',
                'Max velocity difference',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.position',
                'Position in room',
                'Installation',
                "Mount position of sensor in room can be 'left', 'center' or 'right'",
                {type: 'string', enum: ['left', 'center', 'right']}
            ]),
            field([
                'sensor.power',
                'Sensor power',
                'Detection',
                "Power of sensor. Can be 'low', 'medium', 'high' or 'smallroom'. The value 'smallroom' is set automatically when roompreset is 'smallroom' and cannot be set directly by the user",
                {type: 'string', enum: ['low', 'medium', 'high']}
            ]),
            field([
                'sensor.sensitivity',
                'Detection sensitivity',
                'Detection',
                "Sensor sensitivity. Can be 'low', 'medium', 'high' or 'smallroom'. The value 'smallroom' is set automatically when roompreset is 'smallroom' and cannot be set directly by the user",
                {
                    type: 'string',
                    enum: ['low', 'medium', 'high'],
                    conflictsWith: [
                        'sensor.points',
                        'sensor.velocity',
                        'sensor.snr',
                        'sensor.max_velocity',
                        'sensor.state'
                    ]
                }
            ]),
            field([
                'sensor.room_preset',
                'Room preset',
                'Detection',
                "Room preset configuration. When set to a non-default value, some sensor settings become locked until preset is set back to 'default'. Default preset, all settings are configurable by the user Optimized for small rooms. Locks some settings and automatically sets sensitivity and power to 'smallroom'",
                {
                    type: 'string',
                    enum: ['default', 'small_room'],
                    locks: [
                        {
                            value: 'small_room',
                            fields: ['sensor.power', 'sensor.sensitivity']
                        }
                    ]
                }
            ]),
            field([
                'sensor.state',
                'Detection thresholds',
                'Detection thresholds',
                'Detection state thresholds',
                OBJECT_SCHEMA
            ]),
            field([
                'sensor.state.det_act_thr',
                'Motion activation threshold',
                'Detection thresholds',
                'Motion activation threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.state.det_free_thr',
                'Motion release threshold',
                'Detection thresholds',
                'Motion release threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.state.act_free_thr',
                'Tracking loss threshold',
                'Detection thresholds',
                'Tracking loss threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.state.stat_free_thr',
                'Stillness tracking threshold',
                'Detection thresholds',
                'Stillness tracking threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'sensor.state.sleep_free_thr',
                'Stillness timeout threshold',
                'Detection thresholds',
                'Stillness timeout threshold',
                NUMBER_SCHEMA
            ]),
            field([
                'ui',
                'Interface settings',
                'Units',
                'UI configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'ui.imperial',
                'Use imperial units',
                'Units',
                'Units are in imeprial system, otherwise units are in metric system',
                BOOLEAN_SCHEMA
            ]),
            field([
                'blind',
                'Ignored area',
                'Ignored area',
                'Blind zone that sensor will ignore objects (see PresenceZone area configuration)',
                {type: 'array', items: {type: 'array', items: {type: 'number'}}}
            ]),
            field([
                'leds',
                'Indicator lights',
                'Indicator lights',
                'LED configuration',
                OBJECT_SCHEMA
            ]),
            field([
                'leds.brightness',
                'Indicator brightness',
                'Indicator lights',
                'Max brightness of led The table declares boolean but native examples use numbers. Confirm the type on the target device.',
                {type: ['boolean', 'number'], deviceSpecific: true}
            ]),
            field([
                'leds.night_mode',
                'Indicator night mode',
                'Night mode',
                '',
                OBJECT_SCHEMA
            ]),
            field([
                'leds.night_mode.enable',
                'Enable indicator night mode',
                'Night mode',
                'Enable or disable night mode',
                BOOLEAN_SCHEMA
            ]),
            field([
                'leds.night_mode.brightness',
                'Indicator brightness',
                'Night mode',
                'Brightness level limit when night mode is active.',
                PERCENT_SCHEMA
            ]),
            field([
                'leds.night_mode.active_between',
                'Active hours',
                'Night mode',
                'Containing 2 elements of type string, the first element indicates the start of the period during which the night mode will be active, the second indicates the end of that period. Both start and end are strings in the format HH:MM, where HH and MM are hours and minutes with optional leading zeros',
                {
                    type: 'array',
                    maxItems: 2,
                    items: {
                        type: 'string',
                        pattern: '^(?:[01]?\\d|2[0-3]):[0-5]\\d$'
                    },
                    anyOf: [{maxItems: 0}, {minItems: 2, maxItems: 2}]
                }
            ]),
            field([
                'main_zone',
                'Default presence zone',
                'General',
                'Default presence zone key. (readonly)',
                READONLY_STRING_SCHEMA
            ])
        ]
    },
    {
        key: 'presencezone',
        namespace: 'PresenceZone',
        indexed: true,
        label: 'Presence zone',
        category: 'Sensors',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/PresenceZone/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the component instance',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'enable',
                'Enabled',
                'General',
                'Activate or deactivate zone',
                BOOLEAN_SCHEMA
            ]),
            field([
                'color',
                'Preview color',
                'General',
                'Preview color defined in format [R, G, B] where every color element is within limit of 0 to 255',
                {type: 'array'}
            ]),
            field([
                'presence_delay',
                'Presence confirmation delay',
                'Timers',
                'Active period of presence before trigger (in seconds)',
                {type: ['number', 'null'], minimum: 0, unit: 's'},
                'Clear presence confirmation delay'
            ]),
            field([
                'absence_delay',
                'Absence confirmation delay',
                'Timers',
                'Active period of absence before trigger (in seconds)',
                {type: ['number', 'null'], minimum: 0, unit: 's'},
                'Clear absence confirmation delay'
            ]),
            field([
                'area',
                'Zone area',
                'General',
                'Zone area definition',
                {type: 'array'}
            ])
        ]
    },
    {
        key: 'camera',
        namespace: 'Camera',
        indexed: true,
        label: 'Camera',
        category: 'Camera',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Camera/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'General',
                'Name of the camera.',
                {type: ['string', 'null'], deviceSpecific: true},
                'Clear name'
            ]),
            field([
                'led',
                'Indicator light',
                'Indicator light',
                'LED settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'led.enable',
                'Enable activity indicator',
                'Indicator light',
                'Enable the LED activity indication.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'audio',
                'Audio settings',
                'Audio',
                'Audio settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'audio.input',
                'Microphone',
                'Audio',
                'Microphone settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'audio.input.enable',
                'Enable microphone',
                'Audio',
                'Enable the microphone (audio capture).',
                BOOLEAN_SCHEMA
            ]),
            field([
                'audio.output',
                'Speaker',
                'Audio',
                'Speaker settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'audio.output.volume',
                'Speaker volume',
                'Audio',
                'Speaker volume, 0..100.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'sounds',
                'Event sounds',
                'Event sounds',
                'Event sound settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'sounds.enable',
                'Enable event sounds',
                'Event sounds',
                'Enable playing sounds. When false, Camera.PlaySound returns an error and event sounds (e.g. camera on, privacy on/off, factory/network reset) are not played.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'motion',
                'Motion detection',
                'Motion detection',
                'Motion detection settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'motion.sensitivity',
                'Detection sensitivity',
                'Motion detection',
                'Motion detection sensitivity preset: "low", "medium" or "high".',
                {type: 'string', enum: ['low', 'medium', 'high']}
            ]),
            field([
                'motion.recording',
                'Motion recording',
                'Motion detection',
                'Motion-triggered recording settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'motion.recording.enable',
                'Record on motion',
                'Motion detection',
                'Record a clip when motion is detected.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'night_vision',
                'Night vision',
                'Night vision',
                'Night-vision (IR-cut filter and IR LEDs) settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'night_vision.mode',
                'Night vision mode',
                'Night vision',
                'Night-vision mode. See accepted values.',
                {type: 'string', enum: ['auto', 'day', 'night']}
            ]),
            field([
                'night_vision.ir_leds',
                'Enable infrared lights',
                'Night vision',
                'Enable the IR LEDs in night mode.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'night_vision.light_threshold',
                'Day-to-night light threshold',
                'Night vision',
                'Ambient light level around which day and night mode switch, 0..100. Lower values switch at a darker level (night mode engages only when it gets quite dark), higher values switch at a brighter level. Used in auto mode.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'night_vision.sensitivity',
                'Day-to-night switch sensitivity',
                'Night vision',
                'Day/night switch sensitivity, 0..100 (0 = most stable / most resistant to flipping between modes, 100 = most sensitive). Used in auto mode.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'rtsp',
                'RTSP streaming',
                'Streaming',
                'RTSP server settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'rtsp.enable',
                'Enable RTSP streaming',
                'Streaming',
                'Enable the RTSP server.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'video',
                'Picture settings',
                'Picture',
                'Video image settings.',
                OBJECT_SCHEMA
            ]),
            field([
                'video.brightness',
                'Brightness',
                'Picture',
                'Brightness, 0..100.',
                PERCENT_SCHEMA
            ]),
            field([
                'video.contrast',
                'Contrast',
                'Picture',
                'Contrast, 0..100.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'video.saturation',
                'Color saturation',
                'Picture',
                'Saturation, 0..100.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'video.sharpness',
                'Sharpness',
                'Picture',
                'Sharpness, 0..100.',
                BOUNDED_NUMBER_SCHEMA
            ]),
            field([
                'video.tint',
                'Tint',
                'Picture',
                'Tint, -256..256.',
                {type: 'number', minimum: -256, maximum: 256}
            ]),
            field([
                'video.temperature',
                'Color temperature',
                'Picture',
                'Color temperature, -256..256.',
                {type: 'number', minimum: -256, maximum: 256}
            ]),
            field([
                'video.flip',
                'Flip vertically',
                'Picture',
                'Flip the image vertically.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'video.mirror',
                'Mirror horizontally',
                'Picture',
                'Mirror the image horizontally.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'video.antiflicker',
                'Anti-flicker',
                'Picture',
                'Anti-flicker mode, matched to the local mains frequency to avoid banding under artificial lighting. See accepted values.',
                {type: 'string', enum: ['50Hz', '60Hz']}
            ]),
            field([
                'streams',
                'Stream settings',
                'Streaming',
                'Per-stream configuration. The object is keyed by stream id (e.g. "0", "1").',
                {
                    type: 'object',
                    additionalProperties: {
                        type: 'object',
                        minProperties: 1,
                        additionalProperties: false,
                        properties: {
                            resolution: {type: 'string', deviceSpecific: true},
                            bitrate: {type: 'number', deviceSpecific: true}
                        }
                    },
                    deviceSpecific: true
                }
            ])
        ]
    },
    {
        key: 'camerazone',
        namespace: 'CameraZone',
        indexed: true,
        label: 'Camera zone',
        category: 'Camera',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/CameraZone/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'Activate or deactivate zone processing.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'type',
                'Zone type',
                'General',
                'Zone type. See accepted values.',
                {type: 'string', enum: ['motion', 'privacy']}
            ]),
            field([
                'coordinates',
                'Zone boundary',
                'General',
                'Polygon coordinates in the format [x0, y0, x1, y1, ...]. The coordinate values use the normalized grid described in the coordinate system section: each axis ranges from 0 to 10000. At least two points (4 values) must be supplied.',
                {
                    type: 'array',
                    items: {type: 'number', minimum: 0, maximum: 10000},
                    minItems: 4
                }
            ]),
            field([
                'color',
                'Preview color',
                'General',
                'Optional. Preview color in the format [R, G, B], where each component is in the range 0..255.',
                {
                    type: 'array',
                    items: {type: 'number', minimum: 0, maximum: 255},
                    minItems: 3,
                    maxItems: 3
                }
            ]),
            field([
                'name',
                'Name',
                'Basic',
                'Optional. Human-readable zone name.',
                STRING_SCHEMA
            ])
        ]
    },
    {
        key: 'storage',
        namespace: 'Storage',
        indexed: true,
        label: 'Device storage',
        category: 'Camera',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Storage/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the storage.',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'nfs',
                'Network storage',
                'Network storage',
                'NFS settings. Set to null to clear all NFS fields and disable NFS.',
                OBJECT_NULL_SCHEMA,
                'Disable network storage'
            ]),
            field([
                'nfs.host',
                'Storage server',
                'Network storage',
                'Hostname or IP address of the NFS server. Set to null (or omit) to disable NFS.',
                STRING_NULL_SCHEMA,
                'Disable network storage'
            ]),
            field([
                'nfs.path',
                'Shared folder',
                'Network storage',
                'Exported path on the NFS server. Set to null (or omit) to disable NFS.',
                STRING_NULL_SCHEMA,
                'Disable network storage'
            ])
        ]
    },
    {
        key: 'zigbee',
        namespace: 'Zigbee',
        indexed: false,
        label: 'Zigbee',
        category: 'Connections',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Zigbee/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'enable',
                'Enabled',
                'General',
                'True if Zigbee connectivity is enabled, false otherwise',
                BOOLEAN_SCHEMA
            ])
        ]
    },
    {
        key: 'emdata',
        namespace: 'EMData',
        indexed: true,
        label: 'Three-phase energy history',
        category: 'Diagnostics',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/EMData/',
        reviewed: true,
        configurable: false,
        aliases: [],
        fields: []
    },
    {
        key: 'em1data',
        namespace: 'EM1Data',
        indexed: true,
        label: 'Energy history',
        category: 'Diagnostics',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/EM1Data/',
        reviewed: true,
        configurable: false,
        aliases: [],
        fields: []
    },
    {
        key: 'devicepower',
        namespace: 'DevicePower',
        indexed: true,
        label: 'Battery and power',
        category: 'Diagnostics',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/DevicePower/',
        reviewed: true,
        configurable: false,
        aliases: [],
        fields: []
    },
    {
        key: 'bthome',
        namespace: 'BTHome',
        indexed: false,
        label: 'BTHome',
        category: 'Diagnostics',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/DynamicComponents/BTHome/',
        reviewed: true,
        configurable: false,
        aliases: [],
        fields: []
    },
    {
        key: 'dali',
        namespace: 'DALI',
        indexed: false,
        label: 'DALI',
        category: 'Lighting',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/DALI/',
        reviewed: true,
        configurable: false,
        aliases: [],
        fields: []
    },
    {
        key: 'fan',
        namespace: 'Fan',
        indexed: true,
        label: 'Fan',
        category: 'Outputs',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/Fan/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the fan instance.',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'initial_state',
                'Power-on state',
                'General',
                'Output state to set on power-on.',
                ENUM_STRING_23_SCHEMA
            ]),
            NIGHT_MODE_ENABLE_FIELD,
            field([
                'night_mode.limit',
                'Maximum speed',
                'Night mode',
                'Speed limit while night mode is active. Zero turns the fan off.',
                PERCENT_SCHEMA
            ]),
            NIGHT_MODE_ACTIVE_BETWEEN_FIELD
        ]
    },
    {
        key: 'cb',
        namespace: 'CB',
        indexed: true,
        label: 'Circuit breaker',
        category: 'Outputs',
        source: 'https://shelly-api-docs.shelly.cloud/gen2/ComponentsAndServices/CB/',
        reviewed: true,
        aliases: [],
        fields: [
            field([
                'name',
                'Name',
                'Basic',
                'Name of the circuit breaker instance.',
                STRING_NULL_SCHEMA,
                'Clear name'
            ]),
            field([
                'undervoltage_limit',
                'Minimum voltage',
                'Protection',
                'Voltage below which undervoltage protection is triggered.',
                {type: 'number', unit: 'V'}
            ]),
            field([
                'voltage_limit',
                'Maximum voltage',
                'Protection',
                'Voltage above which overvoltage protection is triggered.',
                {type: 'number', unit: 'V'}
            ]),
            field([
                'reaction_delay',
                'Protection delay',
                'Protection',
                'Voltage monitor filter time before protection is triggered.',
                {type: 'number', unit: 's'}
            ]),
            field([
                'autorecovery_enable',
                'Automatic recovery',
                'Protection',
                'Enable automatic recovery after undervoltage or overvoltage.',
                BOOLEAN_SCHEMA
            ]),
            field([
                'voltage_thr',
                'Voltage deviation threshold',
                'Protection',
                'Deviation from nominal voltage used by protection and recovery. The table declares boolean but the native example uses a number. Confirm the type on the target device.',
                {type: ['boolean', 'number'], deviceSpecific: true}
            ]),
            field([
                'autorecovery_delay',
                'Recovery delay',
                'Protection',
                'Voltage monitor filter time before automatic recovery is triggered.',
                {type: 'number', unit: 's'}
            ])
        ]
    },
    {
        key: 'thermostat',
        namespace: 'Thermostat',
        indexed: true,
        label: 'Thermostat',
        category: 'Heating',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'ledstrip',
        namespace: 'LedStrip',
        indexed: true,
        label: 'LED strip',
        category: 'Lighting',
        source: '',
        reviewed: false,
        aliases: [],
        fields: []
    },
    {
        key: 'blutrv',
        namespace: 'BluTrv',
        indexed: true,
        label: 'BLU TRV',
        category: 'Heating',
        source: '',
        reviewed: false,
        aliases: ['trv'],
        fields: []
    }
];
