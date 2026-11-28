// Run from a folder with playwright-core, tweetnacl and bs58 installed; needs Chrome at /usr/bin/google-chrome. BASE=https://fallon-solana.vercel.app node e2e-wallet-users.mjs
// Two fresh users end to end in a real browser: a new sponsor wallet (injected Wallet Standard wallet backed by
// a fresh keypair, standing in for Phantom) and a new member (fresh browser profile + Care Key).
import { chromium } from 'playwright-core';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import fs from 'fs';
const BASE = process.env.BASE ?? 'http://localhost:4173';
const OUT = process.env.OUT ?? '/workspace/pollar-work/e2e-out';
fs.mkdirSync(OUT, { recursive: true });
const rec = { base: BASE, startedAt: new Date().toISOString(), sponsor: {}, member: {}, checks: [] };
const log = (...a) => { console.log(new Date().toISOString().slice(11, 19), ...a); };
const kp = nacl.sign.keyPair();
const pub = bs58.encode(kp.publicKey);
rec.sponsor.wallet = pub;
const browser = await chromium.launch({ executablePath: '/usr/bin/google-chrome', headless: true });

async function walletPage() {
  const ctx = await browser.newContext({ viewport: { width: 1280, height: 950 } });
  const page = await ctx.newPage();
  page.on('pageerror', (e) => log('[pageerror]', e.message.slice(0, 200)));
  await page.exposeFunction('__testSign', (b64) => Buffer.from(nacl.sign.detached(Buffer.from(b64, 'base64'), kp.secretKey)).toString('base64'));
  await page.addInitScript(({ pub, pkB64 }) => {
    const b64 = (u) => btoa(String.fromCharCode(...u)); const unb64 = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0));
    const pk = unb64(pkB64);
    const account = { address: pub, publicKey: pk, chains: ['solana:devnet', 'solana:mainnet', 'solana:testnet'], features: ['solana:signTransaction', 'solana:signMessage'] };
    const listeners = {};
    const cu16 = (b, o) => { let v = 0, s = 0, i = 0; for (;;) { const x = b[o + i++]; v |= (x & 0x7f) << s; if (!(x & 0x80)) break; s += 7; } return [v, i]; };
    async function signTx(bytes) {
      const [n, l] = cu16(bytes, 0); const msgStart = l + 64 * n; const msg = bytes.slice(msgStart);
      let o = (msg[0] & 0x80) ? 1 : 0; o += 3; const [nk, kl] = cu16(msg, o); o += kl;
      let idx = -1; for (let k = 0; k < nk; k++) { const key = msg.slice(o + 32 * k, o + 32 * k + 32); if (key.every((x, i) => x === pk[i])) { idx = k; break; } }
      if (idx < 0 || idx >= n) throw new Error('test wallet not a signer');
      const sig = unb64(await window.__testSign(b64(msg))); const out = bytes.slice(); out.set(sig, l + 64 * idx); return out;
    }
    const wallet = {
      version: '1.0.0', name: 'Fallon Test Wallet', icon: 'data:image/svg+xml;base64,' + btoa('<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32"><rect width="32" height="32" fill="#6E1F3A"/></svg>'),
      chains: ['solana:devnet', 'solana:mainnet', 'solana:testnet'], accounts: [],
      features: {
        'standard:connect': { version: '1.0.0', connect: async () => { wallet.accounts = [account]; (listeners.change ?? []).forEach((f) => f({ accounts: wallet.accounts })); return { accounts: wallet.accounts }; } },
        'standard:disconnect': { version: '1.0.0', disconnect: async () => { wallet.accounts = []; (listeners.change ?? []).forEach((f) => f({ accounts: [] })); } },
        'standard:events': { version: '1.0.0', on: (e, f) => { (listeners[e] ??= []).push(f); return () => { listeners[e] = listeners[e].filter((x) => x !== f); }; } },
        'solana:signTransaction': { version: '1.0.0', supportedTransactionVersions: ['legacy', 0], signTransaction: async (...inputs) => Promise.all(inputs.map(async (i) => ({ signedTransaction: await signTx(i.transaction) }))) },
        'solana:signMessage': { version: '1.0.0', signMessage: async (...inputs) => Promise.all(inputs.map(async (i) => ({ signedMessage: i.message, signature: unb64(await window.__testSign(b64(i.message))) }))) },
      },
    };
    const reg = (api) => api.register(wallet);
    try { window.dispatchEvent(new CustomEvent('wallet-standard:register-wallet', { detail: reg })); } catch {}
    window.addEventListener('wallet-standard:app-ready', (e) => reg(e.detail));
  }, { pub, pkB64: Buffer.from(kp.publicKey).toString('base64') });
  return { ctx, page };
}
const txLinks = async (page) => page.$$eval('[data-testid=tx-link]', (as) => as.map((a) => ({ label: a.textContent.trim().split(' ')[0] + ' ' + (a.textContent.match(/^(.*?)\s*[A-Za-z0-9]{10}…/)?.[1] ?? ''), href: a.href })));
const sigOf = (href) => href.match(/tx\/([^?]+)/)?.[1];
const shot = (page, n) => page.screenshot({ path: `${OUT}/${n}.png`, fullPage: true });

