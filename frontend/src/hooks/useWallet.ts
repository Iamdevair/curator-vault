import { useCallback, useEffect, useRef, useState } from 'react';
import {
  getWalletClientForProvider,
  SEPOLIA_RPC_URL,
  subscribeInjectedWallets,
} from '../clients';
import { EXPLORER_BASE_URL, SEPOLIA_CHAIN_ID } from '../contracts';
import { decodeContractError } from '../lib/errorDecoder';
import type { Eip1193Provider, WalletProviderOption, WalletState } from '../types';

const DISCONNECT_STORAGE_KEY = 'curator_vault_wallet_disconnected';
const SEPOLIA_HEX_CHAIN_ID = `0x${SEPOLIA_CHAIN_ID.toString(16)}`;

function safeGetDisconnectedFlag(): boolean {
  try {
    return typeof window !== 'undefined' && window.sessionStorage?.getItem(DISCONNECT_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

function safeSetDisconnectedFlag(disconnected: boolean): void {
  try {
    if (typeof window === 'undefined' || !window.sessionStorage) return;
    if (disconnected) {
      window.sessionStorage.setItem(DISCONNECT_STORAGE_KEY, '1');
    } else {
      window.sessionStorage.removeItem(DISCONNECT_STORAGE_KEY);
    }
  } catch {
    // ignore storage restrictions
  }
}

function parseChainId(raw: unknown): number | undefined {
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string') {
    const parsed = raw.startsWith('0x') ? parseInt(raw, 16) : parseInt(raw, 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

export function useWallet(): WalletState {
  const [providers, setProviders] = useState<WalletProviderOption[]>([]);
  const [activeProvider, setActiveProvider] = useState<Eip1193Provider | undefined>(undefined);
  const [activeProviderName, setActiveProviderName] = useState<string | undefined>(undefined);
  const [address, setAddress] = useState<`0x${string}` | undefined>(undefined);
  const [chainId, setChainId] = useState<number | undefined>(undefined);
  const [isConnecting, setIsConnecting] = useState(false);
  const [isSwitching, setIsSwitching] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const providersRef = useRef<WalletProviderOption[]>([]);
  const hasProbedRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const unsubscribe = subscribeInjectedWallets((list) => {
      providersRef.current = list;
      setProviders(list);
    });
    return unsubscribe;
  }, []);

  // Probe silent accounts once on startup unless explicitly disconnected
  useEffect(() => {
    if (hasProbedRef.current) return;
    if (safeGetDisconnectedFlag()) {
      hasProbedRef.current = true;
      return;
    }
    const candidate =
      activeProvider ??
      providers[0]?.provider ??
      (typeof window !== 'undefined' ? window.ethereum : undefined);
    if (!candidate) return;

    hasProbedRef.current = true;

    const probe = async () => {
      try {
        const accounts = (await candidate.request({ method: 'eth_accounts' })) as `0x${string}`[];
        if (!mountedRef.current || safeGetDisconnectedFlag()) return;
        if (Array.isArray(accounts) && accounts.length > 0 && accounts[0]) {
          const rawChain = await candidate.request({ method: 'eth_chainId' });
          if (!mountedRef.current) return;
          setAddress(accounts[0]);
          setChainId(parseChainId(rawChain));
          setActiveProvider(candidate);
          const match = providersRef.current.find((p) => p.provider === candidate);
          setActiveProviderName(match?.name ?? 'Browser Wallet');
        }
      } catch {
        // Silent probe should not raise UI error
      }
    };

    void probe();
  }, [activeProvider, providers]);

  // Subscribe to accountsChanged and chainChanged on active provider
  useEffect(() => {
    const target = activeProvider ?? (typeof window !== 'undefined' ? window.ethereum : undefined);
    if (!target) return;

    const onAccountsChanged = (accountsRaw: unknown) => {
      if (safeGetDisconnectedFlag()) return;
      const accounts = Array.isArray(accountsRaw) ? (accountsRaw as `0x${string}`[]) : [];
      if (accounts.length === 0 || !accounts[0]) {
        setAddress(undefined);
      } else {
        setAddress(accounts[0]);
      }
    };

    const onChainChanged = (chainRaw: unknown) => {
      const nextChain = parseChainId(chainRaw);
      if (nextChain !== undefined) {
        setChainId(nextChain);
      }
    };

    target.on?.('accountsChanged', onAccountsChanged);
    target.on?.('chainChanged', onChainChanged);

    return () => {
      target.removeListener?.('accountsChanged', onAccountsChanged);
      target.removeListener?.('chainChanged', onChainChanged);
    };
  }, [activeProvider]);

  const connect = useCallback(async (providerOption?: WalletProviderOption) => {
    setError(null);
    setIsConnecting(true);
    try {
      const chosen =
        providerOption ??
        providersRef.current[0] ??
        (typeof window !== 'undefined' && window.ethereum
          ? { id: 'injected', name: 'Browser Wallet', provider: window.ethereum }
          : undefined);

      if (!chosen) {
        throw new Error('No browser wallet detected. Install Rabby, MetaMask, or another EVM wallet.');
      }

      const client = getWalletClientForProvider(chosen.provider);
      const accounts = await client.requestAddresses();
      if (!accounts || accounts.length === 0 || !accounts[0]) {
        throw new Error('No wallet account authorized.');
      }
      const currentChain = await client.getChainId();
      safeSetDisconnectedFlag(false);
      setActiveProvider(chosen.provider);
      setActiveProviderName(chosen.name);
      setAddress(accounts[0]);
      setChainId(currentChain);
    } catch (err) {
      const decoded = decodeContractError(err);
      setError(decoded.message);
    } finally {
      setIsConnecting(false);
    }
  }, []);

  const disconnect = useCallback(() => {
    safeSetDisconnectedFlag(true);
    setAddress(undefined);
    setChainId(undefined);
    setActiveProvider(undefined);
    setActiveProviderName(undefined);
    setError(null);
  }, []);

  const switchToSepolia = useCallback(async () => {
    setError(null);
    setIsSwitching(true);
    try {
      const target =
        activeProvider ??
        providersRef.current[0]?.provider ??
        (typeof window !== 'undefined' ? window.ethereum : undefined);

      if (!target) {
        throw new Error('No connected wallet provider found.');
      }

      try {
        await target.request({
          method: 'wallet_switchEthereumChain',
          params: [{ chainId: SEPOLIA_HEX_CHAIN_ID }],
        });
      } catch (switchErr) {
        const code = (switchErr as { code?: number })?.code;
        if (code === 4902) {
          await target.request({
            method: 'wallet_addEthereumChain',
            params: [
              {
                chainId: SEPOLIA_HEX_CHAIN_ID,
                chainName: 'Ethereum Sepolia',
                nativeCurrency: { name: 'Sepolia ETH', symbol: 'ETH', decimals: 18 },
                rpcUrls: [SEPOLIA_RPC_URL],
                blockExplorerUrls: [EXPLORER_BASE_URL],
              },
            ],
          });
        } else {
          throw switchErr;
        }
      }
      setChainId(SEPOLIA_CHAIN_ID);
    } catch (err) {
      const decoded = decodeContractError(err);
      setError(decoded.message);
    } finally {
      setIsSwitching(false);
    }
  }, [activeProvider]);

  const isConnected = Boolean(address);
  const isWrongNetwork = isConnected && chainId !== SEPOLIA_CHAIN_ID;

  return {
    address,
    chainId,
    isConnected,
    isWrongNetwork,
    isConnecting,
    isSwitching,
    providers,
    activeProvider,
    activeProviderName,
    error,
    connect,
    disconnect,
    switchToSepolia,
  };
}
