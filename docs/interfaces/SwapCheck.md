[assignment-user-matcher](../README.md) / [Exports](../modules.md) / SwapCheck

# Interface: SwapCheck

Whether one proposed swap is lawful for both people, and who it is not lawful for.

## Table of contents

### Properties

- [blockers](SwapCheck.md#blockers)
- [fits](SwapCheck.md#fits)

## Properties

### blockers

• **blockers**: [`RuleVerdict`](RuleVerdict.md) & \{ `employeeId`: `string`  }[]

Failing hard rules, each naming the person it applies to.

#### Defined in

[src/scheduling/operations.ts:810](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L810)

___

### fits

• **fits**: `boolean`

#### Defined in

[src/scheduling/operations.ts:808](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L808)
