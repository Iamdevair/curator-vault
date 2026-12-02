import { expect, test } from './fixtures/testApp';
import {
  MAINNET_HEX_CHAIN_ID,
  SEPOLIA_CHAIN_ID,
  SEPOLIA_HEX_CHAIN_ID,
  shortAddr,
  TEST_ACCOUNTS,
} from './fixtures/accounts';

test.describe('Wallet Connection, EIP-6963, Network & Balance Guards @shell', () => {
  test('T1-WAL-01: single injected wallet connects and shows address, Sepolia pill, and balances @tier1', async ({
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
    await page.goto('/');

    await expect(page.getByTestId('wallet-connect-btn')).toBeVisible();
    await page.getByTestId('wallet-connect-btn').click();

    await expect(page.getByTestId('network-pill')).toHaveText(`Sepolia ${SEPOLIA_CHAIN_ID}`);
    await expect(page.locator('.wallet-address-group')).toContainText(shortAddr(TEST_ACCOUNTS.USER));
    await expect(page.getByLabel('Connected wallet balances')).toContainText('1.5 ETH');
    await expect(page.getByLabel('Connected wallet balances')).toContainText('10,000 cUSD');
    await expect(page.getByLabel('Connected wallet balances')).toContainText('10 cETH');
  });

  test('T1-WAL-02: multiple EIP-6963 providers open wallet-provider-dialog and connect chosen wallet @tier1', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
      providerName: 'Mock MetaMask',
      extraProviders: [
        { id: 'rabby-mock', name: 'Mock Rabby', rdns: 'io.rabby.mock' },
      ],
    });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    const dialog = page.getByTestId('wallet-provider-dialog');
    await expect(dialog).toBeVisible();
    await expect(dialog).toHaveAttribute('role', 'dialog');
    await expect(dialog.getByRole('button', { name: 'Mock MetaMask' })).toBeVisible();
    await expect(dialog.getByRole('button', { name: 'Mock Rabby' })).toBeVisible();

    await dialog.getByRole('button', { name: 'Mock Rabby' }).click();
    await expect(dialog).toBeHidden();
    await expect(page.locator('.wallet-address-group')).toContainText(shortAddr(TEST_ACCOUNTS.USER));
  });

  test('T1-WAL-03: copy address writes to clipboard and disconnect persists across reload @tier1', async ({
    page,
    context,
    mockRpc,
    mockWallet,
  }) => {
    await context.grantPermissions(['clipboard-read', 'clipboard-write']);
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    const copyBtn = page.getByTestId('copy-address-btn');
    await expect(copyBtn).toBeVisible();
    await copyBtn.click();
    await expect(copyBtn).toHaveAttribute('aria-label', 'Copied wallet address');

    const clipboardText = await page.evaluate(() => navigator.clipboard.readText());
    expect(clipboardText.toLowerCase()).toBe(TEST_ACCOUNTS.USER.toLowerCase());

    await page.getByTestId('wallet-disconnect-btn').click();
    await expect(page.getByTestId('wallet-connect-btn')).toBeVisible();

    await page.reload();
    await expect(page.getByTestId('wallet-connect-btn')).toBeVisible();
  });

  test('T2-SHL-03: wrong network (chainId 1) shows warning banner and switches to Sepolia with 4902 add-chain fallback @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: MAINNET_HEX_CHAIN_ID,
      initiallyAuthorized: false,
      rejectSwitchCode: 4902,
    });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    await expect(page.getByTestId('network-pill')).toHaveText('Wrong Network');
    const wrongBanner = page.getByTestId('wrong-network-banner');
    await expect(wrongBanner).toBeVisible();
    await expect(wrongBanner).toHaveAttribute('role', 'alert');
    await expect(wrongBanner).toContainText('Connected to chain 1');

    await page.getByTestId('switch-network-btn').click();

    await expect(wrongBanner).toBeHidden();
    await expect(page.getByTestId('network-pill')).toHaveText(`Sepolia ${SEPOLIA_CHAIN_ID}`);

    const requests = await mockWallet.getRequests();
    expect(requests.some((r) => r.method === 'wallet_switchEthereumChain')).toBe(true);
    expect(requests.some((r) => r.method === 'wallet_addEthereumChain')).toBe(true);
  });

  test('T2-SHL-04: connected wallet with 0 Sepolia ETH shows zero-eth-banner whose CTA opens Faucet tab @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.ZERO_ETH_USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    const zeroEthBanner = page.getByTestId('zero-eth-banner');
    await expect(zeroEthBanner).toBeVisible();
    await expect(zeroEthBanner).toHaveAttribute('role', 'alert');
    await expect(zeroEthBanner).toContainText('0 Sepolia ETH for gas');

    await zeroEthBanner.getByRole('button', { name: /Open Faucet/i }).click();
    await expect(page.getByTestId('nav-tab-faucet')).toHaveAttribute('aria-selected', 'true');
    await expect(page.getByTestId('feature-faucet')).toBeVisible();
  });

  test('T2-SHL-08: 4001 user rejection shows dismissible wallet-error-banner @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.USER,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
      rejectConnectCode: 4001,
    });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    const errorBanner = page.getByTestId('wallet-error-banner');
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toHaveAttribute('role', 'alert');
    await expect(errorBanner).toContainText(/rejected|cancelled/i);

    await errorBanner.getByRole('button', { name: 'Dismiss' }).click();
    await expect(errorBanner).toBeHidden();
  });

  test('T2-SHL-09: no browser wallet detected surfaces explicit wallet-error-banner @tier2', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({ noProvider: true });
    await page.goto('/');

    await page.getByTestId('wallet-connect-btn').click();
    const errorBanner = page.getByTestId('wallet-error-banner');
    await expect(errorBanner).toBeVisible();
    await expect(errorBanner).toContainText('No browser wallet detected');
  });

  test('T3-01: accountsChanged and chainChanged dynamically update role pills and guard banners across tabs @tier3', async ({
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
    await page.goto('/?tab=curator');
    await page.getByTestId('wallet-connect-btn').click();

    await expect(page.getByTestId('feature-curator')).toContainText('Read-Only Inspection');

    await mockWallet.setAccount(TEST_ACCOUNTS.CURATOR);
    await expect(page.getByTestId('feature-curator')).toContainText('Active Curator Connected');

    await mockWallet.setChainId(MAINNET_HEX_CHAIN_ID);
    await expect(page.getByTestId('wrong-network-banner')).toBeVisible();

    await mockWallet.setChainId(SEPOLIA_HEX_CHAIN_ID);
    await expect(page.getByTestId('wrong-network-banner')).toBeHidden();

    await page.getByTestId('nav-tab-admin').click();
    await expect(page.getByTestId('feature-admin')).toContainText('Read-Only Inspection');

    await mockWallet.setAccount(TEST_ACCOUNTS.OWNER);
    await expect(page.getByTestId('feature-admin')).toContainText('Owner Connected');
  });
});
