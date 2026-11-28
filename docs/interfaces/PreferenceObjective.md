[assignment-user-matcher](../README.md) / [Exports](../modules.md) / PreferenceObjective

# Interface: PreferenceObjective

Weighting of stated preferences. Soft level only.

## Table of contents

### Properties

- [budget](PreferenceObjective.md#budget)
- [importantWeight](PreferenceObjective.md#importantweight)

## Properties

### budget

• `Optional` **budget**: `number`

Scale each person's preference weights so they sum to this. The sum
covers rules that touch at least one occurrence in the period and are
not `outsideBudget`. Without it, someone stating twenty wishes pulls
twenty times harder than someone stating one.

#### Defined in

[src/scheduling/types.ts:1105](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1105)

___

### importantWeight

• `Optional` **importantWeight**: `number`

Multiplier for `priority: 'important'` rules. Defaults to 1.

#### Defined in

[src/scheduling/types.ts:1107](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1107)
