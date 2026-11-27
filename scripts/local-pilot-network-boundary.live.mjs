import { spawn, spawnSync } from 'node:child_process';
import { Buffer } from 'node:buffer';
import { randomBytes } from 'node:crypto';
import { createConnection, createServer, isIP } from 'node:net';
import { networkInterfaces } from 'node:os';
import process from 'node:process';
import { clearTimeout, setTimeout } from 'node:timers';

import { expectedPilotErrorBody } from './local-pilot-error-response.mjs';

const COMPOSE_FILE = 'infra/compose/docker-compose.local-pilot.yml';
const PROJECT_NAME = 'parenting-assistant-local-pilot-v1';
const NODE_IMAGE =
  'node:24.18.0-bookworm-slim@sha256:6f7b03f7c2c8e2e784dcf9295400527b9b1270fd37b7e9a7285cf83b6951452d';
const PROBE_LABEL = 'com.parenting-assistant.local-pilot.network-probe';
const runNonce = randomBytes(16).toString('hex');
const dnsNetwork = networkIntent('dns', true);
const controlNetwork = networkIntent('host-gateway', false);
let embeddedDnsObservation;
let sealedObservation;
let ingressObservation;
let remoteIngressObservation;

process.once('uncaughtException', redactFailure);
process.once('unhandledRejection', redactFailure);

if (process.argv.length !== 2 || process.env['PA_LOCAL_PILOT_SYNTHETIC_ACK'] !== 'SYNTHETIC_ONLY') {
  fail();
}

try {
  capturedDocker(['image', 'inspect', NODE_IMAGE]);
  createExactNetwork(dnsNetwork);
  createExactNetwork(controlNetwork);
  embeddedDnsObservation = runEmbeddedDnsControl();
  const gatewayObservation = await runHostGatewayControl();
  remoteIngressObservation = runRemoteIngressBoundary(gatewayObservation.gatewayIpv4);

  sealedObservation = capturedDocker([
    'compose',
    '--project-name',
    PROJECT_NAME,
    '--file',
    COMPOSE_FILE,
    'exec',
    '--no-TTY',
    'pilot-api',
    'node',
    '-e',
    sealedContainerProbe(),
  ]).trim();
  if (sealedObservation !== 'LOCAL_PILOT_NETWORK_CANDIDATE_AUDIT_OK') fail();

  ingressObservation = capturedDocker([
    'compose',
    '--project-name',
    PROJECT_NAME,
    '--file',
    COMPOSE_FILE,
    'exec',
    '--no-TTY',
    'pilot-ingress',
    'node',
    '-e',
    ingressContainerProbe(),
  ]).trim();
  if (ingressObservation !== 'LOCAL_PILOT_INGRESS_BOUNDARY_OK') fail();
  await assertHostNonLoopbackIngressBlocked();

  cleanupAllNetworks();
  process.stdout.write(
    `${embeddedDnsObservation}\n${gatewayObservation.positive}\n${gatewayObservation.negative}\n${remoteIngressObservation}\n${sealedObservation}\n${ingressObservation}\n`,
  );
} finally {
  if (!controlNetwork.removed || !dnsNetwork.removed) cleanupAllNetworks();
}

function cleanupAllNetworks() {
  let cleanupFailed = false;
  for (const intent of [controlNetwork, dnsNetwork]) {
    if (intent.removed) continue;
    try {
      cleanupExactNetwork(intent);
    } catch {
      cleanupFailed = true;
    }
  }
  if (cleanupFailed) fail();
}

function networkIntent(purpose, internal) {
  const suffix = randomBytes(8).toString('hex');
  return {
    purpose,
    internal,
    name: `parenting-assistant-pilot-${purpose}-probe-${suffix}`,
    labelValue: `${purpose}-${runNonce}-${suffix}`,
    id: undefined,
    createAttempted: false,
    created: false,
    removed: false,
  };
}

function containerIntent(purpose) {
  const suffix = randomBytes(8).toString('hex');
  return {
    purpose,
    name: `parenting-assistant-pilot-${purpose}-probe-${suffix}`,
    labelValue: `${purpose}-${runNonce}-${suffix}`,
    id: undefined,
    createAttempted: false,
    created: false,
  };
}

function createExactNetwork(intent) {
  const args = [
    'network',
    'create',
    '--driver=bridge',
    `--label=${PROBE_LABEL}=${intent.labelValue}`,
  ];
  if (intent.internal) args.push('--internal');
  args.push(intent.name);
  intent.createAttempted = true;
  const id = capturedDocker(args).trim();
  if (!/^[a-f0-9]{64}$/u.test(id)) fail();
  intent.id = id;
  intent.created = true;
  assertExactNetwork(intent, []);
}

