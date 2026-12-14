const https = require('node:https')

const paths = new Set(['/v1/messages', '/v1/responses', '/v1/chat/completions'])

// Mounted at /ai-gateway by the frontend site. Forward only API protocol headers.
module.exports = function pixMovingGateway (req, res) {
  res.setHeader('Cache-Control', 'no-store')
  if (!paths.has(req.url)) return res.status(404).end()
  if (req.method !== 'POST') return res.set('Allow', 'POST').status(405).end()

  const headers = { 'content-type': 'application/json' }
  for (const name of ['authorization', 'x-api-key', 'anthropic-version']) {
    if (req.headers[name]) headers[name] = req.headers[name]
  }
  const upstream = https.request({
    hostname: 'api.pixmoving.net', path: req.url, method: 'POST', headers, timeout: 180000
  }, reply => {
    res.statusCode = reply.statusCode
    res.setHeader('Content-Type', reply.headers['content-type'] || 'application/json')
    reply.on('error', () => res.destroy())
    reply.pipe(res)
  })
  upstream.on('timeout', () => upstream.destroy(new Error('Gateway timeout')))
  upstream.on('error', () => {
    if (!res.headersSent && !res.destroyed) res.status(502).json({ error: 'PixMoving gateway unavailable.' })
    else res.destroy()
  })
  res.on('close', () => upstream.destroy())
  req.pipe(upstream)
}
