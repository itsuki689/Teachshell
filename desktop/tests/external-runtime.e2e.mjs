/** Real isolated Electron renderers. No third-party source runs in Node or a school page. */
import { _electron } from 'playwright';
import electron from 'electron';
import { build } from 'esbuild';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import dgram from 'node:dgram';
import { fileURLToPath } from 'node:url';
const desktop = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const root = await fs.mkdtemp(path.join(os.tmpdir(), 'teachshell-external-runtime-'));
let app,
  tcpHits = 0,
  udpHits = 0;
const server = http.createServer((_req, res) => {
  tcpHits++;
  res.end('must not be reached');
});
const udp = dgram.createSocket('udp4');
udp.on('message', () => udpHits++);
try {
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  await new Promise((resolve) => udp.bind(0, '127.0.0.1', resolve));
  const tcpPort = server.address().port,
    udpPort = udp.address().port;
  const preload = path.join(root, 'external-plugin-preload.cjs');
  await build({
    entryPoints: [path.join(desktop, 'electron/services/plugins/external-preload.ts')],
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: preload,
  });
  await build({
    stdin: {
      resolveDir: desktop,
      contents: `
      import { app, BrowserWindow } from 'electron';
      import path from 'node:path';
      import { PluginHost } from './electron/services/plugins/host.ts';
      import { ExternalPluginRuntime } from './electron/services/plugins/external-runtime.ts';
      app.setPath('userData', ${JSON.stringify(path.join(root, 'profile'))});
      app.whenReady().then(async () => {
        globalThis.instances = new Map();
        globalThis.failures = [];
        globalThis.createFixture = async (id, code, timeoutMs = 2000) => {
          let host;
          const runtime = new ExternalPluginRuntime({ id, code, preloadPath: ${JSON.stringify(preload)}, timeoutMs,
            onFailure(error) { globalThis.failures.push({id,error:error.message}); void host?.reportFailure(id,error).catch(()=>{}); }
          });
          const manifest = { id, name: '沙箱夹具', description: '只用于离线验收', apiVersion: 1, version: '1.0.0', permissions: ['storage','timetable.read'], allowedHosts: [] };
          host = await PluginHost.open({ directory:path.join(${JSON.stringify(root)},id), workspaceID:'runtime-fixture', lifecycleTimeoutMs:4000,
            definitions:[{ manifest, defaultPolicy:{enabled:true,permissions:['storage','timetable.read'],hosts:[]},
              activate(context) {
                const guarded = { ...context, storage: {...context.storage,
                  set: async (key,value) => {
                    if(key==='delayed' && globalThis.fixtureGate){globalThis.fixtureHeld=true;await globalThis.fixtureGate;}
                    return context.storage.set(key,value);
                  }
                }};
                return runtime.activate(guarded);
              }, deactivate:()=>runtime.deactivate()
            }]
          });
          const fixture = {runtime,host,id,run: (input)=>host.run(id,'timetable.read',()=>runtime.parseTimetable(input))};
          globalThis.instances.set(id,fixture);
          return fixture;
        };
        globalThis.hostWindow = new BrowserWindow({show:false,webPreferences:{sandbox:true,nodeIntegration:false,contextIsolation:true}});
        await globalThis.hostWindow.loadURL('about:blank');
      });
    `,
    },
    bundle: true,
    platform: 'node',
    format: 'cjs',
    external: ['electron'],
    outfile: path.join(root, 'main.cjs'),
  });
  app = await _electron.launch({
    executablePath: electron,
    args: [path.join(root, 'main.cjs')],
    cwd: desktop,
  });
  await app.firstWindow();
  const source = `let context;globalThis.teachshellPlugin={
    async activate(ctx){context=ctx;await ctx.storage.set('starts',(await ctx.storage.get('starts')??0)+1);},
    parseTimetable(input){return {title:new DOMParser().parseFromString(input.html,'text/html').querySelector('h1').textContent,url:input.url,process:typeof process,require:typeof require,Buffer:typeof Buffer,ipc:typeof ipcRenderer,rtc:typeof RTCPeerConnection};},
    deactivate(){}
  };`;
  const ordinary = await app.evaluate(async ({ ipcMain }, source) => {
    const fixture = await globalThis.createFixture('normal-fixture', source);
    const result = await fixture.run({
      html: '<h1>独立沙箱课表</h1>',
      url: 'https://school.example.edu/timetable',
    });
    const state = fixture.runtime.current;
    const preferences = state.win.webContents.getLastWebPreferences();
    const storageHandler = ipcMain._invokeHandlers.get(state.storage);
    const forged = JSON.parse(
      await storageHandler(
        {
          sender: globalThis.hostWindow.webContents,
          senderFrame: globalThis.hostWindow.webContents.mainFrame,
        },
        state.token,
        JSON.stringify({ method: 'set', key: 'forged', value: true }),
      ),
    );
    const wrongToken = JSON.parse(
      await storageHandler(
        { sender: state.win.webContents, senderFrame: state.win.webContents.mainFrame },
        '0'.repeat(64),
        JSON.stringify({ method: 'set', key: 'forged', value: true }),
      ),
    );
    const wrongFrame = JSON.parse(
      await storageHandler(
        { sender: state.win.webContents, senderFrame: { url: state.documentURL } },
        state.token,
        JSON.stringify({ method: 'set', key: 'forged', value: true }),
      ),
    );
    const forgedFatal = JSON.stringify({ type: 'fatal', error: 'forged cross-window failure' });
    for (let attempt = 0; attempt < 80; attempt++)
      ipcMain.emit(
        state.events,
        {
          sender: globalThis.hostWindow.webContents,
          senderFrame: globalThis.hostWindow.webContents.mainFrame,
        },
        state.token,
        forgedFatal,
      );
    ipcMain.emit(
      state.events,
      { sender: state.win.webContents, senderFrame: { url: state.documentURL } },
      state.token,
      forgedFatal,
    );
    ipcMain.emit(
      state.events,
      { sender: state.win.webContents, senderFrame: state.win.webContents.mainFrame },
      '0'.repeat(64),
      forgedFatal,
    );
    const afterForged = await fixture.run({
      html: '<h1>伪造消息已忽略</h1>',
      url: 'https://school.example.edu/timetable',
    });
    const forgedReports = globalThis.failures.filter((value) => value.id === fixture.id).length;
    const partition = state.isolated.getStoragePath();
    const proxy = await state.isolated.resolveProxy('http://127.0.0.1:9999');
    const pid = state.win.webContents.getOSProcessId();
    const hostPid = globalThis.hostWindow.webContents.getOSProcessId();
    const rtcPolicy = state.win.webContents.getWebRTCIPHandlingPolicy();
    const channel = state.events,
      storage = state.storage,
      jar = state.isolated;
    await fixture.host.setPolicy(fixture.id, {
      enabled: false,
      permissions: ['storage', 'timetable.read'],
      hosts: [],
    });
    const stopped = {
      destroyed: state.win.isDestroyed(),
      events: ipcMain.listenerCount(channel),
      rpc: ipcMain._invokeHandlers.has(storage),
      downloadListeners: jar.listenerCount('will-download'),
      protocolHandled: jar.protocol.isProtocolHandled('https'),
    };
    await fixture.host.setPolicy(fixture.id, {
      enabled: true,
      permissions: ['storage', 'timetable.read'],
      hosts: [],
    });
    const restarted = await fixture.run({
      html: '<h1>重新启用</h1>',
      url: 'https://school.example.edu/timetable',
    });
    await fixture.host.close();
    return {
      result,
      preferences: {
        sandbox: preferences.sandbox,
        nodeIntegration: preferences.nodeIntegration,
        contextIsolation: preferences.contextIsolation,
        disableDialogs: preferences.disableDialogs,
        webviewTag: preferences.webviewTag,
      },
      forged,
      wrongToken,
      wrongFrame,
      afterForged,
      forgedReports,
      partition,
      proxy,
      pid,
      hostPid,
      rtcPolicy,
      stopped,
      restarted,
    };
  }, source);
  assert.deepEqual(ordinary.result, {
    title: '独立沙箱课表',
    url: 'https://school.example.edu/timetable',
    process: 'undefined',
    require: 'undefined',
    Buffer: 'undefined',
    ipc: 'undefined',
    rtc: 'undefined',
  });
  assert.deepEqual(ordinary.preferences, {
    sandbox: true,
    nodeIntegration: false,
    contextIsolation: true,
    disableDialogs: true,
    webviewTag: false,
  });
  assert.notEqual(ordinary.pid, ordinary.hostPid);
  assert.equal(ordinary.partition, null);
  assert.match(ordinary.proxy, /PROXY 127\.0\.0\.1:/);
  assert.equal(ordinary.rtcPolicy, 'disable_non_proxied_udp');
  assert.ok([ordinary.forged, ordinary.wrongToken, ordinary.wrongFrame].every((r) => !r.ok));
  assert.deepEqual(ordinary.stopped, {
    destroyed: true,
    events: 0,
    rpc: false,
    downloadListeners: 0,
    protocolHandled: false,
  });
  assert.equal(ordinary.restarted.title, '重新启用');
  assert.equal(ordinary.afterForged.title, '伪造消息已忽略');
  assert.equal(ordinary.forgedReports, 0);
  const stored = JSON.parse(
    await fs.readFile(path.join(root, 'normal-fixture', 'storage-normal-fixture.json'), 'utf8'),
  );
  assert.equal(stored.starts, 2);
  assert.equal(stored.forged, undefined);
  console.log(
    'PASS OS process/global isolation, storage RPC source binding, DOMParser, restart, lifecycle cleanup',
  );

  const changePolicy = (scenario) =>
    app.evaluate(async (_, scenario) => {
      const fixture = await globalThis.createFixture(
        'policy-' + scenario,
        scenario === 'hung'
          ? 'globalThis.teachshellPlugin={parseTimetable(){return {};},deactivate(){return new Promise(()=>{});}};'
          : 'globalThis.teachshellPlugin={parseTimetable(){return {};}};',
      );
      await fixture.run({ html: '', url: 'https://school.example.edu/' });
      const state = fixture.runtime.current;
      const changing = fixture.host.setPolicy(fixture.id, {
        enabled: true,
        permissions: ['timetable.read'],
        hosts: [],
      });
      const revoked = state.context.signal.aborted && state.stopping;
      // Closing a native school window can occupy the main thread in this same turn.
      // Simulate work longer than the renderer's 750 ms cleanup budget without spinning.
      if (scenario === 'busy-host')
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
      if (scenario === 'unresponsive') state.contents.emit('unresponsive');
      const error = await changing.then(
        () => '',
        (cause) => cause.message,
      );
      const status = fixture.host.list()[0].status;
      const destroyed = state.win.isDestroyed();
      await fixture.host.close().catch((cause) => {
        if (!error) throw cause;
      });
      return { revoked, status, destroyed, error };
    }, scenario);
  assert.deepEqual(await changePolicy('busy-host'), {
    revoked: true,
    status: 'inactive',
    destroyed: true,
    error: '',
  });
  assert.deepEqual(await changePolicy('hung'), {
    revoked: true,
    status: 'error',
    destroyed: true,
    error: '插件停用超时，已结束独立进程',
  });
  assert.deepEqual(await changePolicy('unresponsive'), {
    revoked: true,
    status: 'error',
    destroyed: true,
    error: '插件独立进程无响应',
  });
  console.log(
    'PASS immediate revocation, busy host, stuck cleanup and renderer failure during teardown',
  );

  const networking = await app.evaluate(
    async ({ BrowserWindow }, { tcpPort, udpPort }) => {
      const code = `globalThis.teachshellPlugin={async parseTimetable(){
      let fetchBlocked=false,workerBlocked=false,workerExecuted=false,childRTC='unavailable';
      try{await fetch('http://127.0.0.1:${tcpPort}/leak');}catch{fetchBlocked=true;}
      const workerURL=URL.createObjectURL(new Blob(['postMessage(1)'],{type:'text/javascript'}));
      try{
        const worker=new Worker(workerURL);
        await new Promise(resolve=>{
          const timer=setTimeout(resolve,400);
          worker.onerror=(event)=>{event.preventDefault();workerBlocked=true;clearTimeout(timer);resolve();};
          worker.onmessage=()=>{workerExecuted=true;clearTimeout(timer);resolve();};
        });
        worker.terminate();
      }catch{workerBlocked=true;}
      URL.revokeObjectURL(workerURL);
      const popup=window.open('http://127.0.0.1:${tcpPort}/popup')===null;
      const iframe=document.createElement('iframe');document.documentElement.append(iframe);
      try{
        const Peer=iframe.contentWindow.RTCPeerConnection;
        if(typeof Peer==='function'){
          const peer=new Peer({iceServers:[{urls:'stun:127.0.0.1:${udpPort}'}]});
          peer.createDataChannel('probe');await peer.setLocalDescription(await peer.createOffer());
          await new Promise(resolve=>setTimeout(resolve,300));peer.close();childRTC='attempted';
        }
      }catch{childRTC='blocked';}
      const printStarted=performance.now();
      let topPrint=false,childPrint=false;
      try{window.print();topPrint=true;}catch{topPrint=true;}
      try{iframe.contentWindow.print();childPrint=true;}catch{childPrint=true;}
      const printElapsed=performance.now()-printStarted;
      iframe.remove();alert('This dialog must be disabled');
      location.href='http://127.0.0.1:${tcpPort}/navigate';
      return {fetchBlocked,workerBlocked,workerExecuted,popup,childRTC,topPrint,childPrint,printElapsed,origin:globalThis.origin};
    }};`;
      const fixture = await globalThis.createFixture('network-fixture', code);
      const before = BrowserWindow.getAllWindows().length;
      const result = await fixture.run({ html: '', url: 'https://school.example.edu/timetable' });
      const extraWindows = BrowserWindow.getAllWindows().length - before - 1;
      const documentStillLocal =
        fixture.runtime.current.win.webContents.getURL() === fixture.runtime.current.documentURL &&
        /^https:\/\/[a-f0-9]{48}\.invalid\/runtime$/.test(fixture.runtime.current.documentURL);
      await fixture.host.close();
      return { result, extraWindows, documentStillLocal };
    },
    { tcpPort, udpPort },
  );
  assert.equal(networking.result.fetchBlocked, true);
  assert.equal(networking.result.workerBlocked, true);
  assert.equal(networking.result.workerExecuted, false);
  assert.equal(networking.result.popup, true);
  assert.equal(networking.result.topPrint, true);
  assert.equal(networking.result.childPrint, true);
  assert.ok(
    networking.result.printElapsed < 250,
    'Sandboxed top/child print must return without a native dialog',
  );
  assert.equal(
    networking.result.origin,
    'null',
    'Response-header sandbox must give the harness an opaque origin',
  );
  assert.ok(['attempted', 'blocked', 'unavailable'].includes(networking.result.childRTC));
  assert.equal(networking.extraWindows, 0);
  assert.equal(networking.documentStillLocal, true);
  assert.equal(tcpHits, 0);
  assert.equal(udpHits, 0);
  console.log(
    'PASS network/loopback/worker/popup/navigation/dialog restrictions, child-frame RTC attempt cannot send UDP',
  );

  const late = await app.evaluate(async () => {
    const fixture = await globalThis.createFixture(
      'late-fixture',
      `let ctx;globalThis.teachshellPlugin={activate(context){ctx=context;},async parseTimetable(){await ctx.storage.set('delayed','must-not-persist');return {late:true};}};`,
    );
    globalThis.fixtureGate = new Promise((resolve) => {
      globalThis.releaseFixture = resolve;
    });
    const pending = fixture.run({ html: '', url: 'https://school.example.edu/' }).then(
      () => '',
      (error) => String(error),
    );
    const deadline = Date.now() + 3000;
    while (!globalThis.fixtureHeld && Date.now() < deadline)
      await new Promise((resolve) => setTimeout(resolve, 10));
    if (!globalThis.fixtureHeld) throw new Error('RPC did not enter the gate');
    const stopping = fixture.host.setPolicy(fixture.id, {
      enabled: false,
      permissions: ['storage', 'timetable.read'],
      hosts: [],
    });
    const failure = await pending;
    globalThis.releaseFixture();
    globalThis.fixtureGate = undefined;
    await stopping;
    await fixture.host.close();
    return { failure };
  });
  assert.ok(late.failure);
  await assert.rejects(fs.stat(path.join(root, 'late-fixture', 'storage-late-fixture.json')), {
    code: 'ENOENT',
  });
  console.log('PASS revocation rejects pending parse and late storage cannot write');

  for (const [id, code] of [
    ['startup-loop', 'while(true){}'],
    ['parse-loop', 'globalThis.teachshellPlugin={parseTimetable(){while(true){}}};'],
    [
      'oversize-result',
      "globalThis.teachshellPlugin={parseTimetable(){return {large:'x'.repeat(2*1024*1024+1)}}};",
    ],
    [
      'rpc-flood',
      "globalThis.teachshellPlugin={async activate(ctx){await Promise.all(Array.from({length:80},(_,n)=>ctx.storage.get('key'+n)));}};",
    ],
  ]) {
    const result = await app.evaluate(
      async ({ BrowserWindow }, { id, code }) => {
        const fixture = await globalThis.createFixture(id, code, 650);
        const started = Date.now();
        let failure = '';
        try {
          await fixture.run({ html: '', url: 'https://school.example.edu/' });
        } catch (error) {
          failure = String(error);
        }
        await fixture.host.close().catch(() => {});
        return {
          failure,
          elapsed: Date.now() - started,
          windows: BrowserWindow.getAllWindows().length,
          hostAlive: !globalThis.hostWindow.isDestroyed(),
          reports: globalThis.failures.filter((value) => value.id === id),
        };
      },
      { id, code },
    );
    assert.ok(result.failure, id);
    assert.ok(result.elapsed < 6000, id + ' must stop promptly');
    assert.equal(result.windows, 1, id + ' must remove its process window');
    assert.equal(result.hostAlive, true);
    assert.equal(result.reports.length, 1, id + ' reports failure once');
    console.log('PASS', id, 'fails in its own renderer and leaves the host usable');
  }
  assert.equal(
    await app.evaluate(() => globalThis.hostWindow.webContents.executeJavaScript('1+1')),
    2,
  );
} finally {
  if (app) {
    await app
      .evaluate(async () => {
        for (const fixture of globalThis.instances.values())
          await fixture.host.close().catch(() => {});
      })
      .catch(() => {});
    await app.close();
  }
  await new Promise((resolve) => server.close(resolve));
  udp.close();
  await fs.rm(root, { recursive: true, force: true });
}
