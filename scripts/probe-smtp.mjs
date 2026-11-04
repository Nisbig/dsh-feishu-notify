import net from 'node:net'
import { sendMail } from '../lib/smtp.js'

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
      transcript.push(line.slice(0, 80))
      console.log('C:', line.slice(0, 80))
      if (line.startsWith('EHLO')) {
        send('250-fake.smtp')
        send('250 AUTH LOGIN')
      } else if (line === 'AUTH LOGIN') send('334 VXNlcm5hbWU6')
      else if (line === Buffer.from('u@qq.com').toString('base64')) send('334 UGFzc3dvcmQ6')
      else if (line === Buffer.from('smtp-pass').toString('base64')) send('235 2.7.0 ok')
      else if (line.startsWith('MAIL FROM')) send('250 OK')
      else if (line.startsWith('RCPT TO')) send('250 OK')
      else if (line === 'DATA') send('354 End data')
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
console.log('listening', port)

const timer = setTimeout(() => {
  console.log('TIMEOUT — transcript so far:', transcript)
  process.exit(1)
}, 8000)

try {
  const result = await sendMail({
    host: '127.0.0.1',
    port,
    secure: false,
    user: 'u@qq.com',
    pass: 'smtp-pass',
    from: 'u@qq.com',
    to: ['a@x.com'],
    subject: '任务完成',
    text: 'hello',
    timeoutMs: 5000,
  })
  console.log('RESULT', result)
} catch (error) {
  console.log('ERROR', error.message)
}
clearTimeout(timer)
server.closeAllConnections?.()
server.close()
process.exit(0)