# Front-End Touchup Plan

## Goal
Simplify the frontend so it clearly and immediately communicates the **problem** and **solution** of **CuratorVault + CuratorHook**.

---

## 1. Color Palette
- **Primary:** Sky Blue
- **Secondary:** White, Light Blue, Black, Red

---

## 2. Landing Page (First Page)
- **Purpose:** Present the pitch visually—self-explanatory through graphics and animations, with **as few words as possible**.
- **Layout:** Scrollable, detailed visual storytelling:
  1. **The Problem (Animated/Visual):** Price moves outside a concentrated liquidity range → position goes idle / 0% fees, while traditional managers still get paid or lock funds.
  2. **The Solution (Animated/Visual):** `CuratorVault` + `CuratorHook` →
     - In-Range: swaps pay a small hook fee split between Curator & Vault.
     - Out-of-Range: **\$0** curator fee until the Curator calls `rebalance()`.
     - Always-open `withdraw()` (no lock-in) & open pool for Public LPs.
  3. **Call to Action:** Enter the live app (Vault / Swap / Curator Console).

---

## 3. Vault Page & App Frame
- **Header & Layout:**
  - Remove chain ID `11155111` from the network badge (show `Sepolia` only).
  - Full-width desktop layout (no narrow centered column; e.g. 2-column layout: Vault Status on left, Deposit/Withdraw on right).
  - Apply the Sky Blue / White / Light Blue / Black / Red palette.
- **Keep on Vault Page (Simplified):**
  - **Vault TVL** (drop idle subtext).
  - **Share Price (PPS)** (hide total supply in docs/tooltip).
  - **Active Fee Split** (`0.20% Hook Fee — 50% Curator / 50% Vault`).
  - **Pool Spot Price & Vault Range** bar (`In Range` / `Out of Range` visual).
  - **Depositor Workspace:** `Deposit` / `Withdraw` toggle, token inputs (Auto-sync ratio on by default), wallet balances, and primary action button.
- **Remove / Move to Technical Docs:**
  - Remove `Pool Liquidity Share` (raw `L` numbers).
  - Remove the 6 telemetry boxes below the range bar (`Vault Tick & Price Bounds`, `Active vs. Pool Liquidity`, `Vault Idle Balances`, `Claimable Vault Hook Fees`, `Claimable Curator Fees`, `Last Sepolia Sync`).
  - Remove `Accounting disclosure` and `Recent Pool & Vault Activity` from the Vault page.
  - Hide/remove advanced deposit clutter (`Exact Approve / Unlimited`, raw `Slippage Tolerance` bps box, `custom receiver` checkbox, `Estimated... / Vault Allowances` box, and `PoolManager` note).
  - Remove `cvLP Share Transfer & Allowance (ERC-20)` accordion.

---

## 4. Swap Page
- **Remove Repeated Vault Telemetry:**
  - Remove `Vault TVL`, `Share Price (PPS)`, `Pool Liquidity Share`, the 6 telemetry boxes, `Accounting disclosure`, and `Recent Pool & Vault Activity` from the Swap page (keep only a compact `In Range (0.20% Hook Fee)` / `Out of Range (0% Hook Fee)` status badge).
- **Keep Inside Swap Card:**
  - `Exact In` / `Exact Out` toggle, `Sell` & `Receive` inputs, `25% / 50% / 75% / Max` presets, flip (`⇅`) button, wallet balances, slippage (`0.50%`), and primary `Swap` button.
  - Clean 3-line quote summary: **Pool Spot Price**, **Pool LP Fee (0.3%)**, and **CuratorHook Fee (0.20% in-range / 0% out-of-range)**.
- **Remove Developer Jargon:**
  - Remove `V4SwapRouter` badge and Permit2/router subtitle.
  - Remove `Quote Basis: Single-range spot estimate` and `V4SwapRouter Allowance` line.
- **Apply Color Palette:** Sky Blue / White / Light Blue / Black / Red.

---

## 5. Faucet Page
- **Remove Repeated Vault Telemetry:**
  - Remove `OverviewTelemetry` above the Faucet card.
- **Keep:**
  - **Your Balances:** `Sepolia ETH`, `cUSD`, and `cETH` + `0 Sepolia ETH` warning banner (Red).
  - **Amount Input** + `100 / 1,000 / 10,000` preset chips.
  - **Primary Mint Buttons:** `Mint cUSD` and `Mint cETH` (for connected wallet).
  - **Sepolia Gas Faucets:** Google Cloud Web3 Sepolia Faucet (primary) + Alchemy / PoW links.
- **Remove:**
  - `Burn cUSD` and `Burn cETH` buttons.
  - Custom recipient checkbox & address input.
  - Token contract Etherscan links (move to Technical Docs).
- **Apply Color Palette:** Sky Blue / White / Light Blue / Black / Red.

---

## 6. Pool / LP Page
- **Remove Repeated Vault Telemetry:**
  - Remove `OverviewTelemetry` above the Pool / LP card.
- **Keep (Simplified):**
  - **Add Public Liquidity:** Simple range presets (Narrow / Medium / Wide), token amount inputs, and one primary **Add Liquidity** button (auto-handling approvals).
- **Remove / Collapse:**
  - Remove `PositionManager` and `Two-Step Permit2 Approval Status` developer jargon.
  - Collapse or remove `Manage Existing Position (tokenId)` (Increase / Decrease / Collect / Burn NFT).
- **Apply Color Palette:** Sky Blue / White / Light Blue / Black / Red.

---

## 7. Curator Page
- **Remove Repeated Vault Telemetry:**
  - Remove `OverviewTelemetry` above the Curator card.
- **Keep:**
  - **Range Status & Visualizer** (`In Range` in Sky Blue / `Out of Range` in Red) inside the Curator page.
  - **Read-only Viewer Banner** when a non-curator wallet is connected.
  - **Range Deployment & Rebalancing:** `Initialize Position` / `Rebalance` with range presets + custom ticks.
  - **Curator Performance Fees:** Claimable `cUSD` / `cETH` + **Claim Curator Fees** button.
  - **Yield Compounding:** **Compound** button.
- **Collapse or Remove:**
  - **Two-Step Curator Handover** (`proposeCurator` / `acceptCurator`) from the main view.
- **Apply Color Palette:** Sky Blue / White / Light Blue / Black / Red.

---

## 8. Admin Page
- **Remove from Main Navigation:**
  - Remove the `Admin` tab from the top navigation bar (the vault is already registered and configured; owner-only governance is not needed in the main demo UI).
  - *(Optional)* Keep accessible only via a subtle footer link or Technical Docs if ever needed.
