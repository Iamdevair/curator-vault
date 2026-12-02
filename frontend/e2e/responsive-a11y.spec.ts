import { expect, test } from './fixtures/testApp';
import { SEPOLIA_HEX_CHAIN_ID, TEST_ACCOUNTS } from './fixtures/accounts';

const VIEWPORTS = [
  { name: 'desktop-1440', width: 1440, height: 900 },
  { name: 'desktop-1280', width: 1280, height: 800 },
  { name: 'mobile-375', width: 375, height: 812 },
  { name: 'mobile-320', width: 320, height: 568 },
] as const;

const TABS = ['vault', 'swap', 'faucet', 'lp', 'curator', 'admin'] as const;

test.describe('Responsive Layout, Keyboard Navigation & WCAG AA Accessibility', () => {
  for (const vp of VIEWPORTS) {
    test(`T4-RESP-01 (${vp.name}): zero horizontal overflow and unclipped controls across all 6 tabs @shell @a11y @tier4`, async ({
      page,
      mockRpc,
      mockWallet,
    }) => {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await mockRpc.install();
      await mockWallet.install({
        account: TEST_ACCOUNTS.USER,
        chainId: SEPOLIA_HEX_CHAIN_ID,
        initiallyAuthorized: false,
      });
      await page.goto('/');
      await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
      await page.getByTestId('wallet-connect-btn').click();
      await expect(page.getByTestId('copy-address-btn')).toBeVisible();

      for (const tab of TABS) {
        await page.getByTestId(`nav-tab-${tab}`).click();
        await expect(page.getByTestId(`feature-${tab}`)).toBeVisible();

        const layoutAudit = await page.evaluate(() => {
          const docWidth = document.documentElement.scrollWidth;
          const innerW = window.innerWidth;
          const clipped: string[] = [];
          const undersized: string[] = [];

          const interactive = Array.from(
            document.querySelectorAll<HTMLElement>(
              'header button, header a, main button, main a, [role="tab"]',
            ),
          );

          const tablistRect = document
            .querySelector('.workspace-tablist')
            ?.getBoundingClientRect();
          if (tablistRect && (tablistRect.right > innerW + 1 || tablistRect.left < -1)) {
            clipped.push(
              `TABLIST(left=${tablistRect.left.toFixed(1)},right=${tablistRect.right.toFixed(1)},vw=${innerW})`,
            );
          }

          for (const el of interactive) {
            const style = window.getComputedStyle(el);
            if (style.display === 'none' || style.visibility === 'hidden') continue;
            if (el.classList.contains('skip-link')) continue;
            const rect = el.getBoundingClientRect();
            if (rect.width === 0 || rect.height === 0) continue;

            const isTab = el.getAttribute('role') === 'tab';
            if (!isTab && (rect.right > innerW + 1 || rect.left < -1)) {
              clipped.push(
                `${el.tagName}:${el.getAttribute('data-testid') ?? el.textContent?.trim() ?? ''}(left=${rect.left.toFixed(1)},right=${rect.right.toFixed(1)},vw=${innerW})`,
              );
            }
            // WCAG 2.2 SC 2.5.8 requires >= 24x24 target size for buttons/tabs/controls (inline links exempted)
            if (el.tagName !== 'A' && (rect.height < 24 || rect.width < 24)) {
              undersized.push(
                `${el.tagName}:${el.getAttribute('data-testid') ?? el.textContent?.trim() ?? ''}(${rect.width.toFixed(0)}x${rect.height.toFixed(0)})`,
              );
            }
          }

          return { docWidth, innerW, clipped, undersized };
        });

        expect(layoutAudit.docWidth).toBeLessThanOrEqual(layoutAudit.innerW);
        expect(layoutAudit.clipped).toEqual([]);
        expect(layoutAudit.undersized).toEqual([]);
      }
    });
  }

  test('T4-RESP-02: M3/M4 interactive workspaces remain unclipped across mobile 320px and desktop 1440px @m3 @m4 @feature @a11y @tier4', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      account: TEST_ACCOUNTS.CURATOR,
      chainId: SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: false,
    });

    for (const vp of [
      { width: 320, height: 568 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto('/?tab=vault');
      if (await page.getByTestId('wallet-connect-btn').isVisible()) {
        await page.getByTestId('wallet-connect-btn').click();
      }
      await expect(page.getByTestId('vault-mode-deposit')).toBeVisible();
      await expect(page.getByTestId('vault-mode-withdraw')).toBeVisible();

      for (const tab of TABS) {
        await page.getByTestId(`nav-tab-${tab}`).click();
        await expect(page.getByTestId(`feature-${tab}`)).toBeVisible();
        const overflow = await page.evaluate(
          () => document.documentElement.scrollWidth <= window.innerWidth,
        );
        expect(overflow).toBe(true);
      }
    }
  });

  test('T4-A11Y-01: skip link, roving tab Arrow/Home/End navigation, and dialog focus traps work via keyboard only @shell @a11y @tier4', async ({
    page,
    mockRpc,
    mockWallet,
  }) => {
    await mockRpc.install();
    await mockWallet.install({
      initiallyAuthorized: false,
      providerName: 'Mock MetaMask',
      extraProviders: [{ id: 'rabby', name: 'Mock Rabby', rdns: 'io.rabby.mock' }],
    });
    await page.goto('/');

    // Skip link jumps focus to #main-content
    await page.keyboard.press('Tab');
    const skipLink = page.locator('a.skip-link');
    await expect(skipLink).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('main#main-content')).toBeFocused();

    // Roving tabindex arrow keys on 6 workspace tabs
    const vaultTab = page.getByTestId('nav-tab-vault');
    await vaultTab.focus();
    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('nav-tab-swap')).toBeFocused();
    await expect(page.getByTestId('nav-tab-swap')).toHaveAttribute('aria-selected', 'true');

    await page.keyboard.press('End');
    await expect(page.getByTestId('nav-tab-admin')).toBeFocused();
    await expect(page.getByTestId('feature-admin')).toBeVisible();

    await page.keyboard.press('ArrowRight');
    await expect(page.getByTestId('nav-tab-vault')).toBeFocused();

    await page.keyboard.press('ArrowLeft');
    await expect(page.getByTestId('nav-tab-admin')).toBeFocused();

    await page.keyboard.press('Home');
    await expect(page.getByTestId('nav-tab-vault')).toBeFocused();

    // Activity Drawer focus trap & Escape restore
    const drawerBtn = page.getByTestId('activity-drawer-btn');
    await drawerBtn.click();
    const drawer = page.getByTestId('tx-activity-drawer');
    await expect(drawer).toBeVisible();
    await expect(page.getByTestId('close-activity-drawer-btn')).toBeFocused();

    await page.keyboard.press('Tab');
    const activeInsideDrawer = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-testid="tx-activity-drawer"]')),
    );
    expect(activeInsideDrawer).toBe(true);

    await page.keyboard.press('Escape');
    await expect(drawer).toBeHidden();
    await expect(drawerBtn).toBeFocused();

    // Multi-wallet dialog focus trap & Escape restore
    const connectBtn = page.getByTestId('wallet-connect-btn');
    await connectBtn.click();
    const providerDialog = page.getByTestId('wallet-provider-dialog');
    await expect(providerDialog).toBeVisible();

    await page.keyboard.press('Tab');
    const activeInsideModal = await page.evaluate(() =>
      Boolean(document.activeElement?.closest('[data-testid="wallet-provider-dialog"]')),
    );
    expect(activeInsideModal).toBe(true);

    await page.keyboard.press('Escape');
    await expect(providerDialog).toBeHidden();
    await expect(connectBtn).toBeFocused();
  });

  test('T4-A11Y-02: semantic landmarks, heading hierarchy, accessible names, translate=no, and WCAG AA contrast @shell @a11y @tier4', async ({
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
    await expect(page.getByTestId('kpi-tvl')).toContainText('2,500 cUSD');
    await page.getByTestId('wallet-connect-btn').click();
    await expect(page.getByTestId('copy-address-btn')).toBeVisible();

    const a11yAudit = await page.evaluate(() => {
      const hasHeader = Boolean(document.querySelector('header'));
      const hasNav = Boolean(document.querySelector('nav[aria-label="Primary navigation"]'));
      const hasMain = Boolean(document.querySelector('main#main-content'));
      const hasTabPanel = Boolean(document.querySelector('section[role="tabpanel"]'));
      const toastLive = document
        .querySelector('[data-testid="toast-region"]')
        ?.getAttribute('aria-live');

      const headings = Array.from(document.querySelectorAll('h1, h2, h3, h4, h5, h6')).map((h) =>
        Number(h.tagName.slice(1)),
      );
      let skippedHeading = false;
      for (let i = 1; i < headings.length; i += 1) {
        if (headings[i] - headings[i - 1] > 1) {
          skippedHeading = true;
        }
      }

      const unnamedButtons: string[] = [];
      for (const btn of Array.from(document.querySelectorAll('button'))) {
        const label =
          btn.getAttribute('aria-label') ||
          btn.getAttribute('aria-labelledby') ||
          btn.textContent?.trim() ||
          '';
        if (!label) {
          unnamedButtons.push(btn.outerHTML.slice(0, 80));
        }
      }

      const hasTranslateNoBrand = Boolean(
        document.querySelector('.brand-title [translate="no"]'),
      );
      const hasTranslateNoNetwork = Boolean(
        document.querySelector('[data-testid="network-pill"] [translate="no"]'),
      );

      // WCAG AA contrast verification for text & control borders
      const parseRgba = (raw: string): [number, number, number, number] => {
        const match = raw.match(/rgba?\(([^)]+)\)/);
        if (!match) return [0, 0, 0, 1];
        const parts = match[1].split(',').map((s) => Number(s.trim()));
        return [parts[0] ?? 0, parts[1] ?? 0, parts[2] ?? 0, parts[3] ?? 1];
      };
      const blend = (
        fg: [number, number, number, number],
        bg: [number, number, number],
      ): [number, number, number] => {
        const a = fg[3];
        return [
          fg[0] * a + bg[0] * (1 - a),
          fg[1] * a + bg[1] * (1 - a),
          fg[2] * a + bg[2] * (1 - a),
        ];
      };
      const luminance = ([r, g, b]: [number, number, number]) => {
        const lin = [r, g, b].map((v) => {
          const c = v / 255;
          return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
        });
        return 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
      };
      const contrastRatio = (
        c1: [number, number, number],
        c2: [number, number, number],
      ) => {
        const l1 = luminance(c1);
        const l2 = luminance(c2);
        const hi = Math.max(l1, l2);
        const lo = Math.min(l1, l2);
        return (hi + 0.05) / (lo + 0.05);
      };

      const canvasRgb: [number, number, number] = [13, 19, 28]; // #0D131C
      const resolveBg = (el: Element): [number, number, number] => {
        let cur: Element | null = el;
        const layers: Array<[number, number, number, number]> = [];
        while (cur) {
          const bg = parseRgba(window.getComputedStyle(cur).backgroundColor);
          if (bg[3] > 0) layers.push(bg);
          cur = cur.parentElement;
        }
        let acc = canvasRgb;
        for (let i = layers.length - 1; i >= 0; i -= 1) {
          acc = blend(layers[i], acc);
        }
        return acc;
      };

      const lowContrast: string[] = [];
      const textTargets = Array.from(
        document.querySelectorAll(
          'h1, h2, h3, .kpi-label, .kpi-value, .kpi-sub, .workspace-tab, .btn, .pill, .disclosure-box',
        ),
      );
      for (const el of textTargets) {
        const style = window.getComputedStyle(el);
        if (style.display === 'none' || style.visibility === 'hidden') continue;
        const fg = parseRgba(style.color);
        const bg = resolveBg(el);
        const fgResolved = blend(fg, bg);
        const ratio = contrastRatio(fgResolved, bg);
        const fontSize = parseFloat(style.fontSize);
        const fontWeight = parseInt(style.fontWeight, 10) || 400;
        const isLarge = fontSize >= 24 || (fontSize >= 18.66 && fontWeight >= 700);
        const minRatio = isLarge ? 3.0 : 4.5;
        if (ratio < minRatio) {
          lowContrast.push(
            `${el.tagName}.${el.className}: ratio=${ratio.toFixed(2)} < ${minRatio}`,
          );
        }
      }

      return {
        hasHeader,
        hasNav,
        hasMain,
        hasTabPanel,
        toastLive,
        h1Count: headings.filter((h) => h === 1).length,
        skippedHeading,
        unnamedButtons,
        hasTranslateNoBrand,
        hasTranslateNoNetwork,
        lowContrast,
      };
    });

    expect(a11yAudit.hasHeader).toBe(true);
    expect(a11yAudit.hasNav).toBe(true);
    expect(a11yAudit.hasMain).toBe(true);
    expect(a11yAudit.hasTabPanel).toBe(true);
    expect(a11yAudit.toastLive).toBe('polite');
    expect(a11yAudit.h1Count).toBe(1);
    expect(a11yAudit.skippedHeading).toBe(false);
    expect(a11yAudit.unnamedButtons).toEqual([]);
    expect(a11yAudit.hasTranslateNoBrand).toBe(true);
    expect(a11yAudit.hasTranslateNoNetwork).toBe(true);
    expect(a11yAudit.lowContrast).toEqual([]);
  });
});