try {
  // ───── Sponsor ─────
  const { page } = await walletPage();
  await page.goto(BASE + '/sponsor/pool', { waitUntil: 'networkidle' });
  await page.getByRole('button', { name: /select wallet/i }).first().click();
  await page.getByText('Fallon Test Wallet').first().click();
  await page.waitForSelector('[data-testid=wallet-balance]', { timeout: 20000 });
  log('sponsor connected', pub);
  await page.fill('input[aria-label="Faucet amount"]', '1000');
  await page.getByRole('button', { name: /get test funds/i }).click();
  await page.waitForFunction(() => /1,000 test-USDC/.test(document.querySelector('[data-testid=wallet-balance]')?.textContent ?? ''), null, { timeout: 60000 });
  log('faucet ok', await page.textContent('[data-testid=wallet-balance]'));
  const org = `Kano Girls Health ${Math.floor(Math.random() * 900 + 100)}`;
  rec.sponsor.org = org;
  await page.fill('input[name=name]', org);
  await page.fill('input[name=contactName]', 'Test Coordinator');
  await page.fill('input[name=contactEmail]', 'coordinator@example.org');
  await page.fill('input[name=focus]', 'Menstrual health for secondary-school girls');
  await page.fill('input[name=country]', 'Nigeria');
  await page.getByRole('button', { name: /create my pool/i }).click();
  await page.waitForSelector('[data-testid=invite-code]', { timeout: 120000 });
  const invite = (await page.textContent('[data-testid=invite-code]')).trim();
  rec.sponsor.invite = invite;
  await page.waitForSelector('[data-testid=my-pool]', { timeout: 30000 });
  log('pool created, invite', invite);
  await page.fill('input[name=topup]', '345.67');
  await page.getByRole('button', { name: /^top up/i }).click();
  await page.waitForFunction(() => /345\.67/.test(document.querySelector('[data-testid=pool-available]')?.textContent ?? ''), null, { timeout: 60000 });
  log('top-up ok', await page.textContent('[data-testid=pool-available]'));
  rec.checks.push({ customTopUp: await page.textContent('[data-testid=pool-available]') });
  await page.getByRole('button', { name: /^pause$/i }).click();
  await page.waitForSelector('text=Paused', { timeout: 60000 });
  await page.getByRole('button', { name: /^resume$/i }).click();
  await page.waitForSelector('[data-testid=my-pool] >> text=Active', { timeout: 60000 });
  log('pause/resume ok');
  await shot(page, '1-sponsor-pool');
  rec.sponsor.txs = (await txLinks(page)).map((t) => ({ ...t, sig: sigOf(t.href) }));
  rec.sponsor.pool = await page.$eval('[data-testid=my-pool] a[href*="/address/"]', (a) => a.href.match(/address\/([^?]+)/)[1]);
  // console view of the own pool: owner sees Pause
  await page.getByText('Open in the sponsor console').click();
  await page.waitForSelector(`h1:has-text("${org}")`, { timeout: 30000 });
  rec.checks.push({ ownerSeesPauseInConsole: await page.getByRole('button', { name: /^pause$/i }).isVisible() });
  await shot(page, '2-sponsor-console');

  // ───── Member (fresh profile, no wallet) ─────
  const mctx = await browser.newContext({ viewport: { width: 420, height: 900 } });
  const m = await mctx.newPage();
  m.on('pageerror', (e) => log('[member pageerror]', e.message.slice(0, 200)));
  m.on('response', async (r) => { if (/\/api\/(enroll\/redeem|agent\/run|agent\/approve|relay\/submit)/.test(r.url())) { try { const j = await r.json(); log('[member api]', r.url().split('/api/')[1], r.status(), JSON.stringify({ sig: j.signature ?? j.paid?.signature, pool: j.pool, decision: j.decision, err: j.error }).slice(0, 300)); (rec.member.api ??= []).push({ path: r.url().split('/api/')[1], status: r.status(), signature: j.signature ?? j.paid?.signature ?? null, pool: j.pool ?? null, decision: j.decision ?? null, error: j.error ?? null }); } catch {} } });
  await m.goto(BASE + '/app', { waitUntil: 'networkidle' });
  await shot(m, '3-member-start');
  const inp = m.locator('input[aria-label="Invite code"]');
  if (!(await inp.count())) { const b = m.getByRole('button', { name: /join|invite|get started|start/i }).first(); if (await b.count()) await b.click(); }
  await m.fill('input[aria-label="Invite code"]', invite);
  await m.getByRole('button', { name: /^join$/i }).click();
  await m.waitForSelector('text=You\'re in', { timeout: 60000 });
  rec.member.memberPoolStored = await m.evaluate(() => localStorage.getItem('fallon.pool.member'));
  log('member joined; stored pool', rec.member.memberPoolStored);
  await m.getByRole('button', { name: /set your limits/i }).click();
  await m.getByRole('button', { name: /save with care key/i }).click();
  await m.getByRole('button', { name: /approve with care key/i }).click();
  await m.waitForFunction(() => !document.body.innerText.includes('Approve your limits'), null, { timeout: 60000 });
  log('limits saved');
  await shot(m, '4-member-home');
  // home → pattern → find care
  await m.locator('button.card').first().click();
  await m.getByRole('button', { name: /^find care$/i }).click();
  await m.waitForFunction(() => /Your best option|Booked|paid/i.test(document.body.innerText), null, { timeout: 90000 });
  await shot(m, '5-member-options');
  if (await m.getByRole('button', { name: /approve and book/i }).count()) {
    await m.getByRole('button', { name: /approve and book/i }).click();
    await m.locator('[role=dialog] button.fallon-primary, [role=dialog] button:has-text("Approve")').last().click();
  }
  await m.waitForFunction(() => /booked|paid/i.test(document.body.innerText) && !/Your best option/.test(document.body.innerText), null, { timeout: 90000 });
  await shot(m, '6-member-paid');
  rec.member.visits = await m.evaluate(() => JSON.parse(localStorage.getItem('fallon.zara.app.v1') ?? '{}').visits);
  rec.member.careKey = await m.evaluate(() => { const s = JSON.parse(localStorage.getItem('fallon.zara.app.v1') ?? '{}'); return s.enrollment; });
  log('member paid', JSON.stringify(rec.member.visits?.[0]?.signature));
  // member has no wallet → no pause anywhere in /sponsor for this browser on the sponsor's pool
  await m.evaluate((p) => localStorage.setItem('fallon.pool.sponsor', p), rec.sponsor.pool);
  await m.goto(BASE + '/sponsor', { waitUntil: 'networkidle' });
  await m.waitForSelector(`h1:has-text("${org}")`, { timeout: 30000 });
  rec.checks.push({ nonOwnerSeesPause: await m.getByRole('button', { name: /^pause$/i }).count() > 0 });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(3000);
  await shot(page, '7-sponsor-after-payment');
  rec.checks.push({ sponsorPaidUsdAfter: await page.locator('.stat').nth(2).textContent() });
  rec.ok = true;
} catch (e) {
  rec.ok = false; rec.error = String(e?.message ?? e).slice(0, 800); log('FAIL', rec.error);
} finally {
  fs.writeFileSync(`${OUT}/result.json`, JSON.stringify(rec, null, 2));
  await browser.close();
}
