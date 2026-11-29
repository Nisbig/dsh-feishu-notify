/**
 * 内置设置页：纯 HTML/CSS/JS，无构建、无外部资源（不联网也能打开）。
 * 渠道表单按 `/api/state` 返回的 `channelDefs` 动态渲染；
 * 「群聊 / 单聊」选择器按 `/api/chats` 返回的会话目录渲染。
 * @module dsh-feishu-notify/settings-page
 */

const STYLE = `
:root{color-scheme:dark light}
*{box-sizing:border-box}
body{margin:0;padding:28px 20px 60px;font:14px/1.6 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;background:#14161a;color:#e6e8eb}
.wrap{max-width:800px;margin:0 auto}
h1{font-size:20px;margin:0 0 6px;font-weight:600}
h3{font-size:13px;margin:18px 0 8px;font-weight:600;color:#c9ced6}
.sub{color:#8b929c;font-size:13px;margin:0 0 22px}
.card{background:#1b1e23;border:1px solid #272b32;border-radius:12px;padding:20px;margin-bottom:16px}
.card h2{font-size:14px;margin:0 0 14px;font-weight:600;color:#c9ced6}
label{display:block;font-size:13px;color:#a7aeb8;margin:0 0 6px}
input[type=text],input[type=password],input[type=number],select{width:100%;padding:9px 11px;background:#121417;border:1px solid #2d323b;border-radius:8px;color:#e6e8eb;font:inherit;outline:none}
input:focus,select:focus{border-color:#4c8dd8;box-shadow:0 0 0 3px rgba(76,141,216,.15)}
.row{margin-bottom:14px}
.hint{color:#757c86;font-size:12px;margin:6px 0 0}
.grid{display:grid;grid-template-columns:1fr 1fr;gap:16px}
.chips{display:flex;flex-wrap:wrap;gap:8px;margin-bottom:10px}
.chip{display:inline-flex;align-items:center;gap:6px;padding:6px 11px;border:1px solid #2d323b;border-radius:999px;cursor:pointer;font-size:13px;color:#a7aeb8;user-select:none;margin:0}
.chip input{accent-color:#4c8dd8;margin:0}
.chip.on{border-color:#3f6f9e;color:#dce6f3;background:#1d2530}
.tag{display:inline-flex;align-items:center;gap:7px;padding:5px 8px 5px 11px;border:1px solid #2f5b86;border-radius:999px;background:#1a2330;color:#d6e4f4;font-size:12.5px}
.tag .kind{font-size:11px;color:#8fb4da;border:1px solid #35506e;border-radius:999px;padding:0 6px}
.tag button{padding:0;width:18px;height:18px;line-height:1;border-radius:999px;border:0;background:#2a3a4d;color:#a9c6e4;font-size:12px;cursor:pointer}
.tag button:hover{background:#3a4f68}
.empty{color:#666d77;font-size:12.5px;padding:2px 0 10px}
  .nextstep{background:#2a2418;border:1px solid #5a4a22;color:#f0d9a8;border-radius:10px;padding:12px 14px;margin:10px 0 2px;font-size:13px;line-height:1.65}
  .nextstep .dim{color:#b9a882}
  [hidden]{display:none!important}
.channel{border:1px solid #272b32;border-radius:10px;padding:14px;margin-bottom:12px;background:#191c21}
.channelHead{display:flex;align-items:center;gap:10px}
.channelHead input{accent-color:#4c8dd8;width:16px;height:16px;margin:0}
.channelLabel{font-size:14px;font-weight:600;color:#dfe4ea;margin:0;cursor:pointer}
.channelHead .docs{margin-left:auto;font-size:12px;color:#4c8dd8;text-decoration:none}
.channelBody{margin-top:12px;padding-top:12px;border-top:1px solid #23272e}
.channelBody .row:last-child{margin-bottom:0}
.channelNote{margin:8px 0 0;line-height:1.5}
.envBadge{display:inline-block;margin-left:8px;padding:1px 7px;border-radius:999px;border:1px solid #3f6f9e;color:#9cc4ea;font-size:11px;vertical-align:middle}
.actions{display:flex;gap:10px;flex-wrap:wrap;align-items:center;margin-bottom:10px}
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
.hidden{display:none}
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
    // 装完插件最缺的就是「下一步点哪儿」——这里按状态说清还差什么，配好之后自动消失
    '<div id="nextStep" class="nextstep" hidden></div>',
    '<div class="card"><h2>推送渠道</h2><div id="channels">加载中…</div>',
    '<p class="hint">每个渠道独立开关、独立配置；勾选后填好地址即可，互不影响。密钥类字段保存后不会再回显。</p></div>',
    '<div class="card"><h2>环境变量（.env）</h2><div id="env">加载中…</div>',
    '<p class="hint">把 webhook / 密钥写进 <span class="mono">~/.dsh/dsh-feishu-notify.env</span>（或 <span class="mono">~/.dsh/.env</span>）可以避免它们落进 profile 的 patch；被接管的字段在下面会锁定，保存时也不会写回 YAML。</p></div>',

    // ── 飞书会话 + 接收方式 ──────────────────────────────
    '<div class="card"><h2>飞书会话（群聊 / 单聊）</h2>',
    '<p class="hint" id="chatHint">列表来自两处：机器人所在的群（飞书接口）+ 最近给它发过消息的会话（插件自己记）。飞书没有「列出全部私聊」的接口，所以单聊要先在飞书里私聊机器人说句话，这里才会出现。</p>',

    '<h3>① 通知发到哪个会话</h3>',
    '<div class="chips" id="pushChips"></div>',
    '<div class="actions"><select id="pushPick" style="max-width:320px"></select><button id="pushAdd">添加</button><button id="pushTest">给选中的发测试</button><button id="pushRefresh">刷新列表</button></div>',
    '<input id="pushManual" type="text" placeholder="也可以直接粘贴 chat_id（oc_…），回车添加">',

    '<h3>② 接收方式（飞书 → DSH）</h3>',
    '<div class="chips" id="inboundModes">',
    '<label class="chip"><input type="radio" name="inboundMode" value="off">只发通知（不接收）</label>',
    '<label class="chip"><input type="radio" name="inboundMode" value="ws">长连接（推荐，无需公网）</label>',
    '<label class="chip"><input type="radio" name="inboundMode" value="webhook">公网 URL 回调</label>',
    '</div>',
    '<p class="hint" id="modeHint"></p>',
    '<div id="inboundDetail">',
    '<div class="grid">',
    '<div><label for="inboundSession">指令交给哪个会话</label><select id="inboundSession"></select><button id="refreshSessions" type="button" style="margin-top:6px;padding:5px 10px;font-size:12px">刷新会话列表</button></div>',
    '<div><label for="inboundMax">每分钟上限（0 = 不限制）</label><input id="inboundMax" type="number" min="0" max="600" step="1"></div>',
    '</div>',
    '<p class="hint">每个会话独立计算，60 秒滑动窗口。默认 6；改成 0 就不限流（最多 600）。</p>',
    '<div class="row"><div class="chips">',
    '<label class="chip" id="chipInboundEnabled"><input type="checkbox" id="inboundEnabled">启用接收</label>',
    '<label class="chip" id="chipInboundDryRun"><input type="checkbox" id="inboundDryRun">dry-run（只记录不执行）</label>',
    '<label class="chip" id="chipInboundRequirePrefix"><input type="checkbox" id="inboundRequirePrefix">需要前缀（关掉=直发）</label>',
    '</div></div>',
    '<div class="row" id="prefixRow"><label for="inboundPrefix">指令前缀</label><input id="inboundPrefix" type="text" placeholder="#dsh"></div>',
    '<p class="hint" id="inboundHint"></p>',
    '<p class="hint" id="healthLine"></p>',
    '<p class="hint">飞书里发「<b>列表</b>」会收到正在运行的会话编号；发「<b>2 帮我看下日志</b>」就只交给第 2 个会话（清单 10 分钟内有效）。没写编号就交给上面选定的那个。</p>',
    '</div>',

    '<h3>③ 允许哪些会话下指令</h3>',
    '<div class="chips" id="allowChips"></div>',
    '<div class="actions"><select id="allowPick" style="max-width:320px"></select><button id="allowAdd">添加</button><button id="allowSame">与推送目标一致</button></div>',
    '<p class="hint">留空 = 拒绝所有指令（安全默认）。白名单只影响「接收」，不影响「推送」。</p></div>',

    // ── 在飞书里直接批准 ──────────────────────────────
    '<div class="card"><h2>在飞书里直接批准</h2>',
    '<p class="hint">打开后，工具审批不再只是「提醒你」：DSH 会发一张带 <b>允许一次 / 拒绝</b> 按钮的卡片，点一下就地生效，不用切回电脑。超时会自动交回电脑处理。</p>',
    '<div class="row"><div class="chips">',
    '<label class="chip" id="chipInteractive"><input type="checkbox" id="interactiveEnabled">启用（把审批发到飞书）</label>',
    '</div></div>',
    '<div class="grid">',
    '<div><label for="interactiveTimeout">等你多久（秒）</label><input id="interactiveTimeout" type="number" min="5" max="600" step="5"></div>',
    '<div><label for="interactiveTransport">按钮回调走哪</label><select id="interactiveTransport">',
    '<option value="ws">长连接（推荐，无需公网）</option>',
    '<option value="webhook">复用上面的回调地址</option>',
    '</select></div>',
    '</div>',
    '<div class="row"><label for="interactiveUsers">允许操作的人（open_id，逗号分隔）</label><input id="interactiveUsers" type="text" placeholder="ou_xxxx；留空 = 沿用接收白名单"></div>',
    '<p class="hint" style="color:#e3b567">⚠️ 打开它等于把「在这台机器上执行命令」的权限交给飞书那一侧：按钮能被谁点到，谁就能批准。请务必填自己的 open_id，并只在自己可控的会话里使用。</p>',
    '<p class="hint" id="interactiveHint"></p>',
    '<div class="actions"><button id="approvalTest">发一张测试审批卡</button><button id="questionTest">发一张测试问题卡</button><button id="questionMultiTest">发一张多选测试卡</button></div>',
    '<p class="hint" id="approvalTestResult"></p></div>',

    // ── 通知规则 ──────────────────────────────
    '<div class="card"><h2>通知内容与规则</h2>',
    '<div class="row"><label>触发的事件</label><div class="chips" id="events"></div>',
    '<p class="hint">completed=正常完成，error=出错，blocked=受阻；aborted/interrupted 是被你手动中断，一般不用勾。</p></div>',
    '<div class="row"><label>需要你处理的提醒</label><div class="chips">',
    '<label class="chip" id="chipApprovals"><input type="checkbox" id="notifyApprovals">审批请求</label>',
    '<label class="chip" id="chipQuestions"><input type="checkbox" id="notifyUserQuestions">Agent 提问</label>',
    '<label class="chip" id="chipGoal"><input type="checkbox" id="notifyGoalBlocked">目标受阻</label>',
    '</div><p class="hint">Agent 停下来等你确认 / 回答时也会推一条；这三类不受「最短耗时」限制。</p></div>',
    '<div class="grid">',
    '<div><label for="maxChars">最终回答的长度</label><select id="maxChars">',
    '<option value="0">完整展开（不截断）</option>',
    '<option value="4000">省略到 4000 字</option>',
    '<option value="1500">省略到 1500 字</option>',
    '<option value="600">省略到 600 字</option>',
    '<option value="200">省略到 200 字（只留开头）</option>',
    '</select></div>',
    '<div><label for="format">消息样式</label><select id="format"><option value="card">富文本（卡片/Markdown/embed）</option><option value="text">纯文本</option></select></div>',
    '<div><label for="minDurationMs">最短耗时（毫秒）</label><input id="minDurationMs" type="number" min="0" step="1000" placeholder="0"></div>',
    '<div><label for="titlePrefix">标题前缀</label><input id="titlePrefix" type="text" placeholder="DSH"></div>',
    '</div>',
    '<div class="row"><div class="chips">',
    '<label class="chip" id="chipIncludeDetails"><input type="checkbox" id="includeDetails">正文带耗时 / 工具次数 / 目录</label>',
    '<label class="chip" id="chipCardButtons"><input type="checkbox" id="cardButtons">卡片底部带按钮（重试 / 继续 / 历史对话 / 新开会话）</label>',
    '</div><p class="hint">「正文带耗时…」关掉 = 精简正文，只留项目、任务、结果和最终回答；「卡片带按钮」关掉 = 纯通知卡片（按钮回调走接收通道，接收关掉时也点不了）。</p></div>',
    '<label style="margin-top:10px">推送里包含哪些内容（逐项开关）</label>',
    '<div class="chips">',
    '<label class="chip"><input type="checkbox" id="cPrompt">任务</label>',
    '<label class="chip"><input type="checkbox" id="cAnswer">最终回答</label>',
    '<label class="chip"><input type="checkbox" id="cProject">项目名</label>',
    '<label class="chip"><input type="checkbox" id="cTools">工具次数</label>',
    '<label class="chip"><input type="checkbox" id="cDuration">耗时</label>',
    '<label class="chip"><input type="checkbox" id="cTime">时间</label>',
    '<label class="chip"><input type="checkbox" id="cSession">session / 目录</label>',
    '<label class="chip"><input type="checkbox" id="cReasoning">思考过程（默认不发）</label>',
    '</div>',
    '<p class="hint">「思考过程」是一长串推理文字，默认**不推送**；只想看结论就别开。其余项关掉会直接省掉那一行。</p>',
    '</div>',

    '<div class="card"><h2>保存与测试</h2>',
    '<div class="actions"><button class="primary" id="save">保存并生效</button><button id="reload">放弃修改</button>',
    '<select id="testChannel" style="max-width:220px"></select><button id="test">发送测试消息</button></div>',
    '<p class="hint">保存写入当前 profile 的 <span class="mono">cordis.patch.yml</span>，由 HMR 即时重载；测试会用当前表单里的值，不会保存。</p>',
    '<p class="hint mono" id="compat"></p>',
    '<div id="status"></div></div>',
    '<div class="card"><h2>最近发送日志 <button id="refreshLog" style="float:right;padding:4px 10px;font-size:12px">刷新</button></h2><pre id="log" class="mono">加载中…</pre></div>',
    '<p class="foot">配置页地址 <span class="mono" id="fullUrl">' + uiPrefix + '</span> · 仅本机回环地址可访问</p>',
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
  var chatDir = [];
  var pushChats = [];
  var allowChats = [];
  var current = {};

  function setStatus(text, kind) {
    var node = $('status');
    node.textContent = text;
    node.className = kind || '';
  }

  /** 把时间戳说成人话：「3 分钟前」。 */
  function ago(stamp) {
    if (!stamp) return '从未';
    var minutes = Math.round((Date.now() - stamp) / 60000);
    if (minutes < 1) return '刚刚';
    if (minutes < 60) return minutes + ' 分钟前';
    var hours = Math.round(minutes / 60);
    if (hours < 24) return hours + ' 小时前';
    return Math.round(hours / 24) + ' 天前';
  }

  function headers() {
    return { 'Content-Type': 'application/json', 'x-feishu-notify-token': token };
  }

  function getJson(url) {
    return fetch(url, { headers: { 'x-feishu-notify-token': token } }).then(function (response) { return response.json(); });
  }

  function postJson(url, body) {
    return fetch(url, { method: 'POST', headers: headers(), body: JSON.stringify(body) })
      .then(function (response) { return response.json().then(function (data) { return { ok: response.ok, data: data }; }); });
  }

  // ── 会话目录 ───────────────────────────────
  function chatById(chatId) {
    for (var i = 0; i < chatDir.length; i += 1) if (chatDir[i].chatId === chatId) return chatDir[i];
    return null;
  }

  function chatLabel(chat) {
    var name = chat.name || chat.chatId;
    return name + '（' + (chat.kindLabel || (chat.kind === 'p2p' ? '单聊' : '群聊')) + '）';
  }

  function renderChipsFor(kind) {
    var list = kind === 'push' ? pushChats : allowChats;
    var box = $(kind === 'push' ? 'pushChips' : 'allowChips');
    box.innerHTML = '';
    if (list.length === 0) {
      var empty = document.createElement('span');
      empty.className = 'empty';
      empty.textContent = kind === 'push' ? '还没有目标：从下面列表里添加，或直接粘贴 chat_id。' : '白名单为空 = 拒绝所有指令。';
      box.appendChild(empty);
      return;
    }
    list.forEach(function (chatId) {
      var chat = chatById(chatId) || { chatId: chatId, kind: 'group' };
      var tag = document.createElement('span');
      tag.className = 'tag';
      var kindTag = document.createElement('span');
      kindTag.className = 'kind';
      kindTag.textContent = chat.kindLabel || (chat.kind === 'p2p' ? '单聊' : '群聊');
      tag.appendChild(kindTag);
      // 有名字就只显示名字（id 收进 tooltip）；没名字才退回显示 id
      tag.appendChild(document.createTextNode(chat.name ? chat.name : chat.chatId.slice(0, 12) + '…'));
      tag.title = chat.chatId;
      if (!chat.name) {
        var code = document.createElement('span');
        code.className = 'mono';
        code.style.fontSize = '11px';
        code.style.opacity = '.75';
        code.textContent = '';
        tag.appendChild(code);
      }
      var remove = document.createElement('button');
      remove.type = 'button';
      remove.textContent = '×';
      remove.title = '移除';
      remove.addEventListener('click', function () {
        var target = kind === 'push' ? pushChats : allowChats;
        var index = target.indexOf(chatId);
        if (index >= 0) target.splice(index, 1);
        renderChipsFor(kind);
        renderPickers();
      });
      tag.appendChild(remove);
      box.appendChild(tag);
    });
  }

  function renderPickers() {
    [['pushPick', pushChats], ['allowPick', allowChats]].forEach(function (pair) {
      var select = $(pair[0]);
      var chosen = pair[1];
      select.innerHTML = '';
      var placeholder = document.createElement('option');
      placeholder.value = '';
      placeholder.textContent = chatDir.length ? '从会话列表里选…' : '列表为空，先点「刷新列表」或在飞书里发条消息';
      select.appendChild(placeholder);
      var groups = { p2p: document.createElement('optgroup'), group: document.createElement('optgroup') };
      groups.p2p.label = '单聊';
      groups.group.label = '群聊';
      chatDir.forEach(function (chat) {
        if (chosen.indexOf(chat.chatId) >= 0) return;
        var option = document.createElement('option');
        option.value = chat.chatId;
        option.textContent = chatLabel(chat);
        (chat.kind === 'p2p' ? groups.p2p : groups.group).appendChild(option);
      });
      if (groups.p2p.childElementCount > 0) select.appendChild(groups.p2p);
      if (groups.group.childElementCount > 0) select.appendChild(groups.group);
      select.disabled = chatDir.length === 0;
    });
  }

  function loadChats(force) {
    return getJson(base + '/api/chats' + (force ? '?refresh=1' : ''))
      .then(function (data) {
        chatDir = data.chats || [];
        renderChipsFor('push');
        renderChipsFor('allow');
        renderPickers();
        var hint = $('chatHint');
        if (data.error) {
          hint.textContent = '读取机器人所在群失败：' + data.error + '。不影响手动填 chat_id，也不影响单聊（单聊会从收到的消息里自动记录）。';
          hint.style.color = '#e3b567';
        } else {
          hint.textContent = '列表来自两处：机器人所在的群（接口读到 ' + (data.discovered || 0) + ' 个）+ 最近给它发过消息的会话（已记录 ' + (data.known || 0) + ' 个）。飞书没有「列出全部私聊」的接口，所以单聊要先私聊机器人说句话。';
          hint.style.color = '';
        }
        return data;
      })
      .catch(function (error) { setStatus('读取会话列表失败：' + error.message, 'bad'); });
  }

  function addChat(kind, chatId, name) {
    var id = String(chatId || '').trim();
    if (id === '') return false;
    var target = kind === 'push' ? pushChats : allowChats;
    if (target.indexOf(id) >= 0) return false;
    target.push(id);
    if (name) {
      var known = chatById(id);
      if (!known) chatDir.push({ chatId: id, name: name, kind: 'group', kindLabel: '群聊' });
    }
    renderChipsFor(kind);
    renderPickers();
    return true;
  }

  // ── 事件 / 渠道 ───────────────────────────────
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
        // 会话类字段由上面「飞书会话」卡片负责，这里不再重复渲染
        if (field.type === 'chats') return;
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
        // 会话字段从选择器里读（不是文本框）
        if (field.type === 'chats') {
          if (def.id === 'feishu' && field.key === 'receiveChatIds') cfg.receiveChatIds = pushChats.slice();
          else cfg[field.key] = (current.channels && current.channels[def.id] && current.channels[def.id][field.key] || []).slice();
          return;
        }
        var el = $(fieldId(def, field));
        if (!el) return;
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

  function inboundMode() {
    var checked = document.querySelector('#inboundModes input:checked');
    return checked ? checked.value : 'off';
  }

  function readForm() {
    var events = [];
    document.querySelectorAll('#events input:checked').forEach(function (input) { events.push(input.value); });
    var mode = inboundMode();
    return {
      channels: readChannels(),
      events: events,
      notifyApprovals: $('notifyApprovals').checked,
      notifyUserQuestions: $('notifyUserQuestions').checked,
      notifyGoalBlocked: $('notifyGoalBlocked').checked,
      format: $('format').value,
      includeDetails: $('includeDetails').checked,
      cardButtons: $('cardButtons').checked,
      content: {
        prompt: $('cPrompt').checked,
        answer: $('cAnswer').checked,
        project: $('cProject').checked,
        tools: $('cTools').checked,
        duration: $('cDuration').checked,
        time: $('cTime').checked,
        session: $('cSession').checked,
        reasoning: $('cReasoning').checked,
      },
      minDurationMs: Number($('minDurationMs').value || 0),
      maxChars: Number($('maxChars').value || 0),
      titlePrefix: $('titlePrefix').value || 'DSH',
      inbound: {
        enabled: mode !== 'off' && $('inboundEnabled').checked,
        dryRun: $('inboundDryRun').checked,
        requirePrefix: $('inboundRequirePrefix').checked,
        mode: mode === 'webhook' ? 'webhook' : 'ws',
        commandPrefix: $('inboundPrefix').value || '#dsh',
        // 空输入回落默认值 6；输入 0 表示不限制
        maxPerMinute: $('inboundMax').value === '' ? 6 : Number($('inboundMax').value),
        allowedChatIds: allowChats.slice(),
        allowedUserIds: (current.inbound && current.inbound.allowedUserIds || []).slice(),
        sessionId: $('inboundSession').value || ''
      },
      interactive: {
        enabled: $('interactiveEnabled').checked,
        // 页面用「秒」，配置用毫秒
        timeoutMs: Number($('interactiveTimeout').value || 60) * 1000,
        allowFromUsers: $('interactiveUsers').value.split(',').map(function (v) { return v.trim(); }).filter(Boolean),
        cardTransport: $('interactiveTransport').value === 'webhook' ? 'webhook' : 'ws'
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

  function setMaxChars(value) {
    var select = $('maxChars');
    var text = String(value);
    var found = false;
    Array.prototype.forEach.call(select.options, function (option) {
      if (option.value === text) found = true;
    });
    if (!found) {
      var custom = document.createElement('option');
      custom.value = text;
      custom.textContent = '省略到 ' + text + ' 字（当前配置）';
      select.appendChild(custom);
    }
    select.value = text;
  }

  function renderInteractive(page) {
    var it = page.config.interactive || {};
    $('interactiveEnabled').checked = it.enabled === true;
    $('chipInteractive').classList.toggle('on', it.enabled === true);
    $('interactiveTimeout').value = it.timeoutMs ? Math.round(it.timeoutMs / 1000) : 60;
    $('interactiveUsers').value = (it.allowFromUsers || []).join(', ');
    $('interactiveTransport').value = it.cardTransport === 'webhook' ? 'webhook' : 'ws';
    var pending = page.pendingApprovals || [];
    var hint = $('interactiveHint');
    if (page.interactiveReady) {
      hint.textContent = pending.length
        ? '已接管审批，当前等待中：' + pending.map(function (item) { return item.toolName || item.id; }).join('、')
        : '已接管审批：下一次工具审批会直接发到飞书。';
      hint.style.color = '';
    } else {
      hint.textContent = '当前未启用，DSH 的审批仍然只在电脑上处理。';
      hint.style.color = '';
    }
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
    $('prefixRow').style.display = inbound.requirePrefix === false ? 'none' : '';
    $('inboundPrefix').value = inbound.commandPrefix || '#dsh';
    // 0 是「不限制」，不能被 || 当成空值而显示成 6
    $('inboundMax').value = inbound.maxPerMinute === 0 ? 0 : (inbound.maxPerMinute || 6);

    var mode = inbound.enabled !== true ? 'off' : (inbound.mode === 'ws' ? 'ws' : 'webhook');
    Array.prototype.forEach.call(document.querySelectorAll('#inboundModes input'), function (input) {
      input.checked = input.value === mode;
      input.parentNode.classList.toggle('on', input.checked);
    });
    applyMode(mode);

    var select = $('inboundSession');
    select.innerHTML = '';
    var auto = document.createElement('option');
    auto.value = '';
    auto.textContent = '自动：最近一个会话';
    select.appendChild(auto);
    var sessions = page.sessions || [];
    var labelOf = function (session) {
      var name = (session && session.label) ? session.label : '';
      if (name !== '') return name + (session.status ? '（' + session.status + '）' : '');
      return '未命名会话' + (session.status ? '（' + session.status + '）' : '') + ' #' + String(session.id).slice(-4);
    };
    sessions.forEach(function (session) {
      var option = document.createElement('option');
      option.value = session.id;
      option.title = session.id + (session.cwd ? ' · ' + session.cwd : '');
      option.textContent = labelOf(session) + (session.id === page.inboundTarget ? ' · 最近' : '');
      select.appendChild(option);
    });
    select.value = inbound.sessionId || '';

    var hint = $('inboundHint');
    var targetSession = null;
    for (var i = 0; i < sessions.length; i += 1) {
      if (sessions[i].id === page.inboundTarget) targetSession = sessions[i];
    }
    if (inbound.sessionId) {
      var chosen = null;
      for (var j = 0; j < sessions.length; j += 1) {
        if (sessions[j].id === inbound.sessionId) chosen = sessions[j];
      }
      hint.textContent = '指令固定交给 ' + (chosen ? labelOf(chosen) : '已保存的会话');
    } else if (targetSession) {
      hint.textContent = '当前会自动交给最近一个会话：' + labelOf(targetSession) + '（想固定就选它）';
    } else {
      hint.textContent = '当前没有可写的会话，飞书指令会失败';
    }

    // 链路健康：最近收到消息的时间 + 最近一次失败（排障先看这行）
    var health = page.health || {};
    var healthLine = $('healthLine');
    var parts = [];
    if (health.inboundEnabled === false) {
      parts.push('⚪ 接收已关闭（只发通知）');
    } else if (health.lastInboundAt) {
      parts.push('🟢 最近收到消息：' + ago(health.lastInboundAt));
    } else if (health.wsStartedAt) {
      parts.push('🟡 长连接已发起，但还没收到过消息');
    } else {
      parts.push('⚪ 长连接未启动（检查 SDK 是否安装）');
    }
    if (health.liveness && health.liveness.runs > 0) {
      if (health.liveness.error) {
        parts.push('🔴 ' + health.liveness.summary.text + '（每 3 分钟探一次）');
      } else {
        parts.push('🔎 ' + health.liveness.summary.text);
      }
    }
    if (health.lastFailure) {
      parts.push('⚠️ 最近一次失败（' + ago(health.lastFailure.at) + '）：' + health.lastFailure.where + ' — ' + String(health.lastFailure.text).slice(0, 140));
    }
    if (health.outbound && health.outbound.summary) {
      var outboundWarn = health.outbound.summary.level === 'warn';
      parts.push((outboundWarn ? '⚠️ ' : '📡 ') + health.outbound.summary.text);
    }
    healthLine.textContent = parts.join('　');
    healthLine.style.color = (health.lastFailure || (health.outbound && health.outbound.summary && health.outbound.summary.level === 'warn')) ? '#e8b96a' : '#8fb4da';
  }

  function applyMode(mode) {
    $('inboundDetail').classList.toggle('hidden', mode === 'off');
    var hint = $('modeHint');
    if (mode === 'off') {
      hint.textContent = '只做推送：机器人不会处理任何收到的消息（也不会占用长连接）。想双向对话就切到长连接。';
      hint.style.color = '';
    } else if (mode === 'ws') {
      hint.textContent = '长连接：插件主动连飞书，不需要公网地址、不用开隧道。需要填好 App ID / App Secret，并在开放平台订阅 im.message.receive_v1（长连接方式）。';
      hint.style.color = '';
    } else {
      hint.textContent = '公网 URL 回调：在飞书后台把请求地址填成下面这个地址，并配好 Encrypt Key / Verification Token。没有公网地址时用长连接更省事。';
      hint.style.color = '';
    }
  }

  function fill(page) {
    current = page.config;
    $('format').value = page.config.format;
    $('minDurationMs').value = page.config.minDurationMs;
    setMaxChars(page.config.maxChars === undefined ? 0 : page.config.maxChars);
    $('titlePrefix').value = page.config.titlePrefix;
    $('includeDetails').checked = page.config.includeDetails !== false;
    $('chipIncludeDetails').classList.toggle('on', $('includeDetails').checked);
    $('cardButtons').checked = page.config.cardButtons !== false;
    $('chipCardButtons').classList.toggle('on', $('cardButtons').checked);
    // 推送内容逐项开关
    var contentCfg = page.config.content || {};
    var contentMap = { cPrompt: 'prompt', cAnswer: 'answer', cProject: 'project', cTools: 'tools', cDuration: 'duration', cTime: 'time', cSession: 'session', cReasoning: 'reasoning' };
    Object.keys(contentMap).forEach(function (id) {
      var key = contentMap[id];
      $(id).checked = contentCfg[key] !== false;
    });
    renderChips(page.config.events || []);
    [['notifyApprovals', 'chipApprovals'], ['notifyUserQuestions', 'chipQuestions'], ['notifyGoalBlocked', 'chipGoal']].forEach(function (pair) {
      var input = $(pair[0]);
      input.checked = page.config[pair[0]] === true;
      $(pair[1]).classList.toggle('on', input.checked);
    });
    renderChannels(page);
    // 只显示部分渠道时，说明一下其余渠道去哪了（功能都在，只是没摆出来）
    var hidden = page.hiddenChannels || [];
    if (hidden.length) {
      var note = document.createElement('p');
      note.className = 'hint';
      note.style.color = '#8fb4da';
      note.textContent = '当前只显示飞书。' + hidden.map(function (item) { return item.label; }).join('、')
        + ' 已经实现但暂时隐藏（把 ui.focusChannels 设为 [] 即可全部显示）。';
      $('channels').appendChild(note);
    }

    var feishu = (page.config.channels && page.config.channels.feishu) || {};
    pushChats = (feishu.receiveChatIds || []).slice();
    allowChats = ((page.config.inbound && page.config.inbound.allowedChatIds) || []).slice();
    chatDir = (page.chats || []).slice();

    renderEnv(page);
    renderInbound(page);
    renderInteractive(page);
    renderChipsFor('push');
    renderChipsFor('allow');
    renderPickers();
    loadChats(false);

    var active = page.activeChannels || [];
    var health = $('health');
    health.textContent = active.length ? ('推送中：' + active.length + ' 个渠道') : '未启用任何渠道';
    health.className = 'pill ' + (active.length ? 'ok' : 'warn');

    // 首次使用引导：还没配任何渠道 → 直接给「粘 Webhook → 发测试 → 保存」三步；
    // 开了开关却没填地址 → 点名是哪个渠道会被跳过；都配好了就整条隐藏。
    var enabledButEmpty = (page.channelDefs || []).filter(function (def) {
      var cfg = page.config && page.config.channels ? page.config.channels[def.id] : undefined;
      return cfg && cfg.enabled === true && active.indexOf(def.id) === -1;
    }).map(function (def) { return def.label || def.id; });
    var nextStep = $('nextStep');
    if (!active.length) {
      nextStep.hidden = false;
      nextStep.innerHTML = '<b>还差一步就能收到通知</b><br>把飞书群里「自定义机器人」的 Webhook 粘到下面「推送渠道 → 飞书」，点「发送测试消息」，再「保存并生效」。' +
        '<br><span class="dim">只想要通知，到这一步就结束了；想在飞书里点「允许 / 拒绝」，还要再建一个「企业自建应用」（步骤见 docs/quickstart.md 第 3 步）。</span>';
    } else if (enabledButEmpty.length) {
      nextStep.hidden = false;
      nextStep.textContent = '这些渠道已启用但还没填地址，发送时会被跳过：' + enabledButEmpty.join('、');
    } else {
      nextStep.hidden = true;
    }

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
    getJson(base + '/api/log')
      .then(function (data) {
        $('log').textContent = (data.lines && data.lines.length) ? data.lines.join('\\n') : '（还没有发送记录）';
      })
      .catch(function (error) { $('log').textContent = '读取失败：' + error.message; });
  }

  function loadState() {
    getJson(base + '/api/state')
      .then(fill)
      .catch(function (error) { setStatus('读取配置失败：' + error.message, 'bad'); });
  }

  $('save').addEventListener('click', function () {
    setStatus('保存中…');
    postJson(base + '/api/save', readForm())
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || ('HTTP ' + (result.data.status || '')));
        // 后端保存后会自检「插件的挂载条目还在不在」；不在就别自动刷新，把警告摆出来
        if (result.data.warning) {
          setStatus(result.data.warning, 'bad');
          return;
        }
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
    postJson(base + '/api/test', form)
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        var names = (result.data.outcomes || []).filter(function (o) { return !o.skipped; }).map(function (o) { return o.label; });
        setStatus('测试消息已发送：' + names.join('、') + '\\n去对应客户端看看。', 'ok');
        loadLog();
      })
      .catch(function (error) { setStatus('发送失败：' + error.message, 'bad'); loadLog(); });
  });

  // ── 会话按钮 ───────────────────────────────
  $('pushAdd').addEventListener('click', function () {
    var id = $('pushPick').value;
    if (id !== '' && addChat('push', id)) setStatus('已添加推送目标：' + id, 'ok');
    $('pushPick').value = '';
  });
  $('allowAdd').addEventListener('click', function () {
    var id = $('allowPick').value;
    if (id !== '' && addChat('allow', id)) setStatus('已加进接收白名单：' + id, 'ok');
    $('allowPick').value = '';
  });
  $('pushManual').addEventListener('keydown', function (event) {
    if (event.key !== 'Enter') return;
    if (addChat('push', $('pushManual').value.trim())) {
      setStatus('已添加推送目标', 'ok');
      $('pushManual').value = '';
    }
  });
  $('allowSame').addEventListener('click', function () {
    allowChats = pushChats.slice();
    renderChipsFor('allow');
    renderPickers();
    setStatus('接收白名单 = 推送目标（' + allowChats.length + ' 个）', 'ok');
  });
  $('approvalTest').addEventListener('click', function () {
    var node = $('approvalTestResult');
    node.textContent = '已发卡片，去飞书点一下…';
    node.style.color = '';
    postJson(base + '/api/approval-test', {})
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        var outcome = result.data.outcome;
        node.textContent = outcome === 'allowed-once'
          ? '✅ 链路通：飞书点了「允许」'
          : outcome === 'rejected'
            ? '✅ 链路通：飞书点了「拒绝」'
            : '⌛ 超时没点（链路已发出，可再试）';
        node.style.color = outcome === 'timeout' ? '#e3b567' : '#7fd6a1';
        loadLog();
      })
      .catch(function (error) {
        node.textContent = '失败：' + error.message;
        node.style.color = '#e88b8b';
      });
  });
  $('questionTest').addEventListener('click', function () {
    var node = $('approvalTestResult');
    node.textContent = '已发问题卡片，去飞书点一个选项…';
    node.style.color = '';
    postJson(base + '/api/question-test', {})
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        var chosen = result.data.outcome;
        node.textContent = chosen === 'timeout'
          ? '⌛ 超时没选（链路已发出，可再试）'
          : '✅ 链路通：飞书选了「' + chosen + '」';
        node.style.color = chosen === 'timeout' ? '#e3b567' : '#7fd6a1';
        loadLog();
      })
      .catch(function (error) {
        node.textContent = '失败：' + error.message;
        node.style.color = '#e88b8b';
      });
  });
  $('questionMultiTest').addEventListener('click', function () {
    var node = $('approvalTestResult');
    node.textContent = '已发多选卡片，去飞书选几个再点「提交」…';
    node.style.color = '';
    postJson(base + '/api/question-test?multi=1', {})
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        var chosen = result.data.outcome;
        node.textContent = chosen === 'timeout'
          ? '⌛ 超时没提交（链路已发出，可再试）'
          : '✅ 多选链路通：飞书选了「' + chosen + '」';
        node.style.color = chosen === 'timeout' ? '#e3b567' : '#7fd6a1';
        loadLog();
      })
      .catch(function (error) {
        node.textContent = '失败：' + error.message;
        node.style.color = '#e88b8b';
      });
  });
  $('pushRefresh').addEventListener('click', function () {
    setStatus('正在读取会话列表…');
    loadChats(true).then(function () { setStatus('会话列表已刷新', 'ok'); });
  });
  $('pushTest').addEventListener('click', function () {
    var id = $('pushPick').value || (pushChats.length ? pushChats[pushChats.length - 1] : '');
    if (id === '') { setStatus('先选一个会话（或添加推送目标）', 'bad'); return; }
    setStatus('正在给 ' + id + ' 发测试…');
    postJson(base + '/api/chat-test', { chatId: id })
      .then(function (result) {
        if (!result.ok) throw new Error(result.data.error || '发送失败');
        setStatus('测试消息已发到 ' + id + '\\n去飞书看看。', 'ok');
        loadLog();
      })
      .catch(function (error) { setStatus('发送失败：' + error.message, 'bad'); loadLog(); });
  });

  $('reload').addEventListener('click', function () { location.reload(); });
  $('refreshLog').addEventListener('click', loadLog);

  Array.prototype.forEach.call(document.querySelectorAll('#inboundModes input'), function (input) {
    input.addEventListener('change', function () {
      Array.prototype.forEach.call(document.querySelectorAll('#inboundModes input'), function (other) {
        other.parentNode.classList.toggle('on', other.checked);
      });
      applyMode(inboundMode());
    });
  });

  [['notifyApprovals', 'chipApprovals'], ['notifyUserQuestions', 'chipQuestions'], ['notifyGoalBlocked', 'chipGoal'],
   ['inboundEnabled', 'chipInboundEnabled'], ['inboundDryRun', 'chipInboundDryRun'],
   ['inboundRequirePrefix', 'chipInboundRequirePrefix'], ['includeDetails', 'chipIncludeDetails'],
   ['interactiveEnabled', 'chipInteractive']].forEach(function (pair) {
    $(pair[0]).addEventListener('change', function () {
      $(pair[1]).classList.toggle('on', $(pair[0]).checked);
      if (pair[0] === 'inboundRequirePrefix') {
        $('inboundPrefix').disabled = !$(pair[0]).checked;
        $('prefixRow').style.display = $(pair[0]).checked ? '' : 'none';
      }
    });
  });

  // 端口每次启动都会变，所以地址由浏览器自己填——省得去查
  var urlNode = $('fullUrl');
  if (urlNode) {
    urlNode.textContent = location.origin + location.pathname;
    urlNode.title = '点这儿选中，Ctrl+C 复制';
    urlNode.style.cursor = 'text';
    urlNode.addEventListener('click', function () {
      var range = document.createRange();
      range.selectNodeContents(urlNode);
      var selection = window.getSelection();
      if (selection) {
        selection.removeAllRanges();
        selection.addRange(range);
      }
    });
  }

  $('refreshSessions').addEventListener('click', function () {
    setStatus('正在刷新会话列表…');
    loadState();
  });

  loadState();
  loadLog();
})();
`
