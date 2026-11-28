[assignment-user-matcher](../README.md) / [Exports](../modules.md) / TagCover

# Interface: TagCover

One skill's demand against its holders over the period.

## Table of contents

### Properties

- [holders](TagCover.md#holders)
- [kind](TagCover.md#kind)
- [seats](TagCover.md#seats)
- [shifts](TagCover.md#shifts)
- [shortDates](TagCover.md#shortdates)
- [tag](TagCover.md#tag)
- [tightDates](TagCover.md#tightdates)

## Properties

### holders

• **holders**: `number`

People holding it on at least one day it is wanted.

#### Defined in

[src/scheduling/operations.ts:1119](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1119)

___

### kind

• **kind**: ``"mix"`` \| ``"everyone"``

`'mix'` — some of the people on a shift must hold it (`tagRequirements`,
`tagRatios`); `'everyone'` — every person on it must (`requiredTags`).
A tag asked both ways reads as `'everyone'`, the stricter of the two.

#### Defined in

[src/scheduling/operations.ts:1113](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1113)

___

### seats

• **seats**: `number`

People-shifts it asks for: the sum of each occurrence's count.

#### Defined in

[src/scheduling/operations.ts:1117](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1117)

___

### shifts

• **shifts**: `number`

Shift occurrences asking for it.

#### Defined in

[src/scheduling/operations.ts:1115](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1115)

___

### shortDates

• **shortDates**: \{ `available`: `number` ; `date`: `string` ; `needed`: `number`  }[]

Days it asks for more holders than are free: holding it that day, not
on time off, inside their contract. One person counts once per day, so
an early and a late both wanting a key-holder need two.

#### Defined in

[src/scheduling/operations.ts:1125](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1125)

___

### tag

• **tag**: `string`

#### Defined in

[src/scheduling/operations.ts:1107](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1107)

___

### tightDates

• **tightDates**: `string`[]

Days with exactly as many free holders as it asks for: one absence from short.

#### Defined in

[src/scheduling/operations.ts:1127](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1127)
