import { test as base, expect } from '@playwright/test';
import { createRpcMockController, type RpcMockController } from './rpcMock';
import { createWalletMockController, type WalletMockController } from './walletMock';

export interface AppFixtures {
  mockRpc: RpcMockController;
  mockWallet: WalletMockController;
}

export const test = base.extend<AppFixtures>({
  mockRpc: async ({ page }, use) => {
    const controller = createRpcMockController(page);
    await use(controller);
  },
  mockWallet: async ({ page }, use) => {
    const controller = createWalletMockController(page);
    await use(controller);
  },
});

export { expect };
