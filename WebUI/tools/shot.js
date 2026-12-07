/* 实时截图：起一个无头 Chrome，等真实时间过去（动画、过渡都照常走），可选地按几个键，再截图。
   为什么不用 chrome --screenshot --virtual-time-budget：那种方式下 requestAnimationFrame 和 CSS 过渡
   几乎不往前走，截到的是动画刚开始的样子（设置页的液面会停在杯底）。
   Chrome 不在默认路径时设环境变量 CHROME_PATH。
   用法：node WebUI/tools/shot.js <url> <out.png> <等待毫秒> [动作1,动作2,...@每个动作后的等待毫秒]
   动作是按键名（ArrowLeft、e、Enter…）、鼠标移动 move:x:y、或鼠标拖动 drag:x1:y1:x2:y2（起点终点相同就是点一下）。
   最后会打印 window.__probe()（页面里有这个函数的话），用来在截图之外看一眼页面的状态。 */
const { spawn } = require('child_process');
const fs = require('fs');
const [url, out, waitMs, keySpec] = process.argv.slice(2);
const port = 9400 + Math.floor(Math.random() * 400);
const chrome = spawn(process.env.CHROME_PATH || 'C:/Program Files/Google/Chrome/Application/chrome.exe', ['--headless=new', '--disable-gpu', '--hide-scrollbars',
  '--allow-file-access-from-files', '--window-size=1920,1080', '--remote-debugging-port=' + port,
  '--user-data-dir=' + process.env.TEMP + '/wx_shot_profile_' + port, 'about:blank'], { stdio: 'ignore' });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
(async () => {
  let target;
  for (let i = 0; i < 50 && !target; i++) {
    await sleep(200);
    try { target = (await (await fetch('http://127.0.0.1:' + port + '/json')).json()).find((t) => t.type === 'page'); } catch (e) {}
  }
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let id = 0; const pending = {}; const logs = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pending[m.id]) { pending[m.id](m.result || m); }
    if (m.method === 'Runtime.exceptionThrown') { logs.push('EXCEPTION ' + JSON.stringify(m.params.exceptionDetails).slice(0, 400)); }
    if (m.method === 'Runtime.consoleAPICalled' && (m.params.type === 'error' || m.params.type === 'warning')) { logs.push(m.params.type + ' ' + m.params.args.map((a) => a.value || a.description).join(' ').slice(0, 300)); }
  };
  const send = (method, params) => new Promise((r) => { pending[++id] = r; ws.send(JSON.stringify({ id, method, params: params || {} })); });
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1920, height: 1080, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url });
  await sleep(+waitMs);
  if (keySpec) {
    const [keys, gap] = keySpec.split('@');
    for (const key of keys.split(',')) {
      /* move:x:y —— 只把鼠标移过去，不按。 */
      if (key.startsWith('move:')) {
        const [x, y] = key.slice(5).split(':').map(Number);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x, y });
        await sleep(+(gap || 120));
        continue;
      }

      /* drag:x1:y1:x2:y2 —— 按下、分十步拖过去、松开。坐标是页面像素（窗口是 1920x1080）。 */
      if (key.startsWith('drag:')) {
        const [x1, y1, x2, y2] = key.slice(5).split(':').map(Number);
        await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1, y: y1 });
        await send('Input.dispatchMouseEvent', { type: 'mousePressed', x: x1, y: y1, button: 'left', buttons: 1, clickCount: 1 });
        for (let i = 1; i <= 10; i++) {
          await send('Input.dispatchMouseEvent', { type: 'mouseMoved', x: x1 + (x2 - x1) * i / 10, y: y1 + (y2 - y1) * i / 10, button: 'left', buttons: 1 });
          await sleep(25);
        }
        await send('Input.dispatchMouseEvent', { type: 'mouseReleased', x: x2, y: y2, button: 'left', buttons: 0, clickCount: 1 });
        await sleep(+(gap || 120));
        continue;
      }

      const code = { ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Enter: 13, Escape: 27 }[key] || key.toUpperCase().charCodeAt(0);
      await send('Input.dispatchKeyEvent', { type: 'keyDown', key, windowsVirtualKeyCode: code });
      await send('Input.dispatchKeyEvent', { type: 'keyUp', key, windowsVirtualKeyCode: code });
      await sleep(+(gap || 120));
    }
  }
  const probe = await send('Runtime.evaluate', { expression: 'window.__probe ? JSON.stringify(window.__probe()) : ""', returnByValue: true });
  if (probe.result && probe.result.value) { console.log('probe ' + probe.result.value); }
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  fs.writeFileSync(out, Buffer.from(shot.data, 'base64'));
  console.log('saved ' + out + (logs.length ? '\n' + logs.join('\n') : '  (no console errors)'));
  ws.close(); chrome.kill();
  process.exit(0);
})().catch((e) => { console.error(e); chrome.kill(); process.exit(1); });
