[assignment-user-matcher](../README.md) / [Exports](../modules.md) / SiteIndex

# Interface: SiteIndex

Indexed view of `ScheduleInput.sites` used by constraints and ranking.

## Table of contents

### Properties

- [byId](SiteIndex.md#byid)
- [resolvedTravelMinutes](SiteIndex.md#resolvedtravelminutes)
- [travelSpeedKmh](SiteIndex.md#travelspeedkmh)

## Properties

### byId

• **byId**: `Map`\<`string`, [`Site`](Site.md)\>

#### Defined in

[src/scheduling/types.ts:266](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L266)

___

### resolvedTravelMinutes

• **resolvedTravelMinutes**: `Map`\<`string`, `Map`\<`string`, `number`\>\>

Precomputed travel minutes for every ordered site pair with resolvable data.

#### Defined in

[src/scheduling/types.ts:270](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L270)

___

### travelSpeedKmh

• `Optional` **travelSpeedKmh**: `number`

Caller-supplied fallback speed for deriving minutes from haversine kilometres.

#### Defined in

[src/scheduling/types.ts:268](https://github.com/ViljarVoidula/assignment-user-matcher/blob/dd78a08ca2f3c987a68ec412f31783676a53e074/src/scheduling/types.ts#L268)
