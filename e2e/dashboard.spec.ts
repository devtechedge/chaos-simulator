import { expect, test } from '@playwright/test'

test.describe('Chaos Simulator dashboard', () => {
  test('renders live telemetry for all three services', async ({ page }) => {
    await page.goto('/')

    await expect(page.getByRole('heading', { name: 'Chaos Simulator' })).toBeVisible()
    await expect(page.getByText('LIVE', { exact: true })).toBeVisible()

    await expect(page.getByTestId('service-card-AuthService')).toBeVisible()
    await expect(page.getByTestId('service-card-PaymentService')).toBeVisible()
    await expect(page.getByTestId('service-card-InventoryService')).toBeVisible()

    await expect(page.getByTestId('event-stream')).toContainText(/System initialized/i)
  })

  test('opens the Scenario Builder with named presets', async ({ page }) => {
    await page.goto('/')

    await page.getByTestId('open-scenario-builder').click()
    const builder = page.getByTestId('scenario-builder')
    await expect(builder).toBeVisible()
    await expect(builder.getByText('Chaos Scenario Builder')).toBeVisible()
    await expect(builder.getByText('Rolling Thunder')).toBeVisible()
    await expect(builder.getByText('Black Friday')).toBeVisible()
  })

  test('injecting a 500 error writes a critical event', async ({ page }) => {
    await page.goto('/')

    await page.getByTestId('inject-AuthService-500_ERROR').click()
    await expect(page.getByTestId('event-stream')).toContainText(/HTTP 500|marked DOWN/i)
  })

  test('network partition hits the event stream', async ({ page }) => {
    await page.goto('/')

    await page.getByTestId('trigger-partition').click()
    await expect(page.getByTestId('event-stream')).toContainText(
      /NETWORK PARTITION|Massive Network Partition/i
    )
  })

  test('serves CSP headers and hydrates without React mismatch errors', async ({ page }) => {
    const hydrationErrors: string[] = []
    page.on('console', (msg) => {
      const text = msg.text()
      if (/Hydration failed|Text content did not match|Minified React error #418/i.test(text)) {
        hydrationErrors.push(text)
      }
    })
    page.on('pageerror', (err) => hydrationErrors.push(err.message))

    const response = await page.goto('/')
    const csp = response?.headers()['content-security-policy'] ?? ''
    const scriptSrc = csp.split('; ').find((p) => p.startsWith('script-src ')) ?? ''
    expect(scriptSrc).toBe("script-src 'self' 'unsafe-inline' 'unsafe-eval'")
    expect(csp.split('; ')).toEqual(
      expect.arrayContaining([
        "default-src 'self'",
        "connect-src 'self'",
        "object-src 'none'",
        "frame-ancestors 'none'",
      ])
    )

    // Wait past first hydration window, toggle theme, and confirm no mismatch occurred.
    await expect(page.getByRole('heading', { name: 'Chaos Simulator' })).toBeVisible()
    await page.getByRole('button', { name: 'Toggle theme' }).click()
    await page.waitForTimeout(1500)
    expect(hydrationErrors).toEqual([])
  })
})
