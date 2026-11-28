[assignment-user-matcher](../README.md) / [Exports](../modules.md) / SearchProgress

# Interface: SearchProgress

One `onSearch` report.

## Table of contents

### Properties

- [assigned](SearchProgress.md#assigned)
- [elapsedMs](SearchProgress.md#elapsedms)
- [evaluatedVariants](SearchProgress.md#evaluatedvariants)
- [phase](SearchProgress.md#phase)
- [unfilledSlots](SearchProgress.md#unfilledslots)

## Properties

### assigned

• **assigned**: `number`

Assigned pairs in the best roster so far.

#### Defined in

[src/scheduling/types.ts:924](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L924)

___

### elapsedMs

• **elapsedMs**: `number`

Since the solve started.

#### Defined in

[src/scheduling/types.ts:930](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L930)

___

### evaluatedVariants

• **evaluatedVariants**: `number`

Candidate rosters judged so far, the first draft included.

#### Defined in

[src/scheduling/types.ts:928](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L928)

___

### phase

• **phase**: ``"draft"`` \| ``"improving"``

#### Defined in

[src/scheduling/types.ts:922](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L922)

___

### unfilledSlots

• **unfilledSlots**: `number`

Staffing places still short of `minEmployees` in it.

#### Defined in

[src/scheduling/types.ts:926](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L926)
