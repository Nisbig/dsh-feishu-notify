/**
 * 内置设置页：纯 HTML/CSS/JS，无构建、无外部资源（不联网也能打开）。
 * @module dsh-feishu-notify/settings-page
 */

const STYLE = `
:root{color-scheme:dark light}
*{box-sizing:border-box}
body{margin:0;padding:28px 20px 60px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#14161a;color:#e6e8eb}
.wrap{max-width:760px;margin:0 auto}
h1{font-size:20px;margin:0 0 6px;font-weight:600}
.sub{color:#8b929c;font-size:13px;margin:0 0 22px}
.card{background:#1b1e23;border:1px solid #272b32;border-radius:12px;padding:20px;margin-bottom:16px}
.card h2{font-size:14px;margin:0 0 14px;font-weight:600;color:#c9ced6}
label{display:block;font-size:13px;color:#a7aeb8;margin:0 0 6px}
input[type=text],input[type=password],input[type=number],select{width:100%;padding:9px 11px;background:#121417;border:1px solid #2d323b;border-radius:8px;color:#e6e8eb;font:inherit;outline:none}
input:focus,select:focus{border-color:#4c8dd8;box-shadow:0 0 0 3px rgba(76,141,216,.15)}
.row{margin-bottom:16px}
.hint{color:#757c86;font-size:12px;margin:6px 0 0}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border:1px solid #2d323b;border-radius:999px;cursor:pointer;font-size:13px;color:#a7aeb8;user-select:none}
.chip input{accent-color:#4c8dd8;margin:0}
.chip.on{border-color:#3f6f9e;color:#dce6f3;background:#1d2530}
.actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
button{padding:9px 16px;border-radius:8px;border:1px solid #2d323b;background:#22262d;color:#e6e8eb;font:inherit;cursor:pointer}
button:hover{border-color:#3a4049}
button.primary{background:#2f6fb5;border-color:#2f6fb5;color:#fff}
button.primary:hover{background:#3a7fc9}
button:disabled{opacity:.55;cursor:not-allowed}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid #2d323b;color:#a7aeb8}
.pill.ok{border-color:#2f6d4a;color:#7fd6a1}
.pill.warn{border-color:#6d5324;color:#e3b567}
.pill.bad{border-color:#6d2f2f;color:#e88b8b}
#status{margin-top:14px;font-size:13px;min-height:20px;color:#9aa2ad;white-space:pre-wrap}
#status.ok{color:#7fd6a1}
#status.bad{color:#e88b8b}
pre{background:#0f1114;border:1px solid #23272e;border-radius:8px;padding:12px;font-size:12px;line-height:1.55;max-height:280px;overflow:auto;margin:0;color:#9aa2ad;white-space:pre-wrap;word-break:break-all}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.foot{color:#666d77;font-size:12px;margin-top:22px;text-align:center}
a{color:#4c8dd8}
`

/**
 * 渲染设置页。
 * @param options - token（防跨站提交）、version、uiPrefix、hasWebServer。
 * @returns 完整 HTML 文本。
 */
