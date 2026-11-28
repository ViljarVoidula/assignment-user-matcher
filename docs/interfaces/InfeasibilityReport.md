[assignment-user-matcher](../README.md) / [Exports](../modules.md) / InfeasibilityReport

# Interface: InfeasibilityReport

## Table of contents

### Properties

- [feasible](InfeasibilityReport.md#feasible)
- [findings](InfeasibilityReport.md#findings)
- [tagCover](InfeasibilityReport.md#tagcover)

## Properties

### feasible

• **feasible**: `boolean`

#### Defined in

[src/scheduling/operations.ts:1070](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1070)

___

### findings

• **findings**: \{ `blockers?`: \{ `actual?`: `number` ; `employees`: `number` ; `message`: `string` ; `required?`: `number` ; `ruleId`: `string` ; `unit?`: ``"count"`` \| ``"hours"`` \| ``"minutes"`` \| ``"days"``  }[] ; `durationMinutes?`: `number` ; `kind`: ``"noEligibleEmployee"`` \| ``"noLawfulEmployee"`` \| ``"insufficientCapacity"`` \| ``"tagCapacity"`` ; `message`: `string` ; `shiftInstanceId?`: `string` ; `shortfall?`: `number` ; `tag?`: `string` ; `workingMinutes?`: `number`  }[]

#### Defined in

[src/scheduling/operations.ts:1071](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1071)

___

### tagCover

• **tagCover**: [`TagCover`](TagCover.md)[]

Per skill the roster asks for: demand against the people who hold it,
day by day. Informational — it never makes a report infeasible on its
own, because a short day is a warning a planner can act on, not proof
that no roster exists.

#### Defined in

[src/scheduling/operations.ts:1102](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L1102)
