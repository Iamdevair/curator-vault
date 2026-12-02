import { expect, test } from './fixtures/testApp';
import {
  CONTRACTS,
  SEPOLIA_HEX_CHAIN_ID,
  TEST_ACCOUNTS,
  ZERO_ADDRESS,
} from './fixtures/accounts';

test.describe('Curator Console, Owner/Admin Governance & End-to-End Journeys @m4 @feature', () => {
  test('T1-CUR-01: non-curator wallet sees read-only transparency (curator, pendingCurator, claimableCuratorFees) @tier1', async ({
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
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await expect(panel).toContainText(/Read-Only|viewer/i);
    await expect(panel).toContainText(/6\.25 cUSD/);
  });

  test('T1-CUR-02: connected curator with activeLiquidity === 0n executes initializePosition @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ activeLiquidity: 0n, tickLower: 0, tickUpper: 0, isVaultInRange: false });
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    const initBtn = panel.getByRole('button', { name: /Initialize Position/i });
    await expect(initBtn).toBeEnabled();

    await panel.getByLabel(/Lower Tick|Tick Lower/i).first().fill('-600');
    await panel.getByLabel(/Upper Tick|Tick Upper/i).first().fill('600');
    await initBtn.click();

    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Initialize/i);
  });

  test('T1-CUR-03: connected curator executes Rebalance behind ConfirmModal showing bounds @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await panel.getByLabel(/Lower Tick|Tick Lower/i).first().fill('-1200');
    await panel.getByLabel(/Upper Tick|Tick Upper/i).first().fill('1200');
    await panel.getByRole('button', { name: /Rebalance/i }).click();

    const modal = page.getByTestId('confirm-modal');
    await expect(modal).toBeVisible();
    await expect(modal).toContainText(/-1200/);
    await expect(modal).toContainText(/1200/);
    await page.getByTestId('confirm-modal-submit').click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Rebalance/i);
  });

  test('T1-CUR-04: connected curator executes Compound and Claim Curator Fees with custom recipient @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await panel.getByRole('button', { name: /Compound/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Compound/i);

    await panel.getByLabel(/Claim Recipient|Recipient/i).fill(TEST_ACCOUNTS.RECIPIENT);
    await panel.getByRole('button', { name: /Claim Curator Fees/i }).click();

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.curatorVault.toLowerCase())).toBe(
      true,
    );
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.curatorHook.toLowerCase())).toBe(
      true,
    );
  });

  test('T1-CUR-05: proposeCurator updates pendingCurator and matching pendingCurator unlocks acceptCurator @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await panel.getByLabel(/New Curator|Propose Curator/i).fill(TEST_ACCOUNTS.PENDING_CURATOR);
    await panel.getByRole('button', { name: /Propose Curator/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Propose/i);

    mockRpc.updateState({ pendingCurator: TEST_ACCOUNTS.PENDING_CURATOR });
    await page.getByTestId('refresh-state-btn').click();
    await mockWallet.setAccount(TEST_ACCOUNTS.PENDING_CURATOR);

    await expect(panel).toContainText('Pending Curator Connected');
    await panel.getByRole('button', { name: /Accept Curator/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Accept/i);
  });

  test('T2-CUR-01: non-curator wallet has write controls disabled with explicit viewer lock banner @tier2', async ({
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
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await expect(panel).toContainText(/Read-Only|viewer/i);
    await expect(panel.getByRole('button', { name: /Rebalance/i })).toBeDisabled();
    await expect(panel.getByRole('button', { name: /Compound/i })).toBeDisabled();
  });

  test('T2-CUR-02: initializePosition is disabled/blocked once activeLiquidity > 0n @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ activeLiquidity: 250_000_000_000_000_000_000n });
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await expect(panel.getByRole('button', { name: /Initialize Position/i })).toBeDisabled();
  });

  test('T2-CUR-03: unaligned tickSpacing=60 or tickLower >= tickUpper blocks Rebalance inline @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await panel.getByLabel(/Lower Tick|Tick Lower/i).first().fill('-605');
    await panel.getByLabel(/Upper Tick|Tick Upper/i).first().fill('600');
    await expect(panel).toContainText(/60|spacing/i);
    await expect(panel.getByRole('button', { name: /Rebalance/i })).toBeDisabled();
  });

  test('T2-CUR-04: zero claimableCuratorFees and zero recipient block claimCuratorFees @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ claimableCuratorFees0: 0n, claimableCuratorFees1: 0n });
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await expect(panel.getByRole('button', { name: /Claim Curator Fees/i })).toBeDisabled();

    mockRpc.updateState({ claimableCuratorFees0: 1_000_000_000_000_000_000n });
    await page.getByTestId('refresh-state-btn').click();
    await panel.getByLabel(/Claim Recipient|Recipient/i).fill(ZERO_ADDRESS);
    await expect(panel.getByRole('button', { name: /Claim Curator Fees/i })).toBeDisabled();
  });

  test('T2-CUR-05: proposeCurator(0x0) rejected inline and acceptCurator disabled unless wallet equals pendingCurator @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ pendingCurator: TEST_ACCOUNTS.PENDING_CURATOR });
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const panel = page.getByTestId('feature-curator');
    await panel.getByLabel(/New Curator|Propose Curator/i).fill(ZERO_ADDRESS);
    await expect(panel.getByRole('button', { name: /Propose Curator/i })).toBeDisabled();
    await expect(panel.getByRole('button', { name: /Accept Curator/i })).toBeDisabled();
  });

  test('T1-ADM-01: non-owner sees read-only governance state without active owner writes @tier1', async ({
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
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await expect(panel).toContainText(/Read-Only/i);
    await expect(panel).toContainText(/0\.20%|20/);
  });

  test('T1-ADM-02: hook owner updates Set Fee Config behind ConfirmModal @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await panel.getByLabel(/Hook Fee/i).fill('30');
    await panel.getByLabel(/Curator Share/i).fill('4000');
    await panel.getByRole('button', { name: /Update Fee Config|Set Fee Config/i }).click();

    await expect(page.getByTestId('confirm-modal')).toBeVisible();
    await page.getByTestId('confirm-modal-submit').click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Fee/i);
  });

  test('T1-ADM-03: vault owner executes Override Curator behind ConfirmModal @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await panel.getByLabel(/Override Curator/i).fill(TEST_ACCOUNTS.PENDING_CURATOR);
    await panel.getByRole('button', { name: /Override Curator/i }).click();

    await expect(page.getByTestId('confirm-modal')).toBeVisible();
    await page.getByTestId('confirm-modal-submit').click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Curator/i);
  });

  test('T1-ADM-04: Admin warns on Hook.setCurator desync risk and marks Register Vault read-only once registered @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await expect(panel).toContainText(/desync|CuratorVault\.curator/i);
    await expect(panel.getByRole('button', { name: /Register Vault/i })).toBeDisabled();
  });

  test('T1-ADM-05: owner executes Transfer Ownership via ConfirmModal @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await panel.getByLabel(/Transfer Ownership|New Owner/i).first().fill(TEST_ACCOUNTS.RECIPIENT);
    await panel.getByRole('button', { name: /Transfer Ownership/i }).first().click();

    await expect(page.getByTestId('confirm-modal')).toBeVisible();
    await page.getByTestId('confirm-modal-submit').click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Ownership/i);
  });

  test('T2-ADM-01: non-owner wallet has all Admin write controls disabled @tier2', async ({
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
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await expect(panel.getByRole('button', { name: /Update Fee Config|Set Fee Config/i })).toBeDisabled();
    await expect(panel.getByRole('button', { name: /Override Curator/i })).toBeDisabled();
  });

  test('T2-ADM-02: hookFeeBps > 100 or curatorShareBps > 10000 rejected inline @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    const feeInput = panel.getByLabel(/Hook Fee/i);
    const shareInput = panel.getByLabel(/Curator Share/i);

    await feeInput.fill('101');
    await expect(panel).toContainText(/100|1\.00%|FeeTooHigh/i);
    await expect(panel.getByRole('button', { name: /Update Fee Config|Set Fee Config/i })).toBeDisabled();

    await feeInput.fill('25');
    await shareInput.fill('10001');
    await expect(panel).toContainText(/10000|100%/i);
    await expect(panel.getByRole('button', { name: /Update Fee Config|Set Fee Config/i })).toBeDisabled();
  });

  test('T2-ADM-03: overrideCurator(0x0) and transferOwnership(0x0) rejected inline @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await panel.getByLabel(/Override Curator/i).fill(ZERO_ADDRESS);
    await expect(panel.getByRole('button', { name: /Override Curator/i })).toBeDisabled();

    await panel.getByLabel(/Transfer Ownership|New Owner/i).first().fill(ZERO_ADDRESS);
    await expect(panel.getByRole('button', { name: /Transfer Ownership/i }).first()).toBeDisabled();
  });

  test('T2-ADM-04: registerVault stays disabled and marked immutable when registeredVault != 0x0 @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ registeredVault: CONTRACTS.curatorVault });
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await expect(panel).toContainText(/Registered|Immutable/i);
    await expect(panel.getByRole('button', { name: /Register Vault/i })).toBeDisabled();
  });

  test('T2-ADM-05: renounceOwnership modal requires exact "RENOUNCE" phrase and cancel aborts tx @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.OWNER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=admin');

    const panel = page.getByTestId('feature-admin');
    await panel.getByRole('button', { name: /Renounce Ownership/i }).first().click();

    const modal = page.getByTestId('confirm-modal');
    await expect(modal).toBeVisible();
    await expect(page.getByTestId('confirm-modal-submit')).toBeDisabled();

    await modal.getByRole('textbox').fill('RENOUNCE');
    await expect(page.getByTestId('confirm-modal-submit')).toBeEnabled();
    await page.getByTestId('confirm-modal-cancel').click();
    await expect(modal).toBeHidden();
    expect(await mockWallet.getSentTxs()).toEqual([]);
  });

  test('T3-05: Role gating separation and Hook vs Vault curator desync badge @tier3', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({
      vaultCurator: TEST_ACCOUNTS.CURATOR,
      hookCurator: TEST_ACCOUNTS.OWNER,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    await expect(page.getByTestId('feature-curator')).toContainText(/desync|mismatch/i);
    await expect(
      page.getByTestId('feature-curator').getByRole('button', { name: /Compound/i }),
    ).toBeEnabled();

    await page.getByTestId('nav-tab-admin').click();
    await expect(page.getByTestId('feature-admin')).toContainText(/desync|mismatch/i);
    await expect(
      page.getByTestId('feature-admin').getByRole('button', { name: /Override Curator/i }),
    ).toBeDisabled();
  });

  test('T4-E2E-01: Retail & Pro journey (Wrong Network -> Sepolia -> Faucet -> Vault -> Swap -> LP -> Activity Drawer) @m3 @tier4', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: '0x1',
      initiallyAuthorized: true,
    });
    await page.goto('/');

    await page.getByTestId('switch-network-btn').click();
    await expect(page.getByTestId('wrong-network-banner')).toBeHidden();

    await page.getByTestId('nav-tab-faucet').click();
    const faucet = page.getByTestId('feature-faucet');
    await faucet.getByLabel(/cUSD/i).first().fill('1000');
    await faucet.getByRole('button', { name: /Mint cUSD/i }).click();

    await page.getByTestId('nav-tab-vault').click();
    await page.getByTestId('vault-mode-deposit').click();
    const vault = page.getByTestId('feature-vault');
    await vault.getByLabel(/cUSD/i).first().fill('100');
    await vault.getByRole('button', { name: /Deposit|Approve/i }).last().click();

    await page.getByTestId('nav-tab-swap').click();
    const swap = page.getByTestId('feature-swap');
    await swap.getByLabel(/Amount|Pay|Sell/i).first().fill('25');
    await swap.getByRole('button', { name: /Swap/i }).last().click();

    await page.getByTestId('nav-tab-lp').click();
    const lp = page.getByTestId('feature-lp');
    await lp.getByRole('button', { name: 'Wide' }).click();
    await lp.getByLabel(/cUSD/i).first().fill('50');
    await lp.getByLabel(/cETH/i).first().fill('0.025');
    await lp.getByRole('button', { name: /Mint Position/i }).click();

    await page.getByTestId('activity-drawer-btn').click();
    const drawer = page.getByTestId('tx-activity-drawer');
    await expect(drawer).toContainText(/Confirmed/);
    expect(await drawer.getByRole('link', { name: /View on Etherscan/i }).count()).toBeGreaterThanOrEqual(4);
  });

  test('T4-E2E-02: Curator & Owner governance journey (Rebalance -> Compound -> Fee Config) @tier4', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=curator');

    const curatorPanel = page.getByTestId('feature-curator');
    await curatorPanel.getByLabel(/Lower Tick|Tick Lower/i).first().fill('-1200');
    await curatorPanel.getByLabel(/Upper Tick|Tick Upper/i).first().fill('1200');
    await curatorPanel.getByRole('button', { name: /Rebalance/i }).click();
    await page.getByTestId('confirm-modal-submit').click();

    await curatorPanel.getByRole('button', { name: /Compound/i }).click();

    await mockWallet.setAccount(TEST_ACCOUNTS.OWNER);
    await page.getByTestId('nav-tab-admin').click();
    const adminPanel = page.getByTestId('feature-admin');
    await adminPanel.getByLabel(/Hook Fee/i).fill('30');
    await adminPanel.getByLabel(/Curator Share/i).fill('4500');
    mockRpc.updateState({ hookFeeBps: 30, curatorShareBps: 4500 });
    await adminPanel.getByRole('button', { name: /Update Fee Config|Set Fee Config/i }).click();
    await page.getByTestId('confirm-modal-submit').click();

    await expect(page.getByTestId('kpi-fee-split')).toContainText('0.30% Hook Fee');
  });
});
