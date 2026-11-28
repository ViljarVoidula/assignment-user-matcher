[assignment-user-matcher](../README.md) / [Exports](../modules.md) / TagRequirement

# Interface: TagRequirement

A per-tag minimum with a grade floor.

The long form of `tagRequirements`. `{ min: 2, level: 3 }` means two people
holding the tag at grade 3 or better; omitting `level` is exactly the plain
number form and is accepted so the two shapes can be mixed in one map.

## Table of contents

### Properties

- [level](TagRequirement.md#level)
- [min](TagRequirement.md#min)

## Properties

### level

• `Optional` **level**: `number`

Minimum `Qualification.level`. Absent counts anybody holding the tag.

#### Defined in

[src/scheduling/types.ts:716](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L716)

___

### min

• **min**: `number`

#### Defined in

[src/scheduling/types.ts:714](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L714)
