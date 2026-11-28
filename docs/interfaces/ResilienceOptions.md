[assignment-user-matcher](../README.md) / [Exports](../modules.md) / ResilienceOptions

# Interface: ResilienceOptions

## Table of contents

### Properties

- [expectedDropouts](ResilienceOptions.md#expecteddropouts)
- [shiftInstanceIds](ResilienceOptions.md#shiftinstanceids)
- [topBackups](ResilienceOptions.md#topbackups)

## Properties

### expectedDropouts

• `Optional` **expectedDropouts**: `Record`\<`string`, `number`\>

Expected dropouts per instance (headcount × absence rate); default 0.

#### Defined in

[src/scheduling/operations.ts:373](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L373)

___

### shiftInstanceIds

• `Optional` **shiftInstanceIds**: `string`[]

Only these instances; default every instance in the period.

#### Defined in

[src/scheduling/operations.ts:371](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L371)

___

### topBackups

• `Optional` **topBackups**: `number`

How many ranked backups to return per shift; default 5.

#### Defined in

[src/scheduling/operations.ts:375](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/operations.ts#L375)