export function renderSettingsPage({ token, version, uiPrefix }) {
  const html = [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta name="feishu-notify-token" content="${token}">`,
    '<title>飞书任务完成通知</title>',
    `<style>${STYLE}</style></head><body><div class="wrap">`,
    '<h1>飞书任务完成通知</h1>',
    `<p class="sub">DSH 每轮对话结束时把结果推到飞书群 · <span class="mono">dsh-feishu-notify ${version}</span> · <span id="health" class="pill">检查中…</span></p>`,
    '<div class="card">',
    '<h2>机器人</h2>',
    '<div class="row"><label for="webhook">Webhook 地址</label>',
    '<input id="webhook" type="text" placeholder="https://open.feishu.cn/open-apis/bot/v2/hook/xxxxxxxx">',
    '<p class="hint">飞书群 → 设置 → 群机器人 → 添加机器人 → 自定义机器人 → 复制 webhook 地址。可填多个，用英文逗号分隔。</p></div>',
    '<div class="row"><label for="secret">签名校验密钥</label>',
    '<input id="secret" type="password" placeholder="未设置；已设置时留空表示不修改" autocomplete="off">',
    '<p class="hint">机器人开了「签名校验」才需要填。</p></div>',
    '<div class="actions"><button class="primary" id="test">发送测试卡片</button>',
    '<span class="hint" style="margin:0">测试会用当前填写的地址，不会保存</span></div>',
    '</div>',
    '<div class="card">',
    '<h2>通知规则</h2>',
    '<div class="row"><label>触发的事件</label><div class="chips" id="events"></div>',
    '<p class="hint">completed=正常完成，error=出错，blocked=受阻；aborted/interrupted 是被你手动中断，一般不用勾。</p></div>',
    '<div class="row"><label>需要你处理的提醒</label><div class="chips">',
    '<label class="chip" id="chipApprovals"><input type="checkbox" id="notifyApprovals">审批请求</label>',
    '<label class="chip" id="chipQuestions"><input type="checkbox" id="notifyUserQuestions">Agent 提问</label>',
    '<label class="chip" id="chipGoal"><input type="checkbox" id="notifyGoalBlocked">目标受阻</label>',
    '</div><p class="hint">Agent 停下来等你确认 / 回答时也会推一条；这三类不受「最短耗时」限制。</p></div>',
    '<div class="grid">',
    '<div><label for="format">消息样式</label><select id="format"><option value="card">交互卡片</option><option value="text">纯文本</option></select></div>',
    '<div><label for="minDurationMs">最短耗时（毫秒）</label><input id="minDurationMs" type="number" min="0" step="1000" placeholder="0"></div>',
    '<div><label for="maxChars">最终回答截断长度</label><input id="maxChars" type="number" min="40" max="4000" step="20"></div>',
    '<div><label for="titlePrefix">标题前缀</label><input id="titlePrefix" type="text" placeholder="DSH"></div>',
    '</div></div>',
    '<div class="card">',
    '<h2>保存</h2>',
    '<div class="actions"><button class="primary" id="save">保存并生效</button><button id="reload">放弃修改</button></div>',
    '<p class="hint">保存写入当前 profile 的 <span class="mono">cordis.patch.yml</span>，由 HMR 即时重载，无需重启。</p>',
    '<p class="hint mono" id="compat"></p>',
    '<div id="status"></div>',
    '</div>',
    '<div class="card"><h2>最近发送日志 <button id="refreshLog" style="float:right;padding:4px 10px;font-size:12px">刷新</button></h2><pre id="log" class="mono">加载中…</pre></div>',
    '<p class="foot">配置页地址 <span class="mono">' + uiPrefix + '</span> · 仅本机回环地址可访问</p>',
    '</div>',
    `<script>${SCRIPT}</script></body></html>`,
  ].join('\n')
  return html
}

const SCRIPT = `
(function () {
  var token = document.querySelector('meta[name="feishu-notify-token"]').content;
  var base = location.pathname.replace(/\\/+$/, '');
  var $ = function (id) { return document.getElementById(id); };
  var eventKinds = ['completed', 'error', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked'];
  var labels = { completed: '完成', error: '出错', blocked: '受阻', aborted: '已中止', 'max-tokens': '超长', interrupted: '被中断', forked: '已分叉' };
  var state = null;

  function setStatus(text, kind) {
    var node = $('status');
    node.textContent = text;
    node.className = kind || '';
  }

  function headers() {
    return { 'Content-Type': 'application/json', 'x-feishu-notify-token': token };
  }

  function renderChips(selected) {
    var box = $('events');
    box.innerHTML = '';
    eventKinds.forEach(function (kind) {
      var label = document.createElement('label');
      label.className = 'chip' + (selected.indexOf(kind) >= 0 ? ' on' : '');
      var input = document.createElement('input');
      input.type = 'checkbox';
      input.value = kind;
      input.checked = selected.indexOf(kind) >= 0;
      input.addEventListener('change', function () {
        label.classList.toggle('on', input.checked);
      });
      label.appendChild(input);
      label.appendChild(document.createTextNode(labels[kind] || kind));
      box.appendChild(label);
    });
  }

  function readForm() {
    var events = [];
    document.querySelectorAll('#events input:checked').forEach(function (input) { events.push(input.value); });
    var webhooks = $('webhook').value.split(',').map(function (item) { return item.trim(); }).filter(Boolean);
    return {
      webhook: webhooks,
      events: events,
      notifyApprovals: $('notifyApprovals').checked,
      notifyUserQuestions: $('notifyUserQuestions').checked,
      notifyGoalBlocked: $('notifyGoalBlocked').checked,
      format: $('format').value,
      minDurationMs: Number($('minDurationMs').value || 0),
      maxChars: Number($('maxChars').value || 400),
      titlePrefix: $('titlePrefix').value || 'DSH'
    };
  }

  function fill(page) {
    state = page;
    $('webhook').value = (page.config.webhook || []).join(', ');
    $('format').value = page.config.format;
    $('minDurationMs').value = page.config.minDurationMs;
    $('maxChars').value = page.config.maxChars;
    $('titlePrefix').value = page.config.titlePrefix;
    $('secret').placeholder = page.config.secretSet ? '已设置（留空=不修改）' : '未设置';
    renderChips(page.config.events || []);
    var toggles = [
      ['notifyApprovals', 'chipApprovals'],
      ['notifyUserQuestions', 'chipQuestions'],
      ['notifyGoalBlocked', 'chipGoal']
    ];
    toggles.forEach(function (pair) {
      var input = $(pair[0]);
      input.checked = page.config[pair[0]] === true;
      $(pair[1]).classList.toggle('on', input.checked);
    });
    var health = $('health');
    var count = (page.config.webhook || []).length;
    health.textContent = count > 0 ? ('已配置 ' + count + ' 个机器人') : '未配置机器人';
    health.className = 'pill ' + (count > 0 ? 'ok' : 'warn');
    if (page.saveSupported === false) {
      setStatus('当前环境既没有 config-editor 也定位不到 patch 文件，无法从这里保存；请直接编辑 cordis.patch.yml。', 'bad');
      $('save').disabled = true;
    }
    if (page.compat) {
      var compat = page.compat;
      var missing = Object.keys(compat.services || {}).filter(function (key) { return !compat.services[key]; });
      $('compat').textContent = '自检：node ' + compat.node + ' · 保存方式 ' + compat.saveMode +
        (missing.length ? ' · 缺少 ' + missing.join('/') : ' · 可选服务齐全');
    }
  }

  function loadLog() {
    fetch(base + '/api/log', { headers: { 'x-feishu-notify-token': token } })
      .then(function (response) { return response.json(); })
      .then(function (data) {
        $('log').textContent = (data.lines && data.lines.length) ? data.lines.join('\\n') : '（还没有发送记录）';
      })
      .catch(function (error) { $('log').textContent = '读取失败：' + error.message; });
  }

  function loadState() {
    fetch(base + '/api/state', { headers: { 'x-feishu-notify-token': token } })
      .then(function (response) { return response.json(); })
      .then(fill)
      .catch(function (error) { setStatus('读取配置失败：' + error.message, 'bad'); });
  }

  $('save').addEventListener('click', function () {
    var body = readForm();
    var secret = $('secret').value.trim();
    if (secret) body.secret = secret;
    setStatus('保存中…');
    fetch(base + '/api/save', { method: 'POST', headers: headers(), body: JSON.stringify(body) })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || ('HTTP ' + (result.data.status || '')));
        setStatus('已保存，配置正在热重载，页面即将刷新…', 'ok');
        setTimeout(function () { location.reload(); }, 900);
      })
      .catch(function (error) { setStatus('保存失败：' + error.message, 'bad'); });
  });

  $('test').addEventListener('click', function () {
    var body = readForm();
    var secret = $('secret').value.trim();
    if (secret) body.secret = secret;
    if (!body.webhook.length) { setStatus('请先填写 webhook 地址。', 'bad'); return; }
    setStatus('发送中…');
    fetch(base + '/api/test', { method: 'POST', headers: headers(), body: JSON.stringify(body) })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        setStatus('测试卡片已发送：' + (result.data.body || 'success') + '\\n去飞书群里看看。', 'ok');
        loadLog();
      })
      .catch(function (error) { setStatus('发送失败：' + error.message, 'bad'); loadLog(); });
  });

  $('reload').addEventListener('click', function () { location.reload(); });
  $('refreshLog').addEventListener('click', loadLog);

  [['notifyApprovals', 'chipApprovals'], ['notifyUserQuestions', 'chipQuestions'], ['notifyGoalBlocked', 'chipGoal']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () {
      $(pair[1]).classList.toggle('on', $(pair[0]).checked);
    });
  });

  loadState();
  loadLog();
})();
`