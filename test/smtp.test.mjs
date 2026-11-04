/**
 * SMTP 客户端单测：用一个假 SMTP 服务器走完 AUTH LOGIN + 投递流程。
 */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import net from 'node:net'
import { buildMessage, encodeSubject, sendMail } from '../lib/smtp.js'

/** 起一个会说话的假 SMTP 服务器。 */
async function fakeSmtp() {
  const transcript = []
  const server = net.createServer((socket) => {
    let buffer = ''
    const send = (line) => socket.write(`${line}\r\n`)
    send('220-fake.smtp ESMTP')
    send('220 ready')
    socket.on('data', (chunk) => {
      buffer += chunk.toString('utf8')
      let index
      while ((index = buffer.indexOf('\r\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 2)
        transcript.push(line)
        if (line.startsWith('EHLO')) {
          send('250-fake.smtp')
          send('250 AUTH LOGIN')
        } else if (line === 'AUTH LOGIN') send('334 VXNlcm5hbWU6')
        else if (line === Buffer.from('u@qq.com').toString('base64')) send('334 UGFzc3dvcmQ6')
        else if (line === Buffer.from('smtp-pass').toString('base64')) send('235 2.7.0 Authentication successful')
        else if (line.startsWith('MAIL FROM')) send('250 OK')
        else if (line.startsWith('RCPT TO')) send('250 OK')
        else if (line === 'DATA') send('354 End data with <CR><LF>.<CR><LF>')
        else if (line === '.') send('250 Queued')
        else if (line === 'QUIT') {
          send('221 Bye')
          socket.end()
        }
      }
    })
  })
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
  const { port } = server.address()
  return {
    port,
    transcript,
    close: () =>
      new Promise((resolve) => {
        server.closeAllConnections?.()
        server.close(() => resolve())
      }),
  }
}

test('encodeSubject 只对非 ASCII 做 RFC2047 编码', () => {
  assert.equal(encodeSubject('hello'), 'hello')
  assert.match(encodeSubject('任务完成'), /^=\?UTF-8\?B\?/)
  assert.equal(Buffer.from(encodeSubject('任务完成').slice(10, -2), 'base64').toString('utf8'), '任务完成')
})

test('buildMessage 生成合法的 text/plain 邮件', () => {
  const message = buildMessage({ from: 'u@qq.com', to: ['a@x.com', 'b@x.com'], subject: '✅ 任务完成', text: '第一行\n第二行' })
  assert.match(message, /^From: u@qq\.com/)
  assert.match(message, /To: a@x\.com, b@x\.com/)
  assert.match(message, /Subject: =\?UTF-8\?B\?/)
  assert.match(message, /Content-Type: text\/plain; charset=utf-8/)
  const body = message.split('\r\n\r\n')[1].replace(/\r\n/g, '')
  assert.equal(Buffer.from(body, 'base64').toString('utf8'), '第一行\n第二行')
})

test('sendMail 走完 AUTH LOGIN 与投递', async () => {
  const smtp = await fakeSmtp()
  try {
    const result = await sendMail({
      host: '127.0.0.1',
      port: smtp.port,
      secure: false,
      user: 'u@qq.com',
      pass: 'smtp-pass',
      from: 'u@qq.com',
      to: ['a@x.com'],
      subject: '任务完成',
      text: 'hello',
      timeoutMs: 5000,
    })
    assert.equal(result.ok, true)
    assert.equal(result.accepted, 1)
    const joined = smtp.transcript.join('\n')
    assert.match(joined, /AUTH LOGIN/)
    assert.match(joined, /MAIL FROM:<u@qq\.com>/)
    assert.match(joined, /RCPT TO:<a@x\.com>/)
    assert.match(joined, /DATA/)
  } finally {
    await smtp.close()
  }
})

test('缺少必填项直接报错', async () => {
  await assert.rejects(() => sendMail({ host: '', user: 'u', to: ['a@x.com'] }), /SMTP 服务器/)
  await assert.rejects(() => sendMail({ host: 'smtp.qq.com', user: 'u', to: [] }), /收件人/)
  await assert.rejects(() => sendMail({ host: 'smtp.qq.com', to: ['a@x.com'] }), /发件人/)
})