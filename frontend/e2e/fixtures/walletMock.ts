import type { Page } from '@playwright/test';
import { SEPOLIA_HEX_CHAIN_ID, TEST_ACCOUNTS } from './accounts';

export interface ExtraProviderConfig {
  id: string;
  name: string;
  rdns: string;
  icon?: string;
}

export interface WalletMockOptions {
  account?: `0x${string}`;
  chainId?: `0x${string}`;
  initiallyAuthorized?: boolean;
  noProvider?: boolean;
  providerName?: string;
  providerRdns?: string;
  extraProviders?: ExtraProviderConfig[];
  rejectConnectCode?: number;
  rejectSwitchCode?: number;
  rejectTxCode?: number;
}

export interface RecordedWalletRequest {
  method: string;
  params?: unknown;
}

export interface RecordedSentTx {
  hash: `0x${string}`;
  from?: string;
  to?: string;
  data?: string;
  value?: string;
}

interface WalletMockBridge {
  setAccount: (nextAccount: `0x${string}` | null) => void;
  setChainId: (nextChainId: `0x${string}`) => void;
  setRejectConnectCode: (code: number | null) => void;
  setRejectSwitchCode: (code: number | null) => void;
  setRejectTxCode: (code: number | null) => void;
  getRequests: () => RecordedWalletRequest[];
  getSentTxs: () => RecordedSentTx[];
  clearRequests: () => void;
}

export interface WalletMockController {
  install: (options?: WalletMockOptions) => Promise<void>;
  setAccount: (account: `0x${string}` | null) => Promise<void>;
  setChainId: (chainId: `0x${string}`) => Promise<void>;
  setRejectConnectCode: (code: number | null) => Promise<void>;
  setRejectSwitchCode: (code: number | null) => Promise<void>;
  setRejectTxCode: (code: number | null) => Promise<void>;
  getRequests: () => Promise<RecordedWalletRequest[]>;
  getSentTxs: () => Promise<RecordedSentTx[]>;
  clearRequests: () => Promise<void>;
}

interface SerializedWalletInit {
  account: string;
  chainId: string;
  initiallyAuthorized: boolean;
  noProvider: boolean;
  providerName: string;
  providerRdns: string;
  extraProviders: ExtraProviderConfig[];
  rejectConnectCode: number | null;
  rejectSwitchCode: number | null;
  rejectTxCode: number | null;
}

