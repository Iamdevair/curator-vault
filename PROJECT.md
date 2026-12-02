# CuratorVault — Architecture & Project Specification

## Overview

**CuratorVault** is an active liquidity management and curation system for **Uniswap v4** (built for the **UHI11 Hookathon** — *Active Management and Curation* theme).

- Users deposit token pairs into `CuratorVault` and receive ERC-20 vault shares.
- A designated **curator** actively manages the vault's concentrated liquidity position `[tickLower, tickUpper]` in Uniswap v4.
- **Public LPs** are allowed to provide liquidity in the same pool alongside `CuratorVault`.
- `CuratorHook` enforces **in-range performance-gated hook fees**: swaps pay a small hook fee (`afterSwap` + `afterSwapReturnDelta`) **only when `CuratorVault` has active liquidity in-range** at the current pool tick. That fee is split between the **curator** (performance fee) and **vault depositors** (yield boost), incentivizing the curator to keep liquidity actively managed.

---

## Architecture

### 1. `src/CuratorHook.sol` (Pool Policy & Performance-Fee Engine)

Extends OpenZeppelin `BaseHook`, `Ownable`, `ReentrancyGuard`, and `IUnlockCallback`.

- **Hook Permissions (`getHookPermissions`):**
  - `afterAddLiquidity: true` (LOW risk, `ReturnDelta: false`) — tracks `CuratorVault` position additions without blocking public LPs.
  - `afterRemoveLiquidity: true` (LOW risk, `ReturnDelta: false`) — tracks `CuratorVault` position removals without blocking public LPs.
  - `afterSwap: true`, `afterSwapReturnDelta: true` — collects `hookFeeBps` in the unspecified currency of a swap as ERC-6909 claims on `PoolManager` **only when** the registered vault has `liquidity > 0` and `tickLower <= currentTick < tickUpper`.
  - All unused flags (including `beforeSwapReturnDelta`, `beforeAddLiquidity`, `beforeRemoveLiquidity`) remain `false`.
- **Per-Pool State (`mapping(PoolId => PoolConfig)`):**
  - `vault` (immutable once registered for a `PoolId` — prevents front-running/swapping vaults)
  - `curator` (updatable via 2-step curator transfer or vault/admin coordination)
  - `hookFeeBps` (capped at `MAX_HOOK_FEE_BPS = 100` = 1.00%)
  - `curatorShareBps` (percentage of the hook fee allocated to the curator vs. vault; `<= 10_000`)
  - Tracked vault range & liquidity: `vaultTickLower`, `vaultTickUpper`, `vaultLiquidity`
- **Pull-Based Fee Claiming:**
  - Fees accumulate inside `PoolManager` as ERC-6909 claims held by `CuratorHook`.
  - `claimCuratorFees(PoolId, Currency)` and `claimVaultFees(PoolId, Currency)` burn ERC-6909 claims and `take()` real tokens via `poolManager.unlock(...)` using CEI + `ReentrancyGuard`.

### 2. `src/CuratorVault.sol` (Product / Vault Layer)

Inherits OpenZeppelin `ERC20`, `ReentrancyGuard`, and `IUnlockCallback`.

- **Immutable Bindings:**
  - `poolManager`, `curatorHook`, and one `PoolKey` (`currency0`, `currency1`, `fee`, `tickSpacing`, `hooks`).
  - Virtual share/asset offset (`DECIMALS_OFFSET` / dead shares) to prevent first-depositor inflation/donation attacks.
- **Permissionless LP Functions (Always Available):**
  - `deposit(amount0Desired, amount1Desired, amount0Min, amount1Min, receiver)` — deposits proportionally to existing vault liquidity + idle token balances and mints ERC-20 shares. Does **not** rely on manipulable `slot0` spot-price valuation.
  - `withdraw(shares, amount0Min, amount1Min, receiver)` — burns shares and withdraws pro-rata liquidity from `PoolManager` + pro-rata idle balances. **Never requires curator approval** (prevents liquidity lock).
- **Curator Functions (`onlyCurator`):**
  - `initializePosition(tickLower, tickUpper)` — deploys initial idle vault balances into the first range.
  - `rebalance(newTickLower, newTickUpper, ...)` — exits the current range (collecting accrued LP fees), sweeps/claims vault hook fees, and deploys liquidity into `[newTickLower, newTickUpper]`.
  - `compound()` — collects accrued Uniswap v4 LP fees + `CuratorHook` vault fees and adds them back into the active position.
- **Curator Management:**
  - Two-step curator transfer (`proposeCurator` / `acceptCurator`) + owner emergency curator override in case the curator becomes unresponsive.

