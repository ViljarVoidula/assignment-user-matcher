[assignment-user-matcher](../README.md) / [Exports](../modules.md) / SwapPartner

# Interface: SwapPartner

A colleague who could take a shift, and — when asked — what they could give back.

## Hierarchy

- [`RepairCandidate`](RepairCandidate.md)

  ↳ **`SwapPartner`**

## Table of contents

### Properties

- [blockers](SwapPartner.md#blockers)
- [contractDeltaMinutes](SwapPartner.md#contractdeltaminutes)
- [distanceKm](SwapPartner.md#distancekm)
- [eligible](SwapPartner.md#eligible)
- [employeeId](SwapPartner.md#employeeid)
- [fairnessDebt](SwapPartner.md#fairnessdebt)
- [isHomeSite](SwapPartner.md#ishomesite)
- [marginalCostCents](SwapPartner.md#marginalcostcents)
- [originSiteId](SwapPartner.md#originsiteid)
- [rank](SwapPartner.md#rank)
- [rationale](SwapPartner.md#rationale)
- [shiftInstanceId](SwapPartner.md#shiftinstanceid)
- [tagsHeld](SwapPartner.md#tagsheld)
- [trades](SwapPartner.md#trades)
- [travelMinutes](SwapPartner.md#travelminutes)
- [verdicts](SwapPartner.md#verdicts)

## Properties

### blockers

• **blockers**: [`RuleVerdict`](RuleVerdict.md)[]

Failing rules only, for a compact "why not" list.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[blockers](RepairCandidate.md#blockers)

#### Defined in

[src/scheduling/operations.ts:213](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L213)

___

### contractDeltaMinutes

• `Optional` **contractDeltaMinutes**: `number`

Where this shift would leave the person against their contracted period
total: `(planned + this shift) − contracted`, negative while still under
contract. Only for employees whose contracted week resolves.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[contractDeltaMinutes](RepairCandidate.md#contractdeltaminutes)

#### Defined in

[src/scheduling/operations.ts:222](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L222)

___

### distanceKm

• `Optional` **distanceKm**: `number`

Straight-line distance from origin to the shift's site, when minutes are unavailable.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[distanceKm](RepairCandidate.md#distancekm)

#### Defined in

[src/scheduling/operations.ts:231](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L231)

___

### eligible

• **eligible**: `boolean`

#### Inherited from

[RepairCandidate](RepairCandidate.md).[eligible](RepairCandidate.md#eligible)

#### Defined in

[src/scheduling/operations.ts:210](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L210)

___

### employeeId

• **employeeId**: `string`

#### Inherited from

[RepairCandidate](RepairCandidate.md).[employeeId](RepairCandidate.md#employeeid)

#### Defined in

[src/scheduling/operations.ts:208](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L208)

___

### fairnessDebt

• **fairnessDebt**: `number`

How far below their fair share of extra work this person is. Higher means more owed.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[fairnessDebt](RepairCandidate.md#fairnessdebt)

#### Defined in

[src/scheduling/operations.ts:216](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L216)

___

### isHomeSite

• **isHomeSite**: `boolean`

Whether the shift is at this employee's home site.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[isHomeSite](RepairCandidate.md#ishomesite)

#### Defined in

[src/scheduling/operations.ts:233](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L233)

___

### marginalCostCents

• **marginalCostCents**: `number`

#### Inherited from

[RepairCandidate](RepairCandidate.md).[marginalCostCents](RepairCandidate.md#marginalcostcents)

#### Defined in

[src/scheduling/operations.ts:214](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L214)

___

### originSiteId

• `Optional` **originSiteId**: `string`

Site the candidate is travelling from (same-day assignment, then home site).

#### Inherited from

[RepairCandidate](RepairCandidate.md).[originSiteId](RepairCandidate.md#originsiteid)

#### Defined in

[src/scheduling/operations.ts:227](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L227)

___

### rank

• **rank**: `number`

Lower is a better call.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[rank](RepairCandidate.md#rank)

#### Defined in

[src/scheduling/operations.ts:224](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L224)

___

### rationale

• **rationale**: `string`

#### Inherited from

[RepairCandidate](RepairCandidate.md).[rationale](RepairCandidate.md#rationale)

#### Defined in

[src/scheduling/operations.ts:225](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L225)

___

### shiftInstanceId

• **shiftInstanceId**: `string`

#### Inherited from

[RepairCandidate](RepairCandidate.md).[shiftInstanceId](RepairCandidate.md#shiftinstanceid)

#### Defined in

[src/scheduling/operations.ts:209](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L209)

___

### tagsHeld

• **tagsHeld**: `string`[]

Which of the shift's `tagRequirements` this person holds on its date, at
the level asked for — so a list of people can answer "who here is a
first-aider". Declared qualifications only; empty when they hold none.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[tagsHeld](RepairCandidate.md#tagsheld)

#### Defined in

[src/scheduling/operations.ts:239](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L239)

___

### trades

• `Optional` **trades**: [`SwapTrade`](SwapTrade.md)[]

The partner's own shifts that make a lawful trade: the partner may work
the proposer's shift **and** the proposer may work this one, with both of
them off the shift they are giving up. Present only when requested.

#### Defined in

[src/scheduling/operations.ts:745](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L745)

___

### travelMinutes

• `Optional` **travelMinutes**: `number`

Estimated travel minutes from origin to the shift's site.

#### Inherited from

[RepairCandidate](RepairCandidate.md).[travelMinutes](RepairCandidate.md#travelminutes)

#### Defined in

[src/scheduling/operations.ts:229](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L229)

___

### verdicts

• **verdicts**: [`RuleVerdict`](RuleVerdict.md)[]

#### Inherited from

[RepairCandidate](RepairCandidate.md).[verdicts](RepairCandidate.md#verdicts)

#### Defined in

[src/scheduling/operations.ts:211](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L211)
