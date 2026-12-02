// SPDX-License-Identifier: MIT
pragma solidity ^0.8.26;

import {Script, console2} from "forge-std/Script.sol";
import {MockERC20} from "solmate/src/test/utils/mocks/MockERC20.sol";

import {IHooks} from "@uniswap/v4-core/src/interfaces/IHooks.sol";
import {Hooks} from "@uniswap/v4-core/src/libraries/Hooks.sol";
import {PoolKey} from "@uniswap/v4-core/src/types/PoolKey.sol";
import {PoolId, PoolIdLibrary} from "@uniswap/v4-core/src/types/PoolId.sol";
import {Currency} from "@uniswap/v4-core/src/types/Currency.sol";
import {Constants} from "@uniswap/v4-core/test/utils/Constants.sol";
import {HookMiner} from "@uniswap/v4-periphery/src/utils/HookMiner.sol";

import {Deployers} from "test/utils/Deployers.sol";
import {CuratorHook} from "../src/CuratorHook.sol";
import {CuratorVault} from "../src/CuratorVault.sol";

/// @notice End-to-end local Anvil demo script for CuratorHook + CuratorVault.
///         Usage:
///           anvil
///           forge script script/04_CuratorVaultDemo.s.sol --rpc-url http://localhost:8545 --broadcast
contract CuratorVaultDemoScript is Script, Deployers {
    using PoolIdLibrary for PoolKey;

    function _etch(address target, bytes memory bytecode) internal override {
        if (block.chainid == 31337) {
            vm.rpc("anvil_setCode", string.concat('["', vm.toString(target), '",', '"', vm.toString(bytecode), '"]'));
        } else {
            revert("CuratorVaultDemoScript: local Anvil only");
        }
    }

    function run() external {
        uint256 deployerPrivateKey = vm.envOr(
            "PRIVATE_KEY", uint256(0xac0974bec39a17e36ba4a6b4d238ff944bacb478cbed5efcae784d7bf4f2ff80)
        );
        address deployer = vm.addr(deployerPrivateKey);

        deployPermit2();

        vm.startBroadcast(deployerPrivateKey);
        deployPoolManager();
        deployRouter();

        uint160 flags = uint160(
            Hooks.AFTER_ADD_LIQUIDITY_FLAG | Hooks.AFTER_REMOVE_LIQUIDITY_FLAG | Hooks.AFTER_SWAP_FLAG
                | Hooks.AFTER_SWAP_RETURNS_DELTA_FLAG
        );
        bytes memory constructorArgs = abi.encode(poolManager, deployer);
        (address expectedHookAddress, bytes32 salt) =
            HookMiner.find(CREATE2_FACTORY, flags, type(CuratorHook).creationCode, constructorArgs);

        CuratorHook hook = new CuratorHook{salt: salt}(poolManager, deployer);
        require(address(hook) == expectedHookAddress, "Hook address mismatch");

        (MockERC20 t0, MockERC20 t1) = _deploySortedTokens();
        PoolKey memory key = PoolKey(Currency.wrap(address(t0)), Currency.wrap(address(t1)), 3000, 60, IHooks(hook));
        poolManager.initialize(key, Constants.SQRT_PRICE_1_1);

        CuratorVault vault = new CuratorVault(poolManager, hook, key, deployer, deployer, "Curator Vault LP", "cvLP");
        hook.registerVault(key, address(vault), deployer, 20, 5_000);

        _runDemoFlow(hook, vault, key, t0, t1, deployer);
        vm.stopBroadcast();
    }

    function _deploySortedTokens() internal returns (MockERC20 t0, MockERC20 t1) {
        MockERC20 tokenA = new MockERC20("Demo Token A", "TKNA", 18);
        MockERC20 tokenB = new MockERC20("Demo Token B", "TKNB", 18);
        (t0, t1) = address(tokenA) < address(tokenB) ? (tokenA, tokenB) : (tokenB, tokenA);
    }

    function _runDemoFlow(
        CuratorHook hook,
        CuratorVault vault,
        PoolKey memory key,
        MockERC20 t0,
        MockERC20 t1,
        address deployer
    ) internal {
        t0.mint(deployer, 1_000 ether);
        t1.mint(deployer, 1_000 ether);
        t0.approve(address(vault), type(uint256).max);
        t1.approve(address(vault), type(uint256).max);
        t0.approve(address(swapRouter), type(uint256).max);
        t1.approve(address(swapRouter), type(uint256).max);

        (uint256 shares,,) = vault.deposit(100 ether, 100 ether, 0, 0, deployer);
        uint128 liquidity = vault.initializePosition(-600, 600);

        swapRouter.swapExactTokensForTokens({
            amountIn: 5 ether,
            amountOutMin: 0,
            zeroForOne: true,
            poolKey: key,
            hookData: Constants.ZERO_BYTES,
            receiver: deployer,
            deadline: block.timestamp + 3600
        });

        PoolId id = key.toId();
        uint256 curatorFee = hook.claimableCuratorFees(id, key.currency1);
        hook.claimCuratorFees(id, key.currency1, deployer);

        console2.log("CuratorHook deployed:", address(hook));
        console2.log("CuratorVault deployed:", address(vault));
        console2.log("Shares minted:", shares);
        console2.log("Active liquidity:", liquidity);
        console2.log("Curator fee claimed:", curatorFee);
    }
}
