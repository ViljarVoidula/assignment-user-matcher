[assignment-user-matcher](../README.md) / [Exports](../modules.md) / PreferenceRuleOutcome

# Interface: PreferenceRuleOutcome

How one `preferred` / `avoid` rule fared.

A dated rule (both `fromDate` and `toDate`) is one wish:
- an avoid is missed by any assignment it touches;
- a preferred is missed when the person gets none of its occurrences.

A weekly rule reports counts:
- an avoid is `partly` met when some of its occurrences were assigned;
- a preferred is met by any one assigned occurrence and never lists what
  it missed, because nobody can work every preferred shift.

## Table of contents

### Properties

- [honoured](PreferenceRuleOutcome.md#honoured)
- [kind](PreferenceRuleOutcome.md#kind)
- [matchedInstances](PreferenceRuleOutcome.md#matchedinstances)
- [missed](PreferenceRuleOutcome.md#missed)
- [outcome](PreferenceRuleOutcome.md#outcome)
- [priority](PreferenceRuleOutcome.md#priority)
- [ruleId](PreferenceRuleOutcome.md#ruleid)

## Properties

### honoured

• **honoured**: `number`

Occurrences that went the person's way: not assigned (avoid) or assigned (preferred).

#### Defined in

[src/scheduling/types.ts:1149](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1149)

___

### kind

• **kind**: ``"preferred"`` \| ``"avoid"``

#### Defined in

[src/scheduling/types.ts:1144](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1144)

___

### matchedInstances

• **matchedInstances**: `number`

Occurrences in the period the rule touches.

#### Defined in

[src/scheduling/types.ts:1147](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1147)

___

### missed

• **missed**: \{ `instanceId`: `string` ; `reason`: ``"blocked"`` \| ``"cover"`` \| ``"tradeoff"``  }[]

#### Defined in

[src/scheduling/types.ts:1151](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1151)

___

### outcome

• **outcome**: ``"missed"`` \| ``"met"`` \| ``"partly"`` \| ``"not-applicable"``

#### Defined in

[src/scheduling/types.ts:1150](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1150)

___

### priority

• **priority**: ``"normal"`` \| ``"important"``

#### Defined in

[src/scheduling/types.ts:1145](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1145)

___

### ruleId

• `Optional` **ruleId**: `string`

#### Defined in

[src/scheduling/types.ts:1143](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L1143)