---

## Security Invariants

1. **No unauthorized callbacks:** Every hook callback (`BaseHook`) and `unlockCallback` checks `msg.sender == address(poolManager)`.
2. **Delta conservation:** Every `unlock` session and `afterSwap` delta nets to zero.
3. **Public LP freedom:** Public LPs can add and remove liquidity on the pool without restriction from `CuratorHook`.
4. **No user fund lock:** Any shareholder can call `withdraw()` at any time regardless of curator liveness.
5. **No free curator fee:** `_afterSwap` collects `0` fee when `vaultLiquidity == 0` or when `currentTick` is outside `[vaultTickLower, vaultTickUpper]`.
6. **Hard fee ceiling:** `hookFeeBps <= MAX_HOOK_FEE_BPS` (`100` bps / 1%) enforced permanently in `CuratorHook`.
7. **Solvency:** Sum of user share claims + unclaimed curator fees never exceeds vault idle balances + vault position value + hook ERC-6909 claims.

---

## Current Status vs. Goal

| Milestone | Status | Notes |
| :--- | :--- | :--- |
| 1. `src/CuratorHook.sol` | **Done** | Compiles under EIP-170 (`9,618 B`), `96.19%` line / `72.73%` branch coverage, deployed on local Anvil via `HookMiner`. |
| 2. `src/CuratorVault.sol` | **Done** | Compiles under EIP-170 (`20,318 B`), `99.26%` line / `88.73%` branch / `100%` func coverage, proportional deposit/withdraw + rebalance/compound. |
| 3. Foundry Test & Invariant Suite | **Done** | 24/24 tests passing (`15` unit/fuzz in `CuratorVault.t.sol` + `128,000`-call `0`-revert stateful invariant suite in `CuratorVaultInvariant.t.sol`). |
| 4. Local Anvil Demo Script | **Done** | `script/04_CuratorVaultDemo.s.sol` executes end-to-end on local Anvil (`deploy → deposit → activate → swap → claim`). |
| 5. Public Testnet Deployment | **Done** | Deployed & live on **Ethereum Sepolia (`11155111`)** via `script/05_DeployTestnet.s.sol` (see deployed addresses below). |
| 6. Interactive Frontend (`frontend/`) | **Done** | Vite + React + `viem` app wired to Ethereum Sepolia (`Depositor`, `Swapper`, `Curator Console`, `Faucet`), verified live against Sepolia RPC. |

---

## Live Deployment (Ethereum Sepolia — Chain ID `11155111`)

| Contract / Parameter | Address / Value |
| :--- | :--- |
| **PoolManager** | `0xE03A1074c86CFeDd5C142C4F04F1a1536e203543` |
| **V4SwapRouter** | `0xf13D190e9117920c703d79B5F33732e10049b115` |
| **CuratorHook** | `0x38ef41c8D29E5ac7CE82BFe0FD68f8d624c88544` |
| **CuratorVault (`cvLP`)** | `0x260489AfE003051b366a4AE2783b216E341165A3` |
| **Token0 (`cUSD` / demo ERC-20)** | `0x26597cA8C3EdDD47E9c2CbCf5044458D6308ec85` |
| **Token1 (`cETH` / demo ERC-20)** | `0x2808bf5C7402764DAf0D432386A4167aBdA08b15` |
| **PoolId** | `0x52b3fb067d7b813905d00c930028c25754663d59ed6ec743664f482294bbdc28` |
| **Pool Config** | `fee = 3000` (0.30%), `tickSpacing = 60`, `hookFeeBps = 20` (0.20%), `curatorShareBps = 5000` (50/50) |
| **Deployer / Owner** | `0xFB3C1F19e8f15d17411986ec7ef7014aBA58Ed54` |
| **Pending Curator (Rabby/MM)** | `0x0419a58643Cb9bFA1667FAbf2456E3f36c2fcA62` (accept via `acceptCurator()`) |

---

## Remaining Milestones

### Phase 5 — Interactive Frontend (`frontend/`)
- Build a clean, testable web app (`wagmi` + `viem`) covering three user flows:
  1. **Depositor View:** View pool range status (In-Range / Out-of-Range badge), vault `totalAssets` & share price, `deposit()`, and permissionless `withdraw()`.
  2. **Curator View:** View current `[tickLower, tickUpper]` vs. pool `currentTick`, accrued `claimableCuratorFees`, and execute `initializePosition()`, `rebalance()`, `compound()`, and `claimCuratorFees()`.
  3. **Swapper / Public LP View:** Execute a test swap against the pool to observe live `afterSwap` fee collection (accruing when in-range, zero when out-of-range).
