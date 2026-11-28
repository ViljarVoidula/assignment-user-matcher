[assignment-user-matcher](../README.md) / [Exports](../modules.md) / ParallelBranchState

# Interface: ParallelBranchState

Tracks the state of a parallel execution branch

## Table of contents

### Properties

- [assignmentId](ParallelBranchState.md#assignmentid)
- [result](ParallelBranchState.md#result)
- [retryCount](ParallelBranchState.md#retrycount)
- [status](ParallelBranchState.md#status)
- [stepId](ParallelBranchState.md#stepid)

## Properties

### assignmentId

• **assignmentId**: `string`

#### Defined in

[src/types/matcher.ts:1986](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1986)

___

### result

• `Optional` **result**: `Record`\<`string`, `any`\>

#### Defined in

[src/types/matcher.ts:1988](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1988)

___

### retryCount

• `Optional` **retryCount**: `number`

Retries this branch has used (`failurePolicy: 'retry'`), against its step's `maxRetries`

#### Defined in

[src/types/matcher.ts:1990](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1990)

___

### status

• **status**: ``"completed"`` \| ``"failed"`` \| ``"pending"``

#### Defined in

[src/types/matcher.ts:1987](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1987)

___

### stepId

• **stepId**: `string`

#### Defined in

[src/types/matcher.ts:1985](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1985)
