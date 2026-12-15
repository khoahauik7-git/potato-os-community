import assert from 'node:assert/strict'
import { test } from 'node:test'
import { chromium } from 'playwright-core'
import { driver } from './muse-driver.mjs'

test('upload approval is restricted to one exact authorized OEG video', async () => {
  const browser = await chromium.launch({ channel: 'chrome', headless: true })
  const context = await browser.newContext()
  const page = await context.newPage()
  driver.ctx = context
  driver.page = page
  const file = 'OEG-20261027-02-v1.mp4'
  const card = (name = file, title = 'Allow Muse to upload this file and create a public link?') =>
    `<section><h3>${title}</h3><p>Muse wants to upload ${name} to Muse storage</p><div>File</div><span>${name}</span><p>Anyone with the link can access this file</p><button onclick="this.closest('section').remove()">Allow</button><button>Deny</button></section>`
  const render = html => page.setContent(`<div data-hatch-composer-approval-stack>${html}</div>`)
  try {
    await render(card())
    assert.equal((await driver.allowUpload(file)).status, 'upload_authorized')
    assert.equal((await driver.allowUpload(file)).reason, 'no_matching_upload_request')
    await render(card('OEG-20261027-03-v1.mp4'))
    assert.equal((await driver.allowUpload(file)).allowed, false)
    await render(card(file, 'Allow Muse to publish to Facebook?'))
    assert.equal((await driver.allowUpload(file)).allowed, false)
    await render(card() + card())
    assert.equal((await driver.allowUpload(file)).reason, 'ambiguous_request')
    await assert.rejects(driver.allowUpload('../private.mp4'))
  } finally {
    await browser.close()
    driver.ctx = null
    driver.page = null
  }
})
