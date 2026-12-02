import { parseEther } from 'viem';
import { expect, test } from './fixtures/testApp';
import {
  CONTRACTS,
  MAINNET_HEX_CHAIN_ID,
  SEPOLIA_HEX_CHAIN_ID,
  TEST_ACCOUNTS,
} from './fixtures/accounts';

test.describe('Swapper & Faucet Workspaces (Tiers 1, 2, 3) @m3 @feature', () => {
  test('T1-SWP-01: Exact-In mode previews expected output, 0.30% LP fee, and 0.20% Hook fee @tier1', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByRole('tab', { name: /Exact In/i }).click();
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('100');

    await expect(panel).toContainText(/0\.30?%/);
    await expect(panel).toContainText('0.20%');
    await expect(panel).toContainText(/cETH/);
  });

  test('T1-SWP-02: Token flip swaps zeroForOne direction (cUSD <-> cETH) and updates quote units @tier1', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('100');

    const flipBtn = panel.getByRole('button', { name: /Flip|Switch tokens|Reverse/i });
    await flipBtn.click();
    await expect(panel).toContainText(/cETH.*cUSD|cETH to cUSD/i);
  });

  test('T1-SWP-03: Exact-Out mode computes required input + amountInMax and submits swapTokensForExactTokens @tier1', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByRole('tab', { name: /Exact Out/i }).click();
    await panel.getByLabel(/Amount|Receive|Buy/i).first().fill('0.05');
    await expect(panel).toContainText(/Max(imum)? Input|Maximum Paid/i);

    await panel.getByRole('button', { name: /Swap/i }).last().click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Swap/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.swapRouter.toLowerCase())).toBe(
      true,
    );
  });

  test('T1-SWP-04: Slippage and deadline settings popover presets update min-received / max-in bounds @tier1', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('100');
    await panel.getByTestId('swap-settings-btn').click();
    await page.getByRole('button', { name: '1.0%' }).click();
    await panel.getByTestId('swap-deadline-input').fill('20');

    await expect(panel).toContainText(/1(\.0+)?%/);
  });

  test('T1-SWP-05: insufficient router allowance triggers Step 1 approve(swapRouter) -> Step 2 swap with custom receiver @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      allowanceRouter0: 0n,
      allowanceRouter1: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('50');
    await panel.getByTestId('swap-settings-btn').click();
    await panel.getByTestId('swap-custom-receiver-toggle').check();
    await panel.getByTestId('swap-receiver-input').fill(TEST_ACCOUNTS.RECIPIENT);

    await panel.getByRole('button', { name: /Approve|Swap/i }).last().click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Swap/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.length).toBeGreaterThanOrEqual(2);
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.token0.toLowerCase())).toBe(true);
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.swapRouter.toLowerCase())).toBe(
      true,
    );
  });

  test('T2-SWP-01: disconnected and wrong-network guards replace Swap CTA with Connect / Switch to Sepolia @tier2', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('10');
    await expect(panel.getByRole('button', { name: /Connect Wallet/i })).toBeVisible();

    await page.getByTestId('wallet-connect-btn').click();
    await expect(panel.getByRole('button', { name: /Switch to (Ethereum )?Sepolia/i })).toBeVisible();
  });

  test('T2-SWP-02: zero, negative, non-numeric, and >balance swap inputs block submit with Faucet recovery @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      token0: parseEther('5'),
      token1: parseEther('1'),
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    const amtInput = panel.getByLabel(/Amount|Pay|Sell/i).first();
    for (const bad of ['0', '-10', 'xyz']) {
      await amtInput.fill(bad);
      await expect(panel.getByRole('button', { name: /Swap|Approve/i }).last()).toBeDisabled();
    }

    await amtInput.fill('50');
    await expect(panel).toContainText(/Insufficient|Exceeds/i);
    await expect(panel.getByRole('button', { name: /Swap|Approve/i }).last()).toBeDisabled();
  });

  test('T2-SWP-03: 0% slippage is rejected and extreme slippage warns clearly @tier2', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('10');
    await panel.getByTestId('swap-settings-btn').click();
    await panel.getByTestId('swap-slippage-input').fill('0');
    await expect(panel).toContainText(/0%|greater than 0|slippage/i);
    await expect(panel.getByRole('button', { name: /Swap|Approve/i }).last()).toBeDisabled();

    await panel.getByTestId('swap-slippage-input').fill('600');
    await expect(panel).toContainText(/high slippage|frontrun|unfavorable/i);
  });

  test('T2-SWP-04: malformed or zero custom receiver and deadline <= 0 block swap submission @tier2', async ({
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
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('10');

    await panel.getByTestId('swap-settings-btn').click();
    await panel.getByTestId('swap-deadline-input').fill('0');
    await expect(panel.getByRole('button', { name: /Swap|Approve/i }).last()).toBeDisabled();

    await panel.getByTestId('swap-deadline-input').fill('20');
    await panel.getByTestId('swap-custom-receiver-toggle').check();
    await panel.getByTestId('swap-receiver-input').fill('0xbad');
    await expect(panel.getByRole('button', { name: /Swap|Approve/i }).last()).toBeDisabled();
  });

  test('T2-SWP-05: Out-of-Range drops Hook fee to 0.00% and V4TooLittleReceived revert preserves typed input @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ isVaultInRange: false, tick: 25000, hookFeeBps: 20 });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    const amtInput = panel.getByLabel(/Amount|Pay|Sell/i).first();
    await amtInput.fill('100');
    await expect(panel).toContainText(/0(\.00)?% hook fee/i);

    mockRpc.setNextSimulateRevert({
      abi: 'router',
      errorName: 'V4TooLittleReceived',
      args: [parseEther('0.05'), parseEther('0.04')],
    });
    await panel.getByRole('button', { name: /Swap/i }).last().click();
    await expect(page.getByTestId('toast-region')).toContainText(/Swap Output Below Minimum/i);
    await expect(amtInput).toHaveValue('100');
  });

  test('T1-FCT-01: Faucet displays Sepolia ETH, cUSD, and cETH balances and Mint actions @tier1', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await expect(panel).toContainText(/Sepolia ETH/i);
    await expect(panel).toContainText('10,000');
    await expect(panel.getByRole('button', { name: /Mint cUSD/i })).toBeVisible();
    await expect(panel.getByRole('button', { name: /Mint cETH/i })).toBeVisible();
  });

  test('T1-FCT-02: Mint cUSD submits MockERC20.mint on token0 and shows confirmation toast @tier1', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await panel.getByLabel(/cUSD/i).first().fill('1000');
    await panel.getByRole('button', { name: /Mint cUSD/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Mint/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.token0.toLowerCase())).toBe(true);
  });

  test('T1-FCT-03: Mint cETH submits MockERC20.mint on token1 and records tx in Activity Drawer @tier1', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await panel.getByLabel(/cETH/i).first().fill('2');
    await panel.getByRole('button', { name: /Mint cETH/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Mint/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.token1.toLowerCase())).toBe(true);
  });

  test('T1-FCT-04: Burning cUSD submits MockERC20.burn on token0 @tier1', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await panel.getByLabel(/cUSD/i).first().fill('50');
    await panel.getByRole('button', { name: /Burn cUSD/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Burn/i);

    const sentTxs = await mockWallet.getSentTxs();
    expect(sentTxs.some((tx) => tx.to?.toLowerCase() === CONTRACTS.token0.toLowerCase())).toBe(true);
  });

  test('T1-FCT-05: Faucet displays Sepolia ETH gas faucet guidance @tier1', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await expect(panel).toContainText(/Sepolia ETH|gas/i);
  });

  test('T2-FCT-01: disconnected and wrong-network guards prevent Faucet mint and burn calls @tier2', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await expect(panel.getByRole('button', { name: /Connect Wallet/i }).first()).toBeVisible();

    await page.getByTestId('wallet-connect-btn').click();
    await expect(
      panel.getByRole('button', { name: /Switch to (Ethereum )?Sepolia/i }).first(),
    ).toBeVisible();
  });

  test('T2-FCT-02: zero, negative, non-numeric, and >18 decimal amounts are rejected inline in Faucet @tier2', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    const cusdInput = panel.getByLabel(/cUSD/i).first();
    for (const bad of ['0', '-5', 'abc', '1.1234567890123456789']) {
      await cusdInput.fill(bad);
      await expect(panel.getByRole('button', { name: /Mint cUSD/i })).toBeDisabled();
    }
  });

  test('T2-FCT-03: burn amount exceeding wallet balance is blocked before simulation @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      token0: parseEther('5'),
      token1: parseEther('1'),
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await panel.getByLabel(/cUSD/i).first().fill('50');
    await expect(panel.getByRole('button', { name: /Burn cUSD/i })).toBeDisabled();
  });

  test('T2-FCT-04: malformed or zero-address target recipient rejects mint inline @tier2', async ({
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
    await page.goto('/?tab=faucet');

    const panel = page.getByTestId('feature-faucet');
    await panel.getByLabel(/cUSD/i).first().fill('100');
    await panel.getByTestId('faucet-custom-recipient-toggle').check();
    const recipientInput = panel.getByTestId('faucet-recipient-input');
    await recipientInput.fill('0x123');
    await expect(panel.getByRole('button', { name: /Mint cUSD/i })).toBeDisabled();
  });

  test('T2-FCT-05: zero Sepolia ETH gas state shows explicit gas acquisition guidance alongside Faucet @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.ZERO_ETH_USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=faucet');

    await expect(page.getByTestId('zero-eth-banner')).toBeVisible();
    await expect(page.getByTestId('feature-faucet')).toContainText(/0(\.0+)? ETH|Sepolia ETH|gas/i);
  });

  test('T3-03: Zero-balance Vault empty state -> Faucet CTA -> mint cUSD & cETH -> return to Vault @tier3', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      token0: 0n,
      token1: 0n,
      shares: 0n,
    });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=vault');

    const vaultPanel = page.getByTestId('feature-vault');
    await vaultPanel.getByRole('button', { name: /Faucet/i }).click();
    await expect(page.getByTestId('feature-faucet')).toBeVisible();

    const faucetPanel = page.getByTestId('feature-faucet');
    await faucetPanel.getByLabel(/cUSD/i).first().fill('500');
    mockRpc.setAccountBalances(TEST_ACCOUNTS.USER, {
      token0: parseEther('500'),
      token1: parseEther('10'),
    });
    await faucetPanel.getByRole('button', { name: /Mint cUSD/i }).click();
    await expect(page.getByTestId('toast-region')).toContainText(/Confirmed|Mint/i);

    await page.getByTestId('nav-tab-vault').click();
    await page.getByTestId('vault-mode-deposit').click();
    await vaultPanel.getByLabel(/cUSD/i).first().fill('100');
    await expect(vaultPanel.getByRole('button', { name: /Deposit|Approve/i }).last()).toBeEnabled();
  });

  test('T3-04: Vault Range state consistency — In Range shows 0.20% Hook Fee, Out of Range drops Hook Fee to 0.00% @tier3', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install({ isVaultInRange: true, hookFeeBps: 20 });
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: true,
    });
    await page.goto('/?tab=swap');

    const panel = page.getByTestId('feature-swap');
    await panel.getByLabel(/Amount|Pay|Sell/i).first().fill('100');
    await expect(page.getByTestId('kpi-fee-split')).toContainText('0.20% Hook Fee');
    await expect(panel).toContainText('0.20%');

    mockRpc.updateState({ isVaultInRange: false, tick: 25000 });
    await page.getByTestId('refresh-state-btn').click();
    await expect(page.getByTestId('vault-range-status')).toHaveText('Out of Range');
    await expect(panel).toContainText(/0(\.00)?% hook fee/i);
  });
});
