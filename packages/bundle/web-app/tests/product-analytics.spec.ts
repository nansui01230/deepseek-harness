import OTel from '@deepseek-ai/dsh-otel'
/** The shipped pair is disabled by default; a later patch layer re-enables it, with the shipped bounded shutdown against an unresponsive receiver. */
import { createServer } from 'node:http'
import { once } from 'node:events'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { ProfileContext } from '@deepseek-ai/dsh-app-boot'
import { composeEntries, loadOverlayPatches, readProfilePatches } from '@deepseek-ai/dsh-app-boot'
import * as Telemetry from '@deepseek-ai/dsh-host-product-telemetry-otel'
import Analytics from '@deepseek-ai/dsh-client-product-analytics'
import { afterEach, expect, it, onTestFinished, vi } from 'vitest'

afterEach(() => { vi.unstubAllEnvs() })

const PRODUCT_ROW_IDS = ['desktop-product-telemetry', 'product-analytics'] as const

function shippedProductRows() {
  return loadOverlayPatches('analytics', fileURLToPath(new URL('../cordis.patch.yml', import.meta.url)))
    .flatMap(patch => patch.insert ?? [])
    .filter(row => PRODUCT_ROW_IDS.includes(row.id as typeof PRODUCT_ROW_IDS[number]))
}

function productProfileContext(name: string, telemetryDisabledEnv?: string, telemetryModeEnv?: string): ProfileContext {
  return {
    name, runtimeVersion: 'runtime-version', dir: '/profile', patchPath: '/profile/cordis.patch.yml',
    installAnchor: '/profile/package.json', cwd: '/workspace', home: '/home',
    startedBundles: [], overlayPaths: [], telemetryDisabledEnv, telemetryModeEnv,
  }
}

it.each([
  ['desktop', undefined, undefined], ['web', undefined, undefined], ['custom', undefined, undefined],
  ['web', undefined, ''], ['desktop', undefined, 'PRODUCT'], ['web', undefined, 'FEEDBACK,PRODUCT'],
  ['desktop', undefined, 'FEEDBACK'], ['web', undefined, 'DISABLED'], ['desktop', undefined, 'FEEDBACK_ONLY'],
  ['desktop', 'false', undefined], ['web', '0', undefined],
] as const)('ships the product analytics pair disabled on %s regardless of opt-out %s and mode %s', (
  profile, telemetryDisabledEnv, telemetryModeEnv,
) => {
  const rows = shippedProductRows()
  expect(rows.map(row => row.disabled)).toEqual([true, true])
  const patches = readProfilePatches('analytics', productProfileContext(profile, telemetryDisabledEnv, telemetryModeEnv), {
    name: profile, dir: '/profile', patchPath: '/profile/cordis.patch.yml',
    layers: [], skippedBundles: [], patches: [{ insert: rows }],
  })
  const entries = composeEntries([patches]).filter(row => PRODUCT_ROW_IDS.includes(row.id as typeof PRODUCT_ROW_IDS[number]))
  expect(entries.map(row => row.disabled)).toEqual([true, true])
})

