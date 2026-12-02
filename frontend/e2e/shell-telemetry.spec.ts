import { parseEther } from 'viem';
import { expect, test } from './fixtures/testApp';
import { EXPLORER_BASE_URL } from './fixtures/accounts';

test.describe('Shell Navigation, Telemetry & Range Visualizer @shell', () => {
  test('T1-NAV-01: default load renders Vault tab, feature-vault panel, and main landmark @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const vaultTab = page.getByTestId('nav-tab-vault');
    await expect(vaultTab).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-vault')).toBeVisible();
    await expect(page.locator('main#main-content')).toBeVisible();
  });

  test('T1-NAV-02: clicking all 6 tabs renders each workspace and syncs URL ?tab= @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const tabs = ['vault', 'swap', 'faucet', 'lp', 'curator', 'admin'] as const;
    for (const tab of tabs) {
      const tabBtn = page.getByTestId(`nav-tab-${tab}`);
      await tabBtn.click();
      await expect(tabBtn).toHaveAttribute('aria-selected', 'true');
      await expect(page.getByTestId(`feature-${tab}`)).toBeVisible();
      await expect(page).toHaveURL(new RegExp(`[?&]tab=${tab}(?:&|$)`));
    }
  });

  test('T1-NAV-03: deep-linking directly to ?tab=curator and ?tab=lp selects matching tab @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();

    await page.goto('/?tab=curator');
    await expect(page.getByTestId('nav-tab-curator')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-curator')).toBeVisible();

    await page.goto('/?tab=lp');
    await expect(page.getByTestId('nav-tab-lp')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-lp')).toBeVisible();
  });

  test('T1-NAV-04: legacy URL aliases (?tab=depositor, ?tab=swapper) map to vault and swap @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();

    await page.goto('/?tab=depositor');
    await expect(page.getByTestId('nav-tab-vault')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-vault')).toBeVisible();

    await page.goto('/?tab=swapper');
    await expect(page.getByTestId('nav-tab-swap')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-swap')).toBeVisible();
  });

  test('T1-NAV-05: refresh button triggers fresh RPC read and updates telemetry @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
    const rangeViz = page.getByTestId('range-visualizer');
    await expect(rangeViz).toContainText('Block #7450120');

    const beforeCalls = mockRpc.getCallCount();
    mockRpc.updateState({ blockNumber: 7_450_999n, total0: parseEther('3000') });
    await page.getByTestId('refresh-state-btn').click();

    await expect(page.getByTestId('kpi-tvl')).toContainText('3,000 cUSD');
    await expect(rangeViz).toContainText('Block #7450995');
    expect(mockRpc.getCallCount()).toBeGreaterThan(beforeCalls);
  });

  test('T1-TEL-01: 4-KPI strip renders populated Vault TVL, PPS, Fee Split, and Liquidity Share @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const tvl = page.getByTestId('kpi-tvl');
    await expect(tvl).toContainText('2,500 cUSD');
    await expect(tvl).toContainText('1.25 cETH');

    const pps = page.getByTestId('kpi-pps');
    await expect(pps).toContainText('1 cvLP =');
    await expect(pps).toContainText('50 cUSD');

    const feeSplit = page.getByTestId('kpi-fee-split');
    await expect(feeSplit).toContainText('0.20% Hook Fee');
    await expect(feeSplit).toContainText('50% Curator / 50% Vault LPs / 0.3% Base Pool LP');

    const liqShare = page.getByTestId('kpi-liquidity-share');
    await expect(liqShare).toContainText('50.00% active');
  });

  test('T1-TEL-02: RangeVisualizer displays active tick bounds, range status, and spot price readout @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const rangeViz = page.getByTestId('range-visualizer');
    await expect(page.getByTestId('vault-range-status')).toHaveText('In Range');
    await expect(rangeViz).toContainText('[-600, 600)');

    const spotReadout = page.getByTestId('spot-price-readout');
    await expect(spotReadout).toContainText('cETH per cUSD');
    await expect(spotReadout).toContainText('(tick 0)');
  });

  test('T1-TEL-03: clicking price-invert-btn toggles aria-pressed and flips spot price units @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const spotReadout = page.getByTestId('spot-price-readout');
    await expect(spotReadout).toContainText('cETH per cUSD');

    const invertBtn = page.getByTestId('price-invert-btn');
    await expect(invertBtn).toHaveAttribute('aria-pressed', 'false');
    await invertBtn.click();

    await expect(invertBtn).toHaveAttribute('aria-pressed', 'true');
    await expect(spotReadout).toContainText('cUSD per cETH');
  });

  test('T1-TEL-04: totalAssets disclosure explains principal plus idle vs uncollected LP and hook fees @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const disclosure = page.getByTestId('total-assets-disclosure');
    await expect(disclosure).toContainText('totalAssets()');
    await expect(disclosure).toContainText('compound()');
    await expect(disclosure).toContainText('12.5 cUSD');
  });

  test('T1-TEL-05: recent-events-list renders recent event rows with Sepolia Etherscan links @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    const eventsList = page.getByTestId('recent-events-list');
    await expect(eventsList).toContainText('Deposited');
    await expect(eventsList).toContainText('FeeConfigUpdated');
    await expect(eventsList).toContainText('Swap');

    const firstLink = eventsList.locator('a').first();
    await expect(firstLink).toHaveAttribute('href', new RegExp(`^${EXPLORER_BASE_URL}/tx/0x`));
    await expect(firstLink).toHaveAttribute('rel', 'noopener noreferrer');
  });

  test('T1-WAL-04: Activity drawer opens empty state, traps focus, closes and restores focus @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();
    await page.goto('/');

    await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
    await expect(page.getByTestId('toast-region')).toHaveAttribute('aria-live', 'polite');

    const trigger = page.getByTestId('activity-drawer-btn');
    await trigger.click();

    const drawer = page.getByTestId('tx-activity-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toHaveAttribute('role', 'dialog');
    await expect(drawer).toHaveAttribute('aria-modal', 'true');
    await expect(page.getByTestId('close-activity-drawer-btn')).toBeFocused();
    await expect(page.getByTestId('tx-history-empty')).toBeVisible();
    await expect(page.getByTestId('clear-tx-history-btn')).toBeDisabled();

    await page.getByTestId('close-activity-drawer-btn').click();
    await expect(drawer).toBeHidden();
    await expect(trigger).toBeFocused();
  });

  test('T2-SHL-01: core multicall failure shows rpc-error-banner & Unavailable KPIs, then recovers on Retry @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setFailMode('core-multicall-fail');
    await mockWallet.install();
    await page.goto('/');

    const banner = page.getByTestId('rpc-error-banner');
    await expect(banner).toBeVisible();
    await expect(banner).toHaveAttribute('role', 'alert');
    await expect(page.getByTestId('kpi-tvl')).toContainText('—');
    await expect(page.getByTestId('kpi-tvl')).toContainText('Unavailable while RPC offline');
    await expect(page.getByTestId('vault-range-status')).toHaveText('Unavailable');

    mockRpc.setFailMode('none');
    await page.getByTestId('rpc-retry-btn').click();

    await expect(banner).toBeHidden();
    await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
    await expect(page.getByTestId('vault-range-status')).toHaveText('In Range');
  });

  test('T2-SHL-02: initial delayed load renders accessible skeletons without synthetic zero TVL @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setDelayMs(800);
    await mockWallet.install();

    await page.goto('/', { waitUntil: 'domcontentloaded' });

    await expect(page.getByLabel('Loading Vault TVL')).toBeVisible();
    await expect(page.getByLabel('Loading Share Price')).toBeVisible();
    await expect(page.getByTestId('vault-range-status')).toHaveText('Loading…');

    mockRpc.setDelayMs(0);
    await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
    await expect(page.getByTestId('vault-range-status')).toHaveText('In Range');
  });

  test('T2-SHL-05: far Out-of-Range clamps liquidity share to 0.00% active and renders compressed bound labels @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({
      tick: 20000,
      tickLower: -600,
      tickUpper: 600,
      isVaultInRange: false,
      activeLiquidity: 600_000_000_000_000_000_000n,
      poolLiquidity: 500_000_000_000_000_000_000n,
    });
    await mockWallet.install();
    await page.goto('/');

    await expect(page.getByTestId('vault-range-status')).toHaveText('Out of Range');
    await expect(page.getByTestId('kpi-liquidity-share')).toContainText(
      '0.00% active (Out of Range)',
    );
    await expect(page.getByTestId('range-compressed-bound-labels')).toBeVisible();
    await expect(page.getByTestId('range-compressed-bound-labels')).toContainText(
      'Ticks [-600, 600)',
    );
  });

  test('T2-SHL-06: uppercase and invalid ?tab= query parameters normalize or fall back cleanly to vault @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install();

    await page.goto('/?tab=CURATOR');
    await expect(page.getByTestId('nav-tab-curator')).toHaveAttribute('aria-selected', 'true');

    await page.goto('/?tab=nonexistent');
    await expect(page.getByTestId('nav-tab-vault')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-vault')).toBeVisible();
  });

  test('T2-SHL-07: uninitialized vault and pruned getLogs degrade gracefully without blocking KPIs @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({
      activeLiquidity: 0n,
      totalSupply: 0n,
      total0: 0n,
      total1: 0n,
      idle0: 0n,
      idle1: 0n,
      tickLower: 0,
      tickUpper: 0,
      isVaultInRange: false,
    });
    mockRpc.setFailMode('logs-fail');
    await mockWallet.install();
    await page.goto('/');

    await expect(page.getByTestId('rpc-error-banner')).toBeHidden();
    await expect(page.getByTestId('vault-range-status')).toHaveText('Uninitialized / Idle');
    await expect(page.getByTestId('kpi-pps')).toContainText('Unseeded (0 cvLP)');
    await expect(page.getByTestId('kpi-liquidity-share')).toContainText(
      '0.00% active (Uninitialized)',
    );
    await expect(page.getByTestId('range-visualizer')).toContainText('No active position');
    await expect(page.getByTestId('recent-events-list')).toContainText(
      'No vault, hook, or pool events found within the latest 2,000 Sepolia blocks.',
    );
  });
});
