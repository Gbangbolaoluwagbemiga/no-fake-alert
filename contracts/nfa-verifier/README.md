# nfa-verifier

The adapter between No Fake Alert and the UltraHonk verifier (`ultrahonk_soroban_verifier`).
It also owns the **global nullifier set**, so one bank email can settle one payment across
every contract that uses it (T7).

Testnet: `CDQKPXRZM5H6NMRNN5WBJM3S5RBREXCNK2ZDHGCPXH3LYRWB5IFCWHH3`.

- `verify(circuit_id, proof, public_inputs) -> PublicOutputs`:
  - checks the public-input count and range, and the proof length;
  - verifies the proof against the circuit's registered verification key;
  - decodes the 14 outputs.
- `propose_circuit` / `execute_circuit` (timelocked) / `revoke_circuit` (immediate). The VK hash is emitted in events.
- `set_consumer(contract, allowed)` and `consume_nullifier(consumer, nullifier)`:
  - only allowlisted consumer contracts can spend a nullifier;
  - currently the escrow and the match fund.
- `transfer_admin` needs both the old and the new admin to sign.

Cost per verification: about 62.8M CPU instructions ([docs/BENCHMARKS.md](../../docs/BENCHMARKS.md)).

```sh
cargo test -p nfa-verifier   # includes a real TestBank proof and an edited-amount rejection (T9)
```
