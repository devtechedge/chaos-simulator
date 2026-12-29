import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { buildContentSecurityPolicy, PRODUCTION_CSP } from './csp.ts'

function directive(csp: string, name: string): string {
  const found = csp.split('; ').find((part) => part.startsWith(`${name} `))
  return found ?? ''
}

describe('content security policy', () => {
  it('allows unsafe-eval in dev only and omits it in production', () => {
    assert.equal(
      directive(buildContentSecurityPolicy(true), 'script-src'),
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'"
    )
    assert.equal(
      directive(PRODUCTION_CSP, 'script-src'),
      "script-src 'self' 'unsafe-inline'"
    )
  })

  it('locks down framing, plugins, base URI, and outbound connections', () => {
    assert.equal(directive(PRODUCTION_CSP, 'default-src'), "default-src 'self'")
    assert.equal(directive(PRODUCTION_CSP, 'connect-src'), "connect-src 'self'")
    assert.equal(directive(PRODUCTION_CSP, 'object-src'), "object-src 'none'")
    assert.equal(directive(PRODUCTION_CSP, 'base-uri'), "base-uri 'self'")
    assert.equal(directive(PRODUCTION_CSP, 'form-action'), "form-action 'self'")
    assert.equal(directive(PRODUCTION_CSP, 'frame-ancestors'), "frame-ancestors 'none'")
  })

  it('keeps vercel.json production CSP identical to buildContentSecurityPolicy(false)', () => {
    const raw = readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')
    const vercel = JSON.parse(raw) as {
      headers: { source: string; headers: { key: string; value: string }[] }[]
    }
    const allRule = vercel.headers.find((h) => h.source === '/(.*)')
    const cspHeader = allRule?.headers.find((h) => h.key === 'Content-Security-Policy')
    assert.equal(cspHeader?.value, PRODUCTION_CSP)
  })

  it('sets immutable cache headers on hashed Next static assets in vercel.json', () => {
    const raw = readFileSync(new URL('../../vercel.json', import.meta.url), 'utf8')
    const vercel = JSON.parse(raw) as {
      headers: { source: string; headers: { key: string; value: string }[] }[]
    }
    const staticRule = vercel.headers.find((h) => h.source === '/_next/static/(.*)')
    const cache = staticRule?.headers.find((h) => h.key === 'Cache-Control')
    assert.equal(cache?.value, 'public, max-age=31536000, immutable')
  })
})
