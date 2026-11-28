[assignment-user-matcher](../README.md) / [Exports](../modules.md) / Qualification

# Interface: Qualification

A qualification, optionally valid only for part of the period.

## Table of contents

### Properties

- [level](Qualification.md#level)
- [tag](Qualification.md#tag)
- [validFrom](Qualification.md#validfrom)
- [validUntil](Qualification.md#validuntil)

## Properties

### level

• `Optional` **level**: `number`

Optional proficiency; group-composition rules can require a minimum.

#### Defined in

[src/scheduling/types.ts:87](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L87)

___

### tag

• **tag**: `string`

Matches `ShiftTemplate.tagRequirements` keys and `requiredTags`.

#### Defined in

[src/scheduling/types.ts:85](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L85)

___

### validFrom

• `Optional` **validFrom**: `string`

Inclusive ISO date the qualification becomes valid.

#### Defined in

[src/scheduling/types.ts:89](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L89)

___

### validUntil

• `Optional` **validUntil**: `string`

Inclusive ISO date the qualification expires. A shift after this is ineligible.

#### Defined in

[src/scheduling/types.ts:91](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L91)