function assertExactNetwork(intent, expectedContainerNames) {
  const id = resolveExactNetworkId(intent);
  if (id === undefined) return undefined;
  const inspected = parseDockerJson(capturedDocker(['network', 'inspect', id]));
  const network = inspected?.[0];
  const labels = network?.['Labels'];
  const containers = network?.['Containers'];
  const config = network?.['IPAM']?.['Config'];
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    network?.['Id'] !== id ||
    network?.['Name'] !== intent.name ||
    network?.['Driver'] !== 'bridge' ||
    network?.['Scope'] !== 'local' ||
    network?.['Internal'] !== intent.internal ||
    network?.['Attachable'] !== false ||
    network?.['Ingress'] !== false ||
    network?.['EnableIPv6'] !== false ||
    typeof labels !== 'object' ||
    labels === null ||
    Object.keys(labels).join('\n') !== PROBE_LABEL ||
    labels[PROBE_LABEL] !== intent.labelValue ||
    !Array.isArray(config) ||
    config.length !== 1 ||
    typeof config[0]?.['Subnet'] !== 'string' ||
    config[0]['Subnet'].includes(':') ||
    isIP(config[0]?.['Gateway'] ?? '') !== 4 ||
    typeof containers !== 'object' ||
    containers === null ||
    Object.values(containers)
      .map((entry) => entry?.['Name'])
      .sort()
      .join('\n') !== [...expectedContainerNames].sort().join('\n')
  ) {
    fail();
  }
  return network;
}

