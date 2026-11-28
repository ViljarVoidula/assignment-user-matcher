[assignment-user-matcher](../README.md) / [Exports](../modules.md) / RepairCandidate

# Interface: RepairCandidate

## Hierarchy

- **`RepairCandidate`**

  ↳ [`SwapPartner`](SwapPartner.md)

## Table of contents

### Properties

- [blockers](RepairCandidate.md#blockers)
- [contractDeltaMinutes](RepairCandidate.md#contractdeltaminutes)
- [distanceKm](RepairCandidate.md#distancekm)
- [eligible](RepairCandidate.md#eligible)
- [employeeId](RepairCandidate.md#employeeid)
- [fairnessDebt](RepairCandidate.md#fairnessdebt)
- [isHomeSite](RepairCandidate.md#ishomesite)
- [marginalCostCents](RepairCandidate.md#marginalcostcents)
- [originSiteId](RepairCandidate.md#originsiteid)
- [rank](RepairCandidate.md#rank)
- [rationale](RepairCandidate.md#rationale)
- [shiftInstanceId](RepairCandidate.md#shiftinstanceid)
- [tagsHeld](RepairCandidate.md#tagsheld)
- [travelMinutes](RepairCandidate.md#travelminutes)
- [verdicts](RepairCandidate.md#verdicts)

## Properties

### blockers

• **blockers**: [`RuleVerdict`](RuleVerdict.md)[]

Failing rules only, for a compact "why not" list.

#### Defined in

[src/scheduling/operations.ts:213](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L213)

___

### contractDeltaMinutes

• `Optional` **contractDeltaMinutes**: `number`

Where this shift would leave the person against their contracted period
total: `(planned + this shift) − contracted`, negative while still under
contract. Only for employees whose contracted week resolves.

#### Defined in

[src/scheduling/operations.ts:222](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L222)

___

### distanceKm

• `Optional` **distanceKm**: `number`

Straight-line distance from origin to the shift's site, when minutes are unavailable.

#### Defined in

[src/scheduling/operations.ts:231](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L231)

___

### eligible

• **eligible**: `boolean`

#### Defined in

[src/scheduling/operations.ts:210](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L210)

___

### employeeId

• **employeeId**: `string`

#### Defined in

[src/scheduling/operations.ts:208](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L208)

___

### fairnessDebt

• **fairnessDebt**: `number`

How far below their fair share of extra work this person is. Higher means more owed.

#### Defined in

[src/scheduling/operations.ts:216](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L216)

___

### isHomeSite

• **isHomeSite**: `boolean`

Whether the shift is at this employee's home site.

#### Defined in

[src/scheduling/operations.ts:233](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L233)

___

### marginalCostCents

• **marginalCostCents**: `number`

#### Defined in

[src/scheduling/operations.ts:214](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L214)

___

### originSiteId

• `Optional` **originSiteId**: `string`

Site the candidate is travelling from (same-day assignment, then home site).

#### Defined in

[src/scheduling/operations.ts:227](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L227)

___

### rank

• **rank**: `number`

Lower is a better call.

#### Defined in

[src/scheduling/operations.ts:224](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L224)

___

### rationale

• **rationale**: `string`

#### Defined in

[src/scheduling/operations.ts:225](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L225)

___

### shiftInstanceId

• **shiftInstanceId**: `string`

#### Defined in

[src/scheduling/operations.ts:209](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L209)

___

### tagsHeld

• **tagsHeld**: `string`[]

Which of the shift's `tagRequirements` this person holds on its date, at
the level asked for — so a list of people can answer "who here is a
first-aider". Declared qualifications only; empty when they hold none.

#### Defined in

[src/scheduling/operations.ts:239](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L239)

___

### travelMinutes

• `Optional` **travelMinutes**: `number`

Estimated travel minutes from origin to the shift's site.

#### Defined in

[src/scheduling/operations.ts:229](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L229)

___

### verdicts

• **verdicts**: [`RuleVerdict`](RuleVerdict.md)[]

#### Defined in

[src/scheduling/operations.ts:211](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L211)
