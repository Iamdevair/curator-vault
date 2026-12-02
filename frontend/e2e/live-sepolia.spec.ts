import { expect, test } from '@playwright/test';
import { EXPLORER_BASE_URL, SEPOLIA_CHAIN_ID } from './fixtures/accounts';

test.describe('Live Ethereum Sepolia Read-Only Verification @live @shell @tier4', () => {
  test('T4-LIVE-01: loads live Sepolia onchain telemetry with 0 console, page, or network errors across all 6 tabs', async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    const failedRequests: string[] = [];

    page.on('console', (msg) => {
      if (msg.type() === 'error') {
        consoleErrors.push(msg.text());
      }
    });
    page.on('pageerror', (err) => {
      pageErrors.push(err.message);
    });
    page.on('requestfailed', (req) => {
      failedRequests.push(`${req.method()} ${req.url()} (${req.failure()?.errorText ?? 'failed'})`);
    });

    await page.goto('/');

    await expect(page.getByTestId('network-pill')).toHaveText(`Sepolia ${SEPOLIA_CHAIN_ID}`);
    await expect(page.getByTestId('range-visualizer')).toContainText(/Block #\d+/, {
      timeout: 20_000,
    });
    await expect(page.getByTestId('rpc-error-banner')).toHaveCount(0);

    await expect(page.getByTestId('kpi-tvl')).not.toContainText('Unavailable while RPC offline');
    await expect(page.getByTestId('kpi-tvl')).toContainText(/cUSD/);
    await expect(page.getByTestId('kpi-tvl')).toContainText(/cETH/);
    await expect(page.getByTestId('kpi-fee-split')).toContainText(/Hook Fee/);
    await expect(page.getByTestId('vault-range-status')).toHaveText(
      /^(In Range|Out of Range|Uninitialized \/ Idle)$/,
    );
    await expect(page.getByTestId('spot-price-readout')).toContainText(/tick -?\d+/);
    await expect(page.getByTestId('total-assets-disclosure')).toContainText('totalAssets()');

    const eventsList = page.getByTestId('recent-events-list');
    await expect(eventsList).toBeVisible();
    const eventLinkCount = await eventsList.locator('a').count();
    if (eventLinkCount > 0) {
      await expect(eventsList.locator('a').first()).toHaveAttribute(
        'href',
        new RegExp(`^${EXPLORER_BASE_URL}/tx/0x`),
      );
    } else {
      await expect(eventsList).toContainText('No vault, hook, or pool events found');
    }

    const tabs = ['vault', 'swap', 'faucet', 'lp', 'curator', 'admin'] as const;
    for (const tab of tabs) {
      await page.getByTestId(`nav-tab-${tab}`).click();
      await expect(page.getByTestId(`feature-${tab}`)).toBeVisible();
    }

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
  });
});
