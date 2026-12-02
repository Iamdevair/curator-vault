// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {IPoolManager} from "@uniswap/v4-core/src/interfaces/IPoolManager.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";
import {AddressConstants} from "hookmate/constants/AddressConstants.sol";
import {IUniswapV4Router04} from "hookmate/interfaces/router/IUniswapV4Router04.sol";

import {CuratorHook} from "../src/CuratorHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";

/// @notice Deploys CuratorHook, CuratorVault, demo ERC-20 tokens, and initializes/seeds a live v4 pool
///         on supported public testnets (Base Sepolia 84532, Unichain Sepolia 1301, Sepolia 11155111, etc.).
///         Usage:
///           forge script script/05_DeployTestnet.s.sol --rpc-url <RPC_URL> --account <KEYSTORE> --sender <ADDR> --broadcast
contract DeployTestnetScript is Script {
    using PoolIdLibrary for PoolKey;

    uint16 public constant DEFAULT_HOOK_FEE_BPS = 20; // 0.20%
    uint16 public constant DEFAULT_CURATOR_SHARE_BPS = 5_000; // 50% curator / 50% vault

    function run() external {
        IPoolManager poolManager = IPoolManager(AddressConstants.getPoolManagerAddress(block.chainid));
        address swapRouter = AddressConstants.getV4SwapRouterAddress(block.chainid);
        address deployer = _getDeployer();
        address targetCurator = vm.envOr("CURATOR_ADDRESS", deployer);

        (address expectedHookAddress, bytes32 salt) = _mineHookSalt(poolManager, deployer);

        vm.startBroadcast();
        CuratorHook hook = new CuratorHook{salt: salt}(poolManager, deployer);
        require(address(hook) == expectedHookAddress, "DeployTestnetScript: hook address mismatch");

        (MockERC20 t0, MockERC20 t1) = _deploySortedTokens();
        PoolKey memory key = PoolKey(Currency.wrap(address(t0)), Currency.wrap(address(t1)), 3000, 60, IHooks(hook));
        poolManager.initialize(key, Constants.SQRT_PRICE_1_1);

        // Start with deployer as curator so the initial position & swap are seeded atomically,
        // then queue two-step transfer to targetCurator if a separate wallet (e.g. Rabby) was provided.
        CuratorVault vault =
            new CuratorVault(poolManager, hook, key, deployer, deployer, "Curator Vault LP", "cvLP");
        hook.registerVault(key, address(vault), deployer, DEFAULT_HOOK_FEE_BPS, DEFAULT_CURATOR_SHARE_BPS);

        _seedAndSwap(vault, key, t0, t1, swapRouter, deployer);
        if (targetCurator != deployer) {
            vault.proposeCurator(targetCurator);
        }
        vm.stopBroadcast();

        _logDeployment(poolManager, swapRouter, hook, vault, key, deployer, targetCurator);
    }

    function _mineHookSalt(IPoolManager poolManager, address deployer)
        internal
        view
        returns (address expectedHookAddress, bytes32 salt)
    {
        uint160 flags = uint160(
            Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG | Hooks.AFTER_SWAP_FLAG
                | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
        );
        return HookMiner.find(CREATE2_FACTORY, flags, type(CuratorHook).creationCode, abi.encode(poolManager, deployer));
    }

    function _deploySortedTokens() internal returns (MockERC20 t0, MockERC20 t1) {
        MockERC20 tokenA = new MockERC20("Curator USD", "cUSD", 18);
        MockERC20 tokenB = new MockERC20("Curator ETH", "cETH", 18);
        (t0, t1) = address(tokenA) < address(tokenB) ? (tokenA, tokenB) : (tokenB, tokenA);
    }

    function _seedAndSwap(
        CuratorVault vault,
        PoolKey memory key,
        MockERC20 t0,
        MockERC20 t1,
        address swapRouter,
        address deployer
    ) internal {
        t0.mint(deployer, 10_000 ether);
        t1.mint(deployer, 10_000 ether);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        t0.approve(swapRouter, type(uint256).max);
        t1.approve(swapRouter, type(uint256).max);

        vault.deposit(1_000 ether, 1_000 ether, 0, 0, deployer);
        vault.initializePosition(-600, 600);
        IUniswapV4Router04(payable(swapRouter)).swapExactTokensForTokens({
            amountIn: 5 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: key,
            hookData: Constants.ZERO_BYTES,
            receiver: deployer,
            deadline: block.timestamp + 3600
        });
    }

    function _logDeployment(
        IPoolManager poolManager,
        address swapRouter,
        CuratorHook hook,
        CuratorVault vault,
        PoolKey memory key,
        address deployer,
        address curator
    ) internal view {
        console2.log("Chain ID:", block.chainid);
        console2.log("Deployer:", deployer);
        console2.log("Curator:", curator);
        console2.log("PoolManager:", address(poolManager));
        console2.log("V4SwapRouter:", swapRouter);
        console2.log("CuratorHook:", address(hook));
        console2.log("CuratorVault:", address(vault));
        console2.log("Token0:", Currency.unwrap(key.currency0));
        console2.log("Token1:", Currency.unwrap(key.currency1));
        console2.logBytes32(PoolId.unwrap(key.toId()));
    }

    function _getDeployer() internal returns (address) {
        address[] memory wallets = vm.getWallets();
        if (wallets.length > 0) {
            return wallets[0];
        }
        return msg.sender;
    }
}
