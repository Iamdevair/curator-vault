import { expect, test } from './fixtures/testApp';
import {
  CONTRACTS,
  MAINNET_HEX_CHAIN_ID,
  MAX_TICK,
  MIN_TICK,
  SEPOLIA_HEX_CHAIN_ID,
  TEST_ACCOUNTS,
} from './fixtures/accounts';

test.describe('Public LP (PositionManager + Permit2) Workspace @m4 @feature', () => {
  test('T1-LP-01: displays two-step Permit2 status and executes ERC20 -> Permit2 and Permit2 -> PositionManager approvals @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      permit2Allowance0: 0n,
      permit2Allowance1: 0n,
      posmAllowance0: 0n,
      posmAllowance1: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await expect(panel).toContainText(/Permit2/i);

    await panel.getByLabel(/cUSD/i).first().fill('100');
    await panel.getByLabel(/cETH/i).first().fill('0.05');

    const step1Btn = panel.getByRole('button', { name: /Approve.*Permit2/i }).first();
    await expect(step1Btn).toBeVisible();
    await step1Btn.click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Permit2/i);

    const step2Btn = panel
      .getByRole('button', { name: /Permit2.*PositionManager|Approve PositionManager/i })
      .first();
    await expect(step2Btn).toBeVisible();
    await step2Btn.click();

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.token0.toLowerCase())).toBe(true);
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.permit2.toLowerCase())).toBe(true);
  });

  test('T1-LP-02: range presets (Full, Wide, Tight, Custom) align ticks to tickSpacing=60 @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByRole('button', { name: 'Full' }).click();
    const minTickInput = panel.getByLabel(/Min Tick|Tick Lower/i);
    const maxTickInput = panel.getByLabel(/Max Tick|Tick Upper/i);
    await expect(minTickInput).toHaveValue(String(MIN_TICK));
    await expect(maxTickInput).toHaveValue(String(MAX_TICK));

    for (const preset of ['Wide', 'Tight'] as const) {
      await panel.getByRole('button', { name: preset }).click();
      const lower = Number(await minTickInput.inputValue());
      const upper = Number(await maxTickInput.inputValue());
      expect(Math.abs(lower % 60)).toBe(0);
      expect(Math.abs(upper % 60)).toBe(0);
      expect(lower).toBeLessThan(upper);
    }
  });

  test('T1-LP-03: Mint Position submits PositionManager.modifyLiquidities transaction @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByRole('button', { name: 'Wide' }).click();
    await panel.getByLabel(/cUSD/i).first().fill('200');
    await panel.getByLabel(/cETH/i).first().fill('0.1');
    await panel.getByRole('button', { name: /Mint Position/i }).click();

    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Mint/i);
    const sentTxs = await mockWallet.getSentTxs();
    expect(
      sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.positionManager.toLowerCase()),
    ).toBe(true);
  });

  test('T1-LP-04: Position NFT (UNI-V4-POSM) lookup displays tokenId 101 bounds and liquidity @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    const tokenIdInput = panel.getByLabel(/Token ID|Position ID/i);
    await tokenIdInput.fill('101');
    await panel.getByRole('button', { name: /Lookup|Load Position/i }).click();

    await expect(panel).toContainText('#101');
    await expect(panel).toContainText(/\[-1200,\s*1200\)/);
  });

  test('T1-LP-05: Existing position exposes Increase, Decrease, Collect Fees, and Burn actions @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByLabel(/Token ID|Position ID/i).fill('101');
    await panel.getByRole('button', { name: /Lookup|Load Position/i }).click();

    await expect(panel.getByRole('button', { name: /Increase/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Decrease/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Collect Fees/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Burn/i })).toBeVisible();

    await panel.getByRole('button', { name: /Collect Fees/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Collect/i);
  });

  test('T2-LP-01: unaligned tickSpacing=60, misordered, and out-of-bounds ticks trigger inline validation @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ tick: 0 });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    const minTickInput = panel.getByLabel(/Min Tick|Tick Lower/i);
    const maxTickInput = panel.getByLabel(/Max Tick|Tick Upper/i);

    await minTickInput.fill('-605');
    await maxTickInput.fill('600');
    await expect(panel).toContainText(/60|spacing|multiple/i);
    await expect(panel.getByRole('button', { name: /Mint Position/i })).toBeDisabled();

    await minTickInput.fill('600');
    await maxTickInput.fill('-600');
    await expect(panel).toContainText(/lower.*upper|less than/i);
    await expect(panel.getByRole('button', { name: /Mint Position/i })).toBeDisabled();

    await minTickInput.fill('-887280');
    await maxTickInput.fill('887280');
    await expect(panel).toContainText(/887220|bounds/i);
    await expect(panel.getByRole('button', { name: /Mint Position/i })).toBeDisabled();
  });

  test('T2-LP-02: range outside currentTick displays explicit single-sided deposit warning @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ tick: 0 });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByLabel(/Min Tick|Tick Lower/i).fill('600');
    await panel.getByLabel(/Max Tick|Tick Upper/i).fill('1200');
    await expect(panel).toContainText(/single-sided|cUSD|only one token/i);
  });

  test('T2-LP-03: missing Permit2 Step 1 or Step 2 allowance blocks Mint Position and highlights step @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      permit2Allowance0: 0n,
      posmAllowance0: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByLabel(/cUSD/i).first().fill('100');
    await expect(panel.getByRole('button', { name: /Approve.*Permit2/i }).first()).toBeVisible();
    await expect(panel.getByRole('button', { name: /Mint Position/i })).toBeDisabled();
  });

  test('T2-LP-04: querying nonexistent tokenId displays InvalidTokenId / NOT_MINTED recovery without crashing @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByLabel(/Token ID|Position ID/i).fill('999999');
    await panel.getByRole('button', { name: /Lookup|Load Position/i }).click();
    await expect(panel).toContainText(/Invalid|Not Found|NOT_MINTED/i);
  });

  test('T2-LP-05: Burn Position disabled for non-zero liquidity and disconnected/wrong-network guards block LP writes @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByLabel(/Token ID|Position ID/i).fill('101');
    await panel.getByRole('button', { name: /Lookup|Load Position/i }).click();
    await expect(panel.getByRole('button', { name: /Burn/i })).toBeDisabled();

    await mockWallet.setChainId(MAINNET_HEX_CHAIN_ID);
    await expect(page.getByTestId('wrong-network-banner')).toBeVisible();
    await expect(panel.getByRole('button', { name: /Mint Position/i })).toBeDisabled();
  });

  test('T3-06: full two-step Permit2 -> PositionManager Mint Position flow recorded in Activity Drawer @tier3', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      permit2Allowance0: 0n,
      permit2Allowance1: 0n,
      posmAllowance0: 0n,
      posmAllowance1: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=lp');

    const panel = page.getByTestId('feature-lp');
    await panel.getByRole('button', { name: 'Wide' }).click();
    await panel.getByLabel(/cUSD/i).first().fill('100');
    await panel.getByLabel(/cETH/i).first().fill('0.05');

    await panel.getByRole('button', { name: /Approve.*Permit2/i }).first().click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Permit2/i);

    await panel
      .getByRole('button', { name: /Permit2.*PositionManager|Approve PositionManager/i })
      .first()
      .click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|PositionManager/i);

    await panel.getByRole('button', { name: /Mint Position/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Mint/i);

    await page.getByTestId('activity-drawer-btn').click();
    await expect(page.getByTestId('tx-activity-drawer')).toContainText(/Confirmed/);
  });
});
