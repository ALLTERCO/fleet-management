// Editable source for docs/public/product-guide/images/system-overview.svg:
//   SCRATCH=docs/api/guides/diagrams/src node docs/api/guides/diagrams/src/product-guide-system.js
//
// Verified against deploy/public/deployment.md (services, device WebSocket),
// KnxComponent.ts (Fleet forwards KNX settings to the device only) and the
// Shelly KNX docs (the device talks KNXnet/IP routing to a KNX IP router).
const fs = require('node:fs');
const path = require('node:path');
const k = require('./kit.js');
const {ROLE, MUT} = k;

let g = k.svg({
    w: 1180,
    h: 680,
    title: 'Fleet Manager system overview: people, the Fleet Manager server, Shelly devices and other systems',
    desc: 'People use a browser or the app to reach the Fleet Manager server. The server holds the web app, the API and the device connections, keeps its data in its own database and signs people in through Zitadel. Each Shelly device opens its own WebSocket connection out to the server. Fleet Manager can send notifications by email, Teams, Telegram, webhooks and other channels, can work with the optional Node-RED add-on and, on some builds, Grafana, and can be used by your own software and AI tools through the API with a user\u2019s permissions. Building systems such as KNX, Matter, Zigbee, Modbus and DALI connect to the device directly. Fleet Manager can change those settings on a device that supports them, but it is not part of that link.',
    heading: 'How Fleet Manager fits together',
    sub: 'Devices connect out to the Fleet Manager server. Building systems connect to the device, not to Fleet Manager.'
});

g += k.chip(40, 210, 200, 130, {title: 'People', color: ROLE.client, icon: 'users', body: ['browser or app']});
g += k.link([[240, 275], [380, 275]], {color: MUT});
g += k.pill('HTTPS', 310, 255);

g += k.group(380, 100, 420, 350, 'FLEET MANAGER SERVER', {strong: true});
g += k.chip(410, 135, 360, 140, {title: 'Fleet Manager', color: ROLE.core, icon: 'server', body: ['web app, API, device connections', 'jobs, alerts, energy and reports']});
g += k.chip(410, 300, 170, 130, {title: 'Database', color: ROLE.data, icon: 'database', body: ['devices, history,', 'settings']});
g += k.chip(600, 300, 170, 130, {title: 'Sign-in', color: ROLE.identity, icon: 'key', body: ['Zitadel,', 'user accounts']});

g += k.chip(940, 210, 200, 130, {title: 'Shelly devices', color: ROLE.client, icon: 'cpu', body: ['each runs its own', 'firmware']});
g += k.link([[940, 275], [800, 275]], {color: MUT});
g += k.pill('WebSocket', 870, 255);
g += `<text x="870" y="298" text-anchor="middle" font-size="12" fill="${MUT}">the device dials out</text>`;

g += k.chip(940, 420, 200, 130, {title: 'Building systems', color: ROLE.warn, icon: 'building', body: ['KNX, Matter, Zigbee,', 'Modbus, DALI']});
g += k.plain([[1040, 340], [1040, 420]], {color: ROLE.warn, dash: true});
g += `<text x="1030" y="378" text-anchor="end" font-size="12" fill="${MUT}">direct link,</text>`;
g += `<text x="1030" y="394" text-anchor="end" font-size="12" fill="${MUT}">set up on the device</text>`;

g += k.group(40, 480, 860, 175, 'OTHER SYSTEMS FLEET MANAGER CAN USE');
g += k.link([[590, 450], [590, 478]], {color: MUT, both: true});
g += k.chip(60, 510, 250, 130, {title: 'Notifications', color: ROLE.delivery, icon: 'bell', body: ['email, Teams, Telegram,', 'webhooks and more']});
g += k.chip(330, 510, 250, 130, {title: 'Automation and charts', color: ROLE.core, icon: 'bolt', body: ['Node-RED add-on,', 'Grafana on some builds']});
g += k.chip(600, 510, 280, 130, {title: 'Your software', color: ROLE.client, icon: 'code', body: ['API and AI tools (MCP),', 'with a user’s permissions']});

g += k.close();
const out = path.join(__dirname, '..', '..', '..', '..', 'public', 'product-guide', 'images', 'system-overview.svg');
fs.mkdirSync(path.dirname(out), {recursive: true});
fs.writeFileSync(out, g);
console.log('wrote', path.relative(process.cwd(), out), Math.round(g.length / 1024) + 'KB');
