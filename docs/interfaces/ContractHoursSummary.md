[assignment-user-matcher](../README.md) / [Exports](../modules.md) / ContractHoursSummary

# Interface: ContractHoursSummary

One person's planned hours set against their contract.

## Table of contents

### Properties

- [contractedMinutes](ContractHoursSummary.md#contractedminutes)
- [deltaMinutes](ContractHoursSummary.md#deltaminutes)
- [employeeId](ContractHoursSummary.md#employeeid)
- [fte](ContractHoursSummary.md#fte)
- [plannedMinutes](ContractHoursSummary.md#plannedminutes)
- [weeklyMinutes](ContractHoursSummary.md#weeklyminutes)

## Properties

### contractedMinutes

• **contractedMinutes**: `number`

The contracted week pro-rated to the period.

#### Defined in

[src/scheduling/types.ts:1118](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1118)

___

### deltaMinutes

• **deltaMinutes**: `number`

`plannedMinutes − contractedMinutes`; negative is a shortfall.

#### Defined in

[src/scheduling/types.ts:1121](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1121)

___

### employeeId

• **employeeId**: `string`

#### Defined in

[src/scheduling/types.ts:1112](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1112)

___

### fte

• `Optional` **fte**: `number`

As supplied, or derived from `weeklyMinutes` when a full-time week is known.

#### Defined in

[src/scheduling/types.ts:1116](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1116)

___

### plannedMinutes

• **plannedMinutes**: `number`

#### Defined in

[src/scheduling/types.ts:1119](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1119)

___

### weeklyMinutes

• **weeklyMinutes**: `number`

The contracted week, explicit or resolved from `fte`.

#### Defined in

[src/scheduling/types.ts:1114](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1114)
