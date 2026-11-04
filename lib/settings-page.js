/**
 * 内置设置页：纯 HTML/CSS/JS，无构建、无外部资源（不联网也能打开）。
 * 渠道表单按 `/api/state` 返回的 `channelDefs` 动态渲染。
 * @module dsh-feishu-notify/settings-page
 */

const STYLE = `
:root{color-scheme:dark light}
*{box-sizing:border-box}
body{margin:0;padding:28px 20px 60px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#14161a;color:#e6e8eb}
.wrap{max-width:800px;margin:0 auto}
h1{font-size:20px;margin:0 0 6px;font-weight:600}
.sub{color:#8b929c;font-size:13px;margin:0 0 22px}
.card{background:#1b1e23;border:1px solid #272b32;border-radius:12px;padding:20px;margin-bottom:16px}
.card h2{font-size:14px;margin:0 0 14px;font-weight:600;color:#c9ced6}
label{display:block;font-size:13px;color:#a7aeb8;margin:0 0 6px}
input[type=text],input[type=password],input[type=number],select{width:100%;padding:9px 11px;background:#121417;border:1px solid #2d323b;border-radius:8px;color:#e6e8eb;font:inherit;outline:none}
input:focus,select:focus{border-color:#4c8dd8;box-shadow:0 0 0 3px rgba(76,141,216,.15)}
.row{margin-bottom:14px}
.hint{color:#757c86;font-size:12px;margin:6px 0 0}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.chips{display:flex;flex-wrap:wrap;gap:8px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border:1px solid #2d323b;border-radius:999px;cursor:pointer;font-size:13px;color:#a7aeb8;user-select:none}
.chip input{accent-color:#4c8dd8;margin:0}
.chip.on{border-color:#3f6f9e;color:#dce6f3;background:#1d2530}
.channel{border:1px solid #272b32;border-radius:10px;padding:14px;margin-bottom:12px;background:#191c21}
.channelHead{display:flex;align-items:center;gap:10px}
.channelHead input{accent-color:#4c8dd8;width:16px;height:16px;margin:0}
.channelLabel{font-size:14px;font-weight:600;color:#dfe4ea;margin:0;cursor:pointer}
.channelHead .docs{margin-left:auto;font-size:12px;color:#4c8dd8;text-decoration:none}
.channelBody{margin-top:12px;padding-top:12px;border-top:1px solid #23272e}
.channelBody .row:last-child{margin-bottom:0}
.channelNote{margin:8px 0 0;line-height:1.5}
.envBadge{display:inline-block;margin-left:8px;padding:1px 7px;border-radius:999px;border:1px solid #3f6f9e;color:#9cc4ea;font-size:11px;vertical-align:middle}
.actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center}
button{padding:9px 16px;border-radius:8px;border:1px solid #2d323b;background:#22262d;color:#e6e8eb;font:inherit;cursor:pointer}
button:hover{border-color:#3a4049}
button.primary{background:#2f6fb5;border-color:#2f6fb5;color:#fff}
button.primary:hover{background:#3a7fc9}
button:disabled{opacity:.55;cursor:not-allowed}
.pill{display:inline-flex;align-items:center;gap:6px;font-size:12px;padding:3px 10px;border-radius:999px;border:1px solid #2d323b;color:#a7aeb8}
.pill.ok{border-color:#2f6d4a;color:#7fd6a1}
.pill.warn{border-color:#6d5324;color:#e3b567}
#status{margin-top:14px;font-size:13px;min-height:20px;color:#9aa2ad;white-space:pre-wrap}
#status.ok{color:#7fd6a1}
#status.bad{color:#e88b8b}
pre{background:#0f1114;border:1px solid #23272e;border-radius:8px;padding:12px;font-size:12px;line-height:1.55;max-height:300px;overflow:auto;margin:0;color:#9aa2ad;white-space:pre-wrap;word-break:break-all}
.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.foot{color:#666d77;font-size:12px;margin-top:22px;text-align:center}
a{color:#4c8dd8}
`

/**
 * 渲染设置页。
 * @param options - token、version、uiPrefix。
 * @returns 完整 HTML 文本。
 */