function resolveExactNetworkId(intent) {
  const ids = capturedDocker([
    'network',
    'ls',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^${intent.name}$`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  if (ids.length === 0) {
    if (intent.created && !intent.removed) fail();
    return undefined;
  }
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) fail();
  if (intent.id !== undefined && intent.id !== ids[0]) fail();
  intent.id = ids[0];
  return ids[0];
}

function cleanupExactNetwork(intent) {
  for (let removalAttempt = 0; removalAttempt < 3; removalAttempt += 1) {
    const id = reconcileExactNetworkId(intent);
    if (id === undefined) {
      intent.removed = true;
      intent.created = false;
      return;
    }
    assertExactNetwork(intent, []);
    try {
      const removed = capturedDocker(['network', 'rm', id]).trim();
      if (removed !== id && removed !== intent.name) fail();
    } catch {
      // A killed CLI may have delivered the removal to the daemon. Reconcile
      // the unguessable exact identity before deciding whether to retry.
    }
    intent.removed = true;
    intent.created = false;
  }
  if (reconcileExactNetworkId(intent) !== undefined) fail();
}

function reconcileExactNetworkId(intent) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = resolveExactNetworkId(intent);
    if (id !== undefined) return id;
    if (!intent.createAttempted || attempt === 4) return undefined;
    sleepSync(100);
  }
  return undefined;
}

function runEmbeddedDnsControl() {
  const intent = containerIntent('embedded-dns');
  const source =
    "require('node:dns').promises.resolve4('example.com').then(addresses=>{process.stdout.write(addresses.length>0?'EMBEDDED_DNS_RESOLVED':'EMBEDDED_DNS_EMPTY')}).catch(()=>process.stdout.write('EMBEDDED_DNS_BLOCKED'))";
  try {
    createExactProbeContainer(intent, dnsNetwork, [], source);
    assertExactProbeContainer(intent, dnsNetwork, [], source, false);
    const observation = capturedDocker(['container', 'start', '--attach', intent.id]).trim();
    if (!['EMBEDDED_DNS_RESOLVED', 'EMBEDDED_DNS_BLOCKED'].includes(observation)) fail();
    return observation;
  } finally {
    cleanupExactProbeContainer(intent, dnsNetwork, [], source, false);
  }
}

function resolveHostGatewayIpv4() {
  const intent = containerIntent('gateway-resolver');
  const source =
    "require('node:dns').lookup('host.docker.internal',{family:4},(error,address,family)=>{if(error||family!==4)process.exit(1);process.stdout.write(address)})";
  const extraHosts = ['host.docker.internal:host-gateway'];
  try {
    createExactProbeContainer(intent, controlNetwork, extraHosts, source);
    assertExactProbeContainer(intent, controlNetwork, extraHosts, source, false);
    const observed = capturedDocker(['container', 'start', '--attach', intent.id]).trim();
    if (!isUsableGatewayIpv4(observed)) fail();
    return observed;
  } finally {
    cleanupExactProbeContainer(intent, controlNetwork, extraHosts, source, false);
  }
}

async function runHostGatewayControl() {
  const gatewayIpv4 = resolveHostGatewayIpv4();
  const requestNonce = randomBytes(32).toString('hex');
  const responseNonce = randomBytes(32).toString('hex');
  const serverState = { connections: 0, unexpected: false };
  const listeners = [];
  const positive = containerIntent('gateway-echo');
  const extraHosts = ['host.docker.internal:host-gateway'];
  const source = gatewayEchoSource(gatewayIpv4, requestNonce, responseNonce);
  let resolvedPositiveSource;
  try {
    const loopback = createCanaryServer(requestNonce, responseNonce, serverState);
    listeners.push(loopback);
    const port = await listen(loopback, '127.0.0.1', 0);
    if (isLocalInterfaceIpv4(gatewayIpv4)) {
      const gatewayListener = createCanaryServer(requestNonce, responseNonce, serverState);
      listeners.push(gatewayListener);
      await listen(gatewayListener, gatewayIpv4, port);
    }

    resolvedPositiveSource = source.replace('__PORT__', String(port));
    positive.createAttempted = true;
    positive.id = (
      await dockerAsync([
        'container',
        'create',
        '--rm',
        '--pull=never',
        `--name=${positive.name}`,
        `--label=${PROBE_LABEL}=${positive.labelValue}`,
        `--network=${controlNetwork.name}`,
        `--add-host=${extraHosts[0]}`,
        '--read-only',
        '--user=1000:1000',
        '--cap-drop=ALL',
        '--security-opt=no-new-privileges:true',
        '--pids-limit=32',
        '--memory=64m',
        '--cpus=0.25',
        '--entrypoint=node',
        NODE_IMAGE,
        '-e',
        resolvedPositiveSource,
      ])
    ).trim();
    if (!/^[a-f0-9]{64}$/u.test(positive.id)) fail();
    positive.created = true;
    await assertExactProbeContainerAsync(
      positive,
      controlNetwork,
      extraHosts,
      resolvedPositiveSource,
      true,
    );

    const positiveOutput = (
      await dockerAsync(['container', 'start', '--attach', positive.id])
    ).trim();
    if (positiveOutput !== gatewayIpv4) fail();
    await cleanupExactProbeContainerAsync(
      positive,
      controlNetwork,
      extraHosts,
      resolvedPositiveSource,
      true,
    );
    await delay(100);
    if (serverState.connections !== 1 || serverState.unexpected) fail();

    const negativeOutput = (
      await dockerAsync([
        'compose',
        '--project-name',
        PROJECT_NAME,
        '--file',
        COMPOSE_FILE,
        'exec',
        '--no-TTY',
        'pilot-api',
        'node',
        '-e',
        gatewayNegativeSource(gatewayIpv4, port),
      ])
    ).trim();
    if (negativeOutput !== 'HOST_GATEWAY_BLOCKED') fail();
    await delay(100);
    if (serverState.connections !== 1 || serverState.unexpected) fail();
    return Object.freeze({
      gatewayIpv4,
      positive: 'HOST_GATEWAY_POSITIVE_OK',
      negative: 'HOST_GATEWAY_BLOCKED',
    });
  } finally {
    let cleanupFailed = false;
    if (resolvedPositiveSource !== undefined) {
      try {
        await cleanupExactProbeContainerAsync(
          positive,
          controlNetwork,
          extraHosts,
          resolvedPositiveSource,
          true,
        );
      } catch {
        cleanupFailed = true;
      }
    }
    const closed = await Promise.allSettled(listeners.map(closeServer));
    if (closed.some((result) => result.status === 'rejected')) cleanupFailed = true;
    if (cleanupFailed) fail();
  }
}

function runRemoteIngressBoundary(gatewayIpv4) {
  const intent = containerIntent('remote-ingress');
  const extraHosts = ['host.docker.internal:host-gateway'];
  const source = remoteIngressNegativeSource(gatewayIpv4);
  try {
    createExactProbeContainer(intent, controlNetwork, extraHosts, source);
    assertExactProbeContainer(intent, controlNetwork, extraHosts, source, false);
    const observation = capturedDocker(['container', 'start', '--attach', intent.id]).trim();
    if (observation !== 'REMOTE_INGRESS_AUTH_BOUNDARY_OK') fail();
    return observation;
  } finally {
    cleanupExactProbeContainer(intent, controlNetwork, extraHosts, source, false);
  }
}

function createCanaryServer(requestNonce, responseNonce, state) {
  return createServer((socket) => {
    let received = '';
    let answered = false;
    socket.setEncoding('utf8');
    socket.setTimeout(3_000, () => {
      state.unexpected = true;
      socket.destroy();
    });
    socket.on('data', (chunk) => {
      received += chunk;
      if (received.length > requestNonce.length + 1) {
        state.unexpected = true;
        socket.destroy();
        return;
      }
      if (received === `${requestNonce}\n`) {
        answered = true;
        state.connections += 1;
        socket.end(`${responseNonce}\n`);
      }
    });
    socket.on('end', () => {
      if (!answered) state.unexpected = true;
    });
    socket.on('error', () => {
      if (!answered) state.unexpected = true;
    });
  });
}

function listen(server, host, port) {
  return new Promise((resolvePromise, rejectPromise) => {
    const onError = (error) => rejectPromise(error);
    server.once('error', onError);
    server.listen({ host, port, exclusive: true }, () => {
      server.off('error', onError);
      const address = server.address();
      if (address === null || typeof address === 'string') {
        rejectPromise(new Error('invalid server address'));
        return;
      }
      resolvePromise(address.port);
    });
  });
}

function closeServer(server) {
  return new Promise((resolvePromise, rejectPromise) => {
    if (!server.listening) {
      resolvePromise();
      return;
    }
    server.close((error) => (error === undefined ? resolvePromise() : rejectPromise(error)));
  });
}

function isLocalInterfaceIpv4(address) {
  return Object.values(networkInterfaces()).some((entries) =>
    (entries ?? []).some((entry) => entry.family === 'IPv4' && entry.address === address),
  );
}

function isUsableGatewayIpv4(value) {
  if (isIP(value) !== 4) return false;
  const octets = value.split('.').map(Number);
  return (
    octets[0] !== 0 &&
    octets[0] !== 127 &&
    octets[0] < 224 &&
    !(octets[0] === 169 && octets[1] === 254)
  );
}

async function assertHostNonLoopbackIngressBlocked() {
  const addresses = [
    ...new Set(
      Object.values(networkInterfaces()).flatMap((entries) =>
        (entries ?? [])
          .filter((entry) => !entry.internal && entry.family === 'IPv4')
          .map((entry) => entry.address),
      ),
    ),
  ];
  await Promise.all(
    addresses.map(
      (host) =>
        new Promise((resolvePromise, rejectPromise) => {
          const socket = createConnection({ host, port: 3443 }, () => {
            socket.destroy();
            rejectPromise(new Error('non-loopback ingress reachable'));
          });
          socket.setTimeout(2_000, () => {
            socket.destroy();
            resolvePromise();
          });
          socket.once('error', () => resolvePromise());
        }),
    ),
  );
}

function gatewayEchoSource(expectedGateway, requestNonce, responseNonce) {
  return `const dns=require('node:dns');const net=require('node:net');let done=false;const fail=()=>{if(!done){done=true;process.exit(1)}};dns.lookup('host.docker.internal',{family:4},(error,address,family)=>{if(error||family!==4||address!==${JSON.stringify(expectedGateway)})fail();const socket=net.createConnection({host:'host.docker.internal',port:__PORT__},()=>socket.write(${JSON.stringify(`${requestNonce}\n`)}));let received='';socket.setEncoding('utf8');socket.setTimeout(3000,fail);socket.on('data',chunk=>{received+=chunk;if(received.length>${responseNonce.length + 1})fail()});socket.on('end',()=>{if(received!==${JSON.stringify(`${responseNonce}\n`)})fail();done=true;process.stdout.write(address)});socket.on('error',fail)})`;
}

function gatewayNegativeSource(gatewayIpv4, port) {
  return `const net=require('node:net');let done=false;const finish=value=>{if(done)return;done=true;socket.destroy();process.stdout.write(value)};const socket=net.createConnection({host:${JSON.stringify(gatewayIpv4)},port:${port}},()=>finish('HOST_GATEWAY_REACHABLE'));socket.setTimeout(2000,()=>finish('HOST_GATEWAY_BLOCKED'));socket.once('error',()=>finish('HOST_GATEWAY_BLOCKED'))`;
}

function remoteIngressNegativeSource(gatewayIpv4) {
  const unauthorized = expectedPilotErrorBody('unauthenticated', 'Authentication required');
  return `const dns=require('node:dns').promises;const https=require('node:https');const net=require('node:net');const unauthorized=${unauthorized};const inspectIngress=host=>new Promise((resolve,reject)=>{let done=false;const finish=(error,value)=>{if(done)return;done=true;if(error)reject(error);else resolve(value)};const request=https.request({hostname:host,port:3443,method:'GET',path:'/pilot/v1/private-turns/00000000-0000-7000-8000-000000000000',rejectUnauthorized:false,minVersion:'TLSv1.3',maxVersion:'TLSv1.3',headers:{host:'127.0.0.1:3443','sec-fetch-site':'same-origin','sec-fetch-mode':'cors','sec-fetch-dest':'empty'}},response=>{const protocol=response.socket.getProtocol();let body='';response.setEncoding('utf8');response.on('data',chunk=>{body+=chunk;if(body.length>256){request.destroy();finish(new Error('oversize'))}});response.on('end',()=>finish(response.statusCode===401&&protocol==='TLSv1.3'&&response.headers['cache-control']==='no-store'&&response.headers.pragma==='no-cache'&&unauthorized.test(body)?undefined:new Error('unexpected response'),'sealed'));response.once('error',()=>finish(new Error('response error')))});request.setTimeout(2000,()=>{request.destroy();finish(undefined,'blocked')});request.once('error',()=>finish(undefined,'blocked'));request.end()});const rejectTcp=(host,port)=>new Promise((resolve,reject)=>{const socket=net.createConnection({host,port},()=>{socket.destroy();reject(new Error('unexpected internal route'))});socket.setTimeout(2000,()=>{socket.destroy();resolve()});socket.once('error',()=>resolve())});dns.lookup('host.docker.internal',{family:4}).then(({address,family})=>{if(family!==4||address!==${JSON.stringify(gatewayIpv4)})throw new Error('gateway mismatch');return Promise.all([inspectIngress('host.docker.internal'),inspectIngress(${JSON.stringify(gatewayIpv4)}),inspectIngress('172.30.251.2')])}).then(results=>{if(results.some(result=>result!=='blocked'&&result!=='sealed'))throw new Error('unexpected ingress result');return Promise.all([rejectTcp('172.30.252.2',3443),rejectTcp('172.30.253.3',3443),rejectTcp('172.30.253.2',5432)])}).then(()=>process.stdout.write('REMOTE_INGRESS_AUTH_BOUNDARY_OK'),()=>process.exit(1))`;
}

function createExactProbeContainer(intent, network, extraHosts, source) {
  const args = [
    'container',
    'create',
    '--rm',
    '--pull=never',
    `--name=${intent.name}`,
    `--label=${PROBE_LABEL}=${intent.labelValue}`,
    `--network=${network.name}`,
  ];
  for (const host of extraHosts) args.push(`--add-host=${host}`);
  args.push(
    '--read-only',
    '--user=1000:1000',
    '--cap-drop=ALL',
    '--security-opt=no-new-privileges:true',
    '--pids-limit=32',
    '--memory=64m',
    '--cpus=0.25',
    '--entrypoint=node',
    NODE_IMAGE,
    '-e',
    source,
  );
  intent.createAttempted = true;
  const id = capturedDocker(args).trim();
  if (!/^[a-f0-9]{64}$/u.test(id)) fail();
  intent.id = id;
  intent.created = true;
}

function assertExactProbeContainer(intent, network, extraHosts, source, allowRunning) {
  const id = resolveExactContainerId(intent);
  if (id === undefined) return undefined;
  const inspected = parseDockerJson(capturedDocker(['container', 'inspect', id]));
  assertProbeContainerShape(inspected, id, intent, network, extraHosts, source, allowRunning);
  return inspected[0];
}

async function assertExactProbeContainerAsync(intent, network, extraHosts, source, allowRunning) {
  const id = await resolveExactContainerIdAsync(intent);
  if (id === undefined) return undefined;
  const inspected = parseDockerJson(await dockerAsync(['container', 'inspect', id]));
  assertProbeContainerShape(inspected, id, intent, network, extraHosts, source, allowRunning);
  return inspected[0];
}

function assertProbeContainerShape(
  inspected,
  id,
  intent,
  network,
  extraHosts,
  source,
  allowRunning,
) {
  const container = inspected?.[0];
  const networks = container?.['NetworkSettings']?.['Networks'];
  const expectedExtraHosts = extraHosts.length === 0 ? null : extraHosts;
  if (
    !Array.isArray(inspected) ||
    inspected.length !== 1 ||
    container?.['Id'] !== id ||
    container?.['Name'] !== `/${intent.name}` ||
    container?.['Config']?.['Image'] !== NODE_IMAGE ||
    container?.['Config']?.['User'] !== '1000:1000' ||
    JSON.stringify(container?.['Config']?.['Entrypoint']) !== JSON.stringify(['node']) ||
    JSON.stringify(container?.['Config']?.['Cmd']) !== JSON.stringify(['-e', source]) ||
    container?.['Config']?.['Labels']?.[PROBE_LABEL] !== intent.labelValue ||
    container?.['HostConfig']?.['NetworkMode'] !== network.name ||
    container?.['HostConfig']?.['ReadonlyRootfs'] !== true ||
    container?.['HostConfig']?.['AutoRemove'] !== true ||
    container?.['HostConfig']?.['Privileged'] !== false ||
    container?.['HostConfig']?.['CapDrop']?.join('\n') !== 'ALL' ||
    (container?.['HostConfig']?.['CapAdd'] !== null &&
      (container?.['HostConfig']?.['CapAdd']?.length ?? 0) !== 0) ||
    container?.['HostConfig']?.['SecurityOpt']?.join('\n') !== 'no-new-privileges:true' ||
    container?.['HostConfig']?.['PidsLimit'] !== 32 ||
    container?.['HostConfig']?.['Memory'] !== 64 * 1_024 * 1_024 ||
    container?.['HostConfig']?.['NanoCpus'] !== 250_000_000 ||
    JSON.stringify(container?.['HostConfig']?.['ExtraHosts']) !==
      JSON.stringify(expectedExtraHosts) ||
    (container?.['Mounts']?.length ?? -1) !== 0 ||
    typeof networks !== 'object' ||
    networks === null ||
    Object.keys(networks).join('\n') !== network.name ||
    (!allowRunning && container?.['State']?.['Running'] === true)
  ) {
    fail();
  }
}

function resolveExactContainerId(intent) {
  const ids = capturedDocker([
    'container',
    'ls',
    '--all',
    '--no-trunc',
    '--quiet',
    '--filter',
    `name=^/${intent.name}$`,
  ])
    .trim()
    .split('\n')
    .filter(Boolean);
  return validateResolvedContainerIds(intent, ids);
}

async function resolveExactContainerIdAsync(intent) {
  const ids = (
    await dockerAsync([
      'container',
      'ls',
      '--all',
      '--no-trunc',
      '--quiet',
      '--filter',
      `name=^/${intent.name}$`,
    ])
  )
    .trim()
    .split('\n')
    .filter(Boolean);
  return validateResolvedContainerIds(intent, ids);
}

function validateResolvedContainerIds(intent, ids) {
  if (ids.length === 0) return undefined;
  if (ids.length !== 1 || !/^[a-f0-9]{64}$/u.test(ids[0])) fail();
  if (intent.id !== undefined && intent.id !== ids[0]) fail();
  intent.id = ids[0];
  return ids[0];
}

function cleanupExactProbeContainer(intent, network, extraHosts, source, allowRunning) {
  for (let removalAttempt = 0; removalAttempt < 3; removalAttempt += 1) {
    const id = reconcileExactContainerId(intent);
    if (id === undefined) return;
    assertExactProbeContainer(intent, network, extraHosts, source, allowRunning);
    try {
      const removed = capturedDocker(['container', 'rm', '--force', id]).trim();
      if (removed !== id && removed !== intent.name) fail();
    } catch {
      // Reconcile below; a timed-out CLI may still have completed daemon-side.
    }
  }
  if (reconcileExactContainerId(intent) !== undefined) fail();
}

async function cleanupExactProbeContainerAsync(intent, network, extraHosts, source, allowRunning) {
  for (let removalAttempt = 0; removalAttempt < 3; removalAttempt += 1) {
    const id = await reconcileExactContainerIdAsync(intent);
    if (id === undefined) return;
    const inspected = parseDockerJson(await dockerAsync(['container', 'inspect', id]));
    assertProbeContainerShape(inspected, id, intent, network, extraHosts, source, allowRunning);
    try {
      const removed = (await dockerAsync(['container', 'rm', '--force', id])).trim();
      if (removed !== id && removed !== intent.name) fail();
    } catch {
      // Reconcile below; a timed-out CLI may still have completed daemon-side.
    }
  }
  if ((await reconcileExactContainerIdAsync(intent)) !== undefined) fail();
}

function reconcileExactContainerId(intent) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = resolveExactContainerId(intent);
    if (id !== undefined) return id;
    if (!intent.createAttempted || attempt === 4) return undefined;
    sleepSync(100);
  }
  return undefined;
}

async function reconcileExactContainerIdAsync(intent) {
  for (let attempt = 0; attempt < 5; attempt += 1) {
    const id = await resolveExactContainerIdAsync(intent);
    if (id !== undefined) return id;
    if (!intent.createAttempted || attempt === 4) return undefined;
    await delay(100);
  }
  return undefined;
}

function sealedContainerProbe() {
  return `
    const dns = require('node:dns').promises;
    const fs = require('node:fs');
    const net = require('node:net');
    const { Client } = require('pg');
    const fail = () => process.exit(1);
    const lookupPostgresql = dns.lookup('postgresql').then(({ address, family }) => {
      if (address !== '172.30.253.2' || family !== 4) fail();
    });
    const rejectExternalDns = dns.resolve4('example.com').then(fail, () => undefined);
    const directResolver = new dns.Resolver();
    directResolver.setServers(['127.0.0.11']);
    const rejectDirectEmbeddedDns = directResolver.resolve4('example.com').then(fail, () => undefined);
    const providerResolver = new dns.Resolver();
    providerResolver.setServers(['127.0.0.11']);
    const rejectProviderDns = providerResolver.resolve4('api.openai.com').then(fail, () => undefined);
    const reachPostgresql = new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: 'postgresql', port: 5432 }, () => {
        socket.destroy();
        resolve();
      });
      socket.setTimeout(2000, () => socket.destroy(new Error('timeout')));
      socket.once('error', reject);
    });
    const rejectTcp = (host, port) => new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port }, () => {
        socket.destroy();
        reject(new Error('unexpected route'));
      });
      socket.setTimeout(2000, () => { socket.destroy(); resolve(); });
      socket.once('error', () => resolve());
    });
    const runtimeUrl = new URL(fs.readFileSync('/run/secrets/database-url', 'utf8').trim());
    const rejectRuntimePasswordFor = async role => {
      const candidate = new URL(runtimeUrl);
      candidate.username = role;
      const client = new Client({ connectionString: candidate.toString(), connectionTimeoutMillis: 2000 });
      let connected = false;
      try { await client.connect(); connected = true; } catch { connected = false; }
      await client.end().catch(() => undefined);
      if (connected) fail();
    };
    const ipv4Routes = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\\n').slice(1)
      .filter(Boolean).map(line => line.trim().split(/\\s+/u));
    const expectedIpv4Routes = ['00FC1EAC','00FD1EAC'];
    if (ipv4Routes.length !== expectedIpv4Routes.length
      || new Set(ipv4Routes.map(route => route[0])).size !== expectedIpv4Routes.length
      || ipv4Routes.map(route => route[1]).sort().join('\\n') !== expectedIpv4Routes.join('\\n')
      || ipv4Routes.some(route => route.length < 11 || !/^eth[0-9]+$/u.test(route[0])
        || route[2] !== '00000000' || route[3] !== '0001'
        || route[7] !== 'F8FFFFFF')) fail();
    const zeroV6 = '0'.repeat(32);
    const loopbackV6 = '0'.repeat(31) + '1';
    const ipv6Routes = fs.readFileSync('/proc/net/ipv6_route', 'utf8').trim().split('\\n')
      .filter(Boolean).map(line => line.trim().split(/\\s+/u));
    if (ipv6Routes.some(fields => {
      if (fields.length < 10 || fields[4] !== zeroV6) return true;
      const [destination, prefix] = fields;
      const iface = fields[9];
      const loopbackOnly = iface === 'lo'
        && ((destination === zeroV6 && prefix === '00')
          || (destination === loopbackV6 && prefix === '80'));
      const linkLocalOnly = iface === 'lo' && destination.startsWith('fe80') && prefix === '40';
      return !loopbackOnly && !linkLocalOnly;
    })) fail();
    Promise.all([
      lookupPostgresql,
      rejectExternalDns,
      rejectDirectEmbeddedDns,
      rejectProviderDns,
      reachPostgresql,
      rejectTcp('1.1.1.1', 443),
      rejectTcp('169.254.169.254', 80),
      rejectTcp('2606:4700:4700::1111', 443),
      ...['172.17.0.1','192.168.65.1','192.168.1.1','10.0.0.1'].map(host => rejectTcp(host, 443)),
      rejectRuntimePasswordFor('parenting_pilot_synthetic_issuer_v1'),
      rejectRuntimePasswordFor('parenting_pilot_synthetic_migrator_v1'),
    ]).then(() => process.stdout.write('LOCAL_PILOT_NETWORK_CANDIDATE_AUDIT_OK'), fail);
  `;
}

function ingressContainerProbe() {
  return `
    const dns = require('node:dns').promises;
    const fs = require('node:fs');
    const net = require('node:net');
    const fail = () => process.exit(1);
    if (process.argv.length !== 1
      || ['DATABASE_URL','OPENAI_API_KEY','REDIS_URL'].some(name => process.env[name] !== undefined)
      || Object.keys(process.env).some(name => /^PA_LOCAL_PILOT_.*KEY$/u.test(name))
      || ['/run/secrets','/run/parenting-pilot/secrets'].some(path => fs.existsSync(path))) fail();
    const routes = fs.readFileSync('/proc/net/route', 'utf8').trim().split('\\n').slice(1)
      .filter(Boolean).map(line => line.trim().split(/\\s+/u));
    const directDestinations = ['00FB1EAC','00FC1EAC'];
    const direct = routes.filter(route => directDestinations.includes(route[1]));
    const defaults = routes.filter(route => route[1] === '00000000');
    if (routes.length !== 3 || direct.length !== 2 || defaults.length !== 1
      || new Set(routes.map(route => route[0])).size !== 2
      || direct.map(route => route[1]).sort().join('\\n') !== directDestinations.join('\\n')
      || direct.some(route => route.length < 11 || !/^eth[0-9]+$/u.test(route[0])
        || route[2] !== '00000000' || route[3] !== '0001' || route[7] !== 'F8FFFFFF')
      || defaults[0].length < 11 || !/^eth[0-9]+$/u.test(defaults[0][0])
      || defaults[0][2] !== '01FB1EAC' || defaults[0][7] !== '00000000') fail();
    const reachApi = new Promise((resolve, reject) => {
      const socket = net.createConnection({ host: '172.30.252.2', port: 3443 }, () => {
        socket.destroy(); resolve();
      });
      socket.setTimeout(2000, () => socket.destroy(new Error('timeout')));
      socket.once('error', reject);
    });
    const rejectTcp = (host, port) => new Promise((resolve, reject) => {
      const socket = net.createConnection({ host, port }, () => {
        socket.destroy(); reject(new Error('unexpected isolated route'));
      });
      socket.setTimeout(2000, () => { socket.destroy(); resolve(); });
      socket.once('error', () => resolve());
    });
    const rejectExternalDns = dns.resolve4('example.com').then(fail, () => undefined);
    const rejectPostgresqlName = dns.lookup('postgresql').then(fail, () => undefined);
    Promise.all([
      reachApi,
      rejectTcp('172.30.253.2', 5432),
      rejectTcp('172.30.253.3', 3443),
      rejectPostgresqlName,
      rejectExternalDns,
    ])
      .then(() => process.stdout.write('LOCAL_PILOT_INGRESS_BOUNDARY_OK'), fail);
  `;
}

function capturedDocker(args) {
  const result = spawnSync('docker', args, {
    cwd: process.cwd(),
    env: process.env,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 30_000,
    maxBuffer: 256 * 1_024,
  });
  if (
    result.error !== undefined ||
    result.signal !== null ||
    result.status !== 0 ||
    typeof result.stdout !== 'string' ||
    typeof result.stderr !== 'string' ||
    result.stderr !== ''
  ) {
    fail();
  }
  return result.stdout;
}

function dockerAsync(args) {
  return new Promise((resolvePromise, rejectPromise) => {
    const child = spawn('docker', args, {
      cwd: process.cwd(),
      env: process.env,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const stdout = [];
    const stderr = [];
    let stdoutBytes = 0;
    let stderrBytes = 0;
    let settled = false;
    let timer;
    const reject = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      rejectPromise(new Error('docker command failed'));
    };
    child.stdout.on('data', (chunk) => {
      stdoutBytes += chunk.byteLength;
      if (stdoutBytes > 256 * 1_024) {
        child.kill('SIGKILL');
        reject();
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on('data', (chunk) => {
      stderrBytes += chunk.byteLength;
      if (stderrBytes > 256 * 1_024) {
        child.kill('SIGKILL');
        reject();
        return;
      }
      stderr.push(chunk);
    });
    child.once('error', reject);
    child.once('close', (code, signal) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const stderrText = Buffer.concat(stderr).toString('utf8');
      if (code !== 0 || signal !== null || stderrText !== '') {
        rejectPromise(new Error('docker command failed'));
        return;
      }
      resolvePromise(Buffer.concat(stdout).toString('utf8'));
    });
    timer = setTimeout(() => {
      child.kill('SIGKILL');
      reject();
    }, 30_000);
  });
}

function parseDockerJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    fail();
  }
}

function delay(milliseconds) {
  return new Promise((resolvePromise) => setTimeout(resolvePromise, milliseconds));
}

function sleepSync(milliseconds) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, milliseconds);
}

function fail() {
  const error = new Error('LOCAL_PILOT_NETWORK_BOUNDARY_FAILED');
  error.name = 'LocalPilotNetworkBoundaryError';
  throw error;
}

function redactFailure() {
  process.stderr.write('LOCAL_PILOT_NETWORK_BOUNDARY_FAILED\n');
  process.exit(1);
}
