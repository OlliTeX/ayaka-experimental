import { describe, expect, it } from 'vitest'
import http from 'node:http'
import FormData from 'form-data'
import multer from 'multer'

describe('Multer file size boundary', function () {
  it('accepts the exact limit and rejects an over-limit file', async function () {
    const limit = 10
    const server = http.createServer((req, res) => {
      multer({ limits: { fileSize: limit } }).single('qqfile')(
        req,
        res,
        (err) => {
          if (err) {
            res.statusCode = 413
            res.end(err.code || err.message)
            return
          }
          res.statusCode = 200
          res.end('ok')
        },
      )
    })

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))
    const { port } = server.address()

    async function probe(size) {
      return new Promise((resolve, reject) => {
        const form = new FormData()
        form.append('qqfile', Buffer.alloc(size, 1), { filename: 'x.bin' })
        const req = http.request(
          {
            host: '127.0.0.1',
            port,
            path: '/',
            method: 'POST',
            headers: form.getHeaders(),
            agent: false,
          },
          (res) => {
            let body = ''
            res.on('data', (chunk) => (body += chunk))
            res.on('end', () => resolve({ status: res.statusCode, body }))
          },
        )
        req.on('error', reject)
        form.pipe(req)
      })
    }

    try {
      const exact = await probe(limit)
      const over = await probe(limit + 1)
      expect(exact).to.deep.equal({ status: 200, body: 'ok' })
      expect(over).to.deep.equal({ status: 413, body: 'LIMIT_FILE_SIZE' })
    } finally {
      await new Promise((resolve) => server.close(resolve))
    }
  })
})