export function renderSettingsPage({ token, version, uiPrefix }) {
  return [
    '<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width,initial-scale=1">',
    `<meta name="feishu-notify-token" content="${token}">`,
    '<title>任务通知 · 多渠道推送</title>',
    `<style>${STYLE}</style></head><body><div class="wrap">`,
    '<h1>任务通知 · 多渠道推送</h1>',
    `<p class="sub"><span class="mono">dsh-feishu-notify ${version}</span> · <span id="health" class="pill">检查中…</span></p>`,
    '<div class="card"><h2>推送渠道</h2><div id="channels">加载中…</div>',
    '<p class="hint">每个渠道独立开关、独立配置；勾选后填好地址即可，互不影响。密钥类字段保存后不会再回显。</p></div>',
    '<div class="card"><h2>环境变量（.env）</h2><div id="env">加载中…</div>',
    '<p class="hint">把 webhook / 密钥写进 <span class="mono">~/.dsh/dsh-feishu-notify.env</span>（或 <span class="mono">~/.dsh/.env</span>）可以避免它们落进 profile 的 patch；被接管的字段在下面会锁定，保存时也不会写回 YAML。</p></div>',
    '<div class="card"><h2>接收指令（飞书 → DSH）</h2>',
    '<div class="row"><div class="chips">',
    '<label class="chip" id="chipInboundEnabled"><input type="checkbox" id="inboundEnabled">启用</label>',
    '<label class="chip" id="chipInboundDryRun"><input type="checkbox" id="inboundDryRun">dry-run（只记录不执行）</label>',
    '<label class="chip" id="chipInboundRequirePrefix"><input type="checkbox" id="inboundRequirePrefix">需要前缀（关掉=直发）</label>',
    '</div></div>',
    '<div class="grid">',
    '<div><label for="inboundMode">接收方式</label><select id="inboundMode">',
    '<option value="ws">长连接（推荐，无需公网）</option><option value="webhook">公网回调</option></select></div>',
    '<div><label for="inboundPrefix">指令前缀</label><input id="inboundPrefix" type="text" placeholder="#dsh"></div>',
    '<div><label for="inboundSession">指令交给哪个会话</label><select id="inboundSession"></select></div>',
    '<div><label for="inboundMax">每分钟上限</label><input id="inboundMax" type="number" min="1" max="120"></div>',
    '</div>',
    '<div class="row"><label for="inboundChats">允许的会话 chat_id（群或私聊，逗号分隔）</label><input id="inboundChats" type="text" placeholder="oc_xxx, oc_yyy"></div>',
    '<div class="row"><label for="inboundUsers">允许的用户 open_id（建议只填自己）</label><input id="inboundUsers" type="text" placeholder="ou_xxx"></div>',
    '<p class="hint" id="inboundHint"></p></div>',
    '<div class="card"><h2>通知规则</h2>',
    '<div class="row"><label>触发的事件</label><div class="chips" id="events"></div>',
    '<p class="hint">completed=正常完成，error=出错，blocked=受阻；aborted/interrupted 是被你手动中断，一般不用勾。</p></div>',
    '<div class="row"><label>需要你处理的提醒</label><div class="chips">',
    '<label class="chip" id="chipApprovals"><input type="checkbox" id="notifyApprovals">审批请求</label>',
    '<label class="chip" id="chipQuestions"><input type="checkbox" id="notifyUserQuestions">Agent 提问</label>',
    '<label class="chip" id="chipGoal"><input type="checkbox" id="notifyGoalBlocked">目标受阻</label>',
    '</div><p class="hint">Agent 停下来等你确认 / 回答时也会推一条；这三类不受「最短耗时」限制。</p></div>',
    '<div class="grid">',
    '<div><label for="format">消息样式</label><select id="format"><option value="card">富文本（卡片/Markdown/embed）</option><option value="text">纯文本</option></select></div>',
    '<div><label for="minDurationMs">最短耗时（毫秒）</label><input id="minDurationMs" type="number" min="0" step="1000" placeholder="0"></div>',
    '<div><label for="maxChars">最终回答截断长度（0 = 不截断）</label><input id="maxChars" type="number" min="0" max="20000" step="20" placeholder="0"></div>',
    '<div><label for="titlePrefix">标题前缀</label><input id="titlePrefix" type="text" placeholder="DSH"></div>',
    '</div></div>',
    '<div class="card"><h2>保存与测试</h2>',
    '<div class="actions"><button class="primary" id="save">保存并生效</button><button id="reload">放弃修改</button>',
    '<select id="testChannel" style="max-width:220px"></select><button id="test">发送测试消息</button></div>',
    '<p class="hint">保存写入当前 profile 的 <span class="mono">cordis.patch.yml</span>，由 HMR 即时重载；测试会用当前表单里的值，不会保存。</p>',
    '<p class="hint mono" id="compat"></p>',
    '<div id="status"></div></div>',
    '<div class="card"><h2>最近发送日志 <button id="refreshLog" style="float:right;padding:4px 10px;font-size:12px">刷新</button></h2><pre id="log" class="mono">加载中…</pre></div>',
    '<p class="foot">配置页地址 <span class="mono">' + uiPrefix + '</span> · 仅本机回环地址可访问</p>',
    '</div>',
    `<script>${SCRIPT}</script></body></html>`,
  ].join('\n')
}

