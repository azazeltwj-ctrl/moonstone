import net from 'node:net'
import tls from 'node:tls'

/**
 * 极简 SMTP 客户端（外发邮件渠道，零依赖）：
 * - 465 隐式 TLS 直连；587/25 明文连接后按 EHLO 广告升级 STARTTLS（无广告且需要认证 → 明确报错，不做明文凭据）
 * - AUTH PLAIN 优先、LOGIN 兜底；正文 base64 分块（规避 CRLF.dot 歧义与编码问题），Subject 走 RFC2047 B 编码
 * - 单命令-单响应顺序机：多行响应以「行首 NNN␣」为完整判定；证书校验放宽（内网自签 SMTP 常态）
 */
export function sendMail({ host, port = 465, secure = true, username = '', password = '', from, to, subject, text }, timeoutMs = 15000) {
  return new Promise((resolve) => {
    const done = (ok, error) => { try { sock && sock.end() } catch { /* 已断 */ } resolve(ok ? { ok: true } : { ok: false, error }) }
    const toList = String(to || '').split(/[,;，；]+/).map((s) => s.trim()).filter(Boolean)
    const fromClean = String(from || '').trim()
    if (!host || !fromClean || !toList.length) return done(false, 'SMTP 主机/发件人/收件人不能为空')
    if (/[\r\n]/.test(fromClean) || toList.some((x) => /[\r\n]/.test(x))) return done(false, '发件人/收件人含非法字符')

    const b64 = (s) => Buffer.from(s, 'utf8').toString('base64')
    let sock = null
    let respBuf = ''
    let cur = null            // { line, okCodes, label, resolve, reject }
    const queue = []

    function pump() {
      if (cur || !queue.length) return
      cur = queue.shift()
      if (cur.line != null) sock.write(cur.line + '\r\n')
    }
    function cmd(line, okCodes, label) {
      return new Promise((resolve, reject) => { queue.push({ line, okCodes, label, resolve, reject }); pump() })
    }
    function onData(chunk) {
      respBuf += chunk.toString('utf8')
      let idx
      while ((idx = respBuf.indexOf('\r\n')) >= 0) {
        const line = respBuf.slice(0, idx)
        respBuf = respBuf.slice(idx + 2)
        if (cur && /^\d{3}( |$)/.test(line)) {
          const code = parseInt(line.slice(0, 3), 10)
          const c = cur
          cur = null
          if (c.okCodes.includes(Math.floor(code / 100))) c.resolve(line)
          else return done(false, `${c.label}失败：${line}`)
          pump()
        }
      }
    }
    function attach(s) {
      s.on('data', onData)
      s.on('error', (e) => done(false, '连接错误：' + (e.message || e.code)))
      s.on('timeout', () => done(false, '连接超时（SMTP 无响应）'))
    }

    sock = (secure ? tls : net).connect({ host, port, servername: host, rejectUnauthorized: false })
    sock.setTimeout(timeoutMs)
    attach(sock)

    const flow = async () => {
      await cmd(null, [2], '连接')
      await cmd(`EHLO moonstone.local`, [2], 'EHLO')
      if (!secure) {
        try {
          await cmd('STARTTLS', [2], 'STARTTLS')
          sock.removeAllListeners('data'); sock.removeAllListeners('error'); sock.removeAllListeners('timeout')
          sock = tls.connect({ socket: sock, servername: host, rejectUnauthorized: false })
          sock.setTimeout(timeoutMs)
          attach(sock)
        } catch { /* STARTTLS 不可用在下方按是否需要认证判定 */ }
        if (username && !(sock instanceof tls.TLSSocket)) {
          return done(false, '该 SMTP 端口不支持 STARTTLS——账号密码将明文暴露，请改用 465 端口（隐式 TLS）')
        }
      }
      if (username) {
        try {
          await cmd('AUTH PLAIN ' + b64(`\0${username}\0${password || ''}`), [2], '认证')
        } catch {
          await cmd('AUTH LOGIN', [3], 'AUTH LOGIN')
          await cmd(b64(username), [3], '账号')
          await cmd(b64(password || ''), [2], '密码')
        }
      }
      await cmd(`MAIL FROM:<${fromClean}>`, [2], 'MAIL FROM')
      let rcptOk = 0
      let rcptErr = ''
      for (const rcpt of toList) {
        try { await cmd(`RCPT TO:<${rcpt}>`, [2, 3], 'RCPT TO'); rcptOk++ } catch (e) { rcptErr = e.message }
      }
      if (!rcptOk) return done(false, rcptErr || '所有收件人都被拒绝')
      await cmd('DATA', [3], 'DATA')
      const subj = `=?UTF-8?B?${b64(subject || 'Moonstone 通知')}?=`
      const body = [
        `From: Moonstone <${fromClean}>`,
        `To: ${toList.join(', ')}`,
        `Subject: ${subj}`,
        'MIME-Version: 1.0',
        'Content-Type: text/plain; charset=UTF-8',
        'Content-Transfer-Encoding: base64',
        '',
        b64(String(text || '')).replace(/(.{76})/g, '$1\r\n')
      ].join('\r\n')
      sock.write(body + '\r\n.\r\n')
      await cmd(null, [2], '投递')
      await cmd('QUIT', [2], 'QUIT').catch(() => {})
      done(true)
    }
    flow().catch((e) => done(false, e.message))
  })
}
