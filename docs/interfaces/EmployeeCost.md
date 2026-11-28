[assignment-user-matcher](../README.md) / [Exports](../modules.md) / EmployeeCost

# Interface: EmployeeCost

Cost inputs. All money is in minor units (cents) to keep arithmetic integral.

## Table of contents

### Properties

- [hourlyRateCents](EmployeeCost.md#hourlyratecents)
- [overtimeAfterMinutes](EmployeeCost.md#overtimeafterminutes)
- [overtimeMultiplier](EmployeeCost.md#overtimemultiplier)
- [premiums](EmployeeCost.md#premiums)
- [stacking](EmployeeCost.md#stacking)
- [standbyRateFraction](EmployeeCost.md#standbyratefraction)

## Properties

### hourlyRateCents

• `Optional` **hourlyRateCents**: `number`

#### Defined in

[src/scheduling/types.ts:200](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L200)

___

### overtimeAfterMinutes

• `Optional` **overtimeAfterMinutes**: `number`

Minutes in the period after which overtime rates apply.

#### Defined in

[src/scheduling/types.ts:202](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L202)

___

### overtimeMultiplier

• `Optional` **overtimeMultiplier**: `number`

#### Defined in

[src/scheduling/types.ts:203](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L203)

___

### premiums

• `Optional` **premiums**: \{ `multiplier`: `number` ; `predicate`: ``"night"`` \| ``"sunday"`` \| ``"holiday"``  }[]

Premium multipliers by predicate, applied to the minutes actually inside each band.

#### Defined in

[src/scheduling/types.ts:212](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L212)

___

### stacking

• `Optional` **stacking**: ``"add"`` \| ``"max"``

How multiple applicable premiums combine. Romania requires `'add'`
(overtime 75% + night 25% + holiday 100% stack); most others take the max.
Defaults to `'max'`.

#### Defined in

[src/scheduling/types.ts:218](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L218)

___

### standbyRateFraction

• `Optional` **standbyRateFraction**: `number`

Fraction of the hourly rate paid for the non-working remainder of a
duty-classified span — stand-by hours that occupy the clock without
counting as work. Estonia's *valveaeg* owes at least 1/10 of the agreed
wage (`0.1`); unset means the remainder is unpaid.

#### Defined in

[src/scheduling/types.ts:210](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L210)
