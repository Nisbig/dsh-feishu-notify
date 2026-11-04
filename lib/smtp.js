/**
 * 极简 SMTP 客户端（465 直连 TLS / 587 STARTTLS / 明文），零依赖。
 * 只支持 AUTH LOGIN + 单段 text/plain UTF-8 正文，够通知场景用。
 * @module dsh-feishu-notify/smtp
 */
import net from 'node:net'
import tls from 'node:tls'

/**
 * 读一条（可能多行）响应。缓冲区跨调用保留，避免响应早到被打断。
 * @returns `{ code, text }`
 */
function readReply(socket, state) {
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      socket.off('data', onData)
      socket.off('error', onError)
    }
    const onError = (error) => {
      cleanup()
      reject(error)
    }
    const onData = (chunk) => {
      state.buffer += chunk.toString('utf8')
      const lines = state.buffer.split('\r\n')
      for (let index = lines.length - 1; index >= 0; index -= 1) {
        if (/^\d{3} /.test(lines[index])) {
          const reply = { code: Number(lines[index].slice(0, 3)), text: lines.slice(0, index + 1).join('\n') }
          state.buffer = lines.slice(index + 1).join('\r\n')
          cleanup()
          resolve(reply)
          return
        }
      }
    }
    socket.on('data', onData)
    socket.once('error', onError)
    if (state.buffer !== '') queueMicrotask(onData)
  })
}

/** 发一条命令并等待响应。 */
async function command(socket, state, line) {
  socket.write(`${line}\r\n`)
  return readReply(socket, state)
}

/** 期望某个响应码，否则抛错。 */
function expect(reply, codes, what) {
  const list = Array.isArray(codes) ? codes : [codes]
  if (!list.includes(reply.code)) throw new Error(`SMTP ${what} 失败：${reply.text}`)
  return reply
}

/** RFC 2047 编码非 ASCII 主题。 */
export function encodeSubject(subject) {
  const text = String(subject ?? '')
  if (/^[\x20-\x7e]*$/.test(text)) return text
  return `=?UTF-8?B?${Buffer.from(text, 'utf8').toString('base64')}?=`
}

/** 组装一封 text/plain 邮件。 */
export function buildMessage({ from, to, subject, text, date = new Date() }) {
  const body = Buffer.from(String(text ?? ''), 'utf8').toString('base64').replace(/(.{76})/g, '$1\r\n')
  return [
    `From: ${from}`,
    `To: ${to.join(', ')}`,
    `Subject: ${encodeSubject(subject)}`,
    `Date: ${date.toUTCString()}`,
    'MIME-Version: 1.0',
    'Content-Type: text/plain; charset=utf-8',
    'Content-Transfer-Encoding: base64',
    '',
    body,
  ].join('\r\n')
}

/**
 * 发送一封邮件。
 * @param options - host/port/secure/user/pass/from/to/subject/text/timeoutMs。
 * @returns `{ ok: true, accepted, rejected }`
 */
export async function sendMail({ host, port, secure, user, pass, from, to, subject, text, timeoutMs = 10000 }) {
  if (!host) throw new Error('缺少 SMTP 服务器')
  if (!Array.isArray(to) || to.length === 0) throw new Error('缺少收件人')
  const sender = from || user
  if (!sender) throw new Error('缺少发件人')

  const connect = secure
    ? tls.connect({ host, port, servername: host })
    : net.connect({ host, port })

  const state = { buffer: '', pendingReject: undefined }
  let socket = await new Promise((resolve, reject) => {
    connect.once('secureConnect', () => resolve(connect))
    connect.once('connect', () => {
      if (!secure) resolve(connect)
    })
    connect.once('error', reject)
    connect.setTimeout(timeoutMs, () => reject(new Error(`SMTP 连接超时（${host}:${port}）`)))
  })

  try {
    expect(await readReply(socket, state), 220, '连接')
    const reply = expect(await command(socket, state, 'EHLO dsh-feishu-notify'), 250, 'EHLO')

    if (!secure && /STARTTLS/i.test(reply.text)) {
      expect(await command(socket, state, 'STARTTLS'), 220, 'STARTTLS')
      const upgraded = tls.connect({ socket, servername: host })
      await new Promise((resolve, reject) => {
        upgraded.once('secureConnect', resolve)
        upgraded.once('error', reject)
      })
      socket = upgraded
      return await continueSession(socket, state, { user, pass, sender, to, subject, text })
    }
    return await continueSession(socket, state, { user, pass, sender, to, subject, text, ehloDone: true })
  } finally {
    try {
      socket?.destroy()
    } catch {
      // 忽略
    }
  }
}

/** 认证 + 投递（STARTTLS 升级后复用同一段逻辑）。 */
async function continueSession(socket, state, { user, pass, sender, to, subject, text, ehloDone = false }) {
  if (!ehloDone) expect(await command(socket, state, 'EHLO dsh-feishu-notify'), 250, 'EHLO')
  if (user) {
    expect(await command(socket, state, 'AUTH LOGIN'), 334, 'AUTH LOGIN')
    expect(await command(socket, state, Buffer.from(user, 'utf8').toString('base64')), 334, 'AUTH 用户名')
    expect(await command(socket, state, Buffer.from(pass ?? '', 'utf8').toString('base64')), 235, 'AUTH 密码')
  }
  expect(await command(socket, state, `MAIL FROM:<${sender}>`), 250, 'MAIL FROM')
  for (const rcpt of to) expect(await command(socket, state, `RCPT TO:<${rcpt}>`), [250, 251], 'RCPT TO')
  expect(await command(socket, state, 'DATA'), 354, 'DATA')

  const message = buildMessage({ from: sender, to, subject, text })
  socket.write(`${message.replace(/\r\n\./g, '\r\n..')}\r\n.\r\n`)
  expect(await readReply(socket, state), 250, '正文')
  try {
    await command(socket, state, 'QUIT')
  } catch {
    // 有些服务器直接断开
  }
  return { ok: true, accepted: to.length, rejected: 0 }
}