[assignment-user-matcher](../README.md) / [Exports](../modules.md) / FairnessRule

# Interface: FairnessRule

A dimension to equalise across the team.

## Table of contents

### Properties

- [dimension](FairnessRule.md#dimension)
- [hardMaxSpread](FairnessRule.md#hardmaxspread)
- [proRataByContract](FairnessRule.md#proratabycontract)
- [tag](FairnessRule.md#tag)
- [weight](FairnessRule.md#weight)

## Properties

### dimension

• **dimension**: ``"tag"`` \| ``"minutes"`` \| ``"shifts"`` \| ``"nights"`` \| ``"weekends"`` \| ``"holidays"``

#### Defined in

[src/scheduling/types.ts:627](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L627)

___

### hardMaxSpread

• `Optional` **hardMaxSpread**: `number`

Hard cap on the spread between the most- and least-loaded person on this
dimension. Leave unset to keep fairness purely soft.

#### Defined in

[src/scheduling/types.ts:638](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L638)

___

### proRataByContract

• `Optional` **proRataByContract**: `boolean`

Weight each person's fair share by contracted hours rather than headcount.

#### Defined in

[src/scheduling/types.ts:640](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L640)

___

### tag

• `Optional` **tag**: `string`

Required when `dimension` is `'tag'`: shifts whose `shiftTypeTag` equals
this are the load being equalised (e.g. spread the `'oncall'` shifts).

#### Defined in

[src/scheduling/types.ts:632](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L632)

___

### weight

• `Optional` **weight**: `number`

#### Defined in

[src/scheduling/types.ts:633](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L633)
