import { createPublicClient, createWalletClient, custom, http } from 'viem';
import { sepolia } from 'viem/chains';
import { SEPOLIA_RPC_URL } from './contracts';
import type { Eip1193Provider, WalletProviderOption } from './types';

export { SEPOLIA_RPC_URL };
export type { Eip1193Provider };

interface Eip6963ProviderDetail {
  info: {
    uuid: string;
    name: string;
    icon: string;
    rdns: string;
  };
  provider: Eip1193Provider;
}

declare global {
  interface Window {
    ethereum?: Eip1193Provider;
  }
}

export const publicClient = createPublicClient({
  chain: sepolia,
  transport: http(SEPOLIA_RPC_URL, {
    retryCount: 2,
    retryDelay: 400,
    timeout: 15_000,
  }),
});

function mergeWithFallback(discovered: WalletProviderOption[]): WalletProviderOption[] {
  if (typeof window === 'undefined' || !window.ethereum) {
    return discovered;
  }
  const hasSameProvider = discovered.some((item) => item.provider === window.ethereum);
  if (hasSameProvider) {
    return discovered;
  }
  return [
    ...discovered,
    {
      id: 'injected-fallback',
      name: discovered.length === 0 ? 'Browser Wallet' : 'Injected Wallet',
      provider: window.ethereum,
    },
  ];
}

export function subscribeInjectedWallets(
  onUpdate: (providers: WalletProviderOption[]) => void,
): () => void {
  if (typeof window === 'undefined') {
    onUpdate([]);
    return () => {};
  }

  const byId = new Map<string, WalletProviderOption>();

  const emit = () => {
    onUpdate(mergeWithFallback(Array.from(byId.values())));
  };

  const onAnnounce = (event: Event) => {
    const customEvent = event as CustomEvent<Eip6963ProviderDetail>;
    const detail = customEvent.detail;
    if (!detail || !detail.info || !detail.provider) return;
    const key = detail.info.uuid || detail.info.rdns || detail.info.name;
    byId.set(key, {
      id: key,
      name: detail.info.name,
      icon: detail.info.icon,
      rdns: detail.info.rdns,
      provider: detail.provider,
    });
    emit();
  };

  window.addEventListener('eip6963:announceProvider', onAnnounce);
  window.dispatchEvent(new Event('eip6963:requestProvider'));
  emit();

  return () => {
    window.removeEventListener('eip6963:announceProvider', onAnnounce);
  };
}

export async function discoverInjectedWallets(waitMs = 150): Promise<WalletProviderOption[]> {
  if (typeof window === 'undefined') {
    return [];
  }
  return new Promise((resolve) => {
    let latest: WalletProviderOption[] = [];
    const unsubscribe = subscribeInjectedWallets((providers) => {
      latest = providers;
    });
    setTimeout(() => {
      unsubscribe();
      resolve(latest);
    }, waitMs);
  });
}

export function getWalletClientForProvider(
  provider: Eip1193Provider,
  account?: `0x${string}`,
) {
  return createWalletClient({
    account,
    chain: sepolia,
    transport: custom(provider),
  });
}

export function getWalletClient(account?: `0x${string}`, provider?: Eip1193Provider) {
  const targetProvider = provider ?? (typeof window !== 'undefined' ? window.ethereum : undefined);
  if (!targetProvider) {
    throw new Error('No browser wallet detected. Install Rabby, MetaMask, or another EVM wallet.');
  }
  return getWalletClientForProvider(targetProvider, account);
}