export function createWalletMockController(page: Page): WalletMockController {
  let installed = false;

  const install = async (options: WalletMockOptions = {}) => {
    const config: SerializedWalletInit = {
      account: options.account ?? TEST_ACCOUNTS.USER,
      chainId: options.chainId ?? SEPOLIA_HEX_CHAIN_ID,
      initiallyAuthorized: options.initiallyAuthorized ?? false,
      noProvider: options.noProvider ?? false,
      providerName: options.providerName ?? 'Mock MetaMask',
      providerRdns: options.providerRdns ?? 'io.metamask.mock',
      extraProviders: options.extraProviders ?? [],
      rejectConnectCode: options.rejectConnectCode ?? null,
      rejectSwitchCode: options.rejectSwitchCode ?? null,
      rejectTxCode: options.rejectTxCode ?? null,
    };

    if (installed) {
      await page.evaluate((cfg) => {
        const w = window as unknown as { __walletMock?: WalletMockBridge };
        if (w.__walletMock) {
          w.__walletMock.setAccount(cfg.initiallyAuthorized ? (cfg.account as `0x${string}`) : null);
          w.__walletMock.setChainId(cfg.chainId as `0x${string}`);
          w.__walletMock.setRejectConnectCode(cfg.rejectConnectCode);
          w.__walletMock.setRejectSwitchCode(cfg.rejectSwitchCode);
          w.__walletMock.setRejectTxCode(cfg.rejectTxCode);
        }
      }, config);
      return;
    }

    installed = true;

    await page.addInitScript((cfg: SerializedWalletInit) => {
      if (cfg.noProvider) {
        return;
      }

      const listeners = new Map<string, Set<(...args: unknown[]) => void>>();
      const requests: RecordedWalletRequest[] = [];
      const sentTxs: RecordedSentTx[] = [];
      let txCounter = 0;

      let currentAccount: string | null = cfg.initiallyAuthorized ? cfg.account : null;
      let pendingAccount = cfg.account;
      let currentChainId = cfg.chainId;
      let rejectConnectCode = cfg.rejectConnectCode;
      let rejectSwitchCode = cfg.rejectSwitchCode;
      let rejectTxCode = cfg.rejectTxCode;
      let addedChains = new Set<string>();

      const emit = (event: string, ...args: unknown[]) => {
        const set = listeners.get(event);
        if (!set) return;
        set.forEach((fn) => {
          try {
            fn(...args);
          } catch {
            // ignore listener error in mock
          }
        });
      };

      const makeRpcError = (code: number, message: string) => {
        const err = new Error(message) as Error & { code: number };
        err.code = code;
        return err;
      };

      const nextTxHash = (): `0x${string}` => {
        txCounter += 1;
        const suffix = txCounter.toString(16).padStart(64, 'a');
        return `0x${suffix}`;
      };

      const provider = {
        isMetaMask: true,
        on(event: string, cb: (...args: unknown[]) => void) {
          if (!listeners.has(event)) {
            listeners.set(event, new Set());
          }
          listeners.get(event)?.add(cb);
        },
        removeListener(event: string, cb: (...args: unknown[]) => void) {
          listeners.get(event)?.delete(cb);
        },
        async request(args: { method: string; params?: unknown }) {
          requests.push({ method: args.method, params: args.params });

          switch (args.method) {
            case 'eth_chainId':
              return currentChainId;
            case 'net_version':
              return String(parseInt(currentChainId, 16));
            case 'eth_accounts':
              return currentAccount ? [currentAccount] : [];
            case 'eth_requestAccounts': {
              if (rejectConnectCode !== null) {
                throw makeRpcError(rejectConnectCode, 'User rejected the request.');
              }
              currentAccount = pendingAccount;
              return currentAccount ? [currentAccount] : [];
            }
            case 'wallet_switchEthereumChain': {
              if (rejectSwitchCode !== null) {
                const codeToThrow = rejectSwitchCode;
                if (codeToThrow === 4902) {
                  rejectSwitchCode = null;
                }
                throw makeRpcError(codeToThrow, 'Chain switch error');
              }
              const paramsArr = Array.isArray(args.params)
                ? (args.params as Array<{ chainId?: string }>)
                : [];
              const nextChain = paramsArr[0]?.chainId;
              if (nextChain) {
                currentChainId = nextChain;
                emit('chainChanged', currentChainId);
              }
              return null;
            }
            case 'wallet_addEthereumChain': {
              const paramsArr = Array.isArray(args.params)
                ? (args.params as Array<{ chainId?: string }>)
                : [];
              const nextChain = paramsArr[0]?.chainId;
              if (nextChain) {
                addedChains.add(nextChain);
                currentChainId = nextChain;
                emit('chainChanged', currentChainId);
              }
              return null;
            }
            case 'eth_sendTransaction': {
              if (rejectTxCode !== null) {
                throw makeRpcError(rejectTxCode, 'User rejected transaction.');
              }
              const txParams = Array.isArray(args.params)
                ? (args.params[0] as { from?: string; to?: string; data?: string; value?: string })
                : {};
              const hash = nextTxHash();
              sentTxs.push({
                hash,
                from: txParams?.from,
                to: txParams?.to,
                data: txParams?.data,
                value: txParams?.value,
              });
              return hash;
            }
            case 'personal_sign':
            case 'eth_signTypedData_v4': {
              if (rejectTxCode !== null) {
                throw makeRpcError(rejectTxCode, 'User rejected signature.');
              }
              return `0x${'11'.repeat(32)}${'22'.repeat(32)}1b`;
            }
            default:
              return null;
          }
        },
      };

      (window as unknown as { ethereum: typeof provider }).ethereum = provider;

      const defaultIcon =
        'data:image/svg+xml,<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16"><circle cx="8" cy="8" r="7" fill="%2338BDF8"/></svg>';

      const providersToAnnounce = [
        {
          info: {
            uuid: '11111111-1111-4111-8111-111111111111',
            name: cfg.providerName,
            icon: defaultIcon,
            rdns: cfg.providerRdns,
          },
          provider,
        },
        ...cfg.extraProviders.map((extra, idx) => ({
          info: {
            uuid: `22222222-2222-4222-8222-22222222220${idx + 1}`,
            name: extra.name,
            icon: extra.icon ?? defaultIcon,
            rdns: extra.rdns,
          },
          provider: {
            ...provider,
            on: provider.on,
            removeListener: provider.removeListener,
            request: provider.request,
          },
        })),
      ];

      const announceAll = () => {
        for (const detail of providersToAnnounce) {
          window.dispatchEvent(
            new CustomEvent('eip6963:announceProvider', { detail }),
          );
        }
      };

      window.addEventListener('eip6963:requestProvider', announceAll);
      announceAll();

      const bridge: WalletMockBridge = {
        setAccount: (nextAccount) => {
          currentAccount = nextAccount;
          if (nextAccount) {
            pendingAccount = nextAccount;
          }
          emit('accountsChanged', nextAccount ? [nextAccount] : []);
        },
        setChainId: (nextChainId) => {
          currentChainId = nextChainId;
          emit('chainChanged', nextChainId);
        },
        setRejectConnectCode: (code) => {
          rejectConnectCode = code;
        },
        setRejectSwitchCode: (code) => {
          rejectSwitchCode = code;
        },
        setRejectTxCode: (code) => {
          rejectTxCode = code;
        },
        getRequests: () => requests.slice(),
        getSentTxs: () => sentTxs.slice(),
        clearRequests: () => {
          requests.length = 0;
          sentTxs.length = 0;
        },
      };

      (window as unknown as { __walletMock: WalletMockBridge }).__walletMock = bridge;
    }, config);
  };

  return {
    install,
    setAccount: async (account) => {
      await page.evaluate((next) => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.setAccount(next);
      }, account);
    },
    setChainId: async (chainId) => {
      await page.evaluate((next) => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.setChainId(next);
      }, chainId);
    },
    setRejectConnectCode: async (code) => {
      await page.evaluate((next) => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.setRejectConnectCode(next);
      }, code);
    },
    setRejectSwitchCode: async (code) => {
      await page.evaluate((next) => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.setRejectSwitchCode(next);
      }, code);
    },
    setRejectTxCode: async (code) => {
      await page.evaluate((next) => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.setRejectTxCode(next);
      }, code);
    },
    getRequests: async () => {
      return page.evaluate(() => {
        return (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.getRequests() ?? [];
      });
    },
    getSentTxs: async () => {
      return page.evaluate(() => {
        return (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.getSentTxs() ?? [];
      });
    },
    clearRequests: async () => {
      await page.evaluate(() => {
        (window as unknown as { __walletMock?: WalletMockBridge }).__walletMock?.clearRequests();
      });
    },
  };
}