const SCRIPT = `
(function () {
  var token = document.querySelector('meta[name="feishu-notify-token"]').content;
  var base = location.pathname.replace(/\\/+$/, '');
  var $ = function (id) { return document.getElementById(id); };
  var eventKinds = ['completed', 'error', 'blocked', 'aborted', 'max-tokens', 'interrupted', 'forked'];
  var eventLabels = { completed: '完成', error: '出错', blocked: '受阻', aborted: '已中止', 'max-tokens': '超长', interrupted: '被中断', forked: '已分叉' };
  var defs = [];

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
      input.addEventListener('change', function () { label.classList.toggle('on', input.checked); });
      label.appendChild(input);
      label.appendChild(document.createTextNode(eventLabels[kind] || kind));
      box.appendChild(label);
    });
  }

  function fieldId(def, field) { return 'f-' + def.id + '-' + field.key; }
  function toggleId(def) { return 'ch-' + def.id; }
  function bodyId(def) { return 'body-' + def.id; }

  function renderChannels(page) {
    defs = page.channelDefs || [];
    var overrides = (page.env && page.env.overrides) || {};
    var box = $('channels');
    box.innerHTML = '';
    defs.forEach(function (def) {
      var cfg = (page.config.channels || {})[def.id] || {};
      var wrap = document.createElement('div');
      wrap.className = 'channel';

      var head = document.createElement('div');
      head.className = 'channelHead';
      var toggle = document.createElement('input');
      toggle.type = 'checkbox';
      toggle.id = toggleId(def);
      toggle.checked = cfg.enabled === true;
      var label = document.createElement('label');
      label.className = 'channelLabel';
      label.htmlFor = toggle.id;
      label.textContent = def.label + (cfg.configured ? '' : '（未配置）');
      head.appendChild(toggle);
      head.appendChild(label);
      if (def.docs) {
        var link = document.createElement('a');
        link.className = 'docs';
        link.href = def.docs;
        link.target = '_blank';
        link.rel = 'noreferrer';
        link.textContent = '文档 ↗';
        head.appendChild(link);
      }
      wrap.appendChild(head);

      if (def.note) {
        var note = document.createElement('p');
        note.className = 'hint channelNote';
        note.textContent = def.note;
        wrap.appendChild(note);
      }

      var body = document.createElement('div');
      body.className = 'channelBody';
      body.id = bodyId(def);
      body.style.display = cfg.enabled === true ? '' : 'none';
      def.fields.forEach(function (field) {
        var row = document.createElement('div');
        row.className = 'row';
        var envVar = overrides['channels.' + def.id + '.' + field.key];
        var lab = document.createElement('label');
        lab.htmlFor = fieldId(def, field);
        lab.textContent = field.label;
        row.appendChild(lab);
        var input;
        if (field.type === 'boolean') {
          input = document.createElement('input');
          input.type = 'checkbox';
          input.checked = cfg[field.key] !== false;
        } else {
          input = document.createElement('input');
          input.type = field.type === 'password' ? 'password' : field.type === 'number' ? 'number' : 'text';
          if (field.type === 'list') input.value = (cfg[field.key] || []).join(', ');
          else if (field.type === 'password') input.placeholder = cfg[field.key + 'Set'] ? '已设置（留空=不修改）' : (field.placeholder || '');
          else input.value = cfg[field.key] === undefined || cfg[field.key] === null ? '' : String(cfg[field.key]);
          if (field.placeholder && field.type !== 'password') input.placeholder = field.placeholder;
        }
        input.id = fieldId(def, field);
        if (envVar) {
          input.disabled = true;
          input.placeholder = '由 ' + envVar + ' 提供';
          var badge = document.createElement('span');
          badge.className = 'envBadge';
          badge.textContent = '.env';
          badge.title = '此字段由环境变量 ' + envVar + ' 提供，保存时不会写回 YAML';
          row.appendChild(badge);
        }
        row.appendChild(input);
        body.appendChild(row);
      });
      wrap.appendChild(body);
      box.appendChild(wrap);

      toggle.addEventListener('change', function () {
        body.style.display = toggle.checked ? '' : 'none';
      });
    });
    renderTestOptions();
  }

  function renderTestOptions() {
    var select = $('testChannel');
    select.innerHTML = '';
    var all = document.createElement('option');
    all.value = '';
    all.textContent = '全部已启用渠道';
    select.appendChild(all);
    defs.forEach(function (def) {
      var option = document.createElement('option');
      option.value = def.id;
      option.textContent = def.label;
      select.appendChild(option);
    });
  }

  function readChannels() {
    var out = {};
    defs.forEach(function (def) {
      var cfg = { enabled: $(toggleId(def)).checked };
      def.fields.forEach(function (field) {
        var el = $(fieldId(def, field));
        if (field.type === 'boolean') cfg[field.key] = el.checked;
        else if (field.type === 'password') { if (el.value.trim() !== '') cfg[field.key] = el.value.trim(); }
        else if (field.type === 'list') cfg[field.key] = el.value.split(',').map(function (v) { return v.trim(); }).filter(Boolean);
        else if (field.type === 'number') cfg[field.key] = Number(el.value || 0);
        else cfg[field.key] = el.value.trim();
      });
      out[def.id] = cfg;
    });
    return out;
  }

  function readForm() {
    var events = [];
    document.querySelectorAll('#events input:checked').forEach(function (input) { events.push(input.value); });
    return {
      channels: readChannels(),
      events: events,
      notifyApprovals: $('notifyApprovals').checked,
      notifyUserQuestions: $('notifyUserQuestions').checked,
      notifyGoalBlocked: $('notifyGoalBlocked').checked,
      format: $('format').value,
      minDurationMs: Number($('minDurationMs').value || 0),
      maxChars: Number($('maxChars').value || 400),
      titlePrefix: $('titlePrefix').value || 'DSH',
      inbound: {
        enabled: $('inboundEnabled').checked,
        dryRun: $('inboundDryRun').checked,
        requirePrefix: $('inboundRequirePrefix').checked,
        mode: $('inboundMode').value,
        commandPrefix: $('inboundPrefix').value || '#dsh',
        maxPerMinute: Number($('inboundMax').value || 6),
        allowedChatIds: $('inboundChats').value.split(',').map(function (v) { return v.trim(); }).filter(Boolean),
        allowedUserIds: $('inboundUsers').value.split(',').map(function (v) { return v.trim(); }).filter(Boolean),
        sessionId: $('inboundSession').value || ''
      }
    };
  }

  function renderEnv(page) {
    var env = page.env || {};
    var overrides = env.overrides || {};
    var files = env.files || [];
    var box = $('env');
    box.innerHTML = '';

    var names = Object.keys(overrides).map(function (key) { return overrides[key]; });
    var head = document.createElement('p');
    head.className = 'hint';
    head.textContent = names.length
      ? ('生效中的变量（' + names.length + ' 个）：' + names.join(', '))
      : '没有读到 DSH_NOTIFY_* 变量，配置全部来自 cordis.patch.yml。';
    box.appendChild(head);

    if (files.length) {
      var list = document.createElement('p');
      list.className = 'hint mono';
      list.textContent = files.map(function (file) {
        return (file.exists ? '✓ ' : '· ') + file.path;
      }).join('\\n');
      list.style.whiteSpace = 'pre-line';
      box.appendChild(list);
    }

    var link = document.createElement('a');
    link.className = 'docs';
    link.href = base + '/api/env-template';
    link.target = '_blank';
    link.rel = 'noreferrer';
    link.textContent = '下载 .env 模板 ↗';
    box.appendChild(link);
  }

  function renderInbound(page) {
    var inbound = page.config.inbound || {};
    $('inboundEnabled').checked = inbound.enabled === true;
    $('inboundDryRun').checked = inbound.dryRun !== false;
    $('inboundRequirePrefix').checked = inbound.requirePrefix !== false;
    $('chipInboundEnabled').classList.toggle('on', inbound.enabled === true);
    $('chipInboundDryRun').classList.toggle('on', inbound.dryRun !== false);
    $('chipInboundRequirePrefix').classList.toggle('on', inbound.requirePrefix !== false);
    $('inboundPrefix').disabled = inbound.requirePrefix === false;
    $('inboundMode').value = inbound.mode === 'ws' ? 'ws' : 'webhook';
    $('inboundPrefix').value = inbound.commandPrefix || '#dsh';
    $('inboundMax').value = inbound.maxPerMinute || 6;
    $('inboundChats').value = (inbound.allowedChatIds || []).join(', ');
    $('inboundUsers').value = (inbound.allowedUserIds || []).join(', ');

    var select = $('inboundSession');
    select.innerHTML = '';
    var auto = document.createElement('option');
    auto.value = '';
    auto.textContent = '自动：最近一个会话';
    select.appendChild(auto);
    var sessions = page.sessions || [];
    sessions.forEach(function (session) {
      var option = document.createElement('option');
      option.value = session.id;
      option.textContent = session.id + (session.id === page.inboundTarget ? '（当前会自动选它）' : '') + (session.status ? ' [' + session.status + ']' : '');
      select.appendChild(option);
    });
    select.value = inbound.sessionId || '';

    var hint = $('inboundHint');
    if (inbound.sessionId) {
      hint.textContent = '指令固定交给 ' + inbound.sessionId;
    } else if (page.inboundTarget) {
      hint.textContent = '当前会自动交给最近一个会话：' + page.inboundTarget + '（想固定就选它）';
    } else {
      hint.textContent = '当前没有可写的会话，飞书指令会失败';
    }
  }

  function fill(page) {
    $('format').value = page.config.format;
    $('minDurationMs').value = page.config.minDurationMs;
    $('maxChars').value = page.config.maxChars;
    $('titlePrefix').value = page.config.titlePrefix;
    renderChips(page.config.events || []);
    [['notifyApprovals', 'chipApprovals'], ['notifyUserQuestions', 'chipQuestions'], ['notifyGoalBlocked', 'chipGoal']].forEach(function (pair) {
      var input = $(pair[0]);
      input.checked = page.config[pair[0]] === true;
      $(pair[1]).classList.toggle('on', input.checked);
    });
    renderChannels(page);
    renderEnv(page);
    renderInbound(page);

    var active = page.activeChannels || [];
    var health = $('health');
    health.textContent = active.length ? ('推送中：' + active.length + ' 个渠道') : '未启用任何渠道';
    health.className = 'pill ' + (active.length ? 'ok' : 'warn');

    if (page.saveSupported === false) {
      setStatus('当前环境既没有 config-editor 也定位不到 patch 文件，无法从这里保存；请直接编辑 cordis.patch.yml。', 'bad');
      $('save').disabled = true;
    }
    if (page.compat) {
      var missing = Object.keys(page.compat.services || {}).filter(function (key) { return !page.compat.services[key]; });
      $('compat').textContent = '自检：node ' + page.compat.node + ' · 保存方式 ' + page.compat.saveMode +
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
    setStatus('保存中…');
    fetch(base + '/api/save', { method: 'POST', headers: headers(), body: JSON.stringify(readForm()) })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || ('HTTP ' + (result.data.status || '')));
        setStatus('已保存，配置正在热重载，页面即将刷新…', 'ok');
        setTimeout(function () { location.reload(); }, 900);
      })
      .catch(function (error) { setStatus('保存失败：' + error.message, 'bad'); });
  });

  $('test').addEventListener('click', function () {
    var form = readForm();
    var channel = $('testChannel').value;
    if (channel !== '') form.channel = channel;
    setStatus('发送中…');
    fetch(base + '/api/test', { method: 'POST', headers: headers(), body: JSON.stringify(form) })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        var names = (result.data.outcomes || []).filter(function (o) { return !o.skipped; }).map(function (o) { return o.label; });
        setStatus('测试消息已发送：' + names.join('、') + '\\n去对应客户端看看。', 'ok');
        loadLog();
      })
      .catch(function (error) { setStatus('发送失败：' + error.message, 'bad'); loadLog(); });
  });

  $('reload').addEventListener('click', function () { location.reload(); });
  $('refreshLog').addEventListener('click', loadLog);
  [['notifyApprovals', 'chipApprovals'], ['notifyUserQuestions', 'chipQuestions'], ['notifyGoalBlocked', 'chipGoal'],
   ['inboundEnabled', 'chipInboundEnabled'], ['inboundDryRun', 'chipInboundDryRun'], ['inboundRequirePrefix', 'chipInboundRequirePrefix']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () {
      $(pair[1]).classList.toggle('on', $(pair[0]).checked);
      if (pair[0] === 'inboundRequirePrefix') $('inboundPrefix').disabled = !$(pair[0]).checked;
    });
  });

  loadState();
  loadLog();
})();
`