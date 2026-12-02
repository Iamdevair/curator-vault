import { useCallback, useRef, useState } from 'react';
import { getWalletClient, publicClient } from '../clients';
import { SEPOLIA_CHAIN_ID } from '../contracts';
import { decodeContractError } from '../lib/errorDecoder';
import type {
  ToastItem,
  TxFlowInput,
  TxFlowState,
  TxItem,
  TxStep,
  TxStepStatus,
  WalletState,
} from '../types';

const MAX_TX_HISTORY = 30;
const MAX_TOASTS = 5;

export interface UseTxFlowOptions {
  wallet: WalletState;
  refetch: () => Promise<void>;
}

export function useTxFlow({ wallet, refetch }: UseTxFlowOptions): TxFlowState {
  const [txs, setTxs] = useState<TxItem[]>([]);
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const [activeTxId, setActiveTxId] = useState<string | null>(null);
  const idCounterRef = useRef(0);
  const busyRef = useRef(false);

  const nextId = (prefix: string) => {
    idCounterRef.current += 1;
    return `${prefix}-${Date.now()}-${idCounterRef.current}`;
  };

  const pushToast = useCallback((toast: Omit<ToastItem, 'id' | 'createdAt'>) => {
    const entry: ToastItem = {
      ...toast,
      id: nextId('toast'),
      createdAt: Date.now(),
    };
    setToasts((prev) => [entry, ...prev].slice(0, MAX_TOASTS));
  }, []);

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const clearTxs = useCallback(() => {
    setTxs([]);
  }, []);

  const executeTx = useCallback(
    async (input: TxFlowInput): Promise<boolean> => {
      if (busyRef.current) {
        return false;
      }

      if (!wallet.isConnected || !wallet.address) {
        pushToast({
          kind: 'error',
          title: 'Wallet Not Connected',
          message: 'Connect an EVM wallet before submitting transactions.',
          recovery: 'Click "Connect Wallet" in the top bar.',
        });
        return false;
      }

      if (wallet.isWrongNetwork || wallet.chainId !== SEPOLIA_CHAIN_ID) {
        pushToast({
          kind: 'error',
          title: 'Wrong Network',
          message: `Transactions require Ethereum Sepolia (chain ID ${SEPOLIA_CHAIN_ID}).`,
          recovery: 'Click "Switch to Sepolia" in the header or guard banner.',
        });
        return false;
      }

      busyRef.current = true;
      const txId = nextId('tx');
      const now = Date.now();
      const initialSteps: TxStep[] =
        input.steps && input.steps.length > 0
          ? input.steps.map((step, idx) => ({
              id: step.id,
              label: step.label,
              status: idx === 0 ? 'active' : 'pending',
            }))
          : [{ id: 'execute', label: input.label, status: 'active' }];

      const initialItem: TxItem = {
        id: txId,
        label: input.label,
        status: 'simulating',
        steps: initialSteps,
        createdAt: now,
        updatedAt: now,
      };

      setActiveTxId(txId);
      setTxs((prev) => [initialItem, ...prev].slice(0, MAX_TX_HISTORY));

      const updateTx = (updater: (item: TxItem) => TxItem) => {
        setTxs((prev) => prev.map((item) => (item.id === txId ? updater(item) : item)));
      };

      const setStep = (stepId: string, status: TxStepStatus, txHash?: `0x${string}`) => {
        updateTx((item) => ({
          ...item,
          hash: txHash ?? item.hash,
          updatedAt: Date.now(),
          steps: item.steps.map((s) =>
            s.id === stepId
              ? { ...s, status, txHash: txHash ?? s.txHash }
              : s,
          ),
        }));
      };

      try {
        const walletClient = getWalletClient(wallet.address, wallet.activeProvider);
        const result = await input.run({
          publicClient,
          walletClient,
          account: wallet.address,
          setStep,
        });

        const hash = typeof result === 'string' ? result : result.hash;
        const alreadyBlockNumber =
          typeof result === 'string' ? undefined : result.blockNumber;

        updateTx((item) => ({
          ...item,
          status: 'pending',
          hash,
          updatedAt: Date.now(),
        }));

        let confirmedBlockNumber = alreadyBlockNumber;
        if (confirmedBlockNumber === undefined) {
          const receipt = await publicClient.waitForTransactionReceipt({ hash });
          if (receipt.status === 'reverted') {
            throw new Error(`Transaction reverted onchain (${hash}).`);
          }
          confirmedBlockNumber = receipt.blockNumber;
        }

        updateTx((item) => ({
          ...item,
          status: 'confirmed',
          hash,
          blockNumber: confirmedBlockNumber,
          updatedAt: Date.now(),
          steps: item.steps.map((s) =>
            s.status === 'failed' ? s : { ...s, status: 'completed' },
          ),
        }));

        pushToast({
          kind: 'success',
          title: `${input.label} Confirmed`,
          message: `Transaction confirmed on Ethereum Sepolia.`,
          txHash: hash,
        });

        await refetch();
        return true;
      } catch (err) {
        const decoded = decodeContractError(err);
        updateTx((item) => ({
          ...item,
          status: 'failed',
          error: decoded,
          updatedAt: Date.now(),
          steps: item.steps.map((s) =>
            s.status === 'active' ? { ...s, status: 'failed' } : s,
          ),
        }));

        pushToast({
          kind: 'error',
          title: decoded.title,
          message: decoded.message,
          recovery: decoded.recovery,
          actionUrl: decoded.actionUrl,
          actionLabel: decoded.actionLabel,
        });
        return false;
      } finally {
        busyRef.current = false;
        setActiveTxId(null);
      }
    },
    [wallet, refetch, pushToast],
  );

  return {
    txs,
    toasts,
    isBusy: activeTxId !== null,
    activeTxId,
    executeTx,
    dismissToast,
    clearTxs,
  };
}
