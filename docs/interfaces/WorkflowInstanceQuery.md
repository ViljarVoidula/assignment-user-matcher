[assignment-user-matcher](../README.md) / [Exports](../modules.md) / WorkflowInstanceQuery

# Interface: WorkflowInstanceQuery

Filters for `listWorkflowInstances()`.

## Table of contents

### Properties

- [cursor](WorkflowInstanceQuery.md#cursor)
- [limit](WorkflowInstanceQuery.md#limit)
- [status](WorkflowInstanceQuery.md#status)
- [workflowDefinitionId](WorkflowInstanceQuery.md#workflowdefinitionid)

## Properties

### cursor

• `Optional` **cursor**: `string`

Opaque pagination cursor from a previous page's `nextCursor`

#### Defined in

[src/types/matcher.ts:1944](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1944)

___

### limit

• `Optional` **limit**: `number`

Maximum instances returned (default 50), newest-created first

#### Defined in

[src/types/matcher.ts:1942](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1942)

___

### status

• `Optional` **status**: [`WorkflowInstanceStatus`](../modules.md#workflowinstancestatus)

Only instances in this status

#### Defined in

[src/types/matcher.ts:1940](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1940)

___

### workflowDefinitionId

• `Optional` **workflowDefinitionId**: `string`

Only instances of this workflow definition

#### Defined in

[src/types/matcher.ts:1938](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/types/matcher.ts#L1938)
