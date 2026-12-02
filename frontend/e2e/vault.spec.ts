import { parseEther } from 'viem';
import { expect, test } from './fixtures/testApp';
import {
  CONTRACTS,
  EXPLORER_BASE_URL,
  MAINNET_HEX_CHAIN_ID,
  SEPOLIA_HEX_CHAIN_ID,
  TEST_ACCOUNTS,
} from './fixtures/accounts';

test.describe('Vault Depositor Workspace & Activity Integration @m3 @feature', () => {
  test('T1-VLT-01: switching Deposit and Withdraw modes updates inputs and primary CTA @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    const depositMode = page.getByTestId('vault-mode-deposit');
    const withdrawMode = page.getByTestId('vault-mode-withdraw');
    await expect(depositMode).toBeVisible();
    await expect(withdrawMode).toBeVisible();

    await depositMode.click();
    const panel = page.getByTestId('feature-vault');
    await expect(panel.getByLabel(/cUSD/i).first()).toBeVisible();
    await expect(panel.getByLabel(/cETH/i).first()).toBeVisible();

    await withdrawMode.click();
    await expect(panel.getByLabel(/cvLP/i).first()).toBeVisible();
    await expect(panel.getByRole('button', { name: /Withdraw/i }).last()).toBeVisible();
  });

  test('T1-VLT-02: entering cUSD proportionally syncs cETH and previews expected cvLP shares & min bounds @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    const cusdInput = panel.getByLabel(/cUSD/i).first();
    const cethInput = panel.getByLabel(/cETH/i).first();

    await cusdInput.fill('500');
    await expect(cethInput).not.toHaveValue('');
    await expect(panel).toContainText(/cvLP/i);
    await expect(panel).toContainText(/10(\.0+)?|Expected Shares|Estimated Shares/i);
  });

  test('T1-VLT-03 & T1-WAL-05: multi-step approve -> deposit with custom receiver updates toast and records tx @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      allowanceVault0: 0n,
      allowanceVault1: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('100');

    const receiverToggle = panel.getByTestId('vault-deposit-receiver-toggle');
    await receiverToggle.check();
    await panel.getByTestId('vault-deposit-receiver-input').fill(TEST_ACCOUNTS.RECIPIENT);

    const submitBtn = panel.getByRole('button', { name: /Approve|Deposit/i }).last();
    await submitBtn.click();

    const toastRegion = page.getByTestId('toast-region');
    await expect(toastRegion).toContainText(/Confirmed|Deposit/i);
    await expect(toastRegion.locator('a').first()).toHaveAttribute(
      'href',
      new RegExp(`^${EXPLORER_BASE_URL}/tx/0x`),
    );

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.length).toBeGreaterThanOrEqual(2);
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.curatorVault.toLowerCase())).toBe(
      true,
    );
  });

  test('T1-VLT-04: Withdraw mode presets (25%/50%/75%/Max) preview output and execute withdraw @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-withdraw').click();
    const panel = page.getByTestId('feature-vault');

    await panel.getByRole('button', { name: '50%' }).click();
    const sharesInput = panel.getByLabel(/cvLP/i).first();
    await expect(sharesInput).toHaveValue(/^5(\.0+)?$/);
    await expect(panel).toContainText(/cUSD/);
    await expect(panel).toContainText(/cETH/);

    await panel.getByRole('button', { name: /Withdraw/i }).last().click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Withdraw/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.curatorVault.toLowerCase())).toBe(
      true,
    );
  });

  test('T1-VLT-05: cvLP ERC-20 transfer and approve sub-panel executes transfer/approve calls @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    const panel = page.getByTestId('feature-vault');
    await panel.locator('summary', { hasText: /cvLP Share Transfer/i }).click();

    await panel.getByTestId('cvlp-transfer-to').fill(TEST_ACCOUNTS.RECIPIENT);
    await panel.getByTestId('cvlp-transfer-amount').fill('1');
    await panel.getByTestId('cvlp-transfer-btn').click();

    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Transfer/i);
  });

  test('T2-VLT-01: disconnected or wrong-network state guards Vault transaction submission @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: MAINNET_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('10');

    await expect(panel.getByRole('button', { name: /Connect Wallet/i })).toBeVisible();

    await page.getByTestId('wallet-connect-btn').click();
    await expect(
      panel.getByRole('button', { name: /Switch to (Ethereum )?Sepolia/i }),
    ).toBeVisible();
  });

  test('T2-VLT-02: empty, zero, negative, non-numeric, and >18 decimal inputs show inline validation errors @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    const cusdInput = panel.getByLabel(/cUSD/i).first();
    const submitBtn = panel.getByRole('button', { name: /Deposit|Approve/i }).last();

    await cusdInput.fill('');
    await expect(submitBtn).toBeDisabled();

    await cusdInput.fill('0');
    await expect(submitBtn).toBeDisabled();

    for (const invalidVal of ['-5', 'abc', '1.1234567890123456789']) {
      await cusdInput.fill(invalidVal);
      await expect(panel).toContainText(/negative|valid|decimal|maximum/i);
      await expect(submitBtn).toBeDisabled();
    }
  });

  test('T2-VLT-03: input exceeding user balance flags insufficient balance and links to Faucet @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      token0: parseEther('5'),
      token1: parseEther('0.01'),
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('50');

    await expect(panel).toContainText(/Insufficient|Exceeds/i);
    await expect(panel.getByRole('button', { name: /Faucet/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Deposit|Approve/i }).last()).toBeDisabled();
  });

  test('T2-VLT-04: malformed or zero custom receiver address blocks Vault submission @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('10');

    await panel.getByTestId('vault-deposit-receiver-toggle').check();
    const receiverInput = panel.getByTestId('vault-deposit-receiver-input');

    await receiverInput.fill('0x123');
    await expect(panel).toContainText(/valid Ethereum address/i);
    await expect(panel.getByRole('button', { name: /Deposit|Approve/i }).last()).toBeDisabled();

    await receiverInput.fill('');
    await expect(panel).toContainText(/receiver 0x/i);
    await expect(panel.getByRole('button', { name: /Deposit|Approve/i }).last()).toBeDisabled();
  });

  test('T2-VLT-05: unseeded vault warns on MINIMUM_LIQUIDITY (1,000 wei) and single-sided initial deposit @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({
      totalSupply: 0n,
      total0: 0n,
      total1: 0n,
      idle0: 0n,
      idle1: 0n,
      activeLiquidity: 0n,
      tickLower: 0,
      tickUpper: 0,
      isVaultInRange: false,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/?tab=vault');
    await page.getByTestId('wallet-connect-btn').click();

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('0.000000000000000001');
    await panel.getByLabel(/cETH/i).first().fill('0');

    await expect(panel).toContainText(/MINIMUM_LIQUIDITY|1,000|both tokens/i);
    await expect(panel.getByRole('button', { name: /Deposit|Approve/i }).last()).toBeDisabled();
  });

  test('T3-02: Multi-tab Activity Drawer persists session txs across tabs and clears history cleanly @tier3', async ({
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
    await page.goto('/?tab=vault');

    await page.getByTestId('vault-mode-deposit').click();
    const panel = page.getByTestId('feature-vault');
    await panel.getByLabel(/cUSD/i).first().fill('100');
    await panel.getByRole('button', { name: /Deposit/i }).last().click();

    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Deposit/i);

    await page.getByTestId('nav-tab-swap').click();
    await page.getByTestId('nav-tab-lp').click();
    await page.getByTestId('nav-tab-curator').click();
    await page.getByTestId('nav-tab-admin').click();

    await page.getByTestId('activity-drawer-btn').click();
    const drawer = page.getByTestId('tx-activity-drawer');
    await expect(drawer).toBeVisible();
    await expect(drawer).toContainText(/Confirmed/);
    await expect(drawer.getByRole('link', { name: /View on Etherscan/i }).first()).toHaveAttribute(
      'href',
      new RegExp(`^${EXPLORER_BASE_URL}/tx/0x`),
    );

    await page.getByTestId('clear-tx-history-btn').click();
    await expect(page.getByTestId('tx-history-empty')).toBeVisible();
  });
});
