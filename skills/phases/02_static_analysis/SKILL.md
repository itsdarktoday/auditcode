---
name: 02_static_analysis
description: Automated Static Analysis & Scanning Phase Checklist
tags: ["static_analysis", "enumeration"]
---

# Static Analysis & Tool Scanning Checklist

1. **Slither Static Analysis**:
   - Run `slither_parse(target_path: ".")` or execute `slither . --json slither.json`.
   - Focus on high-impact detectors: `reentrancy-eth`, `arbitrary-send-erc20`, `unprotected-upgrade`, `uninitialized-state`.
   - Triage informational warnings and record leads into state.

2. **Mythril Symbolic Execution**:
   - Run `mythril_parse(target_path: ".")` or `myth analyze Contract.sol -o jsonv2`.
   - Ingest SWC findings, including file:line and the transaction-sequence hint.
   - If `myth` is not installed, note the skip and continue.

3. **Aderyn (legacy, optional)**:
   - Aderyn is retired. Run `aderyn_parse` only if `aderyn` is already installed.
   - If the binary is missing, skip it. Do not install it.

4. **Custom Heuristics & Grep Passes**:
   - Grep for `delegatecall`, `selfdestruct`, `tx.origin`, `assembly`, `unchecked`.
   - Grep for spot-price calls: `getReserves()`, `slot0()`.
   - Grep for raw ERC20 transfers without SafeERC20: `.transfer(`, `.transferFrom(`.
