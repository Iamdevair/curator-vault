# CuratorVault

**Actively managed, performance-gated liquidity vaults for Uniswap v4.**

CuratorVault lets liquidity providers pool tokens into a single concentrated-liquidity position that a designated **curator** actively manages. A companion Uniswap v4 hook, **CuratorHook**, charges a small performance fee on swaps **only while the vault's liquidity is in range** — so curators earn only when they are doing their job.

Built for the **UHI11 Hookathon** — *Active Management and Curation* track.

[![Solidity](https://img.shields.io/badge/Solidity-0.8.30-363636?logo=solidity)](https://soliditylang.org/)
[![Uniswap v4](https://img.shields.io/badge/Uniswap-v4-FF007A)](https://docs.uniswap.org/contracts/v4/overview)
[![Foundry](https://img.shields.io/badge/Built%20with-Foundry-orange)](https://book.getfoundry.sh/)
[![Network](https://img.shields.io/badge/Live%20on-Sepolia-blue)](#live-deployment-ethereum-sepolia)
[![License: MIT](https://img.shields.io/badge/License-MIT-green.svg)](LICENSE)

---

## Table of Contents

- [Overview](#overview)
- [How It Works](#how-it-works)
- [Architecture](#architecture)
- [Live Deployment (Ethereum Sepolia)](#live-deployment-ethereum-sepolia)
- [Getting Started](#getting-started)
- [Testing](#testing)
- [Local Demo (Anvil)](#local-demo-anvil)
- [Testnet Deployment](#testnet-deployment)
- [Frontend](#frontend)
- [Security](#security)
- [Project Structure](#project-structure)
- [Tech Stack](#tech-stack)
- [Partner Integrations](#partner-integrations)
- [License](#license)

---

## Overview

Concentrated liquidity is capital-efficient but demands active management: once the price leaves a position's range, it stops earning. Most LPs don't have the time or expertise to rebalance.

CuratorVault solves this by separating **capital** from **management**:

| Role | What they do |
| :--- | :--- |
| **Depositors** | Deposit a token pair, receive ERC-20 vault shares (`cvLP`), withdraw any time. |
| **Curator** | Chooses and rebalances the vault's tick range, compounds fees. |
| **Swappers** | Trade normally; pay a small hook fee only when the vault is providing in-range liquidity. |
| **Public LPs** | Provide liquidity in the same pool without restriction. |

### Key features

- **Performance-gated fees** — the hook fee is charged only when the vault has active liquidity at the current tick. Out of range = zero curator income.
- **Aligned incentives** — the hook fee is split between the curator (performance fee) and vault depositors (yield boost).
- **Non-custodial exits** — `withdraw()` is permissionless and never depends on the curator being online.
- **Open pool** — public LPs can add and remove liquidity freely alongside the vault.
- **Hard fee ceiling** — hook fee permanently capped at **1.00%** (`MAX_HOOK_FEE_BPS = 100`).
- **Attack-resistant accounting** — proportional deposits (no `slot0` spot-price valuation) and locked minimum liquidity against first-depositor inflation attacks.

---

## How It Works

```mermaid
sequenceDiagram
    participant D as Depositor
    participant V as CuratorVault
    participant C as Curator
    participant PM as PoolManager
    participant H as CuratorHook
    participant S as Swapper

    D->>V: deposit(amount0, amount1)
    V-->>D: mint cvLP shares
    C->>V: initializePosition / rebalance(tickLower, tickUpper)
    V->>PM: modifyLiquidity
    PM->>H: afterAddLiquidity (track vault range & liquidity)
    S->>PM: swap
    PM->>H: afterSwap
    alt vault liquidity in range
        H-->>PM: take hookFeeBps (ERC-6909 claims)
        Note over H: split → curator share / vault share
    else out of range
        H-->>PM: no fee
    end
    C->>H: claimCuratorFees
    C->>V: compound() — reinvest LP + hook fees
    D->>V: withdraw(shares) — always available
```

1. **Deposit** — users deposit token0/token1 proportionally to the vault's current holdings and receive `cvLP` shares.
2. **Manage** — the curator deploys the vault's capital into a range with `initializePosition()` and moves it with `rebalance()` as the market moves.
3. **Earn** — every swap executed while the vault is in range pays `hookFeeBps` in the swap's unspecified currency. Fees accrue as ERC-6909 claims in the `PoolManager`.
4. **Split** — `curatorShareBps` of each fee goes to the curator; the remainder goes to the vault and is compounded for depositors.
5. **Exit** — depositors burn shares for a pro-rata share of position liquidity plus idle balances, at any time.

---

## Architecture

### `src/CuratorHook.sol` — pool policy & performance-fee engine

Extends OpenZeppelin `BaseHook`, `Ownable`, `ReentrancyGuard`, `IUnlockCallback`.

| Permission | Enabled | Purpose |
| :--- | :---: | :--- |
| `afterAddLiquidity` | ✅ | Track vault range/liquidity additions (does not block public LPs) |
| `afterRemoveLiquidity` | ✅ | Track vault removals (does not block public LPs) |
| `afterSwap` | ✅ | Evaluate in-range condition and charge the hook fee |
| `afterSwapReturnDelta` | ✅ | Return the fee delta to the `PoolManager` |
| All others | ❌ | Unused |

- **Per-pool config:** `vault` (immutable once registered), `curator`, `hookFeeBps` (≤ 100), `curatorShareBps` (≤ 10,000), and the tracked vault range/liquidity.
- **Pull-based claims:** `claimCuratorFees()` and `claimVaultFees()` burn ERC-6909 claims and `take()` real tokens through `poolManager.unlock`.
- **View:** `isVaultInRange(poolId)`.

### `src/CuratorVault.sol` — vault / product layer

Inherits OpenZeppelin `ERC20`, `ReentrancyGuard`, `IUnlockCallback`. Bound immutably to one `PoolManager`, one `CuratorHook`, and one `PoolKey`.

| Function | Access | Description |
| :--- | :--- | :--- |
| `deposit(amount0Desired, amount1Desired, amount0Min, amount1Min, receiver)` | Anyone | Proportional deposit, mints shares |
| `withdraw(shares, amount0Min, amount1Min, receiver)` | Anyone | Pro-rata withdrawal, never curator-gated |
| `totalAssets()` | View | Position + idle token amounts |
| `initializePosition(tickLower, tickUpper)` | Curator | Deploy idle balances into the first range |
| `rebalance(tickLower, tickUpper)` | Curator | Exit range, collect fees, redeploy into new range |
| `compound()` | Curator | Reinvest LP fees + vault hook fees |
| `proposeCurator` / `acceptCurator` | Curator / pending | Two-step curator transfer |
| `overrideCurator(newCurator)` | Owner | Emergency replacement of an unresponsive curator |

---

## Live Deployment (Ethereum Sepolia)

Chain ID `11155111`

| Contract | Address |
| :--- | :--- |
| **CuratorHook** | [`0x38ef41c8D29E5ac7CE82BFe0FD68f8d624c88544`](https://sepolia.etherscan.io/address/0x38ef41c8D29E5ac7CE82BFe0FD68f8d624c88544) |
| **CuratorVault (`cvLP`)** | [`0x260489AfE003051b366a4AE2783b216E341165A3`](https://sepolia.etherscan.io/address/0x260489AfE003051b366a4AE2783b216E341165A3) |
| PoolManager | [`0xE03A1074c86CFeDd5C142C4F04F1a1536e203543`](https://sepolia.etherscan.io/address/0xE03A1074c86CFeDd5C142C4F04F1a1536e203543) |
| V4 Swap Router | [`0xf13D190e9117920c703d79B5F33732e10049b115`](https://sepolia.etherscan.io/address/0xf13D190e9117920c703d79B5F33732e10049b115) |
| Token0 (`cUSD`, demo) | [`0x26597cA8C3EdDD47E9c2CbCf5044458D6308ec85`](https://sepolia.etherscan.io/address/0x26597cA8C3EdDD47E9c2CbCf5044458D6308ec85) |
| Token1 (`cETH`, demo) | [`0x2808bf5C7402764DAf0D432386A4167aBdA08b15`](https://sepolia.etherscan.io/address/0x2808bf5C7402764DAf0D432386A4167aBdA08b15) |

**Pool:** `0x52b3fb067d7b813905d00c930028c25754663d59ed6ec743664f482294bbdc28`
LP fee `0.30%` · tick spacing `60` · hook fee `0.20%` · curator/vault split `50 / 50`

---

## Getting Started

### Prerequisites

- [Foundry](https://book.getfoundry.sh/getting-started/installation) (stable) — `foundryup`
- [Node.js](https://nodejs.org/) 18+ (frontend only)

### Install & build

```bash
git clone https://github.com/Iamdevair/curator-vault.git
cd curator-vault
forge install
forge build
```

---

## Testing

```bash
forge test            # all tests
forge test -vvv       # verbose traces
forge coverage        # coverage report
```

**Suite:** 15 unit/fuzz tests in `test/CuratorVault.t.sol` and a stateful invariant suite in `test/CuratorVaultInvariant.t.sol` (128,000 calls, 0 reverts).

| Contract | Line coverage | Branch coverage |
| :--- | :---: | :---: |
| `CuratorHook.sol` | 96.19% | 72.73% |
| `CuratorVault.sol` | 99.26% | 88.73% |

Highlights:

- Public LPs can add/remove liquidity alongside the vault
- In-range swaps collect and correctly split the performance fee
- Out-of-range vault accrues **zero** curator fee until rebalanced
- Depositors can exit while the curator is offline
- First-depositor inflation attack protection
- Fee-on-transfer tokens rejected
- Fuzzed deposit/withdraw and fee configuration

Invariants enforced:

- `totalSupply == Σ balances`
- Hook-tracked position stays in sync with the vault
- Hook ERC-6909 claims exactly back all claimable fees
- Solvency and fee cap always hold

---

## Local Demo (Anvil)

Runs the full flow end to end — **deploy → deposit → activate → swap → claim** — at zero cost.

```bash
# terminal 1
anvil

# terminal 2
forge script script/04_CuratorVaultDemo.s.sol \
  --rpc-url http://localhost:8545 \
  --broadcast
```

---

## Testnet Deployment

Deploys the hook (address mined via `HookMiner`), vault, demo tokens, and initializes and seeds a live v4 pool. Supports Sepolia, Base Sepolia, Unichain Sepolia.

```bash
forge script script/05_DeployTestnet.s.sol \
  --rpc-url <RPC_URL> \
  --account <KEYSTORE_NAME> \
  --sender <DEPLOYER_ADDRESS> \
  --broadcast
```

> [!CAUTION]
> Never commit private keys. Use a Foundry keystore (`cast wallet import`) or a `.env` file (already git-ignored).

---

## Frontend

A Vite + React + `viem` app wired to the Sepolia deployment.

| View | Capabilities |
| :--- | :--- |
| **Vault (Depositor)** | Range status badge, `totalAssets`, share price, deposit, withdraw |
| **Curator Console** | Current range vs. pool tick, claimable fees, initialize / rebalance / compound / claim |
| **Swap** | Execute swaps and observe live hook-fee accrual |
| **Liquidity** | Public LP flow |
| **Faucet** | Mint demo `cUSD` / `cETH` |
| **Admin** | Owner controls |

```bash
cd frontend
npm install
npm run dev          # start dev server
npm run build        # production build
npm test             # unit tests (Vitest)
npm run test:e2e     # end-to-end tests (Playwright)
```

Connect a browser wallet (e.g. MetaMask, Rabby) on **Sepolia**, then use the Faucet to get demo tokens.

---

## Security

Design invariants:

1. **No unauthorized callbacks** — all hook callbacks and `unlockCallback` require `msg.sender == poolManager`.
2. **Delta conservation** — every `unlock` session and `afterSwap` delta nets to zero.
3. **Public LP freedom** — the hook never blocks public liquidity.
4. **No user fund lock** — `withdraw()` works regardless of curator liveness.
5. **No free curator fee** — zero fee when vault liquidity is zero or out of range.
6. **Hard fee ceiling** — `hookFeeBps ≤ 100` (1%).
7. **Solvency** — share claims + unclaimed fees never exceed idle balances + position value + hook claims.

Additional protections: `ReentrancyGuard`, CEI ordering, slippage bounds on deposit/withdraw, immutable vault registration per pool, two-step curator transfer, fee-on-transfer token rejection.

> [!WARNING]
> This code has **not been audited**. It is a hackathon project deployed on testnet only. Do not use with real funds.

---

## Project Structure

```
curator-vault/
├── src/
│   ├── CuratorHook.sol              # Uniswap v4 hook: fee engine & position tracking
│   └── CuratorVault.sol             # ERC-20 share vault managed by a curator
├── test/
│   ├── CuratorVault.t.sol           # Unit & fuzz tests
│   └── CuratorVaultInvariant.t.sol  # Stateful invariant tests
├── script/
│   ├── 04_CuratorVaultDemo.s.sol    # Local Anvil end-to-end demo
│   └── 05_DeployTestnet.s.sol       # Public testnet deployment
├── broadcast/                       # Sepolia deployment records
├── frontend/                        # Vite + React + viem dApp
├── PROJECT.md                       # Detailed architecture & specification
└── foundry.toml
```

---

## Tech Stack

| Layer | Tools |
| :--- | :--- |
| Smart contracts | Solidity 0.8.30, Uniswap `v4-core` / `v4-periphery`, OpenZeppelin `uniswap-hooks` |
| Tooling | Foundry (`forge`, `anvil`, `cast`), `HookMiner` |
| Frontend | React 18, Vite, TypeScript, `viem` |
| Testing | Forge (unit, fuzz, invariant), Vitest, Playwright |
| Network | Ethereum Sepolia |

---

## Partner Integrations

No partner integrations.

---

## License

Released under the [MIT License](LICENSE).

Built on the [Uniswap v4 template](https://github.com/uniswapfoundation/v4-template).