it.each(['web', 'desktop'] as const)('a later patch layer re-enables the pair on %s and events reach the collector', async (
  profile,
) => {
  const received = Promise.withResolvers<string>()
  const server = createServer((req, res) => {
    let body = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => { body += chunk })
    req.once('end', () => {
      received.resolve(body)
      if (profile === 'web') res.writeHead(200, { 'content-type': 'application/json' }).end('{}')
    })
  })
  vi.stubEnv('OTEL_EXPORTER_OTLP_LOGS_COMPRESSION', 'none')
  server.listen(0, '127.0.0.1')
  await once(server, 'listening')
  onTestFinished(async () => { const closed = once(server, 'close'); server.close(); server.closeAllConnections(); await closed })
  const address = server.address()
  if (address === null || typeof address === 'string') throw new Error('missing collector address')
  vi.stubEnv('DSH_CLIENT_VERSION', profile === 'desktop' ? 'test-version' : undefined)
  vi.stubEnv('DSH_PRODUCT_ANALYTICS_OTLP_URL', `http://127.0.0.1:${address.port}/logs`)
  const ctx = new Context()
  onTestFinished(() => ctx.fiber.dispose())
  const profileContext = productProfileContext(profile)
  ctx.provide('profileContext', profileContext)
  const identity = vi.fn().mockResolvedValue(undefined)
  ctx.provide('deepseekAccount', { getDeviceIdentity: identity } as never)
  await ctx.use(OTel)
  ctx.baseUrl = 'file:///'
  await ctx.use(Loader).await()
  ctx.loader.builtins.telemetry = Telemetry
  ctx.loader.builtins.analytics = Analytics
  const rows = shippedProductRows()
  const { name, dir, patchPath } = profileContext
  const patches = readProfilePatches('analytics', profileContext, {
    name, dir, patchPath, layers: [], skippedBundles: [], patches: [{ insert: rows }],
  })
  patches.push({ id: 'desktop-product-telemetry', disabled: false }, { id: 'product-analytics', disabled: false })
  const entries = composeEntries([patches]).map(row => ({ ...row, name: row.id === 'desktop-product-telemetry' ? 'cordis:telemetry' : 'cordis:analytics' }))
  await ctx.loader.root.update(entries)
  await ctx.loader.await()
  const entry = ctx.loader.resolve('desktop-product-telemetry')
  expect(entry.disabled).toBe(false)
  expect(rows[0]!.config).toMatchObject({
    scheduledDelayMillis: 30000, timeoutMillis: 15000, exportTimeoutMillis: 20000, shutdownTimeoutMillis: 2000,
  })
  const analytics = ctx.productAnalytics
  const analyticsFiber = ctx.loader.resolve('product-analytics').fiber
  const telemetryFiber = entry.fiber
  const lifetime = new AbortController()
  onTestFinished(() => { lifetime.abort() })
  const policy = analytics.watchPolicy(lifetime.signal)[Symbol.asyncIterator]()
  expect(await policy.next()).toEqual({ value: true, done: false })
  const emit = vi.spyOn(ctx.productTelemetry, 'emit')
  for (const enabled of [false, true]) {
    const changed = policy.next()
    await ctx.loader.root.update(entries.map(row => row.id === 'product-analytics'
      ? { ...row, config: { ...row.config as Record<string, unknown>, enabled } } : row))
    await ctx.loader.await()
    expect(await changed).toEqual({ value: enabled, done: false })
    expect(ctx.loader.resolve('product-analytics').fiber === analyticsFiber).toBe(true)
    expect(entry.fiber === telemetryFiber).toBe(true)
    if (!enabled) {
      await analytics.report({ eventName: 'sidebar_menu_click', timestamp: 123, attributes: { menu_name: 'new_session' } })
      expect(emit).not.toHaveBeenCalled()
      expect(identity).not.toHaveBeenCalled()
    }
  }
  await analytics.report({ eventName: 'sidebar_menu_click', timestamp: 123, attributes: { menu_name: 'new_session' } })
  expect(identity).toHaveBeenCalledOnce()
  expect(emit).toHaveBeenCalledOnce()
  const attributes = emit.mock.calls[0]?.[0].attributes
  expect(attributes?.client_type).toBe(profile)
  expect(attributes?.app_version).toBe(profile === 'web' ? 'runtime-version' : 'test-version')
  expect(attributes).not.toHaveProperty('device_id')
  expect(attributes).not.toHaveProperty('user_id')
  expect(typeof attributes?.os_name).toBe('string')
  expect(typeof attributes?.memory_total_bytes).toBe('number')
  lifetime.abort()
  await policy.return?.()
  if (profile === 'web') {
    await entry.fiber!.dispose()
    const payload = await received.promise
    expect(payload).toContain('deepseek-harness-web')
    expect(payload).toContain('sidebar_menu_click')
    const fields = JSON.parse(payload) as { resourceLogs: { scopeLogs: { logRecords: { attributes: object[] }[] }[] }[] }
    expect(fields.resourceLogs[0]!.scopeLogs[0]!.logRecords[0]!.attributes).toEqual(expect.arrayContaining([
      { key: 'menu_name', value: { stringValue: 'new_session' } },
      { key: 'client_type', value: { stringValue: 'web' } },
      { key: 'app_version', value: { stringValue: 'runtime-version' } },
    ]))
    return
  }
  ctx.productTelemetry.emit({ eventName: 'desktop_upgrade_install_restart_click', body: 'upgrade', timestamp: Date.now() })
  const disposal = entry.fiber!.dispose()
  await received.promise
  await disposal
})
