import { randomUUID } from 'crypto';
import { readFileSync } from 'fs';
import { join } from 'path';
import { checkCidrMatch } from './utils/cidr';
import { checkGeoMatch, isValidLatitude, isValidLongitude } from './utils/geo';
import { createKeyBuilders, type KeyBuilders } from './utils/keys';
import {
    getAllAssignmentsFromStores,
    getAssignmentCountsFromStores,
    getAssignmentById,
    getAssignmentsByIdsBatch,
    getAssignmentsPaginatedFromStores,
    type PaginationOptions,
    type PaginationResult,
    type AssignmentCounts,
} from './queries/pagination';
import { summarizeLanes, waitDistribution, waitRank, type LaneSampleEntry } from './queries/lane-stats';
import {
    getUsersPaginatedFromStore,
    getUserSummariesBatch,
    getActiveAssignmentsFromStore,
    countLiveAccepted,
} from './queries/users';
import {
    applyUpdate,
    consumeOfferWindow,
    diffTagIndexes,
    normalizeUpdateTags,
    type AssignmentUpdate,
    type TagIndexDiff,
    type UpdatableStatus,
    type UpdateAssignmentResult,
} from './updates/assignment-update';
import { calculateMatchScore, calculateDefaultPriority, explainMatchScore } from './scoring/match-score';
import { arbitrateFair, resolveFairnessKnobs, swapToFillIdle } from './scoring/fair-arbitration';
import {
    escalateAssignment,
    escalationLevelOf,
    normalizeEscalationPolicy,
    offerCooldownMs as offerCooldownMsFor,
    responseDeadlineFromJson,
    responseDeadlineMs,
} from './escalation/policy';
import {
    SLA_ACCEPTED_AT_FIELD,
    SLA_ACCEPTED_BY_FIELD,
    SLA_ENQUEUED_AT_FIELD,
    SLA_MATCHED_AT_FIELD,
    SLA_REJECTION_COUNT_FIELD,
    completionDeadlineScore,
    normalizeSlaPolicy,
    rejectionBudgetExhausted,
    rejectionCountOf,
    slaExpiryScore,
    slaFromJson,
    type NormalizedSlaPolicy,
} from './sla/policy';
import { isHeld, normalizeSchedulePolicy, type NormalizedSchedulePolicy } from './schedule/policy';
import { bookingOpensAt, normalizeSlot, slotEndsAt, slotFromJson, type NormalizedSlot } from './schedule/slot';
import {
    dueSlots,
    materializeOccurrence,
    normalizeRecurrencePolicy,
    occurrenceId,
    sweepDueAt,
    MIN_EVERY_MS,
} from './schedule/recurrence';
import { lintAssignment, userCoversTag } from './validation/assignment-lint';
import {
    TraceCollector,
    buildDecisionTraces,
    buildWorkflowTraces,
    sortCandidates,
    type TraceUserContext,
} from './tracing/decision-trace';
import { extractMatchFeatures } from './learning/features';
import { epsilonGreedySelect } from './learning/policy';
import { DecisionTraceManager } from './managers/DecisionTraceManager';
import { LearningManager, type LearningModelSnapshot } from './managers/LearningManager';
import { ReliabilityManager } from './managers/ReliabilityManager';
import { TelemetryManager } from './managers/TelemetryManager';
import { WorkflowManager, type WorkflowHost, type MachineTaskHandler } from './managers/WorkflowManager';
import type {
    RedisClientType,
    User,
    Assignment,
    Stats,
    PendingAssignmentInfo,
    QueueStats,
    UserLoadInfo,
    LaneStatsOptions,
    LaneStatsReport,
    MatcherOptions,
    WorkflowDefinition,
    WorkflowDefinitionInput,
    WorkflowDefinitionSummary,
    WorkflowInstance,
    WorkflowEvent,
    AssignmentResult,
    DeadLetterEntry,
    AuditEntry,
    WorkflowInstanceWithSnapshot,
    WorkflowInstanceQuery,
    WorkflowInstancePage,
    LearningFeatureExtractor,
    LearningFeatures,
    LearningAssignmentContext,
    LearningSignals,
    LearningSample,
    LearningStats,
    LearningTagStat,
    LearningDecisionContext,
    LearningDecisionRecord,
    LearningEpisodeRecord,
    LearningFeatureContext,
    LearningRewardTarget,
    AutoWeightExplanation,
    GeoMatchResult,
    GeoMatchingFunction,
    ReliabilityMetrics,
    CircuitBreakerState,
    WorkflowEngineMetrics,
    FairnessMode,
    FairnessConfig,
    MatchTraceReason,
    MatchCandidateTrace,
    MatchDecisionTrace,
    MatchDecisionMode,
    MatchExplanation,
    MatchPreview,
    MatchPreviewInput,
    DecisionTraceQuery,
    AssignmentLifecycleEvent,
    EscalationSweepResult,
    CompletionDeadlineSweepResult,
    SlaExpirySweepResult,
    ScheduleSweepResult,
    MaintenanceOptions,
    MaintenanceReport,
    SlotAvailability,
    SlotBooking,
    SlotBookingRefusal,
    SlotCandidate,
    BookingSweepResult,
    SlaStats,
    RecurringAssignment,
    RecurringAssignmentRecord,
    RecurrenceSweepResult,
    AssignmentReadinessReport,
    QueueAuditOptions,
    QueueAuditEntry,
    QueueAuditReport,
    RetentionSweepResult,
    CompletedAssignmentPage,
    UserQueryOptions,
    UserSummary,
    UserQueryResult,
    ActiveAssignmentInfo,
} from './types/matcher';

// Re-export types for backwards compatibility
export type {
    RedisClientType,
    User,
    Assignment,
    Stats,
    PendingAssignmentInfo,
    QueueStats,
    UserLoadInfo,
    LaneStat,
    LaneStatsOptions,
    LaneStatsReport,
    WaitDistribution,
    MatcherOptions,
    options,
    FairnessMode,
    FairnessConfig,
    GeoMatchResult,
    GeoMatchingFunction,
    ReliabilityMetrics,
    WorkflowInstanceStatus,
    WorkflowRouting,
    MatchTraceReason,
    MatchCandidateTrace,
    MatchDecisionTrace,
    MatchDecisionMode,
    MatchExplanation,
    MatchPreview,
    MatchPreviewInput,
    DecisionTraceQuery,
    AssignmentLifecycleEvent,
    EscalationPolicy,
    EscalationSweepResult,
    CompletionDeadlineSweepResult,
    SlaExpirySweepResult,
    ScheduleSweepResult,
    MaintenanceOptions,
    MaintenanceReport,
    TimeSlot,
    SlotAvailability,
    SlotBooking,
    SlotBookingRefusal,
    SlotCandidate,
    BookingSweepResult,
    SlaPolicy,
    SlaStats,
    SchedulePolicy,
    RecurrencePolicy,
    RecurringAssignment,
    RecurringAssignmentRecord,
    RecurrenceSweepResult,
    AssignmentLintIssue,
    AssignmentLintContext,
    AssignmentReadinessReport,
    QueueAuditOptions,
    QueueAuditEntry,
    QueueAuditReport,
    RetentionSweepResult,
    CompletedAssignmentPage,
    UserStatusFilter,
    UserQueryOptions,
    UserSummary,
    UserQueryResult,
    ActiveAssignmentInfo,
} from './types/matcher';

export type {
    WorkflowDefinition,
    WorkflowDefinitionInput,
    WorkflowDefinitionSummary,
    WorkflowInstance,
    WorkflowStep,
    WorkflowTargetUser,
    WorkflowMachineTask,
    WorkflowExternalTask,
    WorkflowTaskType,
    WorkflowEvent,
    WorkflowEventType,
    AssignmentResult,
    ParallelBranchState,
    DeadLetterEntry,
    AuditEntry,
    CircuitBreakerState,
    WorkflowInstanceWithSnapshot,
    WorkflowInstanceQuery,
    WorkflowInstancePage,
    WorkflowTransition,
    LearningOutcome,
    LearningRewards,
    LearningFeatures,
    LearningAssignmentContext,
    LearningFeatureExtractor,
    LearningDecisionRecord,
    LearningEpisodeRecord,
    LearningSignals,
    LearningSample,
    LearningStats,
    LearningTagStat,
    LearningRewardTarget,
    LearningTargetsOptions,
    LearningPrediction,
    LearningRewardAccounting,
    LearningUpdateMode,
    LearningExplorationPolicy,
    LearningDecisionContext,
    LearningFeatureContext,
    LearningWorkerPerformance,
    AutoWeightExplanation,
    AutoRoutingWeightsOptions,
    AutoRoutingWeightsPolicy,
    WorkflowEngineMetrics,
} from './types/matcher';
export type { MachineTaskHandler, WorkflowHost } from './managers/WorkflowManager';
export type { AssignmentStatus, PaginationOptions, PaginationResult, AssignmentCounts } from './queries/pagination';

// Load Lua scripts from files
const LUA_SCRIPTS_DIR = join(__dirname, 'lua');

/**
 * Load a Lua script from the lua directory.
 * Falls back to empty string if file not found.
 */
function loadLuaScript(filename: string): string {
    try {
        return readFileSync(join(LUA_SCRIPTS_DIR, filename), 'utf-8');
    } catch {
        console.warn(`Lua script not found: ${filename}`);
        return '';
    }
}

// Lua script for atomic workflow transitions
const WORKFLOW_TRANSITION_LUA = loadLuaScript('workflow-transition.lua');

// Lua script for the atomic slot reservation: the clash probe and the write
// are one decision, or two sweeps both book somebody's 14:00.
const BOOK_SLOT_LUA = loadLuaScript('book-slot.lua');

// Lua script for the claim: the queued -> pending move, its deadline, its owner
// and its learning context, in the one step that decides who won the work.
const CLAIM_QUEUED_LUA = loadLuaScript('claim-queued.lua');

// Lua script for candidate discovery: a user's best candidates in order,
// without rebuilding the whole eligible queue to read one page of it.
const RANK_CANDIDATES_LUA = loadLuaScript('rank-candidates.lua');

/**
 * The longest appointment allowed by default, and therefore how far back the
 * overlap probe reaches. A booking that started more than this before the one
 * being placed cannot still be running.
 */
const DEFAULT_MAX_SLOT_SPAN_MS = 24 * 60 * 60 * 1000;

/** How long the booking sweep waits before re-examining a slot it could not fill. */
const DEFAULT_SLOT_BOOKING_RETRY_MS = 15 * 60 * 1000;

// Retention purges are capped per maintenance pass so enabling retention on a
// deployment with a large historical completed store drains it across ticks
// instead of one deletion storm.
const RETENTION_PURGE_BATCH = 5000;

/** Backlog set members are `assignment:<id>`; the id itself may contain colons. */
const BACKLOG_MEMBER_PREFIX = 'assignment:';

/**
 * A candidate chosen for a claim attempt.
 *
 * `learning` travels from scoring to the claim gate so a decision can be
 * committed for the winner alone — it is deliberately NOT persisted at
 * scoring time, when the winner is not yet known.
 */
type SelectedCandidate = { id: string; tags: string; learning?: LearningDecisionContext };

export default class AssignmentMatcher implements WorkflowHost {
    relevantBatchSize: number;
    redisPrefix: string;
    assignmentsKey: string;
    assignmentsRefKey: string;
    usersKey: string;
    maxUserBacklogSize: number;
    private countAcceptedInBacklog: boolean;
    enableDefaultMatching: boolean;
    matchExpirationMs: number;
    /** Default rest period after an unanswered offer; 0 = off (see MatcherOptions). */
    offerCooldownMs: number;
    idleUserTimeoutMs: number | null;
    private completedAssignmentsRetentionMs: number | null;
    pendingAssignmentsKey: string;
    pendingAssignmentsExpiryKey: string;
    assignmentOwnerKey: string;
    allTagsKey: string;
    acceptedAssignmentsKey: string;
    private acceptedAssignmentsExpiryKey: string;
    private assignmentsSlaExpiryKey: string;
    private scheduledAssignmentsKey: string;
    private scheduledActivateAtKey: string;
    private scheduleNotAfterKey: string;
    private slotBookingsKey: string;
    private bookingSpansKey: string;
    private slotBookingDueAtKey: string;
    private recurringAssignmentsKey: string;
    private recurringDueAtKey: string;
    private completedAssignmentsAtKey: string;
    private keys: KeyBuilders;

    // Workflow-related properties
    private enableWorkflows: boolean;
    private streamConsumerGroup: string;
    private streamConsumerName: string;
    private workflow: WorkflowManager;
    completedAssignmentsKey: string;

    // Enterprise reliability properties
    private reliability: ReliabilityManager;
    private telemetry: TelemetryManager;
    private luaScriptSha: string | null = null;
    private bookSlotSha: string | null = null;
    private slotAvailability: ((userIds: string[], from: number, to: number) => Promise<SlotAvailability[]>) | null = null;
    private maxSlotSpanMs: number;
    private slotBookingRetryMs: number;
    private usingDefaultMatchScore: boolean;
    private readonly readyPromise: Promise<this>;

    // Learning (contextual bandit) properties
    private enableLearning: boolean;
    private enableAutoRoutingWeights: boolean;
    private learning: LearningManager;
    private learningFeatureExtractor: LearningFeatureExtractor;
    private learningSlaTightnessReferenceMs: number;
    private enableLearningPerformanceFeatures: boolean;
    private learningMaxBoost?: number;
    private learningRng: () => number;
    private autoRoutingWeightsSyncIntervalMs?: number;
    private autoRoutingWeightsSyncInterval: NodeJS.Timeout | null = null;
    private enableGeoMatching: boolean;
    private geoDefaultMaxDistanceKm?: number;
    private geoScoreWeight: number;
    private geoMatchingFunction?: GeoMatchingFunction;
    private enableFairTiebreaker: boolean;
    private fairnessMode?: FairnessMode;
    private fairnessLoadPenalty: number;
    private fairnessTieBand: number;
    private fairnessMaxPerWindow?: number;
    private fairnessWindowMs: number;

    // Decision traces (explainability/audit) properties
    private enableDecisionTraces: boolean;
    private decisionTraceMaxCandidates: number;
    private decisionTraces: DecisionTraceManager;

    // Lifecycle hook (fire-and-forget notifications)
    private onAssignmentLifecycle?: (event: AssignmentLifecycleEvent) => void;

    constructor(
        public redisClient: RedisClientType,
        options?: MatcherOptions,
    ) {
        this.relevantBatchSize = options?.relevantBatchSize ?? 50;
        this.enableDefaultMatching = options?.enableDefaultMatching ?? true;
        this.redisPrefix = options?.redisPrefix ?? '';

        // Initialize key builders
        this.keys = createKeyBuilders({ prefix: this.redisPrefix });

        this.usersKey = this.keys.users();
        this.assignmentsKey = this.keys.assignments();
        this.assignmentsRefKey = this.keys.assignmentsRef();
        this.maxUserBacklogSize = options?.maxUserBacklogSize ?? 9;
        this.countAcceptedInBacklog = options?.countAcceptedInBacklog ?? false;
        this.matchExpirationMs = options?.matchExpirationMs ?? 60000;
        this.offerCooldownMs =
            Number.isFinite(Number(options?.offerCooldownMs)) && Number(options?.offerCooldownMs) > 0
                ? Number(options?.offerCooldownMs)
                : 0;
        this.idleUserTimeoutMs = options?.idleUserTimeoutMs ?? null;
        this.slotAvailability = options?.slotAvailability ?? null;
        this.maxSlotSpanMs = options?.maxSlotSpanMs ?? DEFAULT_MAX_SLOT_SPAN_MS;
        this.slotBookingRetryMs = options?.slotBookingRetryMs ?? DEFAULT_SLOT_BOOKING_RETRY_MS;
        const completedRetentionMs = options?.completedAssignmentsRetentionMs;
        this.completedAssignmentsRetentionMs =
            completedRetentionMs !== undefined && Number.isFinite(completedRetentionMs) && completedRetentionMs > 0
                ? completedRetentionMs
                : null;
        this.pendingAssignmentsKey = this.keys.pendingAssignmentsData();
        this.pendingAssignmentsExpiryKey = this.keys.pendingAssignmentsExpiry();
        this.assignmentOwnerKey = this.keys.assignmentOwner();
        this.allTagsKey = this.keys.allTags();
        this.acceptedAssignmentsKey = this.keys.acceptedAssignments();
        this.acceptedAssignmentsExpiryKey = this.keys.acceptedAssignmentsExpiry();
        this.assignmentsSlaExpiryKey = this.keys.assignmentsSlaExpiry();
        this.scheduledAssignmentsKey = this.keys.scheduledAssignments();
        this.scheduledActivateAtKey = this.keys.scheduledActivateAt();
        this.scheduleNotAfterKey = this.keys.scheduleNotAfter();
        this.slotBookingsKey = this.keys.slotBookings();
        this.bookingSpansKey = this.keys.bookingSpans();
        this.slotBookingDueAtKey = this.keys.slotBookingDueAt();
        this.recurringAssignmentsKey = this.keys.recurringAssignments();
        this.recurringDueAtKey = this.keys.recurringDueAt();
        this.completedAssignmentsKey = this.keys.completedAssignments();
        this.completedAssignmentsAtKey = this.keys.completedAssignmentsAt();
        this.calculatePriority = options?.prioritizationFunction ?? this.calculatePriority;
        this.usingDefaultMatchScore = !options?.matchingFunction;
        this.matchScore = options?.matchingFunction ?? this.defaultMatchScore.bind(this);
        this.enableGeoMatching = options?.enableGeoMatching ?? false;
        this.geoDefaultMaxDistanceKm = options?.geoDefaultMaxDistanceKm;
        this.geoScoreWeight = options?.geoScoreWeight ?? 0;
        this.geoMatchingFunction = options?.geoMatchingFunction;
        this.enableFairTiebreaker = options?.enableFairTiebreaker ?? false;
        this.fairnessMode = options?.fairness;
        if (this.fairnessMode) this.enableFairTiebreaker = this.fairnessMode !== 'first-come';
        this.fairnessLoadPenalty = options?.fairnessLoadPenalty ?? 0;
        this.fairnessTieBand = options?.fairnessTieBand ?? 0;
        this.fairnessMaxPerWindow = options?.fairnessMaxPerWindow;
        this.fairnessWindowMs = options?.fairnessWindowMs ?? 3600000;

        // Workflow options
        this.enableWorkflows = options?.enableWorkflows ?? false;
        this.streamConsumerGroup = options?.streamConsumerGroup ?? 'orchestrator';
        this.streamConsumerName = options?.streamConsumerName ?? randomUUID();

        // Initialize managers
        this.reliability = new ReliabilityManager(this.redisClient, this.keys, {
            workflowMaxRetries: options?.workflowMaxRetries ?? 3,
            workflowIdempotencyTtlMs: options?.workflowIdempotencyTtlMs ?? 86400000,
            workflowCircuitBreakerThreshold: options?.workflowCircuitBreakerThreshold ?? 5,
            workflowCircuitBreakerResetMs: options?.workflowCircuitBreakerResetMs ?? 30000,
            workflowAuditEnabled: options?.workflowAuditEnabled ?? false,
            workflowSnapshotDefinitions: options?.workflowSnapshotDefinitions ?? true,
            streamConsumerName: this.streamConsumerName,
            circuitBreakerPersistState: options?.circuitBreakerPersistState ?? false,
            circuitBreakerShared: options?.circuitBreakerShared ?? false,
            enableReliabilityMetrics: options?.enableReliabilityMetrics ?? true,
            deadLetterQueueAlertThreshold: options?.deadLetterQueueAlertThreshold ?? 100,
        });
        this.telemetry = new TelemetryManager(options?.enableOpenTelemetry ?? false);

        // Learning layer (opt-in contextual bandit re-ranking)
        this.enableLearning = options?.enableLearning ?? false;
        this.enableAutoRoutingWeights = options?.enableAutoRoutingWeights ?? false;
        this.learningSlaTightnessReferenceMs = options?.learningSlaTightnessReferenceMs ?? 3600000;
        // The default extractor closes over the configured SLA tightness
        // reference; custom extractors keep their exact signature.
        this.learningFeatureExtractor =
            options?.learningFeatureExtractor ??
            ((user, assignment, context) =>
                extractMatchFeatures(user, assignment, this.learningSlaTightnessReferenceMs, context));
        this.enableLearningPerformanceFeatures = options?.enableLearningPerformanceFeatures ?? false;
        this.learningMaxBoost = options?.learningMaxBoost;
        this.learningRng = options?.learningRng ?? Math.random;
        this.learning = new LearningManager(this.redisClient, this.keys, {
            learningRate: options?.learningRate,
            explorationRate: options?.learningExplorationRate,
            shadowMode: options?.learningShadowMode,
            boostFactor: options?.learningBoostFactor,
            rewards: options?.learningRewards,
            decisionTtlMs: options?.learningDecisionTtlMs,
            signalWeights: options?.learningSignalWeights,
            feedbackTtlMs: options?.learningFeedbackTtlMs,
            trackTagStats: this.enableAutoRoutingWeights,
            autoWeights: options?.autoRoutingWeights,
            updateMode: options?.learningUpdateMode,
            l2: options?.learningL2,
            maxUpdateNorm: options?.learningMaxUpdateNorm,
            maxWeightMagnitude: options?.learningMaxWeightMagnitude,
            rewardAccounting: options?.learningRewardAccounting,
            explorationPolicy: options?.learningExplorationPolicy,
            rng: this.learningRng,
            targets: options?.learningTargets,
            maxFeedbackAgeMs: options?.learningMaxFeedbackAgeMs,
            maxSignalMagnitude: options?.learningMaxSignalMagnitude,
            maxRewardMagnitude: options?.learningMaxRewardMagnitude,
            trackPerformance: this.enableLearningPerformanceFeatures,
            performancePriorStrength: options?.learningPerformancePriorStrength,
        });

        // Decision traces (opt-in explainability/audit records per routing decision)
        this.enableDecisionTraces = options?.enableDecisionTraces ?? false;
        this.decisionTraceMaxCandidates = options?.decisionTraceMaxCandidates ?? 25;
        this.decisionTraces = new DecisionTraceManager(this.redisClient, this.keys, {
            maxEntries: options?.decisionTraceMaxEntries ?? 1000,
            onDecision: options?.onMatchDecision,
        });

        this.workflow = new WorkflowManager(this.redisClient, this.keys, this.reliability, this.telemetry, this, {
            enableWorkflows: this.enableWorkflows,
            streamConsumerGroup: this.streamConsumerGroup,
            streamConsumerName: this.streamConsumerName,
            reclaimIntervalMs: options?.workflowReclaimPollIntervalMs ?? 5000,
            reclaimMinIdleMs: options?.workflowOrphanReclaimMs ?? 60000,
            retentionMs: options?.workflowInstanceRetentionMs,
            autoTrimEventStream: options?.workflowEventStreamAutoTrim,
            retryBackoffMs: options?.workflowRetryBackoffMs,
            machineLeaseMs: options?.workflowMachineLeaseMs,
            startRecoveryMs: options?.workflowStartRecoveryMs,
            eventBatchSize: options?.workflowEventBatchSize,
            pollBlockMs: options?.workflowPollBlockMs,
            maxEventsPerSecond: options?.workflowMaxEventsPerSecond,
            onWorkflowEvent: options?.onWorkflowEvent,
        });

        this.onAssignmentLifecycle = options?.onAssignmentLifecycle;

        this.autoRoutingWeightsSyncIntervalMs = options?.autoRoutingWeightsSyncIntervalMs;
        if (this.enableAutoRoutingWeights && this.autoRoutingWeightsSyncIntervalMs) {
            this.readyPromise = this.initRedis().then((self) => {
                this.startAutoRoutingWeightsSync(this.autoRoutingWeightsSyncIntervalMs);
                return self;
            });
        } else {
            this.readyPromise = this.initRedis();
        }
    }

    /**
     * Fire the optional assignment lifecycle hook. Errors are swallowed so a
     * slow/failing observer can never break a lifecycle transition.
     */
    private emitAssignmentLifecycle(event: AssignmentLifecycleEvent): void {
        if (!this.onAssignmentLifecycle) return;
        try {
            this.onAssignmentLifecycle(event);
        } catch {
            // Best-effort hook: do not propagate.
        }
    }

    // ============================================================================
    // SLO stats — minimal aggregate counters (global + per-tag hashes)
    // ============================================================================

    /** Increment SLO counters globally and per assignment tag. Best-effort. */
    private async bumpSlaStats(tags: string[] | undefined, deltas: Record<string, number>): Promise<void> {
        try {
            const multi = this.redisClient.multi();
            const apply = (key: string) => {
                for (const [field, delta] of Object.entries(deltas)) {
                    multi.hIncrByFloat(key, field, delta);
                }
            };
            apply(this.keys.slaStats());
            for (const tag of tags ?? []) {
                if (tag) apply(this.keys.slaTagStats(tag));
            }
            await multi.exec();
        } catch {
            // Best-effort: stats never break the lifecycle.
        }
    }

    /**
     * Accept-path stats: offers were counted at claim time; here we record
     * the accept, its latency (acceptedAt - matchedAt), and whether it beat
     * the response deadline that was in effect.
     */
    private async recordSlaAccept(pendingJson: string, acceptedAt: number): Promise<void> {
        try {
            const parsed = JSON.parse(pendingJson);
            const matchedAt = Number(parsed[SLA_MATCHED_AT_FIELD]);
            if (!Number.isFinite(matchedAt) || matchedAt <= 0) return;
            const latency = Math.max(0, acceptedAt - matchedAt);
            const respondWithin = responseDeadlineMs(parsed, this.matchExpirationMs);
            const deltas: Record<string, number> = {
                accepts: 1,
                acceptLatencyMsSum: latency,
            };
            if (matchedAt + respondWithin >= acceptedAt) deltas.acceptedInTime = 1;
            await this.bumpSlaStats(parsed.tags, deltas);
        } catch {
            // best-effort: stats never break the lifecycle
        }
    }

    /** Completion-path stats: completion latency (completedAt - acceptedAt). */
    private async recordSlaComplete(acceptedJson: string, completedAt: number): Promise<void> {
        try {
            const parsed = JSON.parse(acceptedJson);
            const acceptedAt = Number(parsed[SLA_ACCEPTED_AT_FIELD]);
            if (!Number.isFinite(acceptedAt) || acceptedAt <= 0) return;
            await this.bumpSlaStats(parsed.tags, {
                completes: 1,
                completeLatencyMsSum: Math.max(0, completedAt - acceptedAt),
            });
        } catch {
            // best-effort
        }
    }

    /**
     * Aggregate SLO attainment counters, globally or for a single tag.
     * Means are computed from sum/count pairs; 0 when no data.
     */
    async getSlaStats(tag?: string): Promise<SlaStats> {
        await this.readyPromise;
        const raw = await this.redisClient.hGetAll(tag ? this.keys.slaTagStats(tag) : this.keys.slaStats());
        const num = (field: string) => Number(raw[field]) || 0;
        const accepts = num('accepts');
        const completes = num('completes');
        return {
            offers: num('offers'),
            acceptedInTime: num('acceptedInTime'),
            acceptanceBreaches: num('acceptanceBreaches'),
            completionBreaches: num('completionBreaches'),
            ttlExpiries: num('ttlExpiries'),
            rejectionParked: num('rejectionParked'),
            scheduleMisses: num('scheduleMisses'),
            meanAcceptLatencyMs: accepts > 0 ? num('acceptLatencyMsSum') / accepts : 0,
            meanCompleteLatencyMs: completes > 0 ? num('completeLatencyMsSum') / completes : 0,
        };
    }

    /** Keys for the assignment stores (used by pagination queries) */
    private get assignmentStoreKeys() {
        return {
            queued: this.assignmentsRefKey,
            pending: this.pendingAssignmentsKey,
            accepted: this.acceptedAssignmentsKey,
            completed: this.completedAssignmentsKey,
            parked: this.keys.parkedAssignments(),
            scheduled: this.scheduledAssignmentsKey,
        };
    }

    private async initRedis() {
        // Only attempt to connect if the client isn't already connected
        if (!this.redisClient.isOpen) {
            await this.redisClient.connect();
        }

        // Initialize reliability manager (load persisted circuit breaker state if enabled)
        await this.reliability.init();

        // Initialize workflow stream consumer group if workflows are enabled
        if (this.enableWorkflows) {
            await this.workflow.init();
            // Load Lua script for atomic transitions
            await this.loadLuaScripts();
        }

        return this;
    }

    /**
     * Wait until the matcher has connected and initialized workflow internals.
     */
    async waitUntilReady(): Promise<this> {
        return this.readyPromise;
    }

    /**
     * Load Lua scripts into Redis for atomic operations.
     */
    private async loadLuaScripts(): Promise<void> {
        try {
            this.luaScriptSha = await this.redisClient.scriptLoad(WORKFLOW_TRANSITION_LUA);
            // The source rides along so a NOSCRIPT after a Redis restart can
            // be answered with a re-load instead of bricking every transition.
            this.workflow.setLuaScriptSha(this.luaScriptSha, WORKFLOW_TRANSITION_LUA);
            this.bookSlotSha = await this.redisClient.scriptLoad(BOOK_SLOT_LUA);
        } catch (err) {
            console.error('Failed to load Lua scripts:', err);
            // Fallback to non-atomic mode
            this.luaScriptSha = null;
        }
    }

    async atomicWorkflowTransition(
        instanceId: string,
        expectedVersion: number,
        newStatus: WorkflowInstance['status'],
        newStepId: string | null,
        updatedContext: Record<string, any>,
        historyEntry?: WorkflowInstance['history'][0],
    ): Promise<{ ok: boolean; instance?: WorkflowInstance; error?: string }> {
        await this.readyPromise;

        return this.workflow.atomicWorkflowTransition(
            instanceId,
            expectedVersion,
            newStatus,
            newStepId,
            updatedContext,
            historyEntry,
        );
    }

    async reclaimOrphanedMessages(): Promise<number> {
        await this.readyPromise;
        return this.workflow.reclaimOrphanedMessages();
    }

    /**
     * Get events from the Dead Letter Queue.
     */
    async getDeadLetterEvents(limit: number = 100, offset: number = 0): Promise<DeadLetterEntry[]> {
        await this.readyPromise;
        return this.reliability.getDeadLetterEvents(limit, offset);
    }

    /**
     * Get Dead Letter Queue size.
     */
    async getDeadLetterQueueSize(): Promise<number> {
        await this.readyPromise;
        return this.reliability.getDeadLetterQueueSize();
    }

    /**
     * Replay a Dead Letter Queue event.
     */
    async replayDeadLetterEvent(eventJson: string): Promise<boolean> {
        await this.readyPromise;

        const entry: DeadLetterEntry = JSON.parse(eventJson);
        // Reset retry count
        await this.redisClient.del(this.keys.eventRetryCount(entry.event.eventId));
        // Re-publish the event
        await this.publishWorkflowEvent(entry.event);
        // Remove from DLQ
        await this.redisClient.zRem(this.keys.deadLetterQueue(), eventJson);
        return true;
    }

    /**
     * Clear all events from the Dead Letter Queue.
     */
    async clearDeadLetterQueue(): Promise<number> {
        await this.readyPromise;
        return this.reliability.clearDeadLetterQueue();
    }

    /**
     * Get audit events from the audit stream.
     */
    async getAuditEvents(count: number = 100): Promise<AuditEntry[]> {
        await this.readyPromise;
        return this.reliability.getAuditEvents(count);
    }

    // ============================================================================
    // Reliability & Health Check Methods
    // ============================================================================

    /**
     * Get comprehensive reliability metrics including circuit breaker state,
     * Dead Letter Queue size, and Redis health status.
     */
    async getReliabilityMetrics(): Promise<ReliabilityMetrics> {
        await this.readyPromise;
        return this.reliability.getMetrics();
    }

    /**
     * Get current circuit breaker state
     */
    async getCircuitBreakerState(): Promise<CircuitBreakerState> {
        await this.readyPromise;
        return this.reliability.getCircuitBreakerState();
    }

    /**
     * Check if Dead Letter Queue size exceeds alert threshold
     */
    async checkDeadLetterQueueAlert(): Promise<boolean> {
        await this.readyPromise;
        return this.reliability.checkDeadLetterQueueAlert();
    }

    /**
     * Perform a health check on Redis connection
     * Returns true if Redis is healthy, false otherwise
     */
    async healthCheck(): Promise<{ healthy: boolean; details: Record<string, any> }> {
        await this.readyPromise;

        const details: Record<string, any> = {
            timestamp: Date.now(),
        };

        try {
            // Check if Redis client is connected
            details.redisConnected = this.redisClient.isOpen;

            // Try to ping Redis
            const pingResult = await this.redisClient.ping();
            details.redisPing = pingResult;

            // Get reliability metrics
            const metrics = await this.getReliabilityMetrics();
            details.circuitBreakerState = metrics.circuitBreakerState;
            details.deadLetterQueueSize = metrics.deadLetterQueueSize;
            details.circuitBreakerAllowingRequests = metrics.circuitBreakerAllowingRequests;

            // Check if circuit breaker is allowing requests
            const healthy = details.redisConnected && pingResult === 'PONG' && details.circuitBreakerAllowingRequests;

            return {
                healthy,
                details,
            };
        } catch (err) {
            details.error = err instanceof Error ? err.message : String(err);
            return {
                healthy: false,
                details,
            };
        }
    }

    // ============================================================================
    // Learning (Contextual Bandit) Methods
    // ============================================================================

    /**
     * Get the learned model weights (feature -> weight).
     */
    async getLearningModel(): Promise<Record<string, string>> {
        await this.readyPromise;
        return this.learning.getModel();
    }

    /**
     * Get aggregate learning statistics (decisions, rewards, average reward).
     */
    async getLearningStats(): Promise<LearningStats> {
        await this.readyPromise;
        return this.learning.getStats();
    }

    /**
     * Apply a manual reward to a matched assignment's decision context.
     * Enables custom reward shaping beyond the built-in lifecycle outcomes.
     * Returns false when no decision context exists for the assignment.
     */
    async recordLearningReward(
        assignmentId: string,
        reward: number,
        options?: {
            /** Idempotency token: replaying the same id applies once */
            eventId?: string;
            /** Reject unless the in-flight attempt belongs to this worker */
            expectedUserId?: string;
            /**
             * Close the learning episode (default true, matching the previous
             * behaviour). Pass `false` to shape a reward mid-attempt and let
             * later lifecycle outcomes still produce their own labels.
             */
            terminal?: boolean;
        },
    ): Promise<boolean> {
        await this.readyPromise;
        return this.learning.recordReward(assignmentId, reward, options);
    }

    /**
     * The learning context of the attempt currently in flight for an
     * assignment: features, prediction, selection propensity and policy.
     * Null when there is none.
     */
    async getLearningDecision(assignmentId: string): Promise<LearningDecisionRecord | null> {
        await this.readyPromise;
        return this.learning.getDecision(assignmentId);
    }

    /** The learning context of one specific attempt, by decision id. */
    async getLearningDecisionById(decisionId: string): Promise<LearningDecisionRecord | null> {
        await this.readyPromise;
        return this.learning.getDecisionById(decisionId);
    }

    /** The archived episode of the most recent closed attempt for an assignment. */
    async getLearningEpisode(assignmentId: string): Promise<LearningEpisodeRecord | null> {
        await this.readyPromise;
        return this.learning.getEpisode(assignmentId);
    }

    /**
     * Feed external post-processing signals into the model for an assignment
     * (e.g. { accuracy: 0.95, csat: 0.8 }). Works for live decisions and for
     * archived episodes of already-completed assignments (within the feedback TTL).
     * Signal values are weighted via the `learningSignalWeights` option (default 1).
     * Returns false when no learning context exists for the assignment.
     */
    async recordLearningFeedback(
        assignmentId: string,
        signals: LearningSignals,
        options?: {
            /**
             * Which attempt the feedback belongs to. Required when the
             * assignment has both a live attempt and an archived one — after
             * a reassignment, assignment-addressed feedback is ambiguous and
             * is rejected rather than guessed.
             */
            decisionId?: string;
            /** Idempotency token: replaying the same id applies once */
            eventId?: string;
            /** Reject unless the attempt belongs to this worker */
            expectedUserId?: string;
        },
    ): Promise<boolean> {
        await this.readyPromise;
        return this.learning.recordFeedback(assignmentId, signals, options);
    }

    /**
     * Train the model directly with raw (features, reward) samples from an
     * external pipeline (offline evaluation jobs, historical data imports).
     * Returns the number of samples applied.
     */
    async trainLearningSamples(samples: LearningSample[]): Promise<number> {
        await this.readyPromise;
        return this.learning.trainSamples(samples);
    }

    /**
     * Reset the learned model weights and statistics.
     */
    async resetLearningModel(): Promise<void> {
        await this.readyPromise;
        return this.learning.resetModel();
    }

    /**
     * Toggle learning shadow mode at runtime without losing model/state.
     *
     * `true`: learn-only, ranking unaffected.
     * `false`: learning predictions can influence ranking.
     */
    async setLearningShadowMode(enabled: boolean): Promise<void> {
        await this.readyPromise;
        this.learning.setShadowMode(enabled);
    }

    /** Current runtime shadow mode state. */
    async getLearningShadowMode(): Promise<boolean> {
        await this.readyPromise;
        return this.learning.shadowMode;
    }

    /**
     * Toggle fair-tiebreaker global best-match arbitration at runtime.
     * See `MatcherOptions.enableFairTiebreaker` for what this changes.
     */
    setFairTiebreaker(enabled: boolean): void {
        this.enableFairTiebreaker = !!enabled;
    }

    /** Current runtime fair-tiebreaker state. */
    isFairTiebreakerEnabled(): boolean {
        return this.enableFairTiebreaker;
    }

    /**
     * Switch the bulk-matching fairness policy at runtime — shorthand for
     * `setFairnessConfig({ fairness: mode })`. See `MatcherOptions.fairness`
     * for what each mode does.
     */
    setFairness(mode: FairnessMode): void {
        this.setFairnessConfig({ fairness: mode });
    }

    /**
     * Retune any subset of the bulk-matching fairness knobs at runtime without
     * reconstructing the matcher. Absent fields are left unchanged; the new
     * values take effect on the next `matchUsersAssignments()` call (a match
     * already in flight keeps the values it started with). Merge semantics
     * mirror the constructor exactly — in particular, an explicit `fairness`
     * overrides `enableFairTiebreaker`. See `MatcherOptions` for each field.
     */
    setFairnessConfig(config: FairnessConfig): void {
        if ('enableFairTiebreaker' in config) this.enableFairTiebreaker = !!config.enableFairTiebreaker;
        if ('fairness' in config) {
            this.fairnessMode = config.fairness;
            if (this.fairnessMode) this.enableFairTiebreaker = this.fairnessMode !== 'first-come';
        }
        if ('fairnessLoadPenalty' in config) this.fairnessLoadPenalty = config.fairnessLoadPenalty ?? 0;
        if ('fairnessTieBand' in config) this.fairnessTieBand = config.fairnessTieBand ?? 0;
        if ('fairnessMaxPerWindow' in config) this.fairnessMaxPerWindow = config.fairnessMaxPerWindow;
        if ('fairnessWindowMs' in config) this.fairnessWindowMs = config.fairnessWindowMs ?? 3600000;
    }

    /** Current runtime fairness policy. */
    getFairness(): FairnessMode {
        if (!this.enableFairTiebreaker) return 'first-come';
        return this.fairnessMode ?? 'best-match';
    }

    /** Snapshot of the live fairness configuration. */
    getFairnessConfig(): {
        fairness: FairnessMode;
        enableFairTiebreaker: boolean;
        fairnessLoadPenalty: number;
        fairnessTieBand: number;
        fairnessMaxPerWindow: number | undefined;
        fairnessWindowMs: number;
    } {
        return {
            fairness: this.getFairness(),
            enableFairTiebreaker: this.enableFairTiebreaker,
            fairnessLoadPenalty: this.fairnessLoadPenalty,
            fairnessTieBand: this.fairnessTieBand,
            fairnessMaxPerWindow: this.fairnessMaxPerWindow,
            fairnessWindowMs: this.fairnessWindowMs,
        };
    }

    // ============================================================================
    // Decision Traces & Explainability
    // ============================================================================

    /** Whether trace capture should run this pass (persistence flag or real-time hook). */
    private get tracingActive(): boolean {
        return this.enableDecisionTraces || this.decisionTraces.hasDecisionHook;
    }

    /**
     * Toggle decision-trace persistence at runtime without reconstructing the
     * matcher. Takes effect on the next matching pass (a pass already in
     * flight keeps the value it started with).
     */
    setDecisionTraces(enabled: boolean): void {
        this.enableDecisionTraces = !!enabled;
    }

    /** Current runtime decision-trace persistence state. */
    isDecisionTracesEnabled(): boolean {
        return this.enableDecisionTraces;
    }

    /**
     * Query recorded decision traces, newest first. Only decisions made while
     * `enableDecisionTraces` was active are stored — traces are captured as
     * decisions happen, never reconstructed after the fact.
     */
    async getDecisionTraces(query?: DecisionTraceQuery): Promise<MatchDecisionTrace[]> {
        await this.readyPromise;
        return this.decisionTraces.getTraces(query);
    }

    /** Delete all recorded decision traces. */
    async clearDecisionTraces(): Promise<number> {
        await this.readyPromise;
        return this.decisionTraces.clear();
    }

    /**
     * Explain, from live state, which users could receive an assignment and
     * why each one is or is not eligible: vetoes, prior rejections, skill
     * thresholds, CIDR and geo constraints, backlog, the full score breakdown,
     * and learning influence. Works for assignments in any lifecycle state;
     * for matched assignments the current owner is flagged `chosen` (accepted
     * assignments report `ownerId: null` because ownership metadata is
     * released on acceptance — decision traces retain the full history).
     *
     * This is an on-demand recomputation against current state. For the
     * auditable record of a decision as it actually happened, use
     * `getDecisionTraces()`.
     */
    async explainMatch(assignmentId: string, opts?: { userIds?: string[] }): Promise<MatchExplanation> {
        await this.readyPromise;
        const evaluatedAt = Date.now();

        let found = await getAssignmentById(this.redisClient, this.assignmentStoreKeys, assignmentId);
        let status: MatchExplanation['status'];
        if (found) {
            status = (found._status ?? 'queued') as MatchExplanation['status'];
        } else {
            // getAssignmentById only covers queued/pending/accepted
            const completedJson = await this.redisClient.hGet(this.completedAssignmentsKey, assignmentId);
            if (!completedJson) {
                return { assignmentId, status: 'not_found', ownerId: null, evaluatedAt, candidates: [] };
            }
            found = JSON.parse(completedJson);
            status = 'completed';
        }
        const assignment = found as Assignment & { _status?: string; _completedBy?: string; _failedBy?: string };

        let ownerId: string | null = null;
        if (status === 'pending') {
            ownerId = (await this.redisClient.hGet(this.assignmentOwnerKey, assignmentId)) ?? null;
        } else if (status === 'completed') {
            ownerId = assignment._completedBy ?? assignment._failedBy ?? null;
        }

        // Queued assignments may have had their priority retuned since creation
        let basePriority = Number(assignment.priority) || 0;
        if (status === 'queued') {
            const stored = await this.redisClient.hGet(this.keys.assignmentPriority(assignmentId), 'priority');
            if (stored !== null && stored !== undefined) basePriority = Number(stored) || 0;
        }

        // Mirror the tags CSV the scoring path sees (the stored tags hash appends 'default')
        const tagsCsv = [...assignment.tags, ...(this.enableDefaultMatching ? ['default'] : [])].join(',');

        let userList: User[];
        if (opts?.userIds && opts.userIds.length > 0) {
            const jsons = await this.redisClient.hmGet(this.usersKey, opts.userIds);
            userList = jsons.filter((json: string | null): json is string => Boolean(json)).map((json) => JSON.parse(json));
        } else {
            const all = await this.redisClient.hGetAll(this.usersKey);
            userList = Object.values(all).map((json) => JSON.parse(json as string));
        }

        const modelWeights = this.enableLearning ? await this.learning.getModel() : undefined;
        const candidates = await Promise.all(
            userList.map((user) =>
                this.explainCandidate(user, assignment, assignmentId, tagsCsv, basePriority, ownerId, modelWeights),
            ),
        );
        sortCandidates(candidates);

        return { assignmentId, status, ownerId, evaluatedAt, candidates };
    }

    /** One user's full eligibility/score evaluation for explainMatch(). */
    private async explainCandidate(
        user: User,
        assignment: Assignment,
        assignmentId: string,
        tagsCsv: string,
        basePriority: number,
        ownerId: string | null,
        modelWeights?: Record<string, string>,
    ): Promise<MatchCandidateTrace> {
        const [isRejected, backlog, isPaused, cooldownUntil, windowGrants] = await Promise.all([
            this.redisClient.sIsMember(this.keys.userRejected(user.id), assignmentId),
            this.heldAgainstLimit(user.id),
            this.redisClient.sIsMember(this.keys.pausedUsers(), user.id),
            this.redisClient.zScore(this.keys.userOfferCooldown(user.id), assignmentId),
            this.windowPolicy().explicitCap !== undefined ? this.windowGrants(user.id) : Promise.resolve(undefined),
        ]);
        return this.evaluateCandidateForAssignment(user, assignment, tagsCsv, basePriority, modelWeights, {
            assignmentId,
            ownerId,
            isRejected: Boolean(isRejected),
            cooldownUntil: cooldownUntil === null ? null : Number(cooldownUntil),
            backlog,
            isPaused: Boolean(isPaused),
            windowGrants,
        });
    }

    /**
     * Shared eligibility/scoring evaluation used by explainMatch() and
     * previewMatch(). Read-only: never claims, writes, or records decisions.
     */
    private async evaluateCandidateForAssignment(
        user: User,
        assignment: Assignment,
        tagsCsv: string,
        basePriority: number,
        modelWeights: Record<string, string> | undefined,
        opts: {
            assignmentId?: string | null;
            ownerId?: string | null;
            isRejected?: boolean;
            /** Epoch ms this user may be offered the assignment again, if resting. */
            cooldownUntil?: number | null;
            backlog?: number;
            isPaused?: boolean;
            /** Grants in the fairness window; given only under an explicit cap. */
            windowGrants?: number;
        },
    ): Promise<MatchCandidateTrace> {
        const reasons: MatchTraceReason[] = [];
        let eligible = true;
        const assignmentId = opts.assignmentId ?? '';
        const ownerId = opts.ownerId ?? null;
        const isRejected = opts.isRejected ?? false;
        const isPaused = opts.isPaused ?? false;
        const backlog = opts.backlog ?? 0;

        if (assignment.vetoedUsers?.includes(user.id)) {
            reasons.push({ kind: 'assignmentVeto' });
            eligible = false;
        }

        if (isRejected) {
            reasons.push({ kind: 'rejectedPreviously' });
            eligible = false;
        }
        const cooldownUntil = opts.cooldownUntil ?? null;
        if (cooldownUntil !== null && cooldownUntil > Date.now()) {
            reasons.push({ kind: 'offerCooldown', until: cooldownUntil });
            eligible = false;
        }
        if (isPaused) {
            reasons.push({ kind: 'paused' });
            eligible = false;
        }
        const backlogLimit = this.backlogLimitFor(user);
        if (backlog >= backlogLimit) {
            reasons.push({ kind: 'backlogFull', backlog, limit: backlogLimit });
            eligible = false;
        }
        const explicitWindowCap = this.windowPolicy().explicitCap;
        // A workflow handoff to this user bypasses the window, so the cap
        // never makes its own target ineligible.
        const isHandoffTarget = (assignment as { _targetUserId?: string })._targetUserId === user.id;
        if (
            !isHandoffTarget &&
            explicitWindowCap !== undefined &&
            opts.windowGrants !== undefined &&
            opts.windowGrants >= explicitWindowCap
        ) {
            reasons.push({ kind: 'windowCap', grants: opts.windowGrants, limit: explicitWindowCap, auto: false });
            eligible = false;
        }

        const routingWeights = user.routingWeights;
        const hasRoutingWeights = Boolean(routingWeights && Object.keys(routingWeights).length > 0);
        if (
            hasRoutingWeights &&
            this.usingDefaultMatchScore &&
            !Object.values(routingWeights!).some((w) => typeof w === 'number' && w > 0)
        ) {
            reasons.push({ kind: 'noPositiveWeights' });
            eligible = false;
        }

        if (!checkCidrMatch(user.ip, assignment.allowedCidrs)) {
            reasons.push({ kind: 'cidrMismatch', ip: user.ip });
            eligible = false;
        }

        const geoMatch = await this.evaluateGeoMatch(user, assignment);
        let geoBoost = 0;
        if (!geoMatch.eligible) {
            reasons.push({
                kind: 'geoDistance',
                distanceKm: geoMatch.distanceKm,
                maxDistanceKm: geoMatch.effectiveMaxDistanceKm,
                withinRange: false,
            });
            eligible = false;
        } else {
            geoBoost = this.calculateGeoBoost(geoMatch);
            if (typeof geoMatch.distanceKm === 'number') {
                reasons.push({
                    kind: 'geoDistance',
                    distanceKm: geoMatch.distanceKm,
                    maxDistanceKm: geoMatch.effectiveMaxDistanceKm,
                    withinRange: true,
                });
            }
            if (geoBoost > 0) reasons.push({ kind: 'geoBoost', boost: geoBoost });
        }

        let score: number;
        let combinedPriority: number;
        if (this.usingDefaultMatchScore) {
            const explained = explainMatchScore(
                user,
                tagsCsv,
                basePriority,
                this.enableDefaultMatching,
                assignment.skillThresholds,
            );
            score = explained.score;
            combinedPriority = explained.combinedPriority;
            reasons.push(...explained.reasons);
        } else {
            [score, combinedPriority] = await this.matchScore(
                user,
                tagsCsv,
                basePriority,
                assignmentId || undefined,
                assignment.skillThresholds,
            );
            reasons.push({ kind: 'customScore', score });
        }
        if (!score) eligible = false;

        let learningBoost = 0;
        if (this.enableLearning && modelWeights) {
            const context: LearningAssignmentContext = { ...assignment, id: assignmentId, tags: assignment.tags };
            const features = this.learningFeatureExtractor(user, context);
            const predicted = this.learning.predict(features, modelWeights);
            const shadowMode = this.learning.shadowMode;
            learningBoost = shadowMode ? 0 : this.learning.boostFactor * predicted;
            reasons.push({ kind: 'learningBoost', predicted, boost: learningBoost, shadowMode });
        }

        return {
            userId: user.id,
            eligible,
            chosen: ownerId === user.id,
            score,
            effectivePriority: combinedPriority + geoBoost + learningBoost,
            reasons,
        };
    }

    /**
     * Preview which users would be candidates for a hypothetical assignment
     * without creating it or claiming anything. Uses the same scoring, hard
     * rules, and learning re-ranking as real matching, so the ranked result
     * matches what `explainMatch()` would report if the assignment were added.
     */
    async previewMatch(input: MatchPreviewInput, opts?: { userIds?: string[] }): Promise<MatchPreview> {
        await this.readyPromise;
        const evaluatedAt = Date.now();

        const assignment: Assignment = {
            id: '',
            tags: input.tags,
            priority: input.priority ?? 0,
            skillThresholds: input.skillThresholds,
            allowedCidrs: input.allowedCidrs,
            vetoedUsers: input.vetoedUsers,
            latitude: input.latitude,
            longitude: input.longitude,
            maxDistanceKm: input.maxDistanceKm,
            requireGeo: input.requireGeo,
        };

        const tagsCsv = [...input.tags, ...(this.enableDefaultMatching ? ['default'] : [])].join(',');
        const basePriority = Number(assignment.priority) || 0;

        let userList: User[];
        if (opts?.userIds && opts.userIds.length > 0) {
            const jsons = await this.redisClient.hmGet(this.usersKey, opts.userIds);
            userList = jsons.filter((json: string | null): json is string => Boolean(json)).map((json) => JSON.parse(json));
        } else {
            const all = await this.redisClient.hGetAll(this.usersKey);
            userList = Object.values(all).map((json) => JSON.parse(json as string));
        }

        const paused = new Set<string>(await this.redisClient.sMembers(this.keys.pausedUsers()));
        const modelWeights = this.enableLearning ? await this.learning.getModel() : undefined;

        const candidates = await Promise.all(
            userList.map(async (user) => {
                const backlog = await this.heldAgainstLimit(user.id);
                return this.evaluateCandidateForAssignment(user, assignment, tagsCsv, basePriority, modelWeights, {
                    ownerId: null,
                    isRejected: false,
                    backlog,
                    isPaused: paused.has(user.id),
                });
            }),
        );
        sortCandidates(candidates);

        return { tags: input.tags, priority: basePriority, evaluatedAt, candidates };
    }

    /**
     * Pre-flight check for an assignment before (or without) adding it:
     * static policy lint (schedule conflicts, policies that would be silently
     * ignored, missing tags) plus live findings against the current pool —
     * tags no active user can serve, ids that already exist, and whether
     * anyone is eligible right now under the same rules as `previewMatch()`.
     * Read-only: never claims, writes, or records decisions.
     */
    async checkAssignmentReadiness(assignment: Assignment): Promise<AssignmentReadinessReport> {
        await this.readyPromise;
        const evaluatedAt = Date.now();
        const tags = assignment.tags ?? [];

        const issues = lintAssignment(assignment, {
            now: evaluatedAt,
            matchExpirationMs: this.matchExpirationMs,
            enableDefaultMatching: this.enableDefaultMatching,
        });

        if (assignment.id) {
            const existing = await this.getAssignment(assignment.id);
            if (existing) {
                issues.push({
                    severity: 'warning',
                    code: 'duplicate-id',
                    message: `Assignment '${assignment.id}' already exists with status '${existing._status}' — re-adding keeps its original wait/TTL clocks.`,
                });
            }
        }

        const [preview, allUsers, pausedMembers] = await Promise.all([
            this.previewMatch({
                tags,
                priority: assignment.priority,
                skillThresholds: assignment.skillThresholds,
                allowedCidrs: assignment.allowedCidrs,
                vetoedUsers: assignment.vetoedUsers,
                latitude: assignment.latitude,
                longitude: assignment.longitude,
                maxDistanceKm: assignment.maxDistanceKm,
                requireGeo: assignment.requireGeo,
            }),
            this.redisClient.hGetAll(this.usersKey),
            this.redisClient.sMembers(this.keys.pausedUsers()),
        ]);

        const eligibleUserCount = preview.candidates.filter((candidate) => candidate.eligible).length;

        const paused = new Set<string>(pausedMembers);
        const activeUsers: User[] = Object.values(allUsers)
            .map((json) => JSON.parse(json as string) as User)
            .filter((user) => !paused.has(user.id));

        const uncoveredTags = tags.filter((tag) => !activeUsers.some((user) => userCoversTag(user, tag)));
        for (const tag of uncoveredTags) {
            issues.push({
                severity: 'warning',
                code: 'tag-uncovered',
                tag,
                message: `No active user can currently serve tag '${tag}'.`,
            });
        }

        if (eligibleUserCount === 0) {
            issues.push({
                severity: 'error',
                code: 'no-eligible-users',
                message: 'No user is eligible for this assignment right now; it would sit queued until the pool changes.',
            });
        }

        return { issues, eligibleUserCount, uncoveredTags, evaluatedAt };
    }

    /**
     * Queue-wide overlook: why is queued work not moving? Examines the
     * longest-waiting queued assignments against the current pool (same hard
     * rules as matching) and reports, per stuck assignment, who is blocked by
     * what — plus the past-due entries sitting unswept in every deadline
     * index, which is the tell-tale of a missing or lagging maintenance tick.
     * Read-only and O(scanned assignments × users): a diagnostic, not a hot
     * path — cap with `limit` on very large queues.
     */
    async auditQueue(options?: QueueAuditOptions): Promise<QueueAuditReport> {
        await this.readyPromise;
        const evaluatedAt = Date.now();
        const limit = options?.limit ?? 100;
        const minWaitingMs = options?.minWaitingMs ?? 0;
        const includeHealthy = options?.includeHealthy === true;

        const [queuedAll, waitEntries, allUsersHash, pausedMembers] = await Promise.all([
            this.redisClient.hGetAll(this.assignmentsRefKey),
            this.redisClient.zRangeWithScores(this.keys.assignmentsQueuedAt(), 0, -1),
            this.redisClient.hGetAll(this.usersKey),
            this.redisClient.sMembers(this.keys.pausedUsers()),
        ]);

        // The wait clock also holds pending ids (it survives the claim), so
        // membership in the queued store is what defines the audit universe.
        const waitById = new Map<string, number>(waitEntries.map((entry: any) => [entry.value, Number(entry.score)]));
        const candidatesToScan = Object.keys(queuedAll)
            .map((id) => {
                const queuedAtMs = waitById.get(id);
                const waitingMs = queuedAtMs !== undefined ? Math.max(0, evaluatedAt - queuedAtMs) : null;
                return { id, waitingMs };
            })
            .filter(({ waitingMs }) => waitingMs === null || waitingMs >= minWaitingMs)
            .sort((a, b) => (b.waitingMs ?? Number.MAX_SAFE_INTEGER) - (a.waitingMs ?? Number.MAX_SAFE_INTEGER))
            .slice(0, limit);

        const paused = new Set<string>(pausedMembers);
        const users: User[] = Object.values(allUsersHash).map((json) => JSON.parse(json as string));
        const activeUsers = users.filter((user) => !paused.has(user.id));
        const modelWeights = this.enableLearning ? await this.learning.getModel() : undefined;
        const backlogs = new Map<string, number>(
            await Promise.all(
                users.map(async (user) => [user.id, await this.heldAgainstLimit(user.id)] as [string, number]),
            ),
        );
        const windowGrantsByUser =
            this.windowPolicy().explicitCap !== undefined
                ? new Map<string, number>(
                      await Promise.all(
                          users.map(async (user) => [user.id, await this.windowGrants(user.id)] as [string, number]),
                      ),
                  )
                : undefined;

        // Score contributions and annotations — everything else in a
        // candidate's reason list marks a blocker.
        const nonBlockingKinds = new Set([
            'tagWeight',
            'defaultTag',
            'tagOverlap',
            'customScore',
            'geoBoost',
            'learningBoost',
            'workflowTargeted',
            'manualAssignment',
        ]);

        const entries: QueueAuditEntry[] = [];
        for (const { id, waitingMs } of candidatesToScan) {
            const assignment: Assignment = JSON.parse(queuedAll[id] as string);
            const tags = assignment.tags ?? [];
            const storedPriority = await this.redisClient.hGet(this.keys.assignmentPriority(id), 'priority');
            const basePriority = Number(storedPriority ?? assignment.priority) || 0;
            const tagsCsv = [...tags, ...(this.enableDefaultMatching ? ['default'] : [])].join(',');

            const evaluations = await Promise.all(
                users.map(async (user) => {
                    const [isRejected, cooldownUntil] = await Promise.all([
                        this.redisClient.sIsMember(this.keys.userRejected(user.id), id),
                        this.redisClient.zScore(this.keys.userOfferCooldown(user.id), id),
                    ]);
                    return this.evaluateCandidateForAssignment(user, assignment, tagsCsv, basePriority, modelWeights, {
                        assignmentId: id,
                        ownerId: null,
                        isRejected: Boolean(isRejected),
                        cooldownUntil: cooldownUntil === null ? null : Number(cooldownUntil),
                        backlog: backlogs.get(user.id) ?? 0,
                        isPaused: paused.has(user.id),
                        windowGrants: windowGrantsByUser?.get(user.id),
                    });
                }),
            );

            const eligibleUserCount = evaluations.filter((candidate) => candidate.eligible).length;
            if (eligibleUserCount > 0 && !includeHealthy) continue;

            const blockers: Record<string, number> = {};
            for (const candidate of evaluations) {
                if (candidate.eligible) continue;
                const kinds = new Set<string>(
                    candidate.reasons
                        .filter(
                            (reason) =>
                                !nonBlockingKinds.has(reason.kind) &&
                                !(reason.kind === 'geoDistance' && reason.withinRange),
                        )
                        .map((reason) => reason.kind),
                );
                // A zero score with no named blocker is a plain tag/weight
                // mismatch — the most common way to be stuck.
                if (kinds.size === 0) kinds.add('noTagMatch');
                for (const kind of kinds) blockers[kind] = (blockers[kind] ?? 0) + 1;
            }

            entries.push({
                assignmentId: id,
                tags,
                waitingMs,
                eligibleUserCount,
                uncoveredTags: tags.filter((tag) => !activeUsers.some((user) => userCoversTag(user, tag))),
                blockers,
            });
        }

        const pastDue = (key: string) => this.redisClient.zCount(key, '-inf', evaluatedAt);
        const [scheduleActivations, scheduleMisses, responseDeadlines, completionDeadlines, slaExpiries] =
            await Promise.all([
                pastDue(this.scheduledActivateAtKey),
                pastDue(this.scheduleNotAfterKey),
                pastDue(this.pendingAssignmentsExpiryKey),
                pastDue(this.acceptedAssignmentsExpiryKey),
                pastDue(this.assignmentsSlaExpiryKey),
            ]);

        return {
            evaluatedAt,
            scanned: candidatesToScan.length,
            entries,
            sweepBacklog: { scheduleActivations, scheduleMisses, responseDeadlines, completionDeadlines, slaExpiries },
        };
    }

    /** Build and record this pass's decision traces; failures never break matching. */
    private async recordPassTraces(
        collector: TraceCollector,
        winners: Map<string, string>,
        workflowGrants: Array<{ assignmentId: string; userId: string; priority: number }>,
        mode: MatchDecisionMode,
        users: User[],
    ): Promise<void> {
        if (winners.size === 0 && workflowGrants.length === 0) return;
        try {
            // A workflow-targeted assignment is also tag-indexed, so the
            // tag-scored path can claim it in the same pass. One decision,
            // one trace: the deterministic targeting is the authoritative
            // story, so the 'workflow' record wins.
            for (const grant of workflowGrants) winners.delete(grant.assignmentId);

            const matchedAt = Date.now();
            const contexts = await this.getTraceUserContexts(users);
            const traces = [
                ...buildDecisionTraces({
                    collector,
                    winners,
                    mode,
                    users: contexts,
                    maxCandidates: this.decisionTraceMaxCandidates,
                    matchedAt,
                }),
                ...buildWorkflowTraces(workflowGrants, matchedAt),
            ];
            await this.decisionTraces.record(traces, this.enableDecisionTraces);
        } catch (err) {
            console.error('Failed to record decision traces:', err);
        }
    }

    /** Exclusion sets used to enrich traces with prefiltered (vetoed/rejected/paused) users. */
    private async getTraceUserContexts(users: User[]): Promise<TraceUserContext[]> {
        const paused = new Set<string>(await this.redisClient.sMembers(this.keys.pausedUsers()));
        return Promise.all(
            users.map(async (user) => {
                const [rejected, vetoed, resting] = await Promise.all([
                    this.redisClient.sMembers(this.keys.userRejected(user.id)),
                    this.redisClient.sMembers(this.keys.userVetoed(user.id)),
                    // Only the entries still in force: an elapsed rest is not a
                    // reason anybody was struck out of this pass. Exclusive at
                    // `now`, the mirror of the prune in discovery, which drops
                    // everything up to and including it.
                    this.redisClient.zRangeByScoreWithScores(
                        this.keys.userOfferCooldown(user.id),
                        `(${Date.now()}`,
                        '+inf',
                    ),
                ]);
                return {
                    user,
                    rejected: new Set<string>(rejected),
                    vetoed: new Set<string>(vetoed),
                    cooldown: new Map<string, number>(
                        (resting as { value: string; score: number }[]).map((e) => [e.value, Number(e.score)]),
                    ),
                    paused: paused.has(user.id),
                };
            }),
        );
    }

    /** One sMembers per pass: the user list minus currently paused users. */
    private async filterPausedUsers(users: User[]): Promise<User[]> {
        const paused = await this.redisClient.sMembers(this.keys.pausedUsers());
        if (paused.length === 0) return users;
        const pausedSet = new Set<string>(paused);
        return users.filter((user) => !pausedSet.has(user.id));
    }

    /**
     * Workflow-targeted assignments are re-granted idempotently on every
     * matching pass until actioned; only first-time grants deserve a decision
     * trace. Reads membership before the sAdd that follows.
     */
    /**
     * The workflow-targeted grants this call newly made: exactly the ones it
     * claimed. One the user already held from an earlier pass is no longer
     * queued, so it cannot be claimed again and is not counted.
     */
    private newWorkflowGrants(
        user: User,
        workflowTargeted: Array<{ id: string; priority: number }>,
        claimedIds: Set<string>,
    ): Array<{ assignmentId: string; userId: string; priority: number }> {
        return workflowTargeted
            .filter((w) => claimedIds.has(w.id))
            .map((w) => ({ assignmentId: w.id, userId: user.id, priority: w.priority }));
    }

    /**
     * Re-adds backlog membership for targeted work this user already held
     * from an earlier pass (an idempotent repair). Work claimed in this call
     * is skipped: the claim wrote its membership, and adding it again here
     * could resurrect an entry that a fast accept had already removed.
     */
    private async readdHeldTargeted(userId: string, held: Array<{ id: string }>, claimedIds: Set<string>): Promise<void> {
        const members = held.filter((h) => !claimedIds.has(h.id)).map((h) => `assignment:${h.id}`);
        if (members.length > 0) await this.redisClient.sAdd(this.keys.userAssignments(userId), members);
    }

    /** Reasons for one scored candidate evaluation (trace capture only). */
    private traceScoreReasons(
        user: User,
        detail: { tags: string; basePriority: number; skillThresholds?: Record<string, number> },
        score: number,
        geoMatch: GeoMatchResult,
        geoBoost: number,
        learning?: { predicted: number; boost: number; shadowMode: boolean },
    ): MatchTraceReason[] {
        const reasons: MatchTraceReason[] = this.usingDefaultMatchScore
            ? explainMatchScore(user, detail.tags, detail.basePriority, this.enableDefaultMatching, detail.skillThresholds)
                  .reasons
            : [{ kind: 'customScore', score }];
        if (typeof geoMatch.distanceKm === 'number') {
            reasons.push({
                kind: 'geoDistance',
                distanceKm: geoMatch.distanceKm,
                maxDistanceKm: geoMatch.effectiveMaxDistanceKm,
                withinRange: true,
            });
        }
        if (geoBoost > 0) reasons.push({ kind: 'geoBoost', boost: geoBoost });
        if (learning) {
            reasons.push({
                kind: 'learningBoost',
                predicted: learning.predicted,
                boost: learning.boost,
                shadowMode: learning.shadowMode,
            });
        }
        return reasons;
    }

    // ============================================================================
    // Auto Routing Weights (RL-generated tags/weights)
    // ============================================================================

    /**
     * Per-user, per-tag reward statistics aggregated from learned outcomes.
     * Requires `enableLearning` and `enableAutoRoutingWeights`.
     */
    async getLearnedTagStats(userId: string): Promise<LearningTagStat[]> {
        await this.readyPromise;
        return this.learning.getUserTagStats(userId);
    }

    /**
     * Synthesize a routingWeights map for a user from learned tag statistics
     * using a UCB1 bandit policy: high weights for rewarding tags, weight 0
     * (hard veto) for consistently bad tags, and optimistic priors for
     * under-explored tags. Does not persist anything.
     *
     * @param opts.includeUnexploredTags also assign the exploration prior to
     *        every known tag in the system the user has no data for yet
     */
    async getLearnedRoutingWeights(
        userId: string,
        opts?: { includeUnexploredTags?: boolean },
    ): Promise<Record<string, number>> {
        await this.readyPromise;
        const knownTags = opts?.includeUnexploredTags ? await this.getKnownTagsForAutoWeights() : undefined;
        const userJson = await this.redisClient.hGet(this.usersKey, userId);
        const existingWeights = userJson ? (JSON.parse(userJson) as User).routingWeights : undefined;
        return this.learning.getLearnedRoutingWeights(userId, knownTags, existingWeights);
    }

    /**
     * The same synthesis with its reasoning attached, per tag: posterior
     * estimate and uncertainty, credible bounds, independent attempts,
     * effective sample size after decay, last observation, decay settings and
     * — for a lapsed veto — when it will be reassessed.
     *
     * A hard veto removes a worker's eligibility for a tag outright, so
     * "the model decided" is not an adequate account of it; this is the API
     * that makes such a change reviewable.
     */
    async explainLearnedRoutingWeights(
        userId: string,
        opts?: { includeUnexploredTags?: boolean },
    ): Promise<AutoWeightExplanation[]> {
        await this.readyPromise;
        const knownTags = opts?.includeUnexploredTags ? await this.getKnownTagsForAutoWeights() : undefined;
        const userJson = await this.redisClient.hGet(this.usersKey, userId);
        const existingWeights = userJson ? (JSON.parse(userJson) as User).routingWeights : undefined;
        return this.learning.explainLearnedRoutingWeights(userId, knownTags, existingWeights);
    }

    /**
     * Apply learned routing weights to one user (or every tracked user when
     * no id is given), automating tags/weights generation from RL outcomes.
     *
     * Merge semantics: learned tags always take their learned value; manual
     * routingWeights entries for tags the learner has no data on are
     * preserved (set `opts.overrideManual` to replace the map entirely).
     * The applied learned map is stored on the user as `learnedRoutingWeights`
     * for observability.
     *
     * Guardrails: evidence floor (`minTotalSamples`), strict veto gate for
     * manual tags (`minSamplesForVeto`), and per-sync step clamp
     * (`maxDeltaPerSync`) are applied automatically. Set `dryRun: true` to
     * compute the would-be map without writing anything.
     *
     * Returns the applied weights per user id.
     */
    async syncLearnedRoutingWeights(
        userId?: string,
        opts?: { overrideManual?: boolean; includeUnexploredTags?: boolean; dryRun?: boolean },
    ): Promise<Record<string, Record<string, number>>> {
        await this.readyPromise;

        const targets = userId ? [userId] : await this.learning.listTrackedUsers();
        const knownTags = opts?.includeUnexploredTags ? await this.getKnownTagsForAutoWeights() : undefined;
        const applied: Record<string, Record<string, number>> = {};
        const maxDelta = this.learning.autoWeights.maxDeltaPerSync;
        const maxWeight = this.learning.autoWeights.maxWeight ?? 100;

        for (const id of targets) {
            const userJson = await this.redisClient.hGet(this.usersKey, id);
            if (!userJson) continue;
            const user = JSON.parse(userJson) as User;

            // Pass the user's current routingWeights as warm per-tag priors
            // so under-sampled tags start from the existing value rather than
            // the flat priorWeight.
            const previousLearned: Record<string, number> = user.learnedRoutingWeights ?? {};
            const existingForSynthesis = user.routingWeights
                ? Object.fromEntries(Object.entries(user.routingWeights).filter(([tag]) => !(tag in previousLearned)))
                : undefined;

            // The user's own declared tags are always known: once the sync
            // installs a routingWeights map, only positive entries match, so a
            // declared tag the learner has no data for would silently stop
            // matching forever. Including it here gives it the exploration
            // prior instead.
            const userKnownTags = [...new Set([...(knownTags ?? []), ...(user.tags ?? [])])];
            const learned = await this.learning.getLearnedRoutingWeights(
                id,
                userKnownTags.length > 0 ? userKnownTags : undefined,
                existingForSynthesis,
            );
            if (Object.keys(learned).length === 0) continue;

            // Apply per-sync step clamp. Vetoes (weight 0) that passed the
            // strict veto gate are allowed to jump despite the clamp.
            const clampedLearned: Record<string, number> = {};
            for (const [tag, weight] of Object.entries(learned)) {
                if (weight === 0 || maxDelta === undefined) {
                    clampedLearned[tag] = weight;
                    continue;
                }
                const previous = previousLearned[tag] ?? user.routingWeights?.[tag];
                if (previous === undefined) {
                    clampedLearned[tag] = Math.min(weight, maxWeight);
                    continue;
                }
                const lower = previous - maxDelta;
                const upper = previous + maxDelta;
                clampedLearned[tag] = Math.min(Math.max(weight, lower, 1), upper, maxWeight);
            }

            let routingWeights: Record<string, number>;
            if (opts?.overrideManual) {
                routingWeights = { ...clampedLearned };
            } else {
                const manualEntries: Record<string, number> = {};
                for (const [tag, weight] of Object.entries(user.routingWeights ?? {})) {
                    if (!(tag in previousLearned) && !(tag in clampedLearned)) manualEntries[tag] = weight;
                }
                routingWeights = { ...manualEntries, ...clampedLearned };
            }

            applied[id] = routingWeights;
            if (opts?.dryRun) continue;

            await this.redisClient.hSet(
                this.usersKey,
                id,
                JSON.stringify({
                    ...user,
                    routingWeights,
                    // `null` (not undefined) for a previously weightless user:
                    // undefined is dropped by JSON, which made the sync
                    // irreversible for exactly the tag-based users it affects
                    // the most. Revert restores tag-based matching from null.
                    routingWeightsSnapshot: user.routingWeights ?? null,
                    learnedRoutingWeights: clampedLearned,
                    learnedRoutingWeightsSyncedAt: Date.now(),
                }),
            );
        }

        return applied;
    }

    /**
     * Revert learned routing weights for one user (or all users with a
     * snapshot) to the map saved before the last sync. No-op when no snapshot
     * exists.
     *
     * Returns reverted user ids.
     */
    async revertLearnedRoutingWeights(userId?: string): Promise<string[]> {
        await this.readyPromise;

        const targets: string[] = [];
        if (userId) {
            targets.push(userId);
        } else {
            const all = await this.redisClient.hGetAll(this.usersKey);
            for (const [id, json] of Object.entries(all)) {
                try {
                    const u = JSON.parse(json) as User;
                    if (u.routingWeightsSnapshot !== undefined) targets.push(id);
                } catch {
                    // ignore malformed user entries
                }
            }
        }

        const reverted: string[] = [];
        for (const id of targets) {
            const userJson = await this.redisClient.hGet(this.usersKey, id);
            if (!userJson) continue;
            const user = JSON.parse(userJson) as User;
            // A `null` snapshot means "had no routingWeights before the sync"
            // — reverting restores tag-based matching by dropping the map.
            if (user.routingWeightsSnapshot === undefined) continue;

            await this.redisClient.hSet(
                this.usersKey,
                id,
                JSON.stringify({
                    ...user,
                    routingWeights: user.routingWeightsSnapshot ?? undefined,
                    routingWeightsSnapshot: undefined,
                    learnedRoutingWeights: undefined,
                    learnedRoutingWeightsSyncedAt: undefined,
                }),
            );
            reverted.push(id);
        }
        return reverted;
    }

    /** Start the automatic learned-weights sync tick. Idempotent. */
    startAutoRoutingWeightsSync(intervalMs?: number): void {
        this.stopAutoRoutingWeightsSync();
        if (intervalMs) this.autoRoutingWeightsSyncIntervalMs = intervalMs;
        const ms = this.autoRoutingWeightsSyncIntervalMs;
        if (!ms || !this.enableAutoRoutingWeights) return;

        this.autoRoutingWeightsSyncInterval = setInterval(() => {
            this.runAutoRoutingWeightsSyncTick().catch((err) =>
                console.error('Auto routing-weights sync tick failed:', err),
            );
        }, ms);
        this.autoRoutingWeightsSyncInterval.unref?.();
    }

    /** Stop the automatic learned-weights sync tick. Safe when not started. */
    stopAutoRoutingWeightsSync(): void {
        if (this.autoRoutingWeightsSyncInterval) {
            clearInterval(this.autoRoutingWeightsSyncInterval);
            this.autoRoutingWeightsSyncInterval = null;
        }
    }

    /** Whether the automatic learned-weights sync tick is running. */
    isAutoRoutingWeightsSyncRunning(): boolean {
        return this.autoRoutingWeightsSyncInterval !== null;
    }

    private async runAutoRoutingWeightsSyncTick(): Promise<void> {
        const ms = this.autoRoutingWeightsSyncIntervalMs;
        if (!ms) return;
        const lockTtl = Math.max(1000, ms - 1000);
        const acquired = await this.redisClient.set(this.keys.autoWeightsSyncLock(), this.streamConsumerName, {
            NX: true,
            PX: lockTtl,
        });
        if (!acquired) return;
        await this.syncLearnedRoutingWeights();
    }

    /** All known tags except the internal 'default' tag (for exploration priors) */
    private async getKnownTagsForAutoWeights(): Promise<string[]> {
        // allTags is a ZSET (zAdd in enqueueAssignment, zRangeByLex in wildcard
        // expansion) — an SMEMBERS read threw WRONGTYPE on any deployment that
        // had ever enqueued an assignment.
        const tags: string[] = await this.redisClient.zRange(this.allTagsKey, 0, -1);
        return tags.filter((t) => t !== 'default');
    }

    // ============================================================================
    // OpenTelemetry Tracing Hooks
    // ============================================================================

    /**
     * Set the OpenTelemetry tracer instance.
     */
    setTracer(tracer: any): void {
        this.telemetry.setTracer(tracer);
    }

    /**
     * Initialize the Redis Stream consumer group for workflow events.
     * Creates the stream and consumer group if they don't exist.
     */
    private async initStreamConsumerGroup(): Promise<void> {
        const streamKey = this.keys.eventStream();
        try {
            // Try to create the consumer group (and stream if needed)
            await this.redisClient.xGroupCreate(streamKey, this.streamConsumerGroup, '0', {
                MKSTREAM: true,
            });
        } catch (err: any) {
            // Ignore "BUSYGROUP" error - group already exists
            if (!err.message?.includes('BUSYGROUP')) {
                throw err;
            }
        }
    }

    async addUser(user: User): Promise<User> {
        await this.readyPromise;

        await this.redisClient.hSet(
            this.usersKey,
            user.id,
            JSON.stringify({
                ...user,
                tags: [...user.tags, ...(this.enableDefaultMatching ? ['default'] : [])],
            }),
        );

        await this.touchUser(user.id);

        return user;
    }

    async addAssignment(assignment: Assignment) {
        await this.readyPromise;

        // Offer window: a future notBefore keeps the assignment out of the
        // queue entirely — raw JSON in the scheduled store, invisible to
        // every matching path until the scheduled sweep re-adds it here.
        // The wait clock and SLA freshness TTL therefore anchor at
        // activation, not creation.
        const schedulePolicy = normalizeSchedulePolicy(assignment.schedule);
        const slot = normalizeSlot(assignment.slot);
        if (slot && slot.durationMs > this.maxSlotSpanMs) {
            // The overlap probe only reaches back `maxSlotSpanMs`; a longer
            // appointment would silently slip past it, so it is refused here
            // rather than booked and then double-booked.
            throw new Error(
                `Assignment slot is longer than maxSlotSpanMs (${slot.durationMs} > ${this.maxSlotSpanMs}): ${assignment.id}`,
            );
        }

        const now = Date.now();
        // A slot is a hold in its own right: the work happens at `startAt`, so
        // it has no business in the queue before then. When the assignment
        // also declares an offer window, the later of the two wins — an
        // explicit `notBefore` can delay an appointment, never bring it
        // forward.
        const scheduleHold = schedulePolicy && isHeld(schedulePolicy, now) ? schedulePolicy.notBefore! : null;
        const slotHold = slot && slot.startAt > now ? slot.startAt : null;
        const activateAt = scheduleHold !== null || slotHold !== null ? Math.max(scheduleHold ?? 0, slotHold ?? 0) : null;

        if (activateAt !== null) {
            const multi = this.redisClient
                .multi()
                .hSet(this.scheduledAssignmentsKey, assignment.id, JSON.stringify(assignment))
                .zAdd(this.scheduledActivateAtKey, { score: activateAt, value: assignment.id });
            if (schedulePolicy?.notAfter !== undefined) {
                multi.zAdd(this.scheduleNotAfterKey, { score: schedulePolicy.notAfter, value: assignment.id });
            }
            if (slot) {
                // The sweep may reserve somebody from here on. Clamped to
                // `now` so a slot created inside its own book-ahead window is
                // picked up by the very next pass instead of waiting for a
                // moment that is already behind us.
                multi.zAdd(this.slotBookingDueAtKey, {
                    score: Math.max(now, bookingOpensAt(slot)),
                    value: assignment.id,
                });
            }
            await multi.exec();
            return assignment;
        }

        return this.enqueueAssignment(assignment, schedulePolicy);
    }

    private async enqueueAssignment(assignment: Assignment, schedulePolicy: NormalizedSchedulePolicy | null) {
        const { id, tags, latitude, longitude } = assignment;
        let { priority } = assignment;
        if (!priority) priority = await this.calculatePriority(assignment);

        // First-enqueue clock for the freshness TTL: NX semantics via the
        // object itself — a requeue re-adds the same JSON (with the original
        // _enqueuedAt), so the TTL is never extended by rejection ping-pong.
        // Only stamped when the assignment actually declares a TTL, so
        // non-SLA assignments keep byte-identical stored JSON.
        const slaPolicy = normalizeSlaPolicy(assignment.sla);
        let slaExpiry: number | null = null;
        if (slaPolicy?.expireAfterMs !== undefined) {
            const record = assignment as Record<string, any>;
            if (record[SLA_ENQUEUED_AT_FIELD] === undefined) {
                record[SLA_ENQUEUED_AT_FIELD] = Date.now();
            }
            slaExpiry = slaExpiryScore(record[SLA_ENQUEUED_AT_FIELD] as number, slaPolicy);
        }

        const assignmentPriorityKey = this.keys.assignmentPriority(id);
        const assignmentTagsKey = this.keys.assignmentTags(id);
        const assignmentGeoKey = this.keys.assignmentsGeo();

        const multi = this.redisClient
            .multi()
            .hSet(this.assignmentsRefKey, id, JSON.stringify(assignment))
            // NX: a requeue (reject/expiry re-adds via this method) keeps the
            // original first-enqueue wait clock.
            .zAdd(this.keys.assignmentsQueuedAt(), { score: Date.now(), value: id }, { NX: true })
            .hSet(assignmentPriorityKey, 'priority', priority)
            // Ensure 'default' tag is persisted consistently when enabled
            .hSet(assignmentTagsKey, 'tags', tags.join(',') + (this.enableDefaultMatching ? ',default' : ''))
            .zAdd(this.assignmentsKey, {
                score: priority,
                value: id,
            });

        if (slaExpiry !== null) {
            multi.zAdd(this.assignmentsSlaExpiryKey, { score: slaExpiry, value: id });
        }

        // Workflow work aimed at one named person is found through a per-user
        // index, never by scanning the queue. Written in the same transaction
        // as the queued record so a reader can never see one without the other.
        const targetedAt = this.workflowTargetOf(assignment);
        if (targetedAt) multi.sAdd(this.keys.userTargeted(targetedAt), id);

        // The offer deadline is absolute, so requeues re-add the same score —
        // the notAfter clock is never extended.
        if (schedulePolicy?.notAfter !== undefined) {
            multi.zAdd(this.scheduleNotAfterKey, { score: schedulePolicy.notAfter, value: id });
        }
        // Atomic hand-off out of the scheduled store (no-ops when the
        // assignment was never held); also self-heals an activation that
        // crashed between the sweep's claim and this enqueue. Unconditional:
        // a `slot` holds an assignment on its own, with no schedule policy
        // anywhere, and gating this on one leaves such a task queued *and*
        // still sitting in the scheduled store.
        multi.hDel(this.scheduledAssignmentsKey, id);
        multi.zRem(this.scheduledActivateAtKey, id);

        if (isValidLatitude(latitude) && isValidLongitude(longitude)) {
            multi.geoAdd(assignmentGeoKey, {
                longitude,
                latitude,
                member: id,
            });
        }

        // Index hard vetoes both ways: assignment -> users for cleanup,
        // user -> assignments for exclusion via ZDIFFSTORE during matching.
        if (assignment.vetoedUsers && assignment.vetoedUsers.length > 0) {
            multi.sAdd(this.keys.assignmentVetoed(id), assignment.vetoedUsers);
            for (const vetoedUserId of assignment.vetoedUsers) {
                multi.sAdd(this.keys.userVetoed(vetoedUserId), id);
            }
        }

        // Also index assignment into per-tag sorted sets (by priority)
        // This enables efficient weighted matching via ZUNIONSTORE.
        const indexTags = [...tags, ...(this.enableDefaultMatching ? ['default'] : [])];
        for (const tag of indexTags) {
            multi.zAdd(this.keys.tagAssignments(tag), {
                score: Number(priority),
                value: id,
            });
            multi.zAdd(this.allTagsKey, { score: 0, value: tag });
        }

        await multi.exec();

        return assignment;
    }

    async removeAssignment(id: string) {
        await this.readyPromise;

        const assignmentPriorityKey = this.keys.assignmentPriority(id);
        const assignmentTagsKey = this.keys.assignmentTags(id);
        const assignmentGeoKey = this.keys.assignmentsGeo();

        // Fetch tags, owner (in case it's pending), accepted JSON (for the
        // per-user accepted index), and vetoed users for index cleanup
        const [tagsCsv, owner, acceptedJson, vetoedUsers, bookingJson] = await Promise.all([
            this.redisClient.hGet(assignmentTagsKey, 'tags'),
            this.redisClient.hGet(this.assignmentOwnerKey, id),
            this.redisClient.hGet(this.acceptedAssignmentsKey, id),
            this.redisClient.sMembers(this.keys.assignmentVetoed(id)),
            this.redisClient.hGet(this.slotBookingsKey, id),
        ]);

        // Who accepted it, from the index written in the accept transaction.
        // Reading the record's `_acceptedBy` instead would find nothing for an
        // ordinary assignment and leave that person's per-user index pointing
        // at work that no longer exists.
        const acceptedBy = acceptedJson ? await this.ownerOf(id, 'accepted', acceptedJson) : null;

        let tags: string[] = [];
        if (tagsCsv && tagsCsv.length > 0) {
            tags = tagsCsv.split(',');
        }

        const multi = this.redisClient.multi();

        // 1. Remove from Queued state
        multi.hDel(this.assignmentsRefKey, id);
        multi.del(assignmentPriorityKey);
        multi.del(assignmentTagsKey);
        multi.zRem(this.assignmentsKey, id.toString());
        multi.zRem(this.keys.assignmentsQueuedAt(), id.toString());
        for (const tag of tags) {
            multi.zRem(this.keys.tagAssignments(tag), id.toString());
        }
        multi.zRem(assignmentGeoKey, id.toString());
        multi.del(this.keys.assignmentVetoed(id));
        for (const vetoedUserId of vetoedUsers) {
            multi.sRem(this.keys.userVetoed(vetoedUserId), id);
        }

        // 2. Remove from Pending state
        multi.hDel(this.pendingAssignmentsKey, id);
        multi.zRem(this.pendingAssignmentsExpiryKey, id);
        multi.hDel(this.assignmentOwnerKey, id);
        if (owner) {
            multi.sRem(this.keys.userAssignments(owner), `assignment:${id}`);
        }

        // 3. Remove from Accepted state
        multi.hDel(this.acceptedAssignmentsKey, id);
        multi.hDel(this.keys.acceptedAssignmentOwner(), id);
        if (acceptedBy) {
            multi.zRem(this.keys.userAcceptedAssignments(acceptedBy), id);
        }

        // 4. Clear SLA indexes (no-ops for non-SLA assignments)
        multi.zRem(this.acceptedAssignmentsExpiryKey, id);
        multi.zRem(this.assignmentsSlaExpiryKey, id);

        // 5. Clear schedule store and indexes (no-ops for unscheduled assignments)
        multi.hDel(this.scheduledAssignmentsKey, id);
        multi.zRem(this.scheduledActivateAtKey, id);
        multi.zRem(this.scheduleNotAfterKey, id);

        // 6. Clear the booking (no-op for unslotted assignments). Same rule the
        // wait clock and the SLA indexes carry: a reservation nobody clears
        // goes on blocking that worker's afternoon forever.
        multi.hDel(this.slotBookingsKey, id);
        multi.hDel(this.bookingSpansKey, id);
        multi.zRem(this.slotBookingDueAtKey, id);
        const releasedBooking = AssignmentMatcher.parseBooking(bookingJson);
        if (releasedBooking) multi.zRem(this.keys.userBookings(releasedBooking.userId), id);

        await multi.exec();

        if (releasedBooking) {
            this.emitAssignmentLifecycle({
                kind: 'slotBookingReleased',
                taskId: id,
                workerId: releasedBooking.userId,
                reason: 'terminal',
                at: Date.now(),
            });
        }
        return id;
    }

    /**
     * Remove a user from the pool, handing back everything they held.
     *
     * Pending offers and accepted work go back to the queue (`released` with
     * `reason: 'removed'`), and slot bookings are dropped back onto the booking
     * sweep. Deleting only the user's own indexes used to strand all of it:
     * their offers sat under a person who no longer existed until a response
     * deadline (if any) ran out, and accepted work never came back at all —
     * nobody else could complete it, and the one person who could was gone.
     */
    async removeUser(userId: string): Promise<string> {
        await this.readyPromise;

        await this.handBackHeldWork(userId);

        const multi = this.redisClient
            .multi()
            .del(this.keys.userAssignments(userId))
            .del(this.keys.userRejected(userId))
            // keys.userTargeted(userId) is deliberately kept: queued workflow
            // work can still name this user, and re-adding the same id must
            // find it again. Entries whose record has gone are dropped on read.
            .del(this.keys.userVetoed(userId))
            .del(this.keys.userOfferCooldown(userId))
            .del(this.keys.userAcceptedAssignments(userId))
            .zRem(this.keys.userActivity(), userId)
            .sRem(this.keys.pausedUsers(), userId)
            .hDel(this.usersKey, userId);
        await multi.exec();

        return userId;
    }

    /**
     * What a user holds right now: unanswered offers, accepted work and slot
     * bookings, as assignment ids. The read an offboarding preview shows
     * before `removeUser` hands all of it back.
     */
    async getUserHeldWork(userId: string): Promise<{ pending: string[]; accepted: string[]; booked: string[] }> {
        await this.readyPromise;
        const [pendingMembers, accepted, booked] = await Promise.all([
            this.redisClient.sMembers(this.keys.userAssignments(userId)),
            this.redisClient.zRange(this.keys.userAcceptedAssignments(userId), 0, -1),
            this.redisClient.zRange(this.keys.userBookings(userId), 0, -1),
        ]);
        return {
            pending: pendingMembers.map((member) => member.slice(BACKLOG_MEMBER_PREFIX.length)).sort(),
            accepted,
            booked,
        };
    }

    /**
     * Requeue every pending and accepted assignment a departing user holds and
     * drop their slot bookings. Goes through `reclaimForRematch`, so the store
     * HDEL is the claim gate (a task completed between the read and the write
     * is left alone), the acceptance stamps and completion clock are cleared,
     * and the learning attempt is closed as a system fault — leaving is not
     * the worker failing the work.
     */
    private async handBackHeldWork(userId: string): Promise<void> {
        const [pendingMembers, acceptedIds, bookedIds] = await Promise.all([
            this.redisClient.sMembers(this.keys.userAssignments(userId)),
            this.redisClient.zRange(this.keys.userAcceptedAssignments(userId), 0, -1),
            this.redisClient.zRange(this.keys.userBookings(userId), 0, -1),
        ]);

        const held: Array<{ id: string; from: 'pending' | 'accepted' }> = [
            ...pendingMembers.map((member) => ({
                id: member.slice(BACKLOG_MEMBER_PREFIX.length),
                from: 'pending' as const,
            })),
            ...acceptedIds.map((id) => ({ id, from: 'accepted' as const })),
        ];
        for (const { id, from } of held) {
            const store = from === 'pending' ? this.pendingAssignmentsKey : this.acceptedAssignmentsKey;
            const json = await this.redisClient.hGet(store, id);
            if (!json) continue;
            let record: Assignment;
            try {
                record = JSON.parse(json);
            } catch {
                continue;
            }
            await this.reclaimForRematch(id, record, userId, from, 'removed');
        }

        for (const id of bookedIds) await this.releaseSlotBooking(id, 'operator', 'worker removed');
    }

    /**
     * Get one stored user as last written by addUser (including the injected
     * 'default' tag when enableDefaultMatching is on), or null.
     */
    async getUser(userId: string): Promise<User | null> {
        await this.readyPromise;
        const json = await this.redisClient.hGet(this.usersKey, userId);
        return json ? JSON.parse(json) : null;
    }

    /**
     * Whether a user is registered in the pool. Used by the workflow engine
     * (via the WorkflowHost interface) to validate an initiator before
     * starting a run that targets 'initiator'.
     */
    async userExists(userId: string): Promise<boolean> {
        await this.readyPromise;
        return Boolean(await this.redisClient.hExists(this.usersKey, userId));
    }

    /** All stored users. The pool is small by design; for load metadata see getQueueStats(). */
    async getUsers(): Promise<User[]> {
        await this.readyPromise;
        const users: User[] = [];
        let cursor = '0';
        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.usersKey, cursor, { COUNT: 500 });
            for (const entry of entries) {
                try {
                    users.push(JSON.parse(entry.value));
                } catch {
                    // Skip corrupt entries (same precedent as getAllAssignmentsFromStores)
                }
            }
            cursor = nextCursor;
        } while (cursor !== '0');
        return users;
    }

    /**
     * Paginated user query with composable status/workload filters
     * (`status`, `idleForMs`, `hasBacklog`, `atCapacity`). All reads are
     * bounded: the users hash is paged with HSCAN and per-page metadata is
     * batched into one multi(). A scan page is never split, so a page may
     * exceed `limit` by less than one scan page, and filtered scans may
     * return short pages with `hasMore: true` — keep consuming until
     * `hasMore` is false. `status: 'idle'` without an explicit `idleForMs`
     * falls back to the matcher's `idleUserTimeoutMs` (matches nobody when
     * that is not configured either).
     */
    async getUsersPaginated(options?: UserQueryOptions): Promise<UserQueryResult> {
        await this.readyPromise;
        const resolved: UserQueryOptions | undefined = options ? { ...options } : undefined;
        if (resolved && resolved.idleForMs === undefined && resolved.status === 'idle' && this.idleUserTimeoutMs !== null) {
            resolved.idleForMs = this.idleUserTimeoutMs;
        }
        return getUsersPaginatedFromStore(
            this.redisClient,
            this.keys,
            resolved,
            (user) => this.backlogLimitFor(user),
            this.countAcceptedInBacklog,
        );
    }

    /**
     * Order-preserving workload summaries for a known set of user ids
     * (chunked pipelined reads). Missing or corrupt user records are omitted.
     */
    async getUserSummaries(userIds: string[]): Promise<UserSummary[]> {
        await this.readyPromise;
        return getUserSummariesBatch(
            this.redisClient,
            this.keys,
            userIds,
            (user) => this.backlogLimitFor(user),
            this.countAcceptedInBacklog,
        );
    }

    /**
     * A user's accepted (in-progress) assignments, newest first, backed by
     * the per-user accepted index. Verified against the accepted store, so
     * stale index members (e.g. left by a `removeAssignment` on a non-SLA
     * assignment, or by an older library version) are dropped and self-healed.
     *
     * Note: the index is maintained from the version that introduced it —
     * accepted work that predates it appears only after it cycles.
     */
    async getActiveAssignmentsForUser(userId: string): Promise<ActiveAssignmentInfo[]> {
        await this.readyPromise;
        return getActiveAssignmentsFromStore(this.redisClient, this.keys, userId);
    }

    // ============================================================================
    // Worker Availability (pause/resume)
    // ============================================================================

    /**
     * Pause a user: they stop receiving new assignments in every matching path
     * until resumed, but keep their pending backlog and can still accept,
     * complete, reject, or fail work they already hold. Paused users are also
     * exempt from idle auto-removal (pausing is deliberate absence, not
     * idleness). Idempotent.
     *
     * @returns false when the user is not in the pool (nothing is recorded)
     */
    async pauseUser(userId: string): Promise<boolean> {
        await this.readyPromise;
        const exists = await this.redisClient.hExists(this.usersKey, userId);
        if (!exists) return false;
        await this.redisClient.sAdd(this.keys.pausedUsers(), userId);
        return true;
    }

    /**
     * Resume a paused user so matching considers them again on the next pass.
     * Also records activity (resets the idle clock).
     *
     * @returns false when the user was not paused
     */
    async resumeUser(userId: string): Promise<boolean> {
        await this.readyPromise;
        const wasPaused = await this.redisClient.sRem(this.keys.pausedUsers(), userId);
        if (wasPaused) await this.touchUser(userId);
        return wasPaused > 0;
    }

    /**
     * Requeue every pending (matched but not yet accepted) assignment the user
     * holds so other users can pick them up — the operator's "this person is
     * gone, redistribute their work" move, typically paired with `pauseUser`
     * (which alone deliberately preserves the backlog). Accepted assignments
     * (work in progress) are never touched. Requeued assignments keep their
     * original wait clock, and a still-paused user won't win them back until
     * resumed. Returns the released assignment ids ([] when nothing was held).
     */
    async releaseUserAssignments(userId: string): Promise<string[]> {
        await this.readyPromise;
        return this.releaseUserPendingAssignments(userId);
    }

    /** Whether a user is currently paused. */
    async isUserPaused(userId: string): Promise<boolean> {
        await this.readyPromise;
        return Boolean(await this.redisClient.sIsMember(this.keys.pausedUsers(), userId));
    }

    /** IDs of all currently paused users. */
    async getPausedUsers(): Promise<string[]> {
        await this.readyPromise;
        const members = await this.redisClient.sMembers(this.keys.pausedUsers());
        return members.sort();
    }

    /**
     * Get all assignments (queued, pending, and accepted).
     * For large datasets, prefer using getAssignmentsPaginated() instead.
     */
    async getAllAssignments(): Promise<Assignment[]> {
        await this.readyPromise;
        return getAllAssignmentsFromStores(this.redisClient, this.assignmentStoreKeys);
    }

    /**
     * Get assignments with pagination support for efficient querying of large datasets.
     * Uses cursor-based pagination across statuses.
     *
     * @param options - Pagination options.
     */
    async getAssignmentsPaginated(options?: PaginationOptions): Promise<PaginationResult> {
        await this.readyPromise;
        return getAssignmentsPaginatedFromStores(this.redisClient, this.assignmentStoreKeys, options);
    }

    /**
     * Get assignment counts by status without fetching the data.
     * Efficient for dashboards and monitoring.
     */
    async getAssignmentCounts(): Promise<AssignmentCounts> {
        await this.readyPromise;
        return getAssignmentCountsFromStores(this.redisClient, this.assignmentStoreKeys);
    }

    /**
     * Get a single assignment by ID from any status.
     */
    async getAssignment(id: string): Promise<(Assignment & { _status?: string }) | null> {
        await this.readyPromise;
        return getAssignmentById(this.redisClient, this.assignmentStoreKeys, id);
    }

    /**
     * Get multiple assignments by IDs efficiently.
     */
    async getAssignmentsByIds(ids: string[]): Promise<Assignment[]> {
        await this.readyPromise;
        return getAssignmentsByIdsBatch(this.redisClient, this.assignmentStoreKeys, ids);
    }

    /**
     * Live operational snapshot for dashboards: queued/pending counts, the
     * age of the longest-waiting unaccepted assignment, and every user's
     * backlog depth, effective cap, and paused state. The wait clock starts
     * at first enqueue and survives reject/expiry requeues; it stops on
     * accept or removal.
     */
    async getQueueStats(): Promise<QueueStats> {
        await this.readyPromise;

        const [counts, oldestEntries, pausedMembers] = await Promise.all([
            getAssignmentCountsFromStores(this.redisClient, this.assignmentStoreKeys),
            this.redisClient.zRangeWithScores(this.keys.assignmentsQueuedAt(), 0, 0),
            this.redisClient.sMembers(this.keys.pausedUsers()),
        ]);
        const paused = new Set<string>(pausedMembers);

        const users: User[] = [];
        let cursor = '0';
        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.usersKey, cursor, { COUNT: 500 });
            for (const entry of entries) {
                try {
                    users.push(JSON.parse(entry.value));
                } catch {
                    // Skip corrupt entries (same precedent as getAllAssignmentsFromStores)
                }
            }
            cursor = nextCursor;
        } while (cursor !== '0');

        // Chunked pipelined backlog reads — one multi() per 500 users keeps
        // pipelines bounded when the pool grows.
        const perUser: UserLoadInfo[] = [];
        for (let start = 0; start < users.length; start += 500) {
            const chunk = users.slice(start, start + 500);
            const multi = this.redisClient.multi();
            for (const user of chunk) {
                multi.sCard(this.keys.userAssignments(user.id));
            }
            const backlogs = (await multi.exec()) as unknown as number[];
            for (let i = 0; i < chunk.length; i++) {
                perUser.push({
                    userId: chunk[i].id,
                    backlog: Number(backlogs[i] ?? 0),
                    maxBacklogSize: this.backlogLimitFor(chunk[i]),
                    paused: paused.has(chunk[i].id),
                });
            }
        }
        perUser.sort((a, b) => a.userId.localeCompare(b.userId));

        return {
            queued: counts.queued,
            pending: counts.pending,
            scheduled: counts.scheduled,
            oldestWaitingMs: oldestEntries.length > 0 ? Date.now() - Number(oldestEntries[0].score) : null,
            perUser,
        };
    }

    /**
     * Per-tag queue depth and age, plus the wait-clock distribution — the
     * "which skill is backing up" view a floor with hundreds of thousands of
     * waiting tasks needs, where listing tasks tells nobody anything.
     *
     * Cost is O(tags) `ZCARD`s plus one tag read per sampled assignment, all
     * pipelined; nothing scales with queue depth. A lane's oldest age is exact
     * when its work appears among the `oldestSampleSize` oldest waiting
     * assignments, and an upper bound otherwise (`oldestExact: false`).
     */
    async getLaneStats(options: LaneStatsOptions = {}): Promise<LaneStatsReport> {
        await this.readyPromise;
        const sampleSize = Math.min(20000, Math.max(1, Math.floor(options.oldestSampleSize ?? 2000)));
        const clockKey = this.keys.assignmentsQueuedAt();
        const [tags, waiting, sample] = await Promise.all([
            this.redisClient.zRange(this.keys.allTags(), 0, -1),
            this.redisClient.zCard(clockKey),
            this.redisClient.zRangeWithScores(clockKey, 0, sampleSize - 1),
        ]);
        const now = Date.now();

        const counts: { tag: string; queued: number }[] = [];
        for (let start = 0; start < tags.length; start += 500) {
            const chunk = tags.slice(start, start + 500);
            const multi = this.redisClient.multi();
            for (const tag of chunk) multi.zCard(this.keys.tagAssignments(tag));
            const cards = (await multi.exec()) as unknown as number[];
            chunk.forEach((tag, i) => counts.push({ tag, queued: Number(cards[i] ?? 0) }));
        }

        const entries: LaneSampleEntry[] = [];
        for (let start = 0; start < sample.length; start += 500) {
            const chunk = sample.slice(start, start + 500);
            const multi = this.redisClient.multi();
            for (const item of chunk) multi.hGet(this.keys.assignmentTags(item.value), 'tags');
            const csvs = (await multi.exec()) as unknown as (string | null)[];
            chunk.forEach((item, i) => entries.push({ tagsCsv: csvs[i] ?? null, queuedAt: Number(item.score) }));
        }

        // A lane the oldest-first sample never reached still needs to say what
        // its work travels with; a few of its own members answer that.
        const sampled = new Set<string>();
        for (const entry of entries) for (const tag of (entry.tagsCsv ?? '').split(',')) if (tag) sampled.add(tag);
        const unseen = counts.filter((c) => c.queued > 0 && !sampled.has(c.tag)).map((c) => c.tag);
        const extraTagSets: string[] = [];
        for (let start = 0; start < unseen.length; start += 200) {
            const chunk = unseen.slice(start, start + 200);
            const multi = this.redisClient.multi();
            for (const tag of chunk) multi.zRange(this.keys.tagAssignments(tag), 0, 2);
            const members = (await multi.exec()) as unknown as string[][];
            const ids = [...new Set(members.flat())];
            if (ids.length === 0) continue;
            const read = this.redisClient.multi();
            for (const id of ids) read.hGet(this.keys.assignmentTags(id), 'tags');
            for (const csv of (await read.exec()) as unknown as (string | null)[]) if (csv) extraTagSets.push(csv);
        }

        const scoreAt = async (rank: number): Promise<number | null> => {
            if (waiting === 0) return null;
            if (rank < sample.length) return Number(sample[rank].score);
            const hit = await this.redisClient.zRangeWithScores(clockKey, rank, rank);
            return hit.length > 0 ? Number(hit[0].score) : null;
        };
        const [p50, p95] = await Promise.all([scoreAt(waitRank(waiting, 0.5)), scoreAt(waitRank(waiting, 0.05))]);

        return {
            lanes: summarizeLanes({
                counts,
                sample: entries,
                sampleComplete: sample.length >= waiting,
                now,
                ignore: this.enableDefaultMatching ? new Set(['default']) : undefined,
                extraTagSets,
            }),
            waits: waitDistribution(waiting, { p50, p95, oldest: sample.length > 0 ? Number(sample[0].score) : null }, now),
            sampleComplete: sample.length >= waiting,
        };
    }

    /**
     * The oldest queued assignments in one lane (tag), oldest first — what a
     * lane view lists under "waiting longest". Walks the wait-clock index from
     * the oldest end and keeps assignments still queued under `tag`, reading
     * at most `scanLimit` entries so a deep, mixed queue stays bounded; a lane
     * whose work is all younger than that returns fewer (possibly none).
     */
    async getOldestQueuedInLane(
        tag: string,
        options: { limit?: number; scanLimit?: number } = {},
    ): Promise<{ id: string; waitingMs: number }[]> {
        await this.readyPromise;
        const limit = Math.min(100, Math.max(1, Math.floor(options.limit ?? 10)));
        const scanLimit = Math.min(50000, Math.max(limit, Math.floor(options.scanLimit ?? 5000)));
        const clockKey = this.keys.assignmentsQueuedAt();
        const now = Date.now();
        const found: { id: string; waitingMs: number }[] = [];
        for (let start = 0; start < scanLimit && found.length < limit; start += 500) {
            const page = await this.redisClient.zRangeWithScores(clockKey, start, Math.min(start + 500, scanLimit) - 1);
            if (page.length === 0) break;
            const multi = this.redisClient.multi();
            for (const item of page) multi.hGet(this.keys.assignmentTags(item.value), 'tags');
            const csvs = (await multi.exec()) as unknown as (string | null)[];
            for (let i = 0; i < page.length && found.length < limit; i++) {
                if (csvs[i] && csvs[i]!.split(',').includes(tag)) {
                    found.push({ id: page[i].value, waitingMs: Math.max(0, now - Number(page[i].score)) });
                }
            }
            if (page.length < 500) break;
        }
        return found;
    }

    /**
     * Get all pending assignments with owner and pending duration metadata.
     * Reads are bounded: the pending hash is paged with HSCAN and each page's
     * owner/expiry lookups are batched. Pass `{ limit }` (clamped to 1000) to
     * hydrate only the top-N longest-pending assignments instead of every one.
     */
    async getPendingAssignmentsWithAge(options?: { limit?: number }): Promise<PendingAssignmentInfo[]> {
        await this.readyPromise;

        const now = Date.now();
        type PendingMeta = {
            json: string;
            ownerId: string | null;
            pendingForMs: number | null;
            pendingSince: number | null;
            expiresAt: number | null;
        };
        const metas: PendingMeta[] = [];
        // HSCAN may repeat a field across pages under a concurrent rehash;
        // the listing must not repeat an assignment.
        const seen = new Set<string>();

        let cursor = '0';
        do {
            const { cursor: nextCursor, entries: rawEntries } = await this.redisClient.hScan(
                this.pendingAssignmentsKey,
                cursor,
                { COUNT: 500 },
            );
            cursor = nextCursor;
            const entries = rawEntries.filter((entry: { field: string; value: string }) => !seen.has(entry.field));
            if (entries.length === 0) continue;
            for (const entry of entries) seen.add(entry.field);

            const pageIds = entries.map((entry: { field: string; value: string }) => entry.field);
            const owners = await this.redisClient.hmGet(this.assignmentOwnerKey, pageIds);
            const multi = this.redisClient.multi();
            for (const id of pageIds) {
                multi.zScore(this.pendingAssignmentsExpiryKey, id);
            }
            const expiryScores = (await multi.exec()) as unknown as Array<number | null>;

            for (let i = 0; i < entries.length; i++) {
                const json = entries[i].value;
                if (!json) continue;

                const score = expiryScores[i];
                const expiresAt = score === null || score === undefined ? null : Number(score);
                // The expiry score was written as claimAt + the assignment's own
                // response deadline (escalation.respondWithinMs, falling back to
                // matchExpirationMs) — deriving pendingSince from anything else
                // mis-ages every escalating assignment.
                const pendingSince =
                    expiresAt === null ? null : expiresAt - responseDeadlineFromJson(json, this.matchExpirationMs);
                const pendingForMs = pendingSince === null ? null : Math.max(0, now - pendingSince);

                metas.push({ json, ownerId: owners[i] ?? null, pendingForMs, pendingSince, expiresAt });
            }
        } while (cursor !== '0');

        if (metas.length === 0) {
            return [];
        }

        const hydrate = (meta: PendingMeta): PendingAssignmentInfo | null => {
            try {
                return {
                    assignment: JSON.parse(meta.json),
                    ownerId: meta.ownerId,
                    pendingForMs: meta.pendingForMs,
                    pendingSince: meta.pendingSince,
                    expiresAt: meta.expiresAt,
                };
            } catch {
                return null;
            }
        };

        const limit = options?.limit;
        if (typeof limit === 'number' && Number.isFinite(limit)) {
            // Sort the (small) metadata first, then hydrate only the top N.
            const clamped = Math.max(1, Math.min(Math.floor(limit), 1000));
            const top = [...metas].sort((a, b) => (b.pendingForMs ?? -1) - (a.pendingForMs ?? -1)).slice(0, clamped);
            const results: PendingAssignmentInfo[] = [];
            for (const meta of top) {
                const hydrated = hydrate(meta);
                if (hydrated) results.push(hydrated);
            }
            return results;
        }

        const results: PendingAssignmentInfo[] = [];
        for (const meta of metas) {
            const hydrated = hydrate(meta);
            if (hydrated) results.push(hydrated);
        }

        results.sort((a, b) => (b.pendingForMs ?? -1) - (a.pendingForMs ?? -1));
        return results;
    }

    /**
     * List terminal assignments from the completed store (both completions and
     * failures — they share the store, distinguished by the `_status` stamp:
     * `_completedBy`/`_completedAt` vs `_failedBy`/`_failedAt`). Cursor-paged
     * over HSCAN. The store is pruned only when
     * `completedAssignmentsRetentionMs` is set; pagination is best-effort
     * under a concurrent purge — the cursor is a positional offset over scan
     * order, so entries deleted between pages can shift what a later page
     * returns. Loop until `hasMore` is false and re-page if completeness
     * matters.
     */
    async getCompletedAssignments(options?: { cursor?: string | null; limit?: number }): Promise<CompletedAssignmentPage> {
        await this.readyPromise;

        const limit = Math.max(1, Math.min(Math.floor(options?.limit ?? 100) || 100, 1000));
        const offset = Math.max(0, parseInt(options?.cursor ?? '0', 10) || 0);

        const assignments: CompletedAssignmentPage['assignments'] = [];
        const seen = new Set<string>();
        let scanned = 0;
        let hasMore = false;
        let cursor = '0';

        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.completedAssignmentsKey, cursor, {
                COUNT: Math.max(limit, 100),
            });
            cursor = nextCursor;
            for (const entry of entries) {
                // HSCAN may repeat a field across pages under a concurrent rehash.
                if (seen.has(entry.field)) continue;
                seen.add(entry.field);
                if (scanned < offset) {
                    scanned++;
                    continue;
                }
                if (assignments.length >= limit) {
                    hasMore = true;
                    break;
                }
                scanned++;
                try {
                    const assignment = JSON.parse(entry.value);
                    assignment._status = assignment._failedAt !== undefined ? 'failed' : 'completed';
                    assignments.push(assignment);
                } catch {
                    // Skip corrupt entries (same precedent as the pending listing).
                }
            }
        } while (cursor !== '0' && !hasMore);

        return { assignments, nextCursor: hasMore ? String(scanned) : null, hasMore };
    }

    /** Default match score implementation using extracted scoring module */
    private defaultMatchScore(
        user: User,
        assignmentTags: string,
        assignmentPriority: string | number,
        _assignmentId?: string,
        skillThresholds?: Record<string, number>,
    ): Promise<[number, number]> {
        return Promise.resolve(
            calculateMatchScore(user, assignmentTags, assignmentPriority, this.enableDefaultMatching, skillThresholds),
        );
    }

    private matchScore: (
        user: User,
        assignmentTags: string,
        assignmentPriority: string | number,
        assignmentId?: string,
        skillThresholds?: Record<string, number>,
    ) => Promise<[number, number]>;

    private async evaluateGeoMatch(user: User, assignment: Assignment): Promise<GeoMatchResult> {
        if (this.geoMatchingFunction) {
            return this.geoMatchingFunction({
                user,
                assignment,
                defaultMaxDistanceKm: this.geoDefaultMaxDistanceKm,
            });
        }

        return checkGeoMatch(user, assignment, {
            enabled: this.enableGeoMatching,
            defaultMaxDistanceKm: this.geoDefaultMaxDistanceKm,
        });
    }

    private calculateGeoBoost(geoMatch: GeoMatchResult): number {
        if (!this.enableGeoMatching || this.geoScoreWeight <= 0) return 0;
        if (typeof geoMatch.distanceKm !== 'number' || typeof geoMatch.effectiveMaxDistanceKm !== 'number') return 0;
        if (geoMatch.effectiveMaxDistanceKm <= 0) return 0;

        const ratio = 1 - geoMatch.distanceKm / geoMatch.effectiveMaxDistanceKm;
        return this.geoScoreWeight * Math.max(0, ratio);
    }

    private async calculatePriority(...args: (Assignment | undefined)[]) {
        const [assignment] = args;
        return calculateDefaultPriority(assignment?.createdAt);
    }

    get stats(): Promise<Stats> {
        return (async () => {
            const users = await this.redisClient.hGetAll(this.usersKey);
            const usersWithoutAssignment = await this.usersWithoutAssignment;
            const remainingAssignments = await this.redisClient.zCount(this.assignmentsKey, '-inf', '+inf');

            return {
                users: Object.keys(users).length,
                usersWithoutAssignment,
                remainingAssignments,
            };
        })();
    }

    get usersWithoutAssignment() {
        return (async () => {
            const users = await this.redisClient.hGetAll(this.usersKey);
            const usersWithoutAssignment: string[] = [];
            for (const user of Object.values(users)) {
                const { id } = JSON.parse(user);
                const userAssignments = await this.getCurrentAssignmentsForUser(id);
                if (userAssignments.length === 0) usersWithoutAssignment.push(id);
            }
            return usersWithoutAssignment;
        })();
    }

    async setAssignmentPriority(id: string, priority: number) {
        const assignmentPriorityKey = this.keys.assignmentPriority(id);
        // Fetch tags to update per-tag indices
        const assignmentTagsKey = this.keys.assignmentTags(id);
        const [refJson, tagsCsv] = (await this.redisClient
            .multi()
            .hGet(this.assignmentsRefKey, id)
            .hGet(assignmentTagsKey, 'tags')
            .exec()) as unknown as [string | null, string | null];
        const tags = (tagsCsv && tagsCsv.length > 0 ? tagsCsv.split(',') : []) as string[];

        const multi = this.redisClient.multi();
        multi.hSet(assignmentPriorityKey, 'priority', priority);
        if (refJson) {
            // Update global zset score and per-tag zset scores only if assignment still exists,
            // plus the stored record itself so reads see the new priority.
            multi.hSet(this.assignmentsRefKey, id, JSON.stringify({ ...JSON.parse(refJson), priority }));
            multi.zAdd(this.assignmentsKey, { score: Number(priority), value: id });
            for (const tag of tags) {
                multi.zAdd(this.keys.tagAssignments(tag), { score: Number(priority), value: id });
            }
        }
        await multi.exec();

        if (refJson) {
            // The snapshot read above races the atomic claim gate: if a claim
            // HDELed the record between our read and write, the writes above
            // resurrected a ghost queued entry. Detect and undo.
            const owner = await this.redisClient.hGet(this.assignmentOwnerKey, id);
            if (owner) {
                const cleanup = this.redisClient.multi().hDel(this.assignmentsRefKey, id).zRem(this.assignmentsKey, id);
                for (const tag of tags) {
                    cleanup.zRem(this.keys.tagAssignments(tag), id);
                }
                await cleanup.exec();
            }
        }

        return { id, priority };
    }

    async setAssignmentPriorityByTags(tags: string[], priority: number) {
        // Update priorities for QUEUED assignments that include any of the
        // specified tags. Pending/accepted assignments left the matching
        // indexes at claim time — re-zAdding them here would resurrect
        // permanent ghost candidates that crowd real work out of the batch.
        const queued = await this.redisClient.hGetAll(this.assignmentsRefKey);
        const relevantAssignments: Assignment[] = [];
        for (const json of Object.values(queued) as string[]) {
            try {
                const assignment = JSON.parse(json) as Assignment;
                const assignmentTagSet = new Set(assignment.tags);
                if (tags.some((tag) => assignmentTagSet.has(tag))) relevantAssignments.push(assignment);
            } catch {
                // Skip corrupt entries (same precedent as getAllAssignmentsFromStores)
            }
        }

        if (relevantAssignments.length > 0) {
            const multi = this.redisClient.multi();
            for (const assignment of relevantAssignments) {
                const id = assignment.id;
                const assignmentPriorityKey = this.keys.assignmentPriority(id);
                // Update the stored priority
                multi.hSet(assignmentPriorityKey, 'priority', priority);
                // Update global zset score
                multi.zAdd(this.assignmentsKey, { score: Number(priority), value: id });
                // Update per-tag zset scores
                const idxTags = [...assignment.tags, ...(this.enableDefaultMatching ? ['default'] : [])];
                for (const tag of idxTags) {
                    multi.zAdd(this.keys.tagAssignments(tag), { score: Number(priority), value: id });
                }
            }
            await multi.exec();

            // The snapshot read above races the atomic claim gate (same
            // pattern as setAssignmentPriority): undo any ghost the writes
            // resurrected for assignments claimed since the read.
            const ids = relevantAssignments.map((a) => a.id);
            const owners = await this.redisClient.hmGet(this.assignmentOwnerKey, ids);
            const ghosts = relevantAssignments.filter((_, i) => owners[i]);
            if (ghosts.length > 0) {
                const cleanup = this.redisClient.multi();
                for (const assignment of ghosts) {
                    cleanup.zRem(this.assignmentsKey, assignment.id);
                    const idxTags = [...assignment.tags, ...(this.enableDefaultMatching ? ['default'] : [])];
                    for (const tag of idxTags) {
                        cleanup.zRem(this.keys.tagAssignments(tag), assignment.id);
                    }
                }
                await cleanup.exec();
            }
        }

        return relevantAssignments.map((assignment) => ({ id: assignment.id, priority }));
    }

    /**
     * Edit a task that already exists — including one somebody is holding.
     *
     * Creation is not the last moment a task's facts are known: a title is
     * wrong, a description gains the detail that was missing, and — the one
     * that matters here — the routing tags turn out to describe the wrong kind
     * of work. `tags` and `priority` decide who should have the task, so
     * changing them is not a metadata write; it is a re-statement of who this
     * work is for.
     *
     * The rule, applied in every state: **retag always, then re-check the
     * holder.** The new tags are written wherever the task lives, and if the
     * task is out with somebody, that person is scored against the new tag set
     * exactly as organic matching would score them. Still eligible and they
     * keep it — including work they have already accepted, because nothing
     * about the job changed for them. No longer eligible and the task is taken
     * back and returned to the queue (`requeued: true`), where the next pass
     * offers it to somebody the new tags actually reach. That is the whole of
     * the redistribution: this method never picks the replacement, it only
     * puts the work back where matching can find it.
     *
     * An edit that does not touch the tags never moves anything, whoever holds
     * the task and however they came by it — a typo fixed in a title is not a
     * reason to pull a job off the person doing it. `updateAssignment` is also
     * the only path that re-checks eligibility mid-flight; `assignToUser`
     * remains the operator's deliberate override and is unaffected.
     *
     * Terminal work cannot be edited: a completed or failed task is a record
     * of what happened. Returns `null` when no live record exists.
     *
     * @example
     * ```typescript
     * const result = await matcher.updateAssignment('job-12', {
     *     title: 'Leaking kitchen tap',
     *     tags: ['plumbing', 'urgent'],
     * });
     * if (result?.requeued) {
     *     // the previous holder no longer matches — it is back in the queue
     * }
     * ```
     */
    async updateAssignment(id: string, patch: AssignmentUpdate): Promise<UpdateAssignmentResult | null> {
        await this.readyPromise;

        const normalizedTags = patch.tags !== undefined ? normalizeUpdateTags(patch.tags) : undefined;
        if (normalizedTags !== undefined && normalizedTags.length === 0) {
            throw new Error(`An assignment must carry at least one tag: ${id}`);
        }

        // Where the task lives now. Read in lifecycle order and take the first
        // hit: the stores are disjoint in steady state, but a claim racing this
        // read can briefly show two, and the earlier state is the one whose
        // indexes still need moving.
        const [queuedJson, pendingJson, acceptedJson, parkedJson, scheduledJson, indexedPriority] = (await this.redisClient
            .multi()
            .hGet(this.assignmentsRefKey, id)
            .hGet(this.pendingAssignmentsKey, id)
            .hGet(this.acceptedAssignmentsKey, id)
            .hGet(this.keys.parkedAssignments(), id)
            .hGet(this.scheduledAssignmentsKey, id)
            // Read for free in the same round trip: a task created without
            // an explicit priority has one only here (see `priority` below).
            .hGet(this.keys.assignmentPriority(id), 'priority')
            .exec()) as unknown as (string | null)[];

        const located: { status: UpdatableStatus; json: string } | null = queuedJson
            ? { status: 'queued', json: queuedJson }
            : pendingJson
              ? { status: 'pending', json: pendingJson }
              : acceptedJson
                ? { status: 'accepted', json: acceptedJson }
                : parkedJson
                  ? { status: 'parked', json: parkedJson }
                  : scheduledJson
                    ? { status: 'scheduled', json: scheduledJson }
                    : null;
        if (!located) return null;

        const current: Assignment = JSON.parse(located.json);
        const updated = applyUpdate(current, patch, normalizedTags);
        const diff = diffTagIndexes(current.tags ?? [], updated.tags ?? [], this.enableDefaultMatching);
        // `enqueueAssignment` derives a priority for a task created without one
        // (queue age by default, or the caller's `prioritizationFunction`) and
        // writes it to the indexes but never into the stored record. Reading
        // the priority back off the JSON therefore finds nothing, and taking
        // that for zero would send an edited task to the back of the queue for
        // a title fix — so the index is the fallback, not `0`.
        const storedPriority =
            indexedPriority !== null && indexedPriority !== undefined && indexedPriority !== ''
                ? Number(indexedPriority)
                : undefined;
        const priority =
            updated.priority ?? (Number.isFinite(storedPriority as number) ? storedPriority : current.priority);

        switch (located.status) {
            case 'scheduled':
                // Held out of matching entirely: raw JSON is the only storage a
                // pre-activation task has, so there are no indexes to move. The
                // activation sweep enqueues whatever is written here.
                await this.redisClient.hSet(this.scheduledAssignmentsKey, id, JSON.stringify(updated));
                break;
            case 'parked':
                // Same shape as scheduled — the parked hash holds the only copy,
                // and `unparkAssignment` re-enqueues it through `addAssignment`,
                // which builds every index from these tags.
                await this.redisClient.hSet(this.keys.parkedAssignments(), id, JSON.stringify(updated));
                break;
            case 'queued':
                await this.rewriteQueuedAssignment(id, updated, diff, priority);
                break;
            case 'pending':
            case 'accepted':
                // The record's own JSON is the whole edit for held work. The
                // `assignment:<id>:tags` hash belongs to the queued universe —
                // `claimSelected` deletes it on the way out and nothing reads
                // it again — so re-creating it here would leak one key per
                // edited task past completion.
                await this.redisClient.hSet(
                    located.status === 'pending' ? this.pendingAssignmentsKey : this.acceptedAssignmentsKey,
                    id,
                    JSON.stringify(updated),
                );
                break;
        }

        const result: UpdateAssignmentResult = {
            id,
            status: located.status,
            tags: updated.tags ?? [],
            priority,
            requeued: false,
            previousOwnerId: null,
        };

        // Only a genuine routing change can cost somebody their work.
        if (!diff.changed || (located.status !== 'pending' && located.status !== 'accepted')) return result;

        const ownerId = await this.ownerOf(id, located.status, located.json);
        result.previousOwnerId = ownerId;
        if (!ownerId) return result;

        // A workflow-targeted task is routed by name, not by tags: the targeted
        // lookup grants it to its target without reading a tag at all. Evicting
        // the holder on a retag would therefore be a round trip to nowhere —
        // the very next pass hands it straight back — so tags do not un-route
        // what tags never routed.
        if (
            (updated as Record<string, any>)._workflowInstanceId &&
            (updated as Record<string, any>)._targetUserId === ownerId
        ) {
            return result;
        }

        const [userJson, vetoed] = await Promise.all([
            this.redisClient.hGet(this.usersKey, ownerId),
            this.redisClient.sIsMember(this.keys.assignmentVetoed(id), ownerId),
        ]);
        const user: User | null = userJson ? JSON.parse(userJson) : null;
        if (!user) {
            await this.reclaimIfStillHeld(id, updated, ownerId, located.status, result);
            return result;
        }
        // The same judgement the matching pass makes — the caller's own
        // `matchingFunction` when there is one, plus the CIDR and geo rules —
        // rather than a second, smaller copy of it that could keep somebody
        // `explainMatch` calls ineligible, or confiscate work a custom scorer
        // would still award.
        //
        // What is deliberately neutralised: backlog depth, pause state and
        // prior rejections. Those are reasons not to *newly* offer work; none
        // of them is a reason to take back work somebody already holds.
        const evaluated = await this.evaluateCandidateForAssignment(user, updated, diff.tagsCsv, priority ?? 0, undefined, {
            assignmentId: id,
            ownerId,
            isRejected: false,
            isPaused: false,
            backlog: 0,
        });
        if (evaluated.eligible && !vetoed) return result;

        await this.reclaimIfStillHeld(id, updated, ownerId, located.status, result);
        return result;
    }

    /** Requeue a retagged task and record it on the result, unless it moved on first. */
    private async reclaimIfStillHeld(
        id: string,
        updated: Assignment,
        ownerId: string,
        from: 'pending' | 'accepted',
        result: UpdateAssignmentResult,
    ): Promise<void> {
        if (!(await this.reclaimForRematch(id, updated, ownerId, from))) return;
        result.status = 'queued';
        result.requeued = true;
    }

    /**
     * Move a queued task between per-tag indexes.
     *
     * Carries the same claim-race guard as `setAssignmentPriority`: the read
     * that found this task queued can be overtaken by an atomic claim, in which
     * case the writes below resurrect a ghost queued entry for work somebody
     * already holds. Detect it by the owner appearing, and undo — under the new
     * tags, which are the ones just written.
     */
    private async rewriteQueuedAssignment(
        id: string,
        updated: Assignment,
        diff: TagIndexDiff,
        priority: number | undefined,
    ): Promise<void> {
        const score = Number(priority ?? 0);
        const multi = this.redisClient
            .multi()
            .hSet(this.assignmentsRefKey, id, JSON.stringify(updated))
            .hSet(this.keys.assignmentTags(id), 'tags', diff.tagsCsv)
            .hSet(this.keys.assignmentPriority(id), 'priority', score)
            .zAdd(this.assignmentsKey, { score, value: id });
        for (const tag of diff.removed) multi.zRem(this.keys.tagAssignments(tag), id);
        // Every surviving tag is rescored, not just the new ones: a patch may
        // change the priority as well, and a half-rescored index would order
        // this task differently depending on which tag the union came through.
        for (const tag of diff.indexTags) {
            multi.zAdd(this.keys.tagAssignments(tag), { score, value: id });
            multi.zAdd(this.allTagsKey, { score: 0, value: tag });
        }
        await multi.exec();

        const owner = await this.redisClient.hGet(this.assignmentOwnerKey, id);
        if (!owner) return;
        const cleanup = this.redisClient.multi().hDel(this.assignmentsRefKey, id).zRem(this.assignmentsKey, id);
        for (const tag of diff.indexTags) cleanup.zRem(this.keys.tagAssignments(tag), id);
        await cleanup.exec();
    }

    /**
     * Who holds a pending or accepted task.
     *
     * Each state has its own owner hash, so this is one HGET either way. The
     * `_acceptedBy` fallback is there for records accepted before the accepted
     * owner index existed; ordinary records never carried that stamp, which is
     * why the index had to exist.
     */
    private async ownerOf(id: string, status: UpdatableStatus, json: string): Promise<string | null> {
        if (status === 'pending') return (await this.redisClient.hGet(this.assignmentOwnerKey, id)) ?? null;
        if (status !== 'accepted') return null;

        const indexed = await this.redisClient.hGet(this.keys.acceptedAssignmentOwner(), id);
        if (indexed) return indexed;
        // Records accepted before the owner index existed still carry the
        // stamp when they declare an SLA.
        try {
            const stamped = (JSON.parse(json) as Record<string, any>)[SLA_ACCEPTED_BY_FIELD];
            if (typeof stamped === 'string') return stamped;
        } catch {
            // an unparseable record has no owner to report
        }
        return null;
    }

    /**
     * Take a task back off its holder and return it to the open pool.
     *
     * Deliberately not `releaseUserPendingAssignments`: that one walks a whole
     * backlog. This is one task. What it does share with that path is closing
     * the worker's learning attempt, as a system fault: the reason the work
     * moved is that an operator changed what it *is*, which says nothing about
     * how the worker was doing it, and `systemFault` is exactly how the layer
     * is told to record an attempt without scoring it as a failure. Leaving
     * the attempt open instead would leave it the *live* attempt for this
     * assignment, so quality feedback arriving afterwards would train the
     * worker who no longer holds the work.
     *
     * The HDEL out of the holder's store is the claim gate, exactly as it is
     * for an organic claim: the read that found this task pending can be
     * overtaken by the holder accepting it, and a task that is no longer where
     * we found it must not be requeued — that would put one task in the open
     * pool and in the accepted store at once. Returns whether the reclaim
     * actually happened.
     */
    private async reclaimForRematch(
        id: string,
        updated: Assignment,
        ownerId: string,
        from: 'pending' | 'accepted',
        reason: 'retagged' | 'removed' = 'retagged',
    ): Promise<boolean> {
        const now = Date.now();
        const multi = this.redisClient.multi();
        multi.sRem(this.keys.userAssignments(ownerId), `assignment:${id}`);
        if (from === 'pending') {
            multi.hDel(this.pendingAssignmentsKey, id);
            multi.zRem(this.pendingAssignmentsExpiryKey, id);
            multi.hDel(this.assignmentOwnerKey, id);
        } else {
            multi.hDel(this.acceptedAssignmentsKey, id);
            multi.zRem(this.keys.userAcceptedAssignments(ownerId), id);
            multi.hDel(this.keys.acceptedAssignmentOwner(), id);
            // The completion clock started when this person accepted; they no
            // longer have the work, so it must not keep ticking against them.
            multi.zRem(this.acceptedAssignmentsExpiryKey, id);
        }
        // The store HDEL is the second command in either branch; a zero means
        // the task left that store between the locate read and this write.
        const results = (await multi.exec()) as unknown as number[];
        if (Number(results?.[1] ?? 0) === 0) return false;

        // The acceptance stamps describe a hand-over that has been undone.
        // Left in place they would make the requeued record look accepted to
        // `removeAssignment`'s owner lookup and to the completion sweep.
        const record = updated as Record<string, any>;
        delete record[SLA_ACCEPTED_AT_FIELD];
        delete record[SLA_ACCEPTED_BY_FIELD];
        delete record[SLA_MATCHED_AT_FIELD];
        if (from === 'accepted') consumeOfferWindow(record);

        this.emitAssignmentLifecycle({
            kind: 'released',
            taskId: id,
            workerId: ownerId,
            reason,
            releasedAt: now,
        });

        if (this.enableLearning) {
            // Closes the attempt without scoring it against the worker, and —
            // the point of the call — retires it as the live attempt for this
            // assignment so later feedback cannot be attributed to them.
            await this.learning.applyOutcome(id, 'expire', { expectedUserId: ownerId, systemFault: true });
        }

        await this.addAssignment(updated);
        return true;
    }

    /**
     * What a user holds against their backlog limit: unanswered offers, plus
     * accepted work when `countAcceptedInBacklog` is on. Offers are read first,
     * so an accept landing between the two reads counts twice, never not at all.
     * Accepted ids with no record behind them are ignored, so an orphan cannot
     * hold a slot for good.
     */
    private async heldAgainstLimit(userId: string): Promise<number> {
        const pending = await this.redisClient.sCard(this.keys.userAssignments(userId));
        if (!this.countAcceptedInBacklog) return pending;
        const accepted = await countLiveAccepted(this.redisClient, this.keys, [userId]);
        return pending + (accepted.get(userId) ?? 0);
    }

    /**
     * Read-only candidate discovery for one user: workflow-targeted lookups,
     * the weighted per-tag zset union/diff, and per-candidate scoring
     * (learning-influenced or plain, matching the existing behavior exactly).
     * Does NOT claim anything - see claimSelected() for that. Split out so
     * matchAllUsersFair() can evaluate every user's candidates before any of
     * them claim, enabling global (cross-user) score comparison.
     *
     * `capToBacklog` (default true, matching prior inline behavior): stop
     * scoring once this user's own maxUserBacklogSize worth of candidates has
     * been found. matchAllUsersFair() passes false - capping per-user during
     * discovery would silently drop a user's lower-priority candidates before
     * global arbitration ever runs, e.g. a user whose top picks all lose to a
     * higher scorer should still be considered for their next-best options,
     * not left with nothing because discovery stopped early.
     */
    /**
     * Effective backlog cap for one user: `user.maxBacklogSize` when it is a
     * valid non-negative number, else the matcher-wide `maxUserBacklogSize`.
     * The fairness window auto-cap derivation (team-level) deliberately keeps
     * using the global value.
     */
    private backlogLimitFor(user: User): number {
        const own = user.maxBacklogSize;
        return typeof own === 'number' && Number.isFinite(own) && own >= 0 ? own : this.maxUserBacklogSize;
    }

    /**
     * Record how long an accepted assignment took this worker, for the
     * handling-time performance feature. Best effort: an assignment whose
     * accept timestamp was never stored contributes nothing rather than a
     * fabricated duration.
     */
    private async recordLearningHandlingTime(userId: string, assignment: any, completedAt: number): Promise<void> {
        if (!this.enableLearningPerformanceFeatures) return;
        const acceptedAt = Number(assignment?.[SLA_ACCEPTED_AT_FIELD] ?? assignment?._acceptedAt);
        if (!Number.isFinite(acceptedAt) || acceptedAt <= 0 || completedAt < acceptedAt) return;
        await this.learning.recordHandlingTime(userId, assignment?.tags, completedAt - acceptedAt);
    }

    /**
     * Bound the learning layer's contribution to a candidate's effective
     * priority.
     *
     * Predicted reward and business priority are in unrelated units, so an
     * unbounded boost can silently outrank an operator's priority or an SLA
     * band. `learningMaxBoost` is the explicit ceiling; without it the
     * pre-1.16 unbounded behaviour is kept.
     */
    private clampLearningBoost(boost: number): number {
        if (!Number.isFinite(boost)) return 0;
        const limit = this.learningMaxBoost;
        if (limit === undefined) return boost;
        return Math.max(-limit, Math.min(limit, boost));
    }

    /**
     * Ambient context for the feature extractor: batch-loaded performance
     * aggregates for this worker plus the team priors they are shrunk
     * toward, and one `now` shared by every candidate in the pass so
     * deadline arithmetic is consistent across the whole scoring loop.
     *
     * Returns just `{ now }` when performance features are off, which is the
     * default — existing extractors and learned weights are unaffected.
     */
    private async buildLearningFeatureContext(user: User): Promise<LearningFeatureContext> {
        const now = Date.now();
        if (!this.enableLearningPerformanceFeatures) return { now };

        const [priors, backlog] = await Promise.all([
            this.learning.loadTeamPriors(),
            this.redisClient.sCard(this.keys.userAssignments(user.id)),
        ]);
        const performance = await this.learning.loadPerformance(user.id, priors);
        performance.backlog = Number(backlog) || 0;
        performance.backlogLimit = this.backlogLimitFor(user);
        return { now, priors, performance };
    }

    /**
     * The rolling-window grant cap in force. It applies in the fair modes
     * only: an explicit finite `fairnessMaxPerWindow` is a hard limit; with
     * none, the 'balanced' / 'spread-work' presets derive a team-relative
     * guardrail per bulk pass that only redirects contested work.
     */
    private windowPolicy(): { active: boolean; auto: boolean; explicitCap?: number } {
        if (!this.enableFairTiebreaker) return { active: false, auto: false };
        const cap = this.fairnessMaxPerWindow;
        if (cap !== undefined) {
            return Number.isFinite(cap) ? { active: true, auto: false, explicitCap: cap } : { active: false, auto: false };
        }
        const auto = this.fairnessMode === 'balanced' || this.fairnessMode === 'spread-work';
        return { active: auto, auto };
    }

    /** Grants recorded for a user within the current fairness window. */
    private async windowGrants(userId: string): Promise<number> {
        return this.redisClient.zCount(this.keys.userWindowGrants(userId), Date.now() - this.fairnessWindowMs, '+inf');
    }

    /** Records tag-scored grants in a user's fairness window (one batch). */
    private async recordWindowGrants(userId: string, assignmentIds: string[]): Promise<void> {
        if (assignmentIds.length === 0) return;
        const grantsKey = this.keys.userWindowGrants(userId);
        const now = Date.now();
        await this.redisClient
            .multi()
            .zRemRangeByScore(grantsKey, '-inf', now - this.fairnessWindowMs)
            .zAdd(
                grantsKey,
                assignmentIds.map((id) => ({ score: now, value: `${now}:${id}` })),
            )
            .pExpire(grantsKey, this.fairnessWindowMs)
            .exec();
    }

    /**
     * One read of the learning model for a whole bulk pass. The model is the
     * same for every user and grows with the feature space, so reading it per
     * user multiplied the largest reply of the pass by the size of the team.
     */
    private sharedLearningModels(): () => Promise<LearningModelSnapshot> {
        let models: Promise<LearningModelSnapshot> | undefined;
        return () => (models ??= this.learning.loadModels());
    }

    private async computeCandidatesForUser(
        user: User,
        capToBacklog = true,
        collector?: TraceCollector,
        grantBudget?: number,
        /**
         * Evaluate only these ids (those still in the user's candidate set),
         * instead of paging through it. The fair path uses it to ask whether
         * a user under the window cap can take specific work before that
         * work falls back to a capped user.
         */
        onlyIds?: readonly string[],
        /**
         * Most tag-scored grants this call may add (capped mode). Workflow
         * handoffs are not counted: they bypass the fairness window.
         */
        tagGrantBudget?: number,
        /** Shared by every user of a bulk pass, see `sharedLearningModels`. */
        loadModels: () => Promise<LearningModelSnapshot> = () => this.learning.loadModels(),
    ): Promise<{
        userAssignments: Array<{ id: string; priority: number; tags?: string }>;
        selected: SelectedCandidate[];
        workflowTargetedCount: number;
    }> {
        const userAssignments: Array<{ id: string; priority: number; tags?: string }> = [];
        const routingWeights = user.routingWeights;
        const hasRoutingWeights = Boolean(routingWeights && Object.keys(routingWeights).length > 0);
        // The cap bounds TOTAL backlog, not new grants per pass: callers that
        // know the user's current backlog pass the remaining headroom as
        // `grantBudget` (without it, a user holding work could be topped up to
        // 2×limit−1). capToBacklog=false (the fair path) keeps the full
        // candidate set for global arbitration.
        let effectiveCap = capToBacklog
            ? Math.max(0, grantBudget ?? this.backlogLimitFor(user))
            : this.backlogLimitFor(user);

        // Priority 1: Check for workflow-targeted assignments (deterministic matching)
        if (this.enableWorkflows) {
            const workflowAssignments = await this.getWorkflowTargetedAssignments(user.id);
            if (workflowAssignments.length > 0) {
                // Workflow assignments take precedence - add them first with highest priority
                userAssignments.push(...workflowAssignments);
                if (userAssignments.length >= effectiveCap) {
                    return { userAssignments, selected: [], workflowTargetedCount: userAssignments.length };
                }
            }
        }
        // Workflow-targeted assignments above are deterministically targeted at this
        // user (not drawn from the shared tag pool below), so the claim-race filtering
        // at the end of this function must never strip them out.
        const workflowTargetedCount = userAssignments.length;
        if (capToBacklog && tagGrantBudget !== undefined) {
            effectiveCap = Math.min(effectiveCap, workflowTargetedCount + Math.max(0, tagGrantBudget));
        }

        // Priority 2: Build candidate assignments using per-tag zset union with user weights for scalability.
        const positiveWeights: Array<{ tag: string; weight: number }> = [];
        const zeroWeightTags: string[] = [];

        if (hasRoutingWeights) {
            for (const [tag, w] of Object.entries(routingWeights!)) {
                if (typeof w === 'number' && w > 0) positiveWeights.push({ tag, weight: w });
                else if (w === 0) zeroWeightTags.push(tag);
            }
        } else {
            // Fallback: use unweighted tags (weight 1)
            for (const tag of user.tags || []) {
                positiveWeights.push({ tag, weight: 1 });
            }
        }

        // Ensure default tag is included for unweighted users.
        // In weighted + default scoring path, only explicit positive weights may match.
        if (this.enableDefaultMatching && !hasRoutingWeights) {
            const defaultInPos = positiveWeights.find((t) => t.tag === 'default');
            const defaultZero = zeroWeightTags.some(
                (tag) => tag === 'default' || (tag.endsWith('*') && 'default'.startsWith(tag.slice(0, -1))),
            );
            if (!defaultInPos && !defaultZero) positiveWeights.push({ tag: 'default', weight: 1 });
        }

        // In weighted default matching, users must define at least one positive weight.
        // If they don't, nothing should be assigned and queue remains intact.
        if (hasRoutingWeights && this.usingDefaultMatchScore && positiveWeights.length === 0) {
            return { userAssignments, selected: [], workflowTargetedCount };
        }

        if (positiveWeights.length === 0) return { userAssignments, selected: [], workflowTargetedCount };

        // Expand wildcards
        const expandedPositive = await this.expandTagWildcards(positiveWeights);
        const expandedZero = this.usingDefaultMatchScore
            ? await this.expandTagWildcards(zeroWeightTags.map((t) => ({ tag: t, weight: 0 })))
            : [];
        const finalZeroTags = expandedZero.map((t) => t.tag);

        if (expandedPositive.length === 0) return { userAssignments, selected: [], workflowTargetedCount };

        const tempKey = this.keys.tempUserCandidates(user.id);
        const tempFinalKey = this.keys.tempUserFinal(user.id);
        const pageSize = this.relevantBatchSize;
        const maxScan = pageSize * 10;

        // An index that holds every other candidate lets the script skip
        // adding up the whole queue: a user's only tag, or `default`, which
        // every assignment is indexed under when default matching is on. The
        // script checks that this holds before relying on it.
        const defaultAt = expandedPositive.findIndex((pw) => pw.tag === 'default');
        const defaultIsUnique =
            defaultAt >= 0 && expandedPositive.findIndex((pw, i) => i > defaultAt && pw.tag === 'default') < 0;
        const baseIndex =
            expandedPositive.length === 1 ? 1 : this.enableDefaultMatching && defaultIsUnique ? defaultAt + 1 : 0;

        // Excluded: this user's rejections and hard vetoes, offers they let
        // lapse and have not finished resting from, and zero-weight tags.
        // Weights are negated so the candidate set's ascending order is best
        // score first, ties in id order. Read the other way round, a page held
        // the user's weakest and lowest-priority candidates, and urgent work
        // behind relevantBatchSize lower-priority entries was never offered.
        const rank = async (limit: number, continued = false) =>
            (await this.redisClient.eval(RANK_CANDIDATES_LUA, {
                keys: [
                    tempKey,
                    tempFinalKey,
                    this.keys.userRejected(user.id),
                    this.keys.userVetoed(user.id),
                    this.keys.userOfferCooldown(user.id),
                    this.keys.tempUserScratch(user.id),
                    ...expandedPositive.map((pw) => this.keys.tagAssignments(pw.tag)),
                    ...finalZeroTags.map((tag) => this.keys.tagAssignments(tag)),
                ],
                arguments: [
                    String(Date.now()),
                    String(limit),
                    continued ? '1' : '',
                    String(expandedPositive.length),
                    String(baseIndex),
                    ...expandedPositive.map((pw) => String(-pw.weight)),
                ],
            })) as string[];

        // Candidates are read in pages of relevantBatchSize, best score first
        // (the set holds negated scores), ties in id order. CIDR, geo and
        // skillThresholds are checked here in JS, not in Redis, so a page can
        // come back fully filtered while eligible work sits behind it. A page
        // with no rejections ends the scan (the common path stays one read);
        // otherwise the scan moves on until enough candidates are found, the
        // set runs out, or it has looked at relevantBatchSize × 10 entries.
        type CandidateDetail = {
            id: string;
            basePriority: number;
            tags: string;
            allowedCidrs?: string[];
            skillThresholds?: Record<string, number>;
            raw?: Assignment;
        };
        // The queue can move between page one and the snapshot the later pages
        // come from; ids already seen in this pass are left out of it, so
        // nothing is evaluated or selected twice.
        const seenIds = new Set<string>();
        let rest: Array<{ value: string; score: number }> | undefined;
        const readPage = async (offset: number): Promise<Array<{ value: string; score: number }>> => {
            if (!onlyIds) {
                if (offset === 0) {
                    const flat = await rank(pageSize);
                    const page: Array<{ value: string; score: number }> = [];
                    for (let i = 0; i < flat.length; i += 2) page.push({ value: flat[i], score: Number(flat[i + 1]) });
                    return page;
                }
                // Only a pass that filters candidates in JS gets this far.
                // The queue may have moved since page one (other users claim
                // while this pass runs), so the rest is one snapshot minus
                // what was already seen: paging it by offset would step over
                // the work that moved up.
                if (!rest) {
                    await rank(0, true);
                    const ranking = await this.redisClient.zRangeWithScores(tempFinalKey, 0, maxScan - 1);
                    rest = ranking.filter((entry) => !seenIds.has(entry.value)).slice(0, maxScan - pageSize);
                }
                return rest.slice(offset - pageSize, offset);
            }
            // One read of exactly the asked ids; a second call finds nothing.
            // They can sit anywhere in the ranking, so it is written in full.
            if (offset > 0 || onlyIds.length === 0) return [];
            await rank(0);
            const scores = await this.redisClient.zmScore(tempFinalKey, [...onlyIds]);
            return onlyIds
                .map((value, i) => ({ value, score: scores[i] }))
                .filter((entry): entry is { value: string; score: number } => entry.score !== null)
                .sort((a, b) => a.score - b.score || (a.value < b.value ? -1 : 1));
        };
        const fetchPage = async (
            offset: number,
        ): Promise<{ rawCount: number; skipped: number; details: CandidateDetail[] }> => {
            const page = await readPage(offset);
            const top = page.filter((entry) => !seenIds.has(String(entry.value)));
            for (const entry of top) seenIds.add(String(entry.value));
            const skipped = page.length - top.length;
            if (top.length === 0) return { rawCount: page.length, skipped, details: [] };

            // Fetch per-assignment stored (base) priority and tags in a single pipeline (fewer round trips)
            const batched = this.redisClient.multi();
            // Assignment JSON carries allowedCidrs, geo and skillThresholds
            batched.hmGet(
                this.assignmentsRefKey,
                top.map((entry) => entry.value),
            );
            for (const entry of top) {
                const assignmentId = entry.value;
                batched.hGet(this.keys.assignmentPriority(assignmentId), 'priority');
                batched.hGet(this.keys.assignmentTags(assignmentId), 'tags');
            }
            const [records, ...flat] = (await batched.exec()) as unknown as [(string | null)[], ...(string | null)[]];
            const details: CandidateDetail[] = [];
            for (let i = 0; i < top.length; i++) {
                const assignmentId = (top[i] as any).value;
                const priority = Number(flat[i * 2]) || 0;
                const tags = String(flat[i * 2 + 1] || '');
                const assignmentJson = records[i];
                let allowedCidrs: string[] | undefined;
                let skillThresholds: Record<string, number> | undefined;
                let raw: Assignment | undefined;
                if (assignmentJson) {
                    try {
                        const parsed = JSON.parse(assignmentJson) as Assignment;
                        allowedCidrs = parsed.allowedCidrs;
                        skillThresholds = parsed.skillThresholds;
                        raw = parsed;
                    } catch {
                        // Ignore JSON parse errors
                    }
                }
                details.push({ id: assignmentId, basePriority: priority, tags, allowedCidrs, skillThresholds, raw });
            }
            // Prefer higher base priority first to satisfy tests and practical expectations
            details.sort((a, b) => b.basePriority - a.basePriority);
            return { rawCount: page.length, skipped, details };
        };

        const selected: SelectedCandidate[] = [];
        if (this.enableLearning) {
            // Learning path: evaluate all eligible candidates, then re-rank by
            // base priority + predicted reward (hard filters still apply first).
            const snapshot = await loadModels();
            // Worker performance aggregates are read ONCE per user per pass,
            // never per candidate: the whole point of the batch load is that
            // richer features cost no extra Redis round trips inside the loop.
            const featureContext = await this.buildLearningFeatureContext(user);
            const eligible: Array<{
                detail: CandidateDetail;
                combinedPriority: number;
                features: LearningFeatures;
                predicted: number;
                components?: Partial<Record<LearningRewardTarget, number>>;
                effectivePriority: number;
            }> = [];
            // How many eligible candidates make further pages unnecessary.
            const wanted = capToBacklog ? Math.max(0, effectiveCap - userAssignments.length) : pageSize;

            for (let offset = 0; offset < maxScan; ) {
                const { rawCount, skipped, details } = await fetchPage(offset);
                if (rawCount === 0) break;
                const eligibleBefore = eligible.length;
                for (const d of details) {
                    if (!checkCidrMatch(user.ip, d.allowedCidrs)) {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: 0,
                            reasons: [{ kind: 'cidrMismatch', ip: user.ip }],
                        });
                        continue;
                    }

                    const geoMatch = await this.evaluateGeoMatch(user, d.raw ?? { id: d.id, tags: [] });
                    if (!geoMatch.eligible) {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: 0,
                            reasons: [
                                {
                                    kind: 'geoDistance',
                                    distanceKm: geoMatch.distanceKm,
                                    maxDistanceKm: geoMatch.effectiveMaxDistanceKm,
                                    withinRange: false,
                                },
                            ],
                        });
                        continue;
                    }

                    const [score, combinedPriority] = await this.matchScore(
                        user,
                        d.tags,
                        d.basePriority,
                        d.id,
                        d.skillThresholds,
                    );
                    if (!score || !combinedPriority) {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: Number(d.basePriority) || 0,
                            reasons: this.traceScoreReasons(user, d, score, geoMatch, 0),
                        });
                        continue;
                    }
                    const traceGeoBoost = this.calculateGeoBoost(geoMatch);
                    const geoAdjustedPriority = combinedPriority + traceGeoBoost;

                    const context: LearningAssignmentContext = {
                        ...(d.raw ?? {}),
                        id: d.id,
                        tags: d.tags ? d.tags.split(',').filter(Boolean) : [],
                    };
                    const features = this.learningFeatureExtractor(user, context, featureContext);
                    const prediction = this.learning.predictWith(snapshot, features);
                    const predicted = prediction.utility;
                    // Shadow mode observes without influencing ranking. Under the
                    // legacy 'jitter' policy exploration is random score noise;
                    // under 'epsilon-greedy' the score stays clean and the
                    // selection step does the exploring, so the probability it
                    // chose with is recoverable.
                    const exploration =
                        this.learning.explorationPolicy === 'jitter' &&
                        !this.learning.shadowMode &&
                        this.learning.shouldExplore()
                            ? this.learningRng() * this.learning.boostFactor
                            : 0;
                    const boost = this.clampLearningBoost(this.learning.boostFactor * predicted);
                    const effectivePriority = this.learning.shadowMode
                        ? geoAdjustedPriority
                        : geoAdjustedPriority + boost + exploration;
                    eligible.push({
                        detail: d,
                        combinedPriority,
                        features,
                        predicted,
                        components: prediction.components,
                        effectivePriority,
                    });
                    collector?.record(d.id, d.tags, {
                        userId: user.id,
                        eligible: true,
                        score,
                        effectivePriority,
                        reasons: this.traceScoreReasons(user, d, score, geoMatch, traceGeoBoost, {
                            predicted,
                            boost: effectivePriority - geoAdjustedPriority,
                            shadowMode: this.learning.shadowMode,
                        }),
                    });
                }
                const rejectedInPage = skipped + details.length - (eligible.length - eligibleBefore);
                if (rejectedInPage === 0 || rawCount < pageSize || eligible.length >= wanted) break;
                offset += rawCount;
            }

            eligible.sort((a, b) => b.effectivePriority - a.effectivePriority);

            // Selection is a named policy, not an ad-hoc take-the-top-N: the
            // probability each candidate was actually chosen with travels
            // with the decision, and that propensity is what makes the logs
            // usable for off-policy evaluation.
            // Uncapped (fair) passes hand arbitration at most one page worth of
            // candidates, as a single read did; paging only fills that page.
            const budget = capToBacklog
                ? Math.max(0, effectiveCap - userAssignments.length)
                : Math.min(eligible.length, pageSize);
            const choices =
                this.learning.explorationPolicy === 'epsilon-greedy' && !this.learning.shadowMode
                    ? epsilonGreedySelect(eligible, (c) => c.effectivePriority, budget, {
                          epsilon: this.learning.explorationRate,
                          rng: this.learningRng,
                      })
                    : (eligible
                          .slice(0, budget)
                          .map((item) => ({ item, propensity: undefined, candidateCount: eligible.length })) as Array<{
                          item: (typeof eligible)[0];
                          propensity?: number;
                          candidateCount: number;
                      }>);

            // NOTE: no decision is recorded here. A candidate scored in this
            // pass may still lose the assignment — to another worker under
            // fair arbitration, or to another process at the claim gate — and
            // a decision written for a worker who never received the work is
            // training data attributed to the wrong person. Decisions are
            // committed in claimSelected(), for winners only.
            for (const choice of choices) {
                const c = choice.item;
                userAssignments.push({ id: c.detail.id, priority: c.effectivePriority });
                selected.push({
                    id: c.detail.id,
                    tags: c.detail.tags,
                    learning: {
                        features: c.features,
                        predictedReward: c.predicted,
                        components: c.components,
                        tags: c.detail.tags ? c.detail.tags.split(',').filter(Boolean) : undefined,
                        propensity: choice.propensity,
                        policy: this.learning.explorationPolicy,
                        candidateCount: choice.candidateCount,
                        generation: snapshot.generation,
                    },
                });
            }
        } else {
            for (let offset = 0; offset < maxScan; ) {
                if (capToBacklog && userAssignments.length >= effectiveCap) break;
                const { rawCount, skipped, details } = await fetchPage(offset);
                if (rawCount === 0) break;
                const selectedBefore = selected.length;
                let evaluated = 0;
                for (const d of details) {
                    if (capToBacklog && userAssignments.length >= effectiveCap) break;
                    if (!capToBacklog && selected.length >= pageSize) break;
                    evaluated++;

                    // Check CIDR restrictions: if assignment has allowedCidrs, user must have matching IP
                    if (!checkCidrMatch(user.ip, d.allowedCidrs)) {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: 0,
                            reasons: [{ kind: 'cidrMismatch', ip: user.ip }],
                        });
                        continue; // Skip this assignment - user IP doesn't match allowed CIDRs
                    }

                    const geoMatch = await this.evaluateGeoMatch(user, d.raw ?? { id: d.id, tags: [] });
                    if (!geoMatch.eligible) {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: 0,
                            reasons: [
                                {
                                    kind: 'geoDistance',
                                    distanceKm: geoMatch.distanceKm,
                                    maxDistanceKm: geoMatch.effectiveMaxDistanceKm,
                                    withinRange: false,
                                },
                            ],
                        });
                        continue;
                    }

                    // Use custom matchScore (supports weights and thresholds) for a final check and tie-break
                    const [score, combinedPriority] = await this.matchScore(
                        user,
                        d.tags,
                        d.basePriority,
                        d.id,
                        d.skillThresholds,
                    );
                    if (score && combinedPriority) {
                        const geoBoost = this.calculateGeoBoost(geoMatch);
                        userAssignments.push({ id: d.id, priority: combinedPriority + geoBoost });
                        selected.push({ id: d.id, tags: d.tags });
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: true,
                            score,
                            effectivePriority: combinedPriority + geoBoost,
                            reasons: this.traceScoreReasons(user, d, score, geoMatch, geoBoost),
                        });
                    } else {
                        collector?.record(d.id, d.tags, {
                            userId: user.id,
                            eligible: false,
                            score: 0,
                            effectivePriority: Number(d.basePriority) || 0,
                            reasons: this.traceScoreReasons(user, d, score, geoMatch, 0),
                        });
                    }
                }
                if (capToBacklog && userAssignments.length >= effectiveCap) break;
                const rejectedInPage = skipped + evaluated - (selected.length - selectedBefore);
                if (rejectedInPage === 0 || rawCount < pageSize) break;
                if (!capToBacklog && selected.length >= pageSize) break;
                offset += rawCount;
            }
        }

        return { userAssignments, selected, workflowTargetedCount };
    }

    /**
     * Atomically claims a set of tag-scored candidate assignments for one
     * user and returns which ones it actually won. The candidate read that
     * produces `selected` (rank-candidates.lua in
     * computeCandidatesForUser) is a snapshot taken before this point, and
     * candidate computation runs concurrently across users -
     * matchUsersAssignments() Promise.all's the bulk path, and a per-user
     * matchUsersAssignments(userId) call can race a bulk pass too. Without a
     * single atomic gate, two concurrent callers can both still see the same
     * assignment as available and both hand it to their user. HDEL on
     * assignmentsRefKey is atomic and idempotent (returns 1 only for
     * whichever caller actually deletes the field), so it's used here as
     * that gate: only assignments this call actually wins are kept - anything
     * already claimed by a concurrent caller since the snapshot read is
     * dropped instead of being double-assigned.
     */
    private async claimSelected(
        user: User,
        selected: SelectedCandidate[],
        options?: {
            /**
             * Most the user's backlog set may hold, checked atomically inside
             * the claim. Omitted, the claim does not check it (operator force).
             */
            backlogLimit?: number;
            /** Filled with ids left queued because the backlog was full. */
            overLimit?: Set<string>;
            /**
             * Ids the limit does not apply to: workflow handoffs are direct,
             * deterministic grants and must never stall or go to someone else.
             */
            limitExempt?: ReadonlySet<string>;
        },
    ): Promise<Set<string>> {
        const claimedIds = new Set<string>();
        if (selected.length === 0) return claimedIds;

        const jsons: Array<string | null | undefined> = await this.redisClient.hmGet(
            this.assignmentsRefKey,
            selected.map((s) => s.id),
        );
        const now = Date.now();

        // What each assignment becomes once it is won, worked out before the
        // claim so the claim itself can write it. SLA-bearing assignments get a
        // match timestamp for accept-latency SLO stats; everyone else's JSON
        // stays byte-identical (guarded by the same cheap indexOf).
        const pendingJsons: Array<string | null | undefined> = jsons.map((json) => {
            if (!json || json.indexOf('"sla"') === -1) return json;
            try {
                const parsed = JSON.parse(json);
                parsed[SLA_MATCHED_AT_FIELD] = now;
                return JSON.stringify(parsed);
            } catch {
                return json; // keep original JSON on parse failure
            }
        });

        // The claim and the queued -> pending move are ONE atomic step. The
        // HDEL on the queued hash is still the gate (only one caller ever gets
        // 1 back), but the pending record, its response deadline and its owner
        // are written in the same script: between two round trips the
        // assignment was in no store at all, so a concurrent read (cancel,
        // GET, explain) answered "not found" for live work, and a crash in that
        // gap lost the assignment outright. An id with no JSON at the snapshot
        // read is not claimed — it has nothing to move.
        //
        // The learning context of a won attempt is committed in the same step,
        // and only for the attempts this worker actually wins: a separate write
        // afterwards would leave a crash gap in which the worker owns the
        // assignment but no learning context exists for it, and its outcome
        // would then arrive orphaned. A candidate that loses the gate writes
        // nothing, so no decision is ever left behind for work never received.
        const decisionFor = new Map<string, ReturnType<LearningManager['decisionWrites']>[number]>();
        if (this.enableLearning) {
            const inputs = selected
                .filter((s) => s.learning)
                .map((s) => ({
                    decisionId: this.learning.newDecisionId(s.id),
                    userId: user.id,
                    assignmentId: s.id,
                    features: s.learning!.features,
                    predictedReward: s.learning!.predictedReward,
                    components: s.learning!.components,
                    tags: s.learning!.tags,
                    propensity: s.learning!.propensity,
                    policy: s.learning!.policy,
                    candidateCount: s.learning!.candidateCount,
                }));
            const generation = selected.find((s) => s.learning)?.learning?.generation ?? 0;
            for (const write of this.learning.decisionWrites(inputs, generation)) {
                decisionFor.set(write.assignmentId, write);
            }
        }
        const backlogLimit = options?.backlogLimit;
        const claimArgs: string[] = [
            user.id,
            String(this.learning?.decisionTtlMs ?? 0),
            backlogLimit !== undefined && Number.isFinite(backlogLimit) ? String(Math.max(0, backlogLimit)) : '',
        ];
        const claimIndex: number[] = [];
        for (let i = 0; i < selected.length; i++) {
            const json = jsons[i];
            if (!json) continue;
            claimIndex.push(i);
            const decision = decisionFor.get(selected[i].id);
            claimArgs.push(
                selected[i].id,
                pendingJsons[i]!,
                String(now + responseDeadlineFromJson(json, this.matchExpirationMs)),
                decision?.decisionKey ?? '',
                decision?.json ?? '',
                decision?.pointerKey ?? '',
                decision?.decisionId ?? '',
                options?.limitExempt?.has(selected[i].id) ? '1' : '',
            );
        }
        if (claimIndex.length > 0) {
            const won = (await this.redisClient.eval(CLAIM_QUEUED_LUA, {
                keys: [
                    this.assignmentsRefKey,
                    this.pendingAssignmentsKey,
                    this.pendingAssignmentsExpiryKey,
                    this.assignmentOwnerKey,
                    this.keys.learningStats(),
                    this.keys.userAssignments(user.id),
                    ...(this.countAcceptedInBacklog
                        ? [this.keys.userAcceptedAssignments(user.id), this.keys.acceptedAssignments()]
                        : []),
                ],
                arguments: claimArgs,
            })) as number[];
            claimIndex.forEach((selectedIndex, k) => {
                const result = Number(won[k]);
                if (result > 0) claimedIds.add(selected[selectedIndex].id);
                else if (result < 0) options?.overLimit?.add(selected[selectedIndex].id);
            });
        }

        if (claimedIds.size > 0) {
            const rm = this.redisClient.multi();
            for (let i = 0; i < selected.length; i++) {
                const s = selected[i];
                if (!claimedIds.has(s.id)) continue; // lost the race - already claimed elsewhere
                const json = jsons[i];

                rm.del(this.keys.assignmentPriority(s.id));
                rm.del(this.keys.assignmentTags(s.id));
                // Remove from global zset
                rm.zRem(this.assignmentsKey, s.id);
                // Remove from per-tag zsets
                const tags = (s.tags ? s.tags.split(',').filter(Boolean) : []) as string[];
                for (const tag of tags) {
                    rm.zRem(this.keys.tagAssignments(tag), s.id);
                }
                // Leaving the queued universe takes the geo index entry along
                // (a requeue re-adds it via enqueue's geoAdd); without this the
                // index grows monotonically with completed work.
                rm.zRem(this.keys.assignmentsGeo(), s.id);

                // The pending record, its deadline and its owner were written
                // by the claim itself; what is left is the SLA offer count.
                if (json && json.indexOf('"sla"') !== -1) {
                    try {
                        const parsed = JSON.parse(json);
                        // Count the offer (global + per-tag) in the same batch.
                        rm.hIncrByFloat(this.keys.slaStats(), 'offers', 1);
                        for (const tag of (parsed.tags ?? []) as string[]) {
                            if (tag) rm.hIncrByFloat(this.keys.slaTagStats(tag), 'offers', 1);
                        }
                    } catch {
                        // an unparseable record counts no offer, as before
                    }
                }
            }
            await rm.exec();

            for (let i = 0; i < selected.length; i++) {
                const s = selected[i];
                if (!claimedIds.has(s.id)) continue;
                this.emitAssignmentLifecycle({
                    kind: 'pending',
                    taskId: s.id,
                    workerId: user.id,
                    matchedAt: now,
                    expiresAt: now + responseDeadlineFromJson(jsons[i], this.matchExpirationMs),
                });
            }
        }

        return claimedIds;
    }

    private async getUserRelatedAssignments(
        user: User,
        collector?: TraceCollector,
        grantBudget?: number,
        tagGrantBudget?: number,
        loadModels?: () => Promise<LearningModelSnapshot>,
    ) {
        const { userAssignments, selected, workflowTargetedCount } = await this.computeCandidatesForUser(
            user,
            true,
            collector,
            grantBudget,
            undefined,
            tagGrantBudget,
            loadModels,
        );
        const workflowTargeted = userAssignments.slice(0, workflowTargetedCount);
        // Targeted grants go through the SAME queued→pending claim gate as
        // organic matching — a grant that only lands in the backlog set while
        // the assignment stays queued would "accept" into nothing and be
        // re-granted forever. A targeted id the tag path also selected is
        // claimed once, under its targeted entry.
        const targetedIds = new Set(workflowTargeted.map((t) => t.id));
        // The claim writes backlog membership, so claim in the order the
        // backlog is listed: priority descending, targeted first on ties.
        const priorityOf = new Map(userAssignments.map((ua) => [ua.id, ua.priority]));
        const claimList = [
            ...workflowTargeted.map((t) => ({ id: t.id, tags: t.tags ?? '' })),
            ...selected.filter((s) => !targetedIds.has(s.id)),
        ].sort((a, b) => (priorityOf.get(b.id) ?? 0) - (priorityOf.get(a.id) ?? 0));
        const claimedIds = await this.claimSelected(user, claimList, {
            backlogLimit: this.backlogLimitFor(user),
            limitExempt: targetedIds,
        });
        const tagScored = userAssignments
            .slice(workflowTargetedCount)
            .filter((ua) => claimedIds.has(ua.id) && !targetedIds.has(ua.id));
        const held = await this.targetedHeldBy(user, workflowTargeted, claimedIds);
        return { assignments: [...held, ...tagScored], claimedIds, workflowTargeted: held };
    }

    /**
     * The targeted assignments this user really holds after a claim attempt:
     * the ones just claimed, plus any an earlier pass already moved to pending
     * for this same user (an idempotent re-add of their backlog membership).
     *
     * A targeted assignment is still ordinary queued work that tag matching
     * can hand to somebody else, so losing the claim does NOT mean "already
     * mine". Granting backlog membership regardless gave the target a phantom
     * copy of work another person held — and accepting that phantom deleted
     * the real holder's pending record.
     */
    private async targetedHeldBy<T extends { id: string }>(
        user: User,
        targeted: T[],
        claimedIds: Set<string>,
    ): Promise<T[]> {
        const lost = targeted.filter((t) => !claimedIds.has(t.id));
        if (lost.length === 0) return targeted;
        const owners = await this.redisClient.hmGet(
            this.assignmentOwnerKey,
            lost.map((t) => t.id),
        );
        const notMine = new Set(lost.filter((_, i) => owners[i] !== user.id).map((t) => t.id));
        return notMine.size === 0 ? targeted : targeted.filter((t) => !notMine.has(t.id));
    }

    /**
     * Opt-in alternative to the default parallel bulk path (see
     * MatcherOptions.enableFairTiebreaker): evaluates every user's eligible
     * candidates first (read-only, nobody claims yet), flattens them into one
     * global list sorted by score descending, then claims greedily in that
     * order. This guarantees the best-fit eligible candidate wins each
     * contested assignment, rather than whichever user's independent claim
     * happened to reach Redis first.
     *
     * Combined with enableLearning, the learned score IS the score that
     * arbitration compares: `computeCandidatesForUser` returns the
     * learning-adjusted effective priority, and it is that number that flows
     * into `globalPairs`. Learning contexts ride along unpersisted and are
     * committed inside claimSelected() for winners only, so a candidate that
     * loses the global tiebreak leaves no decision behind — the earlier
     * behaviour, which recorded one for every scored candidate, attributed
     * outcomes to workers who never received the work.
     */
    private async matchAllUsersFair(): Promise<void> {
        const users: any[] = [];
        let cursor = '0';
        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.usersKey, cursor, { COUNT: 500 });
            users.push(...entries.map((t: { field: string; value: string }) => JSON.parse(t.value)));
            cursor = nextCursor;
        } while (cursor !== '0');

        // Paused users sit out the pass entirely but stay in `users` so traces
        // can show them struck out.
        const activeUsers = await this.filterPausedUsers(users);

        const collector = this.tracingActive ? new TraceCollector() : undefined;
        const traceWinners = new Map<string, string>();
        const workflowGrants: Array<{ assignmentId: string; userId: string; priority: number }> = [];

        // Rolling-window grant cap: an explicit finite fairnessMaxPerWindow
        // always applies; the 'balanced' / 'spread-work' presets additionally
        // default a team-relative guardrail when no explicit cap is given
        // (fairnessMaxPerWindow: Infinity opts out of that too).
        const policy = this.windowPolicy();
        const explicitCap = policy.explicitCap;
        const usesAutoCap = policy.auto;
        const windowActive = policy.active;
        const windowStart = Date.now() - this.fairnessWindowMs;

        // Phase 1: per-user backlog + window usage, one pipelined batch - the
        // rolling cap costs one extra command per user here, not a round trip.
        const usage = await Promise.all(
            activeUsers.map(async (user) => {
                const [backlog, grantsInWindow] = await Promise.all([
                    this.heldAgainstLimit(user.id),
                    windowActive
                        ? this.redisClient.zCount(this.keys.userWindowGrants(user.id), windowStart, '+inf')
                        : Promise.resolve(0),
                ]);
                return { user, backlog, grantsInWindow };
            }),
        );

        // The preset guardrail is scale-free on purpose: no fixed number fits
        // every deployment, but "nobody receives at more than double the
        // team's average rate" is safe anywhere. The maxUserBacklogSize floor
        // keeps a cold-started (empty-window) team from throttling itself.
        let windowCap = Infinity;
        if (explicitCap !== undefined && Number.isFinite(explicitCap)) {
            windowCap = explicitCap;
        } else if (usesAutoCap) {
            const totalGrants = usage.reduce((sum, u) => sum + u.grantsInWindow, 0);
            windowCap = Math.max(this.maxUserBacklogSize, Math.ceil((2 * totalGrants) / Math.max(1, usage.length)));
        }

        const loadModels = this.sharedLearningModels();

        // Phase 2: read-only candidate discovery for users with headroom.
        const perUser = await Promise.all(
            usage.map(async ({ user, backlog, grantsInWindow }) => {
                const windowRemaining = windowActive ? Math.max(0, windowCap - grantsInWindow) : Infinity;
                const result = await (async () => {
                    if (backlog >= this.backlogLimitFor(user)) {
                        return {
                            user,
                            backlog,
                            windowRemaining,
                            candidates: { userAssignments: [], selected: [], workflowTargetedCount: 0 },
                        };
                    }
                    // Only an explicit cap is a hard limit. Under the preset
                    // guardrail a capped user still needs candidates: work that
                    // nobody under the cap can take falls back to them below.
                    if (windowRemaining <= 0 && !usesAutoCap) {
                        // No tag-scored grant can land this pass, so skip candidate
                        // scoring - but workflow-targeted assignments are direct
                        // handoffs that bypass the window cap and must still flow.
                        const workflowAssignments = this.enableWorkflows
                            ? await this.getWorkflowTargetedAssignments(user.id)
                            : [];
                        return {
                            user,
                            backlog,
                            windowRemaining,
                            candidates: {
                                userAssignments: workflowAssignments,
                                selected: [],
                                workflowTargetedCount: workflowAssignments.length,
                            },
                        };
                    }
                    // capToBacklog=false: this user's full candidate set is needed for
                    // global arbitration below, not just as many as their own cap allows.
                    const candidates = await this.computeCandidatesForUser(
                        user,
                        false,
                        collector,
                        undefined,
                        undefined,
                        undefined,
                        loadModels,
                    );
                    return { user, backlog, windowRemaining, candidates };
                })();
                return { ...result, grantsInWindow };
            }),
        );

        // Workflow-targeted assignments are deterministically targeted at one
        // user each - not contested across users - so claim them immediately,
        // exactly like the non-fair path does: through the claimSelected gate
        // (queued→pending with an owner), then the backlog membership.
        await Promise.all(
            perUser.map(async ({ user, candidates }) => {
                const workflowOnly = candidates.userAssignments.slice(0, candidates.workflowTargetedCount);
                if (workflowOnly.length === 0) return;
                const claimed = await this.claimSelected(
                    user,
                    workflowOnly.map((a) => ({ id: a.id, tags: (a as { tags?: string }).tags ?? '' })),
                );
                const newGrants = collector ? this.newWorkflowGrants(user, workflowOnly, claimed) : [];
                const held = await this.targetedHeldBy(user, workflowOnly, claimed);
                // Only work this user really holds is traced as granted.
                const heldIds = new Set(held.map((h) => h.id));
                workflowGrants.push(...newGrants.filter((g) => heldIds.has(g.assignmentId)));
                await this.readdHeldTargeted(user.id, held, claimed);
            }),
        );

        // Flatten every user's tag-scored candidates into one global list of
        // {user, assignment, score} pairs for cross-user arbitration.
        const globalPairs: Array<{
            user: any;
            userId: string;
            id: string;
            tags: string;
            priority: number;
            learning?: LearningDecisionContext;
        }> = [];
        for (const { user, candidates } of perUser) {
            const priorityById = new Map(candidates.userAssignments.map((ua) => [ua.id, ua.priority]));
            for (const s of candidates.selected) {
                globalPairs.push({
                    user,
                    userId: user.id,
                    id: s.id,
                    tags: s.tags,
                    priority: priorityById.get(s.id) ?? 0,
                    learning: s.learning,
                });
            }
        }

        const backlogUsed = new Map<string, number>(
            perUser.map(({ user, backlog, candidates }) => [user.id, backlog + candidates.workflowTargetedCount]),
        );

        // Fold the rolling-window cap into a per-user award ceiling: a user
        // may take at most min(backlog headroom, window headroom) more
        // tag-scored assignments this pass. Workflow-targeted grants above
        // are exempt from the window but still occupy backlog.
        // Always built (not only when the window is active) so per-user
        // backlog caps (user.maxBacklogSize) reach arbitration too;
        // windowRemaining is Infinity when the window is inactive.
        const awardCeilings = (useWindow: boolean) =>
            new Map(
                perUser.map(({ user, backlog, windowRemaining, candidates }) => [
                    user.id,
                    backlog +
                        candidates.workflowTargetedCount +
                        Math.max(
                            0,
                            Math.min(
                                this.backlogLimitFor(user) - backlog - candidates.workflowTargetedCount,
                                useWindow ? windowRemaining : Infinity,
                            ),
                        ),
                ]),
            );

        // Arbitrate winners in memory (see arbitrateFair for the ordering:
        // best score wins, optionally load-penalized / tie-banded), then claim
        // in one batched claimSelected() call per user (all users in parallel)
        // rather than one claim round trip per pair - arbitration already
        // decides who wins every contested assignment within this process, so
        // per-pair claims would only re-discover that same answer at O(pairs)
        // sequential Redis round trips. The atomic HDEL gate inside
        // claimSelected() still protects against claims from OTHER processes:
        // a failed claim means the assignment is gone entirely (a concurrent
        // process won it), so the tentative winner's backlog slot is released
        // and the remaining pairs are re-arbitrated in another round. In the
        // common single-process case the first round claims everything and no
        // further rounds run.
        // A fairness preset ('balanced' / 'spread-work') derives its load
        // penalty from this pass's candidate scores; explicit expert knobs
        // always win over the preset.
        // Knobs derive from the scores of the pairs a round can actually
        // award: auto-capped users' pairs cannot win the window-capped round,
        // so they must not move its load penalty.
        const knobsFor = (pairs: typeof globalPairs) =>
            resolveFairnessKnobs(
                this.fairnessMode,
                pairs.map((p) => p.priority),
                { loadPenalty: this.fairnessLoadPenalty, tieBand: this.fairnessTieBand },
            );
        const windowCapped = new Set(
            usesAutoCap ? perUser.filter((u) => u.windowRemaining <= 0).map((u) => u.user.id) : [],
        );
        const perUserById = new Map(perUser.map((u) => [u.user.id, u]));
        const windowCeilings = awardCeilings(true);
        const backlogCeilings = awardCeilings(false);
        // The presets exist to spread work; there a swap that lets idle
        // capacity take queued work beats strict best-score-first. Plain
        // 'best-match' keeps its contract: the best score wins each contest.
        const swapsEnabled = this.fairnessMode === 'balanced' || this.fairnessMode === 'spread-work';

        if (collector && windowCapped.size > 0) {
            for (const entry of collector.byAssignment.values()) {
                for (const evaluation of entry.evaluations) {
                    if (!windowCapped.has(evaluation.userId)) continue;
                    const usage = perUserById.get(evaluation.userId);
                    evaluation.reasons = [
                        ...(evaluation.reasons ?? []),
                        {
                            kind: 'windowCap',
                            grants: usage?.grantsInWindow ?? 0,
                            limit: windowCap,
                            auto: true,
                        },
                    ];
                }
            }
        }

        const settled = new Set<string>();
        let pool = globalPairs;

        // Decides every award of the pass in memory - nothing is claimed
        // here - so a later step can still move an earlier step's award:
        //  1. best-score-first with window ceilings (contested work goes to
        //     users under the cap);
        //  2. refill (first plan, preset guardrail, only when step 3 would
        //     give a capped user work): a user under the cap with room whose
        //     candidate list was full may be eligible for that work past
        //     their list, so they are asked about exactly those ids. Without
        //     this the fallback could hand it to a capped user while they
        //     sit idle;
        //  3. preset guardrail only: what nobody under the cap could take
        //     goes to capped users, within backlog limits (the auto cap
        //     averages over the whole team, so specialists doing work only
        //     they can do reach it while everyone else is at zero);
        //  4. presets only: one-step swaps so work that only a full user can
        //     do still runs when someone else can take what that user holds.
        //     Under the guardrail they are tried within window ceilings
        //     before step 3 and again after it. "Capped" in steps 2-4 means
        //     at the window ceiling given the load planned so far.
        // An explicit fairnessMaxPerWindow is a hard limit throughout.
        const plan = async (refill: boolean): Promise<typeof globalPairs> => {
            const blocked = new Set(settled);
            let awards: typeof globalPairs = [];
            const run = (pairs: typeof globalPairs, ceilings: Map<string, number>, knobs: ReturnType<typeof knobsFor>) => {
                const { winners } = arbitrateFair(pairs, backlogUsed, blocked, {
                    maxUserBacklogSize: this.maxUserBacklogSize,
                    maxByUser: ceilings,
                    loadPenalty: knobs.loadPenalty,
                    tieBand: knobs.tieBand,
                });
                for (const w of winners) blocked.add(w.id);
                awards.push(...winners);
            };
            const awardable = (pairs: typeof globalPairs) =>
                windowCapped.size > 0 ? pairs.filter((p) => !windowCapped.has(p.userId)) : pairs;

            run(pool, windowCeilings, knobsFor(awardable(pool)));

            const needsMore = () => pool.some((p) => !blocked.has(p.id));
            // Who is at the window cap is decided by the load planned so far,
            // not only by the state before the pass: the window round can fill
            // a user's last slot under the cap, and from then on they are
            // capped like anyone who started there.
            const underWindow = (userId: string) => (backlogUsed.get(userId) ?? 0) < (windowCeilings.get(userId) ?? 0);
            const canFallback = (userId: string) =>
                !underWindow(userId) && (backlogUsed.get(userId) ?? 0) < (backlogCeilings.get(userId) ?? 0);
            // Refill only matters when the fallback below is about to give a
            // capped user work: that is the only award truncation can make
            // wrong. Anything else left unawarded just waits for a pass.
            const fallbackPending = () => pool.some((p) => !blocked.has(p.id) && canFallback(p.userId));
            if (refill && usesAutoCap && fallbackPending()) {
                // The work about to fall back, and the tags it carries.
                const pendingIds = new Set<string>();
                const pendingTags = new Set<string>();
                for (const p of pool) {
                    if (blocked.has(p.id) || !canFallback(p.userId) || pendingIds.has(p.id)) continue;
                    pendingIds.add(p.id);
                    for (const tag of p.tags.split(',')) if (tag) pendingTags.add(tag);
                }
                const listSize = new Map<string, number>();
                // Ids each user already evaluated this pass - selected, or
                // rejected by a filter (traced) - are not asked about again.
                const listed = new Map<string, Set<string>>();
                const markListed = (userId: string, id: string) => {
                    let set = listed.get(userId);
                    if (!set) listed.set(userId, (set = new Set()));
                    set.add(id);
                };
                for (const p of pool) {
                    listSize.set(p.userId, (listSize.get(p.userId) ?? 0) + 1);
                    markListed(p.userId, p.id);
                }
                if (collector) {
                    for (const id of pendingIds) {
                        for (const evaluation of collector.byAssignment.get(id)?.evaluations ?? []) {
                            markListed(evaluation.userId, id);
                        }
                    }
                }
                // Same weighted/unweighted rule as discovery: an empty
                // routingWeights object means "match on tags".
                const sharesTag = (user: User) => {
                    const weighted = Boolean(user.routingWeights && Object.keys(user.routingWeights).length > 0);
                    const positive = weighted
                        ? Object.entries(user.routingWeights!)
                              .filter(([, w]) => typeof w === 'number' && w > 0)
                              .map(([tag]) => tag)
                        : [...(user.tags ?? []), ...(this.enableDefaultMatching ? ['default'] : [])];
                    return positive.some((tag) =>
                        tag.endsWith('*')
                            ? [...pendingTags].some((t) => t.startsWith(tag.slice(0, -1)))
                            : pendingTags.has(tag),
                    );
                };
                // Only users under the cap, with room, whose list was full
                // (so pending work may sit past it) and who share a tag with
                // that work. Each is asked about exactly the pending ids: one
                // score lookup in their candidate set, not another full scan.
                const askUsers = perUser.filter(
                    ({ user }) =>
                        !windowCapped.has(user.id) &&
                        (listSize.get(user.id) ?? 0) >= this.relevantBatchSize &&
                        (backlogUsed.get(user.id) ?? 0) < (windowCeilings.get(user.id) ?? 0) &&
                        sharesTag(user),
                );
                const fresh = await Promise.all(
                    askUsers.map(async ({ user }) => {
                        const ask = [...pendingIds].filter((id) => !listed.get(user.id)?.has(id));
                        if (ask.length === 0) return [];
                        const more = await this.computeCandidatesForUser(
                            user,
                            false,
                            collector,
                            undefined,
                            ask,
                            undefined,
                            loadModels,
                        );
                        const priorityById = new Map(more.userAssignments.map((ua) => [ua.id, ua.priority]));
                        return more.selected
                            .filter((sel) => pendingIds.has(sel.id))
                            .map((sel) => ({
                                user,
                                userId: user.id,
                                id: sel.id,
                                tags: sel.tags,
                                priority: priorityById.get(sel.id) ?? 0,
                                learning: sel.learning,
                            }));
                    }),
                );
                const added = fresh.flat();
                if (added.length > 0) {
                    pool = [...pool, ...added];
                    run(added, windowCeilings, knobsFor(awardable(added)));
                }
            }

            const swap = (ceilings: Map<string, number>) => {
                awards = swapToFillIdle(
                    awards,
                    pool,
                    backlogUsed,
                    settled,
                    (userId) => ceilings.get(userId) ?? this.maxUserBacklogSize,
                    underWindow,
                );
                for (const a of awards) blocked.add(a.id);
            };

            // A swap that keeps everyone under the cap beats pushing a
            // capped user past it, so under the guardrail swaps are tried
            // within window ceilings before the fallback.
            if (swapsEnabled && usesAutoCap && needsMore()) swap(windowCeilings);

            if (usesAutoCap && needsMore()) {
                const leftover = pool.filter((p) => !blocked.has(p.id));
                run(leftover, backlogCeilings, knobsFor(leftover));
            }

            if (swapsEnabled && needsMore()) swap(usesAutoCap ? backlogCeilings : windowCeilings);
            return awards;
        };

        // Claim the plan in one batched claimSelected() per user (all users in
        // parallel) rather than one round trip per pair - arbitration already
        // decided every contest within this process. The claim script is the
        // gate against OTHER processes: it refuses an id another caller took
        // (lost: the assignment is gone, settle it) and an id that would push
        // the user past their backlog limit (still queued: the user is
        // treated as full and the work is planned again for someone else).
        // Only the first plan refills; later rounds re-plan what is left.
        for (let round = 0; round <= perUser.length; round++) {
            const awards = await plan(round === 0);
            if (awards.length === 0) break;

            const tentative = new Map<string, { user: any; pairs: SelectedCandidate[] }>();
            // Claim in priority order: the claim writes backlog membership,
            // and small sets list in insertion order.
            for (const w of [...awards].sort((a, b) => b.priority - a.priority)) {
                const bucket = tentative.get(w.userId) ?? { user: w.user, pairs: [] };
                bucket.pairs.push({ id: w.id, tags: w.tags, learning: w.learning });
                tentative.set(w.userId, bucket);
            }

            let replan = false;
            await Promise.all(
                Array.from(tentative.values()).map(async ({ user, pairs }) => {
                    const overLimit = new Set<string>();
                    const claimedIds = await this.claimSelected(user, pairs, {
                        backlogLimit: this.backlogLimitFor(user),
                        overLimit,
                    });
                    const won = pairs.filter((p) => claimedIds.has(p.id));
                    if (collector) {
                        for (const p of won) traceWinners.set(p.id, user.id);
                    }
                    for (const p of pairs) if (!overLimit.has(p.id)) settled.add(p.id);
                    if (overLimit.size > 0) {
                        replan = true;
                        // Redis says the backlog is full: plan as if it were.
                        backlogUsed.set(
                            user.id,
                            Math.max(backlogUsed.get(user.id) ?? 0, backlogCeilings.get(user.id) ?? 0),
                        );
                    } else if (won.length < pairs.length) {
                        replan = true;
                        backlogUsed.set(user.id, (backlogUsed.get(user.id) ?? 0) - (pairs.length - won.length));
                    }
                    // Rolling-window bookkeeping (backlog membership was
                    // written by the claim itself).
                    if (windowActive)
                        await this.recordWindowGrants(
                            user.id,
                            won.map((p) => p.id),
                        );
                }),
            );

            if (!replan) break;
            pool = pool.filter((pair) => !settled.has(pair.id));
        }

        if (collector) {
            await this.recordPassTraces(collector, traceWinners, workflowGrants, this.getFairness(), users);
        }
    }

    async matchUsersAssignments(userId?: string): Promise<void> {
        await this.readyPromise;

        // If a specific userId is provided, process only that user for precise per-user matching.
        if (userId) {
            const userJson = await this.redisClient.hGet(this.usersKey, userId);
            if (!userJson) return;
            if (await this.redisClient.sIsMember(this.keys.pausedUsers(), userId)) return;
            const user = JSON.parse(userJson);
            const userMatchesCount = await this.heldAgainstLimit(user.id);
            if (userMatchesCount >= this.backlogLimitFor(user)) return;

            const collector = this.tracingActive ? new TraceCollector() : undefined;
            // A direct per-user pass honors the fairness window like a bulk
            // pass: an explicit cap limits tag-scored grants, and whatever is
            // granted counts toward the window. (The preset guardrail only
            // redirects contested work, and a single-user pass has no
            // contest, so it does not limit here.)
            const policy = this.windowPolicy();
            const tagGrantBudget =
                policy.explicitCap !== undefined
                    ? Math.max(0, policy.explicitCap - (await this.windowGrants(user.id)))
                    : undefined;
            const { claimedIds, workflowTargeted } = await this.getUserRelatedAssignments(
                user,
                collector,
                this.backlogLimitFor(user) - userMatchesCount,
                tagGrantBudget,
            );
            if (policy.active) {
                const targetedIds = new Set(workflowTargeted.map((w) => w.id));
                await this.recordWindowGrants(
                    user.id,
                    [...claimedIds].filter((id) => !targetedIds.has(id)),
                );
            }
            const newWorkflowGrants = collector ? this.newWorkflowGrants(user, workflowTargeted, claimedIds) : [];
            await this.readdHeldTargeted(user.id, workflowTargeted, claimedIds);
            if (collector) {
                const winners = new Map<string, string>();
                for (const id of claimedIds) winners.set(id, user.id);
                await this.recordPassTraces(collector, winners, newWorkflowGrants, 'direct', [user]);
            }
            return;
        }

        if (this.enableFairTiebreaker) {
            return this.matchAllUsersFair();
        }

        // Otherwise, process all users in parallel as before.
        const users: any[] = [];
        let cursor = '0';

        // Fetch all users in a single loop
        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.usersKey, cursor, { COUNT: 500 });
            users.push(...entries.map((t: { field: string; value: string }) => JSON.parse(t.value)));
            cursor = nextCursor;
        } while (cursor !== '0');

        // Paused users sit out the pass entirely but stay in `users` so traces
        // can show them struck out.
        const activeUsers = await this.filterPausedUsers(users);

        // Process users in parallel
        const collector = this.tracingActive ? new TraceCollector() : undefined;
        const winners = new Map<string, string>();
        const workflowGrants: Array<{ assignmentId: string; userId: string; priority: number }> = [];
        const loadModels = this.sharedLearningModels();

        await Promise.all(
            activeUsers.map(async (user) => {
                const userMatchesCount = await this.heldAgainstLimit(user.id);
                if (userMatchesCount >= this.backlogLimitFor(user)) {
                    return;
                }

                const { claimedIds, workflowTargeted } = await this.getUserRelatedAssignments(
                    user,
                    collector,
                    this.backlogLimitFor(user) - userMatchesCount,
                    undefined,
                    loadModels,
                );
                if (collector) {
                    for (const id of claimedIds) winners.set(id, user.id);
                    workflowGrants.push(...this.newWorkflowGrants(user, workflowTargeted, claimedIds));
                }
                await this.readdHeldTargeted(user.id, workflowTargeted, claimedIds);
            }),
        );

        if (collector) {
            await this.recordPassTraces(collector, winners, workflowGrants, 'first-come', users);
        }
    }

    async getCurrentAssignmentsForUser(userId: string): Promise<string[]> {
        await this.readyPromise;

        const userAssignments = await this.redisClient.sMembers(this.keys.userAssignments(userId));

        return userAssignments.map((el: string) => el.slice(BACKLOG_MEMBER_PREFIX.length));
    }

    /**
     * Operator override: hand an assignment directly to a user, bypassing
     * tag/weight selection. Works on queued assignments and on pending ones
     * held by another user (the previous owner's backlog slot is released).
     * Idempotent when the user already owns the assignment.
     *
     * Hard rules still apply unless `force`: the user must not be paused,
     * their backlog must have headroom, they must not be vetoed on the
     * assignment, and they must not have previously rejected it. `force`
     * bypasses those checks (the user must always exist). The learning layer
     * is never fed by manual assignments.
     *
     * When tracing is active the override is recorded as a decision trace
     * with mode `'manual'`, so supervisor actions show up in the same audit
     * trail as organic matches.
     */
    async assignToUser(
        assignmentId: string,
        userId: string,
        options?: { force?: boolean },
    ): Promise<{ previousOwnerId: string | null }> {
        await this.readyPromise;
        const force = options?.force === true;

        const userJson = await this.redisClient.hGet(this.usersKey, userId);
        if (!userJson) throw new Error(`User not found: ${userId}`);
        const user: User = JSON.parse(userJson);

        let [queuedJson, previousOwnerId] = await Promise.all([
            this.redisClient.hGet(this.assignmentsRefKey, assignmentId),
            this.redisClient.hGet(this.assignmentOwnerKey, assignmentId),
        ]);
        if (previousOwnerId === userId) return { previousOwnerId: userId };

        // Already accepted? Reassigning work somebody took on is the "during
        // execution" case: a supervisor moving a job that has started. It comes
        // back as a fresh *offer* rather than transferring the acceptance,
        // because the new worker has not agreed to anything yet and a task
        // sitting in the accepted store under somebody who never said yes is a
        // completion clock running against a promise nobody made.
        let acceptedJson: string | null = null;
        if (!queuedJson && !previousOwnerId) {
            acceptedJson = await this.redisClient.hGet(this.acceptedAssignmentsKey, assignmentId);
            if (acceptedJson) {
                previousOwnerId = await this.ownerOf(assignmentId, 'accepted', acceptedJson);
                if (previousOwnerId === userId) return { previousOwnerId: userId };
            }
        }

        if (!queuedJson && !previousOwnerId && !acceptedJson) {
            // Held by schedule.notBefore? Operators may early-activate with
            // force; without it the hold is honored like any other rule.
            const scheduledJson = await this.redisClient.hGet(this.scheduledAssignmentsKey, assignmentId);
            if (!scheduledJson) {
                throw new Error(`Assignment not found in queued, pending or accepted state: ${assignmentId}`);
            }
            const held: Assignment = JSON.parse(scheduledJson);
            const heldPolicy = normalizeSchedulePolicy(held.schedule);
            if (!force) {
                const eligibleAt =
                    heldPolicy?.notBefore !== undefined ? new Date(heldPolicy.notBefore).toISOString() : 'activation';
                throw new Error(`Assignment is scheduled and not eligible until ${eligibleAt}: ${assignmentId}`);
            }
            // Claim the held copy first; losing the HDEL means a concurrent
            // sweep or operator just took it.
            const claimedHeld = await this.redisClient.hDel(this.scheduledAssignmentsKey, assignmentId);
            if (!claimedHeld) {
                throw new Error(`Assignment not found in queued or pending state: ${assignmentId}`);
            }
            // Early activation: enqueue past the hold guard (this also clears
            // the activation index), then continue into the normal queued
            // claim below. Wait clock and SLA TTL anchor here, and a later
            // rejection re-holds the assignment (notBefore is still future).
            await this.enqueueAssignment(held, heldPolicy);
            queuedJson = await this.redisClient.hGet(this.assignmentsRefKey, assignmentId);
        }

        if (!force) {
            const [isPaused, backlog, isVetoed, hasRejected] = await Promise.all([
                this.redisClient.sIsMember(this.keys.pausedUsers(), userId),
                this.heldAgainstLimit(userId),
                this.redisClient.sIsMember(this.keys.assignmentVetoed(assignmentId), userId),
                this.redisClient.sIsMember(this.keys.userRejected(userId), assignmentId),
            ]);
            if (isPaused) throw new Error(`User is paused: ${userId}`);
            if (backlog >= this.backlogLimitFor(user)) {
                throw new Error(`User backlog is full (${backlog}/${this.backlogLimitFor(user)}): ${userId}`);
            }
            if (isVetoed) throw new Error(`User is vetoed from this assignment: ${userId}`);
            if (hasRejected) throw new Error(`User previously rejected this assignment: ${userId}`);
        }

        // An operator override is a human decision about this one task, so a
        // rest period is not a reason to refuse it — the claim below never
        // reads the cooldown anyway. Clearing it stops a bar that is now moot
        // from surviving into the next organic pass.
        await this.redisClient.zRem(this.keys.userOfferCooldown(userId), assignmentId);

        if (acceptedJson) {
            await this.offerAcceptedToUser(assignmentId, acceptedJson, previousOwnerId, userId);
        } else if (queuedJson) {
            // Queued -> pending through the same atomic claim gate as organic
            // matching; losing it means a concurrent pass just took the
            // assignment.
            const tagsCsv = (await this.redisClient.hGet(this.keys.assignmentTags(assignmentId), 'tags')) ?? '';
            // Unforced, the backlog limit is checked again inside the claim:
            // the read above can be stale by the time a concurrent pass fills it.
            const overLimit = new Set<string>();
            const claimed = await this.claimSelected(user, [{ id: assignmentId, tags: tagsCsv }], {
                backlogLimit: force ? undefined : this.backlogLimitFor(user),
                overLimit,
            });
            if (overLimit.has(assignmentId)) {
                throw new Error(`User backlog is full (limit ${this.backlogLimitFor(user)}): ${userId}`);
            }
            if (!claimed.has(assignmentId)) {
                throw new Error(`Assignment is no longer available: ${assignmentId}`);
            }
            // Backlog membership was written by the claim itself.
        } else {
            // Pending under another user: transfer ownership and restart the
            // expiry clock for the new owner (honouring the assignment's own
            // response deadline when it declares one).
            const pendingJson = await this.redisClient.hGet(this.pendingAssignmentsKey, assignmentId);
            const deadlineMs = responseDeadlineFromJson(pendingJson, this.matchExpirationMs);
            const now = Date.now();
            const transfer = this.redisClient
                .multi()
                .sRem(this.keys.userAssignments(previousOwnerId!), `assignment:${assignmentId}`)
                .sAdd(this.keys.userAssignments(userId), `assignment:${assignmentId}`)
                .hSet(this.assignmentOwnerKey, assignmentId, userId)
                .zAdd(this.pendingAssignmentsExpiryKey, {
                    score: now + deadlineMs,
                    value: assignmentId,
                });
            // Refresh the SLA match timestamp for the new owner so accept
            // latency is measured against the transfer, not the original claim.
            if (pendingJson && pendingJson.indexOf('"sla"') !== -1) {
                try {
                    const parsed = JSON.parse(pendingJson);
                    parsed[SLA_MATCHED_AT_FIELD] = now;
                    transfer.hSet(this.pendingAssignmentsKey, assignmentId, JSON.stringify(parsed));
                } catch {
                    // keep original JSON on parse failure
                }
            }
            await transfer.exec();

            const reassignedAt = now;
            this.emitAssignmentLifecycle({
                kind: 'pending',
                taskId: assignmentId,
                workerId: userId,
                matchedAt: reassignedAt,
                expiresAt: reassignedAt + deadlineMs,
            });
        }

        await this.touchUser(userId);
        await this.recordManualAssignTrace(assignmentId, userId, force, previousOwnerId ?? null);
        return { previousOwnerId: previousOwnerId ?? null };
    }

    /**
     * Hand accepted work to a different person as a pending offer.
     *
     * Everything the acceptance established is undone: the record leaves the
     * accepted store and the previous owner's accepted index, the completion
     * deadline they were working to is dropped, and the `_acceptedAt` /
     * `_acceptedBy` stamps go with it — a record that still claimed to be
     * accepted would be read as such by the completion sweep and by
     * `removeAssignment`'s owner lookup.
     *
     * The wait clock is restarted rather than left cleared. `acceptAssignment`
     * stops it because somebody took the work; this puts the task back among
     * the unaccepted, and a queue-age dashboard that could not see it would be
     * under-reporting real waiting work. It anchors at the hand-over, which is
     * when this particular wait began.
     */
    private async offerAcceptedToUser(
        assignmentId: string,
        acceptedJson: string,
        previousOwnerId: string | null,
        userId: string,
    ): Promise<void> {
        // The accepted hash is the only copy, so the HDEL is the claim gate:
        // losing it means a completion, failure or sweep got there first.
        const claimed = await this.redisClient.hDel(this.acceptedAssignmentsKey, assignmentId);
        if (!claimed) throw new Error(`Assignment is no longer available: ${assignmentId}`);

        const now = Date.now();
        let pendingJson = acceptedJson;
        // Only records that were stamped need rewriting, and only SLA-bearing
        // ones get a fresh match timestamp — the same cheap guards the organic
        // claim and the pending-to-pending transfer use, so an assignment
        // without an SLA keeps byte-identical stored JSON through a hand-over.
        const isSla = acceptedJson.indexOf('"sla"') !== -1;
        let tags: string[] = [];
        if (
            isSla ||
            acceptedJson.indexOf('"' + SLA_ACCEPTED_AT_FIELD + '"') !== -1 ||
            acceptedJson.indexOf('"notAfter"') !== -1
        ) {
            try {
                const parsed = JSON.parse(acceptedJson) as Record<string, any>;
                delete parsed[SLA_ACCEPTED_AT_FIELD];
                delete parsed[SLA_ACCEPTED_BY_FIELD];
                if (isSla) parsed[SLA_MATCHED_AT_FIELD] = now;
                // The first acceptance answered the offer window; this
                // hand-over is not a second chance to miss it.
                consumeOfferWindow(parsed);
                tags = (parsed.tags ?? []) as string[];
                pendingJson = JSON.stringify(parsed);
            } catch {
                // keep the original JSON on parse failure
            }
        }
        const deadlineMs = responseDeadlineFromJson(pendingJson, this.matchExpirationMs);

        const multi = this.redisClient
            .multi()
            .hSet(this.pendingAssignmentsKey, assignmentId, pendingJson)
            .hSet(this.assignmentOwnerKey, assignmentId, userId)
            .zAdd(this.pendingAssignmentsExpiryKey, { score: now + deadlineMs, value: assignmentId })
            .sAdd(this.keys.userAssignments(userId), `assignment:${assignmentId}`)
            .zAdd(this.keys.assignmentsQueuedAt(), { score: now, value: assignmentId }, { NX: true })
            .zRem(this.acceptedAssignmentsExpiryKey, assignmentId);
        if (previousOwnerId) {
            multi.zRem(this.keys.userAcceptedAssignments(previousOwnerId), assignmentId);
            // Not when the owner is getting it back (`returnAcceptedToPending`):
            // the add above is the point.
            if (previousOwnerId !== userId) {
                multi.sRem(this.keys.userAssignments(previousOwnerId), `assignment:${assignmentId}`);
            }
        }
        multi.hDel(this.keys.acceptedAssignmentOwner(), assignmentId);
        // A re-offer is an offer. Without counting it, the new worker's accept
        // lands against the original offer and the acceptance rate reads above
        // 100%.
        if (isSla) {
            multi.hIncrByFloat(this.keys.slaStats(), 'offers', 1);
            for (const tag of tags) {
                if (tag) multi.hIncrByFloat(this.keys.slaTagStats(tag), 'offers', 1);
            }
        }
        await multi.exec();

        if (previousOwnerId) {
            // Nothing else names them: the `pending` event below is about the
            // new worker. Without this the person who was actually doing the
            // job is never told it moved, and anything mirroring their accepted
            // work goes on showing it.
            this.emitAssignmentLifecycle({
                kind: 'released',
                taskId: assignmentId,
                workerId: previousOwnerId,
                reason: 'reassigned',
                releasedAt: now,
            });
        }

        this.emitAssignmentLifecycle({
            kind: 'pending',
            taskId: assignmentId,
            workerId: userId,
            matchedAt: now,
            expiresAt: now + deadlineMs,
        });
    }

    /** Audit record for an assignToUser() override; failures never break the assignment. */
    private async recordManualAssignTrace(
        assignmentId: string,
        userId: string,
        force: boolean,
        previousOwnerId: string | null,
    ): Promise<void> {
        if (!this.tracingActive) return;
        try {
            await this.decisionTraces.record(
                [
                    {
                        id: randomUUID(),
                        assignmentId,
                        chosenUserId: userId,
                        matchedAt: Date.now(),
                        mode: 'manual',
                        candidates: [
                            {
                                userId,
                                eligible: true,
                                chosen: true,
                                score: 0,
                                effectivePriority: 0,
                                reasons: [{ kind: 'manualAssignment', force, previousOwnerId }],
                            },
                        ],
                    },
                ],
                this.enableDecisionTraces,
            );
        } catch (err) {
            console.error('Failed to record manual assignment trace:', err);
        }
    }

    async acceptAssignment(userId: string, assignmentId: string): Promise<boolean> {
        await this.readyPromise;

        const isAssigned = await this.redisClient.sIsMember(
            this.keys.userAssignments(userId),
            `assignment:${assignmentId}`,
        );
        if (!isAssigned) throw new Error('Assignment not found for user');

        // Backlog membership alone is not ownership. If the pending record
        // belongs to somebody else, this membership is stale: accepting on it
        // would delete the real holder's pending record and owner entry and
        // store nothing, losing the work. Drop the stale entry instead.
        const pendingOwner = await this.redisClient.hGet(this.assignmentOwnerKey, assignmentId);
        if (pendingOwner && pendingOwner !== userId) {
            await this.redisClient.sRem(this.keys.userAssignments(userId), `assignment:${assignmentId}`);
            throw new Error('Assignment not found for user');
        }

        // Get the assignment JSON before removing from pending
        const json = await this.redisClient.hGet(this.pendingAssignmentsKey, assignmentId);
        if (!json) {
            // A backlog entry with no pending record behind it (a late re-add
            // after the work was accepted, removed or requeued). Nothing is
            // accepted, so nothing may look accepted: no lifecycle event, no
            // learning outcome, and above all no wait-clock removal for work
            // that may be sitting in the queue. The stale entry is dropped.
            await this.redisClient.sRem(this.keys.userAssignments(userId), `assignment:${assignmentId}`);
            return false;
        }

        const now = Date.now();
        const multi = this.redisClient.multi();
        multi.sRem(this.keys.userAssignments(userId), `assignment:${assignmentId}`);
        multi.hDel(this.pendingAssignmentsKey, assignmentId);
        multi.zRem(this.pendingAssignmentsExpiryKey, assignmentId);
        multi.hDel(this.assignmentOwnerKey, assignmentId);
        // The wait clock stops when a user takes the work
        multi.zRem(this.keys.assignmentsQueuedAt(), assignmentId);
        // Taking the work settles any earlier unanswered offer of it.
        multi.zRem(this.keys.userOfferCooldown(userId), assignmentId);
        // Acceptance ends the offer window: the notAfter clock dies here, so
        // no post-accept path ever needs to clear it. One indexOf keeps
        // schedule-less assignments free of any extra cost.
        if (json && json.indexOf('"schedule"') !== -1) {
            multi.zRem(this.scheduleNotAfterKey, assignmentId);
        }

        // Store in accepted assignments. SLA-bearing assignments are stamped
        // with the accept timestamp/owner and registered on the completion-
        // deadline index when they declare completeWithinMs.
        if (json) {
            const slaPolicy = slaFromJson(json);
            let acceptedJson = json;
            // The accept stamp is also what the learning layer's handling-time
            // feature measures from, so it is written for SLA-bearing work and
            // — only when that opt-in feature is on — for everything else too.
            // With both off, an assignment's stored JSON stays byte-identical.
            if (slaPolicy || this.enableLearningPerformanceFeatures) {
                try {
                    const parsed = JSON.parse(json);
                    parsed[SLA_ACCEPTED_AT_FIELD] = now;
                    parsed[SLA_ACCEPTED_BY_FIELD] = userId;
                    acceptedJson = JSON.stringify(parsed);
                    if (slaPolicy) {
                        const deadline = completionDeadlineScore(now, slaPolicy);
                        if (deadline !== null) {
                            multi.zAdd(this.acceptedAssignmentsExpiryKey, { score: deadline, value: assignmentId });
                        }
                    }
                } catch {
                    // keep original JSON on parse failure
                }
            }
            multi.hSet(this.acceptedAssignmentsKey, assignmentId, acceptedJson);
            // Per-user accepted-work index (raw id, score = accept time).
            // Inside the guard: an accept whose pending JSON is missing stores
            // nothing, so it must index nothing.
            multi.zAdd(this.keys.userAcceptedAssignments(userId), { score: now, value: assignmentId });
            // Acceptance deletes the pending owner hash, and the byte-identical
            // rule keeps `_acceptedBy` off ordinary records — so without this
            // there is no index saying who holds accepted work.
            multi.hSet(this.keys.acceptedAssignmentOwner(), assignmentId, userId);
        }
        await multi.exec();

        // SLO accept stats piggyback the accept path (internally guarded:
        // stats errors never break the lifecycle).
        if (json && json.indexOf('"sla"') !== -1) {
            await this.recordSlaAccept(json, now);
        }

        if (this.enableLearning) {
            await this.learning.applyOutcome(assignmentId, 'accept', { expectedUserId: userId });
        }

        this.emitAssignmentLifecycle({
            kind: 'accepted',
            taskId: assignmentId,
            workerId: userId,
            acceptedAt: now,
        });

        await this.touchUser(userId);

        return true;
    }

    /**
     * Undo an acceptance: the worker who accepted the task gets it back as a
     * pending offer of their own. Nothing is refused or requeued for others, so
     * unlike `rejectAssignment` it works on accepted work, and the worker is not
     * barred from taking it again. Emits `released` (`reassigned`) for the
     * worker, then `pending` — the same events and storage changes as handing
     * accepted work to somebody else, with the owner on both ends.
     *
     * Only the accepting worker may do this; anyone else throws.
     */
    async returnAcceptedToPending(userId: string, assignmentId: string): Promise<boolean> {
        await this.readyPromise;

        const acceptedJson = await this.redisClient.hGet(this.acceptedAssignmentsKey, assignmentId);
        const owner = acceptedJson ? await this.ownerOf(assignmentId, 'accepted', acceptedJson) : null;
        if (!acceptedJson || owner !== userId) throw new Error('Assignment not accepted by user');

        await this.offerAcceptedToUser(assignmentId, acceptedJson, userId, userId);
        await this.touchUser(userId);
        return true;
    }

    async rejectAssignment(userId: string, assignmentId: string): Promise<boolean> {
        await this.readyPromise;

        const isAssigned = await this.redisClient.sIsMember(
            this.keys.userAssignments(userId),
            `assignment:${assignmentId}`,
        );
        if (!isAssigned) throw new Error('Assignment not found for user');

        const json = await this.redisClient.hGet(this.pendingAssignmentsKey, assignmentId);

        const multi = this.redisClient.multi();
        multi.sRem(this.keys.userAssignments(userId), `assignment:${assignmentId}`);
        multi.hDel(this.pendingAssignmentsKey, assignmentId);
        multi.zRem(this.pendingAssignmentsExpiryKey, assignmentId);
        multi.hDel(this.assignmentOwnerKey, assignmentId);

        // Add to rejected list to prevent immediate re-assignment
        multi.sAdd(this.keys.userRejected(userId), assignmentId);

        await multi.exec();

        if (this.enableLearning) {
            await this.learning.applyOutcome(assignmentId, 'reject', { expectedUserId: userId });
        }

        this.emitAssignmentLifecycle({
            kind: 'rejected',
            taskId: assignmentId,
            workerId: userId,
            rejectedAt: Date.now(),
        });

        await this.touchUser(userId);

        if (json) {
            const rejected = JSON.parse(json);
            const leftMatching = await this.requeueAfterRefusal(rejected, 'reject');
            // The step hears about a refusal only when nobody can now take the
            // work through it: the rejection budget ran out (parked or failed),
            // or the one named person the step was aimed at said no. A reject
            // by one of several eligible people is ordinary matching — the
            // work is back in the queue for the others. Published after the
            // requeue, so a step failing on it removes work that is in place.
            if (this.enableWorkflows && rejected._workflowInstanceId) {
                if (leftMatching) {
                    await this.workflow.publishWorkflowEvent({
                        eventId: randomUUID(),
                        type: 'EXPIRED',
                        userId,
                        assignmentId,
                        timestamp: Date.now(),
                    });
                } else if (rejected._targetUserId === userId) {
                    // Same event, and the same step outcome (fail, retry or
                    // escalate), as that person letting a blocking offer lapse.
                    await this.workflow.publishWorkflowEvent({
                        eventId: randomUUID(),
                        type: 'EXPIRED',
                        userId,
                        assignmentId,
                        timestamp: Date.now(),
                        payload: { reason: 'rejected-by-target' },
                    });
                }
            }
        }

        return true;
    }

    /**
     * Shared requeue path for refusals (explicit rejects and blocking
     * no-response expiries): increments the SLA rejection counter and, when
     * the budget is exhausted, applies `onMaxRejections` instead of
     * requeueing. Non-SLA assignments take the untouched legacy path.
     */
    /** Returns true when the refusal took the work out of matching (parked or failed) instead of requeueing it. */
    private async requeueAfterRefusal(assignment: Assignment, cause: 'reject' | 'blocking-expiry'): Promise<boolean> {
        const policy = normalizeSlaPolicy(assignment.sla);
        if (!policy) {
            await this.addAssignment(assignment);
            return false;
        }

        const record = assignment as Record<string, any>;
        const rejections = rejectionCountOf(assignment) + 1;
        record[SLA_REJECTION_COUNT_FIELD] = rejections;

        // 'keep' makes the budget measurement-only: the counter keeps
        // accumulating so stats stay honest, but the assignment is requeued.
        if (!rejectionBudgetExhausted(assignment, policy) || policy.onMaxRejections === 'keep') {
            await this.addAssignment(assignment);
            return false;
        }

        await this.applyRejectionExhaustion(assignment, policy, rejections, cause);
        return true;
    }

    /**
     * Terminal step for an assignment whose rejection budget is exhausted:
     * parked or failed per `onMaxRejections`. The caller must already have
     * removed it from the pending structures.
     */
    private async applyRejectionExhaustion(
        assignment: Assignment,
        policy: NormalizedSlaPolicy,
        rejections: number,
        cause: 'reject' | 'blocking-expiry',
    ): Promise<void> {
        const action = policy.onMaxRejections === 'fail' ? ('fail' as const) : ('park' as const);
        const now = Date.now();

        // The assignment leaves the queued/pending universe: stop every clock.
        const multi = this.redisClient
            .multi()
            .zRem(this.keys.assignmentsQueuedAt(), assignment.id)
            .zRem(this.assignmentsSlaExpiryKey, assignment.id)
            .zRem(this.scheduleNotAfterKey, assignment.id);

        if (action === 'park') {
            multi.hSet(this.keys.parkedAssignments(), assignment.id, JSON.stringify(assignment));
        } else {
            multi.hSet(
                this.completedAssignmentsKey,
                assignment.id,
                JSON.stringify({
                    ...assignment,
                    _failedAt: now,
                    _failureReason: `rejection-budget-exhausted:${cause}`,
                }),
            );
            multi.zAdd(this.completedAssignmentsAtKey, { score: now, value: assignment.id });
        }
        await multi.exec();

        this.emitAssignmentLifecycle({
            kind: 'rejectionBudgetExhausted',
            taskId: assignment.id,
            rejections,
            action,
            assignment,
            at: now,
        });

        if (action === 'park') {
            await this.bumpSlaStats(assignment.tags, { rejectionParked: 1 });
        }
    }

    /**
     * Complete an assignment with a result payload.
     * Moves the assignment from 'accepted' to 'completed' state and publishes an event
     * for workflow orchestration.
     *
     * @param userId - The user completing the assignment
     * @param assignmentId - The assignment being completed
     * @param result - Optional result payload for routing decisions
     */
    async completeAssignment(userId: string, assignmentId: string, result?: AssignmentResult): Promise<boolean> {
        await this.readyPromise;

        // Verify assignment is in accepted state
        const json = await this.redisClient.hGet(this.acceptedAssignmentsKey, assignmentId);
        if (!json) {
            throw new Error('Assignment not found in accepted state');
        }

        // Work can change hands after acceptance (`assignToUser` on accepted
        // work, or a retag that takes it back), and the person who used to
        // hold it may still have it on screen. Finishing somebody else's task
        // would delete their record, clear the wrong per-user index and
        // attribute the outcome to the wrong worker, so the holder is checked
        // rather than assumed. An entry is absent only for work accepted
        // before the owner index existed, which is left alone.
        const holderId = await this.ownerOf(assignmentId, 'accepted', json);
        if (holderId && holderId !== userId) {
            throw new Error(`Assignment is not held by this user: ${assignmentId}`);
        }

        const assignment = JSON.parse(json);
        const now = Date.now();

        // Move from accepted to completed
        const multi = this.redisClient.multi();
        multi.hDel(this.acceptedAssignmentsKey, assignmentId);
        multi.hDel(this.keys.acceptedAssignmentOwner(), assignmentId);
        multi.zRem(this.keys.userAcceptedAssignments(userId), assignmentId);
        // Clear SLA indexes (no-ops for non-SLA assignments)
        multi.zRem(this.acceptedAssignmentsExpiryKey, assignmentId);
        multi.zRem(this.assignmentsSlaExpiryKey, assignmentId);

        // Store in completed with result metadata
        const completedData = {
            ...assignment,
            _completedBy: userId,
            _completedAt: now,
            _result: result,
        };
        multi.hSet(this.completedAssignmentsKey, assignmentId, JSON.stringify(completedData));
        // Retention index: the sweep reads only entries past the window.
        multi.zAdd(this.completedAssignmentsAtKey, { score: now, value: assignmentId });
        // Finishing is activity: an offer made right after a long task must
        // not find the user already past the idle timeout.
        multi.zAdd(this.keys.userActivity(), { score: now, value: userId }, { XX: true });

        await multi.exec();

        if (json.indexOf('"sla"') !== -1) {
            await this.recordSlaComplete(json, now);
        }

        if (this.enableLearning) {
            await this.learning.applyOutcome(assignmentId, 'complete', { expectedUserId: userId });
            await this.recordLearningHandlingTime(userId, assignment, now);
        }

        // Publish workflow event if workflows are enabled
        if (this.enableWorkflows) {
            await this.publishWorkflowEvent({
                eventId: randomUUID(),
                type: 'COMPLETED',
                userId,
                assignmentId,
                timestamp: now,
                payload: result?.data,
            });
        }

        await this.clearBookingOnTerminal(assignmentId);

        this.emitAssignmentLifecycle({
            kind: 'completed',
            taskId: assignmentId,
            workerId: userId,
            completedAt: now,
        });

        return true;
    }

    /**
     * Fail an assignment explicitly (e.g., user reports inability to complete).
     *
     * @param userId - The user failing the assignment
     * @param assignmentId - The assignment being failed
     * @param reason - Optional reason for failure
     */
    async failAssignment(
        userId: string,
        assignmentId: string,
        reason?: string,
        options?: {
            /**
             * The failure was a system/platform fault, not the worker's. Under
             * multi-target learning this suppresses the negative
             * `successGivenAcceptance` label (see
             * `learningTargets.systemFaultCountsAsFailure`); the scalar reward
             * is unaffected.
             */
            systemFault?: boolean;
        },
    ): Promise<boolean> {
        await this.readyPromise;

        const json = await this.redisClient.hGet(this.acceptedAssignmentsKey, assignmentId);
        if (!json) {
            throw new Error('Assignment not found in accepted state');
        }

        // Work can change hands after acceptance (`assignToUser` on accepted
        // work, or a retag that takes it back), and the person who used to
        // hold it may still have it on screen. Finishing somebody else's task
        // would delete their record, clear the wrong per-user index and
        // attribute the outcome to the wrong worker, so the holder is checked
        // rather than assumed. An entry is absent only for work accepted
        // before the owner index existed, which is left alone.
        const holderId = await this.ownerOf(assignmentId, 'accepted', json);
        if (holderId && holderId !== userId) {
            throw new Error(`Assignment is not held by this user: ${assignmentId}`);
        }

        const assignment = JSON.parse(json);
        const now = Date.now();

        // Move from accepted to completed (with failed status)
        const multi = this.redisClient.multi();
        multi.hDel(this.acceptedAssignmentsKey, assignmentId);
        multi.hDel(this.keys.acceptedAssignmentOwner(), assignmentId);
        multi.zRem(this.keys.userAcceptedAssignments(userId), assignmentId);
        // Clear SLA indexes (no-ops for non-SLA assignments)
        multi.zRem(this.acceptedAssignmentsExpiryKey, assignmentId);
        multi.zRem(this.assignmentsSlaExpiryKey, assignmentId);

        const failedData = {
            ...assignment,
            _failedBy: userId,
            _failedAt: now,
            _failureReason: reason,
        };
        multi.hSet(this.completedAssignmentsKey, assignmentId, JSON.stringify(failedData));
        multi.zAdd(this.completedAssignmentsAtKey, { score: now, value: assignmentId });
        // Reporting a failure is activity too, unless the platform reported it.
        if (!options?.systemFault) {
            multi.zAdd(this.keys.userActivity(), { score: now, value: userId }, { XX: true });
        }

        await multi.exec();

        if (this.enableLearning) {
            await this.learning.applyOutcome(assignmentId, 'fail', {
                expectedUserId: userId,
                systemFault: options?.systemFault,
            });
        }

        // Publish workflow event if workflows are enabled
        if (this.enableWorkflows) {
            await this.publishWorkflowEvent({
                eventId: randomUUID(),
                type: 'FAILED',
                userId,
                assignmentId,
                timestamp: now,
                payload: { reason },
            });
        }

        // Every other terminal transition emits one; this one did not, so a
        // worker-reported failure was invisible to lifecycle observers (and
        // therefore to the platform's webhooks, sockets and push) even though
        // the workflow stream above heard about it.
        await this.clearBookingOnTerminal(assignmentId);

        this.emitAssignmentLifecycle({
            kind: 'failed',
            taskId: assignmentId,
            workerId: userId,
            reason,
            failedAt: now,
        });

        return true;
    }

    // ============================================================================
    // Workflow Management Methods
    // ============================================================================

    /**
     * Register a workflow definition.
     *
     * @param definition - The workflow definition to register
     */
    /**
     * Register a new workflow definition.
     */
    async registerWorkflow(definition: WorkflowDefinitionInput | WorkflowDefinition): Promise<WorkflowDefinition> {
        await this.readyPromise;
        return this.workflow.registerWorkflow(definition);
    }

    /**
     * Get a workflow definition by ID.
     */
    async getWorkflowDefinition(id: string): Promise<WorkflowDefinition | null> {
        await this.readyPromise;
        return this.workflow.getWorkflowDefinition(id);
    }

    /**
     * List all registered workflow definitions.
     */
    async listWorkflowDefinitions(): Promise<WorkflowDefinitionSummary[]> {
        await this.readyPromise;
        return this.workflow.listWorkflowDefinitions();
    }

    /**
     * Delete a workflow definition by ID. Running instances are unaffected
     * (they carry their own snapshot). Returns `false` if it did not exist.
     */
    async deleteWorkflowDefinition(id: string): Promise<boolean> {
        await this.readyPromise;
        return this.workflow.deleteWorkflowDefinition(id);
    }

    /**
     * Register and start a workflow in one call, or start an already-registered workflow by ID.
     */
    async executeWorkflow(
        workflowOrId: WorkflowDefinitionInput | WorkflowDefinition | string,
        userId: string,
        initialContext?: Record<string, any>,
    ): Promise<WorkflowInstance> {
        await this.readyPromise;

        if (typeof workflowOrId === 'string') {
            return this.workflow.startWorkflow(workflowOrId, userId, initialContext);
        }

        const definition = await this.workflow.registerWorkflow(workflowOrId);
        return this.workflow.startWorkflow(definition.id, userId, initialContext);
    }

    /**
     * Start a new workflow instance for a user.
     */
    async startWorkflow(
        workflowDefinitionId: string,
        userId: string,
        initialContext?: Record<string, any>,
    ): Promise<WorkflowInstance> {
        await this.readyPromise;
        return this.workflow.startWorkflow(workflowDefinitionId, userId, initialContext);
    }

    /**
     * Get a workflow instance by ID.
     */
    async getWorkflowInstance(instanceId: string): Promise<WorkflowInstance | null> {
        await this.readyPromise;
        return this.workflow.getWorkflowInstance(instanceId);
    }

    /**
     * Get a workflow instance with its snapshot definition.
     */
    async getWorkflowInstanceWithSnapshot(instanceId: string): Promise<WorkflowInstanceWithSnapshot | null> {
        await this.readyPromise;
        return this.workflow.getWorkflowInstanceWithSnapshot(instanceId);
    }

    /**
     * Get all active workflow instances for a user.
     */
    async getActiveWorkflowsForUser(userId: string): Promise<WorkflowInstance[]> {
        await this.readyPromise;
        return this.workflow.getActiveWorkflowsForUser(userId);
    }

    /**
     * List workflow instances (runs), newest-created first, optionally
     * filtered by status and/or workflow definition. Paginated via an opaque
     * cursor from the previous page's `nextCursor`.
     */
    async listWorkflowInstances(query?: WorkflowInstanceQuery): Promise<WorkflowInstancePage> {
        await this.readyPromise;
        return this.workflow.listWorkflowInstances(query);
    }

    /**
     * Cancel a workflow instance.
     */
    async cancelWorkflow(instanceId: string): Promise<boolean> {
        await this.readyPromise;
        return this.workflow.cancelWorkflow(instanceId);
    }

    /**
     * Active workflow runs nothing has happened to for at least `idleMs`,
     * oldest first. A step without `timeoutMs` waits for as long as its work
     * does; poll this to find runs that have waited too long (their work was
     * removed, the person they were aimed at left, nobody is eligible) and
     * decide what to do with them — `cancelWorkflow()` is the engine's only
     * intervention; restarting is a new run.
     */
    async getStalledWorkflowRuns(idleMs: number, limit?: number): Promise<WorkflowInstance[]> {
        await this.readyPromise;
        return this.workflow.listStalledWorkflowInstances(idleMs, limit);
    }

    /**
     * Complete (or fail, via `outcome.success: false`) an external step from
     * outside this process — the counterpart to the `step.ready` transition
     * delivered via `onWorkflowEvent`. Throws if the step isn't the run's
     * current step (or a pending parallel branch) or isn't an external step.
     */
    async completeWorkflowStep(
        instanceId: string,
        stepId: string,
        outcome: { success: boolean; data?: Record<string, any>; error?: string; assignmentId?: string },
    ): Promise<boolean> {
        await this.readyPromise;
        return this.workflow.completeWorkflowStep(instanceId, stepId, outcome);
    }

    /**
     * Check and process expired workflow steps.
     * Should be called periodically.
     */
    async processExpiredWorkflowSteps(): Promise<number> {
        await this.readyPromise;
        return this.workflow.processExpiredWorkflowSteps();
    }

    /**
     * Non-blocking drain of up to `maxEvents` due workflow events. Intended
     * for hosts that sweep many matcher instances periodically rather than
     * running `startOrchestrator()`'s dedicated blocking loop per instance.
     */
    async processWorkflowEvents(maxEvents?: number): Promise<number> {
        await this.readyPromise;
        return this.workflow.processWorkflowEvents(maxEvents);
    }

    /**
     * Publish a workflow event to the Redis Stream.
     */
    async publishWorkflowEvent(event: WorkflowEvent): Promise<string> {
        await this.readyPromise;
        return this.workflow.publishWorkflowEvent(event);
    }

    /**
     * Trim the workflow event stream up to the consumption frontier — every
     * entry delivered *and* acknowledged by every consumer group. Never trims
     * ahead of consumers, so no event can be lost to trimming. Runs
     * automatically after event processing and on the reclaim interval when
     * `workflowEventStreamAutoTrim` is set; callable directly otherwise.
     */
    async trimWorkflowEventStream(): Promise<number> {
        await this.readyPromise;
        return this.workflow.trimWorkflowEventStream();
    }

    /**
     * Start the workflow orchestrator.
     * This listens to the event stream and processes workflow transitions.
     */
    async startOrchestrator(): Promise<void> {
        await this.readyPromise;
        return this.workflow.startOrchestrator();
    }

    /**
     * Stop the workflow orchestrator.
     */
    async stopOrchestrator(): Promise<void> {
        await this.readyPromise;
        return this.workflow.stopOrchestrator();
    }

    /**
     * Register a machine task handler by name. Machine steps with a matching
     * machineTask.handler run through this handler; unmatched handlers fall
     * back to the executeMachineTask host hook.
     */
    registerMachineHandler(name: string, handler: MachineTaskHandler): void {
        this.workflow.registerMachineHandler(name, handler);
    }

    /**
     * Process due delayed event retries. Called automatically by the
     * orchestrator; exposed for deployments that run their own schedulers.
     */
    async drainScheduledRetries(): Promise<number> {
        await this.readyPromise;
        return this.workflow.drainScheduledRetries();
    }

    /**
     * Backfill workflow indexes (active-instance index) from records created
     * before these indexes existed. Safe to run multiple times.
     */
    async backfillWorkflowIndexes(): Promise<number> {
        await this.readyPromise;
        await this.rebuildTargetedIndex();
        return this.workflow.backfillWorkflowIndexes();
    }

    /**
     * Remove terminal workflow instances last updated more than olderThanMs
     * ago, including registry, per-user, and index entries.
     */
    async pruneWorkflowInstances(olderThanMs: number): Promise<number> {
        await this.readyPromise;
        return this.workflow.pruneWorkflowInstances(olderThanMs);
    }

    /**
     * Operational metrics for the workflow engine: active instances, retry
     * queue depth, DLQ size, and event stream statistics.
     */
    async getWorkflowMetrics(): Promise<WorkflowEngineMetrics> {
        await this.readyPromise;
        return this.workflow.getWorkflowMetrics();
    }

    /**
     * Requeue pending assignments whose response deadline elapsed, applying
     * each assignment's `EscalationPolicy` when it has one.
     *
     * Assignments without a policy take exactly the path they always did: the
     * owner loses the assignment, it returns to the open pool, and they may
     * win it again. With a policy the non-responder can be blocked, the
     * priority can climb, the tier tags can advance, and an exhausted ladder
     * can park the assignment instead of recirculating it forever.
     *
     * The wait clock (`assignmentsQueuedAt`) always survives: the requeue goes
     * through `addAssignment()`, whose `NX` keeps the original first-enqueue
     * time, so `oldestWaitingMs` measures the work item and not the tier.
     */
    async processResponseDeadlines(): Promise<EscalationSweepResult> {
        await this.readyPromise;

        const now = Date.now();
        const expiredIds = await this.redisClient.zRangeByScore(this.pendingAssignmentsExpiryKey, '-inf', now);
        let escalations = 0;
        let parked = 0;

        for (const id of expiredIds) {
            const owner = await this.redisClient.hGet(this.assignmentOwnerKey, id);
            const json = await this.redisClient.hGet(this.pendingAssignmentsKey, id);

            const assignment: Assignment | null = json ? JSON.parse(json) : null;
            const policy = assignment ? normalizeEscalationPolicy(assignment.escalation) : null;
            const slaPolicy = assignment ? normalizeSlaPolicy(assignment.sla) : null;
            // A blocking no-response expiry counts as a refusal against the
            // SLA rejection budget (same as an explicit reject). Increment
            // before escalateAssignment() spreads the object so the decision
            // carries the bumped count.
            const countsAsRefusal = Boolean(policy && policy.onNoResponse === 'block' && owner);
            if (assignment && slaPolicy && countsAsRefusal) {
                (assignment as Record<string, any>)[SLA_REJECTION_COUNT_FIELD] = rejectionCountOf(assignment) + 1;
            }
            const decision = assignment && policy ? escalateAssignment(assignment, policy) : null;

            const multi = this.redisClient.multi();
            if (owner) {
                multi.sRem(this.keys.userAssignments(owner), `assignment:${id}`);
                // A blocking policy treats "never answered" as a soft rejection,
                // reusing the same rejected set an explicit reject writes to —
                // so the requeue cannot land back on the non-responder, and
                // decision traces already explain it as `rejectedPreviously`.
                if (decision?.blockPreviousOwner) multi.sAdd(this.keys.userRejected(owner), id);
                else if (assignment) {
                    // Not blocked, but not asked again immediately either: the
                    // offer rests. Without this the requeue below lands back on
                    // the same person on the very next pass, which for work
                    // with a single eligible worker is an endless re-offer loop
                    // — one decision trace, and one "offered" row in any host
                    // UI, every deadline for as long as the task lives.
                    //
                    // Guarded on `assignment`: a null here means the record was
                    // removed or accepted between the index read and ours, and
                    // there is nothing left to rest from.
                    const cooldownMs = offerCooldownMsFor(assignment, this.offerCooldownMs);
                    if (cooldownMs > 0) {
                        const cooldownKey = this.keys.userOfferCooldown(owner);
                        // Elapsed entries go first so the set never grows past
                        // what is still in force. No key TTL, deliberately: a
                        // per-key expiry set from *this* cooldown would cut short
                        // any longer one the same user is already serving, and
                        // per-entry expiry is exactly what the score is. An
                        // empty zset deletes itself, and removeUser drops the
                        // key — the same lifetime the rejected set has.
                        multi.zRemRangeByScore(cooldownKey, '-inf', now);
                        multi.zAdd(cooldownKey, { score: now + cooldownMs, value: id });
                    }
                }
            }
            multi.hDel(this.pendingAssignmentsKey, id);
            multi.zRem(this.pendingAssignmentsExpiryKey, id);
            multi.hDel(this.assignmentOwnerKey, id);
            const replies = (await multi.exec()) as unknown[];

            // Claim gate: the pending record's removal is what makes this lapse
            // ours. Two replicas sweeping at once both read the record, but
            // only one deletes it — the other must not requeue the work a
            // second time or report the lapse twice. (Everything written above
            // is the same for both, so the loser's writes change nothing.) A record
            // that was already gone when read is somebody else's too.
            if (Number(replies[replies.length - 3]) === 0) continue;

            this.emitAssignmentLifecycle({
                kind: 'expired',
                taskId: id,
                workerId: owner ?? null,
                expiredAt: now,
            });

            if (assignment && slaPolicy) {
                await this.bumpSlaStats(assignment.tags, { acceptanceBreaches: 1 });
            }

            if (this.enableLearning) {
                await this.learning.applyOutcome(id, 'expire', { expectedUserId: owner ?? undefined });
            }

            // Tell a workflow whose step this is that the offer lapsed. Most
            // lapses requeue the work — ordinary matching, which must not fail
            // the step (the step's own timeoutMs is the workflow's clock), so
            // the event says `requeued`. Only work that leaves matching here
            // (parked, or failed on an exhausted rejection budget) reaches
            // the step's failure/escalation path. A null record was taken by
            // a concurrent transition that reports itself, so nothing is sent.
            let lapseEvent: WorkflowEvent | null = null;
            if (this.enableWorkflows && owner && assignment) {
                const leavesMatching =
                    Boolean(
                        slaPolicy &&
                            countsAsRefusal &&
                            rejectionBudgetExhausted(assignment, slaPolicy) &&
                            slaPolicy.onMaxRejections !== 'keep',
                    ) ||
                    Boolean(decision?.exhausted && decision.onExhausted === 'park') ||
                    // A step aimed at one named person whose lapse just barred
                    // that person can never reach them again.
                    Boolean(decision?.blockPreviousOwner && assignment._targetUserId === owner);
                lapseEvent = {
                    eventId: randomUUID(),
                    type: 'EXPIRED',
                    userId: owner,
                    assignmentId: id,
                    timestamp: now,
                    payload: leavesMatching ? undefined : { requeued: true },
                };
            }

            if (!assignment) continue;

            // Requeue, escalate or park first; the workflow hears about the
            // lapse only once the work is where it is going. Published before,
            // a step failing on the lapse removed its work and this sweep then
            // put it straight back — live work for a step that had moved on.
            const settle = async (): Promise<void> => {
                // The SLA rejection budget outranks the escalation ladder: once
                // nobody will take the work, tier hops are moot.
                if (
                    slaPolicy &&
                    countsAsRefusal &&
                    rejectionBudgetExhausted(assignment, slaPolicy) &&
                    slaPolicy.onMaxRejections !== 'keep'
                ) {
                    await this.applyRejectionExhaustion(
                        assignment,
                        slaPolicy,
                        rejectionCountOf(assignment),
                        'blocking-expiry',
                    );
                    return;
                }

                if (decision && decision.exhausted) {
                    this.emitAssignmentLifecycle({
                        kind: 'escalationExhausted',
                        taskId: id,
                        level: decision.level,
                        parked: decision.onExhausted === 'park',
                        at: now,
                    });
                    if (decision.onExhausted === 'park') {
                        // Held out of matching entirely: no requeue, and the wait
                        // clock is cleared so a parked item stops inflating
                        // oldestWaitingMs for work that is still winnable.
                        await this.redisClient
                            .multi()
                            .hSet(this.keys.parkedAssignments(), id, JSON.stringify(assignment))
                            .zRem(this.keys.assignmentsQueuedAt(), id)
                            .zRem(this.scheduleNotAfterKey, id)
                            .exec();
                        parked++;
                        return;
                    }
                    await this.addAssignment(assignment);
                    return;
                }

                if (decision) {
                    await this.addAssignment(decision.assignment);
                    escalations++;
                    this.emitAssignmentLifecycle({
                        kind: 'escalated',
                        taskId: id,
                        fromWorkerId: owner ?? null,
                        level: decision.level,
                        blockedPreviousOwner: decision.blockPreviousOwner && Boolean(owner),
                        reason: 'no-response',
                        escalatedAt: now,
                    });
                    return;
                }

                await this.addAssignment(assignment);
            };
            try {
                await settle();
            } finally {
                // Even if the requeue throws: the pending record is already
                // gone, so this is the only chance to tell the run.
                if (lapseEvent) await this.workflow.publishWorkflowEvent(lapseEvent);
            }
        }

        return { expired: expiredIds.length, escalations, parked };
    }

    /**
     * Backwards-compatible alias of `processResponseDeadlines()` returning
     * only the number of expired assignments.
     */
    async processExpiredMatches(): Promise<number> {
        const { expired } = await this.processResponseDeadlines();
        return expired;
    }

    /**
     * Sweep accepted assignments whose completion deadline
     * (`sla.completeWithinMs`, measured from accept) has elapsed.
     *
     * Each breached entry is removed from the deadline index before the
     * action runs, so a breach fires exactly once: a `'notify'` breach does
     * not re-fire every tick, and a `'requeue'`d assignment only gets a
     * fresh completion clock on its next accept.
     */
    async processCompletionDeadlines(): Promise<CompletionDeadlineSweepResult> {
        await this.readyPromise;

        const now = Date.now();
        const breachedIds = await this.redisClient.zRangeByScore(this.acceptedAssignmentsExpiryKey, '-inf', now);
        let breached = 0;

        for (const id of breachedIds) {
            const json = await this.redisClient.hGet(this.acceptedAssignmentsKey, id);
            // Fire-once: drop the index entry first. If the assignment is
            // gone (completed/failed/removed between the zRange and now)
            // there is nothing to do.
            await this.redisClient.zRem(this.acceptedAssignmentsExpiryKey, id);
            if (!json) continue;

            const assignment: Assignment = JSON.parse(json);
            const policy = normalizeSlaPolicy(assignment.sla);
            if (!policy) continue;
            breached++;

            const record = assignment as Record<string, any>;
            const workerId = (record[SLA_ACCEPTED_BY_FIELD] as string | undefined) ?? null;
            const action = policy.onCompletionBreach;

            this.emitAssignmentLifecycle({
                kind: 'completionBreached',
                taskId: id,
                workerId,
                action,
                assignment,
                at: now,
            });
            await this.bumpSlaStats(assignment.tags, { completionBreaches: 1 });

            if (this.enableLearning) {
                await this.learning.applyOutcome(id, action === 'fail' ? 'fail' : 'expire', {
                    expectedUserId: workerId ?? undefined,
                });
            }

            if (action === 'notify') {
                // Worker keeps the assignment; the event + learning outcome
                // above are the whole breach response.
                continue;
            }

            if (action === 'requeue') {
                const multi = this.redisClient.multi().hDel(this.acceptedAssignmentsKey, id);
                if (workerId) {
                    multi.sAdd(this.keys.userRejected(workerId), id);
                    multi.zRem(this.keys.userAcceptedAssignments(workerId), id);
                }
                await multi.exec();
                // The JSON still carries _enqueuedAt, so the freshness TTL
                // keeps ticking across the requeue. A requeue after a
                // completion breach is not a refusal: _rejectionCount is
                // untouched.
                await this.addAssignment(assignment);
                continue;
            }

            if (action === 'fail') {
                const multi = this.redisClient
                    .multi()
                    .hDel(this.acceptedAssignmentsKey, id)
                    .hSet(
                        this.completedAssignmentsKey,
                        id,
                        JSON.stringify({
                            ...assignment,
                            _failedBy: workerId,
                            _failedAt: now,
                            _failureReason: 'completion-sla-breach',
                        }),
                    )
                    .zAdd(this.completedAssignmentsAtKey, { score: now, value: id })
                    // Terminal: the freshness TTL no longer applies.
                    .zRem(this.assignmentsSlaExpiryKey, id);
                if (workerId) multi.zRem(this.keys.userAcceptedAssignments(workerId), id);
                await multi.exec();
                continue;
            }

            // 'park'
            const parkMulti = this.redisClient
                .multi()
                .hDel(this.acceptedAssignmentsKey, id)
                .hSet(this.keys.parkedAssignments(), id, JSON.stringify(assignment))
                .zRem(this.assignmentsSlaExpiryKey, id);
            if (workerId) parkMulti.zRem(this.keys.userAcceptedAssignments(workerId), id);
            await parkMulti.exec();
        }

        return { breached };
    }

    /**
     * Sweep assignments whose freshness TTL (`sla.expireAfterMs`, measured
     * from first enqueue) has elapsed. Applies in every state — queued,
     * pending, accepted — because stale work is stale regardless of who
     * holds it.
     */
    async processSlaExpiries(): Promise<SlaExpirySweepResult> {
        await this.readyPromise;

        const now = Date.now();
        const expiredIds = await this.redisClient.zRangeByScore(this.assignmentsSlaExpiryKey, '-inf', now);
        let expired = 0;

        for (const id of expiredIds) {
            // Locate the current store: pending (with owner), accepted, or queued.
            const [pendingJson, acceptedJson, queuedJson] = await Promise.all([
                this.redisClient.hGet(this.pendingAssignmentsKey, id),
                this.redisClient.hGet(this.acceptedAssignmentsKey, id),
                this.redisClient.hGet(this.assignmentsRefKey, id),
            ]);
            const json = pendingJson ?? acceptedJson ?? queuedJson;

            // Stale index entry (already completed/failed/removed): just clean it.
            if (!json) {
                await this.redisClient.zRem(this.assignmentsSlaExpiryKey, id);
                continue;
            }

            const assignment: Assignment = JSON.parse(json);
            const policy = normalizeSlaPolicy(assignment.sla);
            if (!policy || policy.expireAfterMs === undefined) {
                await this.redisClient.zRem(this.assignmentsSlaExpiryKey, id);
                continue;
            }

            const ownerId = pendingJson
                ? await this.redisClient.hGet(this.assignmentOwnerKey, id)
                : (((assignment as Record<string, any>)[SLA_ACCEPTED_BY_FIELD] as string | undefined) ?? null);
            const action = policy.onExpire;
            expired++;

            if (action === 'park') {
                await this.redisClient.hSet(this.keys.parkedAssignments(), id, JSON.stringify(assignment));
            }

            // Remove from whichever store it occupies, with full index cleanup.
            if (pendingJson) {
                const multi = this.redisClient.multi();
                if (ownerId) multi.sRem(this.keys.userAssignments(ownerId), `assignment:${id}`);
                multi.hDel(this.pendingAssignmentsKey, id);
                multi.zRem(this.pendingAssignmentsExpiryKey, id);
                multi.hDel(this.assignmentOwnerKey, id);
                multi.zRem(this.assignmentsSlaExpiryKey, id);
                multi.zRem(this.scheduleNotAfterKey, id);
                // Leaving the queued/pending universe: the wait clock stops.
                multi.zRem(this.keys.assignmentsQueuedAt(), id);
                await multi.exec();
            } else if (acceptedJson) {
                const multi = this.redisClient
                    .multi()
                    .hDel(this.acceptedAssignmentsKey, id)
                    .zRem(this.acceptedAssignmentsExpiryKey, id)
                    .zRem(this.assignmentsSlaExpiryKey, id);
                if (ownerId) multi.zRem(this.keys.userAcceptedAssignments(ownerId), id);
                await multi.exec();
            } else {
                // Queued: full index cleanup via removeAssignment (also zRems
                // the SLA expiry index).
                await this.removeAssignment(id);
            }

            this.emitAssignmentLifecycle({
                kind: 'slaExpired',
                taskId: id,
                ownerId,
                action,
                // Emitted after the removal above, so this snapshot is the only
                // remaining copy on the 'drop' path.
                assignment,
                at: now,
            });
            await this.bumpSlaStats(assignment.tags, { ttlExpiries: 1 });

            if (this.enableLearning) {
                // A freshness TTL running out is the system aging work out,
                // not the worker declining or failing it.
                await this.learning.applyOutcome(id, 'expire', {
                    expectedUserId: ownerId ?? undefined,
                    systemFault: true,
                });
            }
        }

        return { expired };
    }

    /**
     * Sweep the schedule clocks: close offer windows (`schedule.notAfter`)
     * that elapsed while un-accepted, then enqueue held assignments whose
     * `notBefore` arrived. Misses run first so an assignment whose whole
     * window is already past parks/drops directly instead of transiting the
     * queue. Each zset entry fires once: the zRem claim makes concurrent
     * replicas skip entries another sweep already took.
     */
    async processScheduledAssignments(): Promise<ScheduleSweepResult> {
        await this.readyPromise;
        const now = Date.now();
        let activated = 0;
        let missed = 0;

        const missedIds = await this.redisClient.zRangeByScore(this.scheduleNotAfterKey, '-inf', now);
        for (const id of missedIds) {
            const claimed = await this.redisClient.zRem(this.scheduleNotAfterKey, id);
            if (!claimed) continue;

            // Locate the un-accepted store the assignment occupies. Anything
            // else (accepted, parked, completed, removed) means the offer
            // clock is dead and the claim above was the whole cleanup.
            const [scheduledJson, queuedJson, pendingJson] = await Promise.all([
                this.redisClient.hGet(this.scheduledAssignmentsKey, id),
                this.redisClient.hGet(this.assignmentsRefKey, id),
                this.redisClient.hGet(this.pendingAssignmentsKey, id),
            ]);
            const json = scheduledJson ?? queuedJson ?? pendingJson;
            if (!json) continue;

            const assignment: Assignment = JSON.parse(json);
            const policy = normalizeSchedulePolicy(assignment.schedule);
            if (!policy || policy.notAfter === undefined) continue;

            const state: 'scheduled' | 'queued' | 'pending' = scheduledJson
                ? 'scheduled'
                : queuedJson
                  ? 'queued'
                  : 'pending';
            const ownerId = pendingJson ? ((await this.redisClient.hGet(this.assignmentOwnerKey, id)) ?? null) : null;
            const action = policy.onMiss;
            missed++;

            if (action === 'park') {
                await this.redisClient.hSet(this.keys.parkedAssignments(), id, JSON.stringify(assignment));
            }

            if (scheduledJson) {
                await this.redisClient
                    .multi()
                    .hDel(this.scheduledAssignmentsKey, id)
                    .zRem(this.scheduledActivateAtKey, id)
                    .exec();
            } else if (pendingJson) {
                const multi = this.redisClient.multi();
                if (ownerId) multi.sRem(this.keys.userAssignments(ownerId), `assignment:${id}`);
                multi.hDel(this.pendingAssignmentsKey, id);
                multi.zRem(this.pendingAssignmentsExpiryKey, id);
                multi.hDel(this.assignmentOwnerKey, id);
                multi.zRem(this.assignmentsSlaExpiryKey, id);
                // Leaving the queued/pending universe: the wait clock stops.
                multi.zRem(this.keys.assignmentsQueuedAt(), id);
                await multi.exec();
            } else {
                // Queued: full index cleanup via removeAssignment.
                await this.removeAssignment(id);
            }

            this.emitAssignmentLifecycle({
                kind: 'scheduleMissed',
                taskId: id,
                ownerId,
                state,
                action,
                // Emitted after the removal above, so this snapshot is the only
                // remaining copy on the 'drop' path.
                assignment,
                at: now,
            });
            await this.bumpSlaStats(assignment.tags, { scheduleMisses: 1 });

            if (this.enableLearning) {
                // The offer window closed; nobody declined anything.
                await this.learning.applyOutcome(id, 'expire', {
                    expectedUserId: ownerId ?? undefined,
                    systemFault: true,
                });
            }
        }

        const dueIds = await this.redisClient.zRangeByScore(this.scheduledActivateAtKey, '-inf', now);
        for (const id of dueIds) {
            const claimed = await this.redisClient.zRem(this.scheduledActivateAtKey, id);
            if (!claimed) continue;
            const json = await this.redisClient.hGet(this.scheduledAssignmentsKey, id);
            // Force-assigned or removed since the range read.
            if (!json) continue;
            // A due notBefore falls straight through addAssignment's hold
            // guard into the normal enqueue, which also clears the scheduled
            // hash atomically with the queued write.
            const slot = slotFromJson(json);
            const booking = slot ? await this.getSlotBooking(id) : null;
            try {
                await this.addAssignment(JSON.parse(json));
            } catch (err) {
                // The zRem claim already consumed the only trigger; without
                // restoring it, a failed enqueue strands the assignment in the
                // scheduled store forever (nothing re-examines it).
                await this.redisClient.zAdd(this.scheduledActivateAtKey, { score: now, value: id });
                throw err;
            }
            activated++;
            this.emitAssignmentLifecycle({ kind: 'scheduleActivated', taskId: id, at: now });

            if (slot) {
                // The appointment has arrived. A booked one goes to the person
                // it was booked to, as a pending offer — never as an
                // acceptance, because they have not said yes to anything yet.
                // `force` is right here: the booking cleared every guardrail
                // when it was made, and refusing now on a backlog count would
                // strand an appointment somebody is expecting.
                if (booking) {
                    try {
                        await this.assignToUser(id, booking.userId, { force: true });
                    } catch (err) {
                        // The holder vanished (removed, or the task was taken
                        // by something else between the enqueue and here).
                        // The work is queued and matchable, which is the
                        // honest fallback; the stale reservation is not.
                        await this.releaseSlotBooking(id, 'operator', (err as Error)?.message);
                    }
                } else {
                    // Nobody booked it in time. `'queue'` leaves it in the open
                    // pool it was just enqueued into — the appointment is
                    // simply being staffed late — while park and drop mirror
                    // `schedule.onMiss`.
                    const unbooked = slot.onUnbooked;
                    if (unbooked === 'park') {
                        await this.redisClient.hSet(this.keys.parkedAssignments(), id, json);
                        await this.removeAssignment(id);
                    } else if (unbooked === 'drop') {
                        await this.removeAssignment(id);
                    }
                    await this.redisClient.zRem(this.slotBookingDueAtKey, id);
                }
            }
        }

        return { activated, missed };
    }

    // ============================================================================
    // Slots and bookings — reserving a worker's time ahead of the work
    // ============================================================================

    /**
     * Run the booking script, reloading it if Redis has forgotten it.
     *
     * The script is the only place a reservation is written, so a NOSCRIPT
     * after a Redis restart must be answered with a reload rather than a
     * fallback: a non-atomic path here would be a second claim gate, and two
     * gates on one resource is how the same hour gets booked twice.
     */
    private async runBookSlot(keys: string[], args: string[]): Promise<string[]> {
        if (!this.bookSlotSha) this.bookSlotSha = await this.redisClient.scriptLoad(BOOK_SLOT_LUA);
        try {
            return (await this.redisClient.evalSha(this.bookSlotSha, { keys, arguments: args })) as string[];
        } catch (err) {
            if (!String((err as Error).message).includes('NOSCRIPT')) throw err;
            this.bookSlotSha = await this.redisClient.scriptLoad(BOOK_SLOT_LUA);
            return (await this.redisClient.evalSha(this.bookSlotSha, { keys, arguments: args })) as string[];
        }
    }

    /** The slot of an assignment currently held in the scheduled store. */
    private async loadSlottedAssignment(
        assignmentId: string,
    ): Promise<{ assignment: Assignment; slot: NormalizedSlot } | null> {
        const json = await this.redisClient.hGet(this.scheduledAssignmentsKey, assignmentId);
        if (!json) return null;
        const slot = slotFromJson(json);
        if (!slot) return null;
        return { assignment: JSON.parse(json) as Assignment, slot };
    }

    /**
     * Reserve a worker for a slotted assignment.
     *
     * A reservation is not an offer and not an acceptance: it holds the hour
     * against anything else landing on it and it puts the job on the worker's
     * calendar, but it occupies no backlog place and starts no clock. That is
     * what keeps `accepted` meaning "I am working on this" — a fortnight of
     * booked appointments must not fill somebody's backlog cap, and a
     * completion deadline must not run against work that has not started.
     *
     * The clash probe and the write happen inside one Lua script, because
     * checking and then writing lets two callers both book the same hour.
     *
     * `force` skips the caller's `blocked` availability — a planner overriding
     * an absence is a human decision about one job. It never skips the overlap
     * rule: double-booking one person at 14:00 is a data error, not a
     * judgement call.
     */
    async bookSlot(
        assignmentId: string,
        userId: string,
        options?: { force?: boolean; source?: 'sweep' | 'manual' },
    ): Promise<{ booked: true; booking: SlotBooking } | { booked: false; refusal: SlotBookingRefusal }> {
        await this.readyPromise;

        const userJson = await this.redisClient.hGet(this.usersKey, userId);
        if (!userJson) throw new Error(`User not found: ${userId}`);

        const held = await this.loadSlottedAssignment(assignmentId);
        if (!held) throw new Error(`Assignment is not a slotted assignment awaiting its slot: ${assignmentId}`);

        const { slot } = held;
        const availability = (await this.loadSlotAvailability([userId], slot.startAt, slotEndsAt(slot))).get(userId);
        return this.reserveSlot(assignmentId, userId, slot, availability, options);
    }

    /**
     * The reservation itself, given availability already in hand.
     *
     * Split from `bookSlot` so the sweep can book from the one availability
     * read it made for the whole pass, rather than asking the host again per
     * candidate — the per-candidate round trip every other sweep in this
     * class is careful not to make.
     */
    private async reserveSlot(
        assignmentId: string,
        userId: string,
        slot: NormalizedSlot,
        availability: SlotAvailability | undefined,
        options?: { force?: boolean; source?: 'sweep' | 'manual' },
    ): Promise<{ booked: true; booking: SlotBooking } | { booked: false; refusal: SlotBookingRefusal }> {
        const startAt = slot.startAt;
        const endAt = slotEndsAt(slot);
        const source = options?.source ?? 'manual';

        const blocking = AssignmentMatcher.coversSlot(availability?.blocked, startAt, endAt);
        if (!options?.force && blocking.length > 0) {
            return { booked: false, refusal: { reason: 'unavailable', detail: blocking[0].reason } };
        }
        const soft = AssignmentMatcher.coversSlot(availability?.warnings, startAt, endAt);
        const warnings = soft.length > 0 ? soft : undefined;

        const booking: SlotBooking = {
            assignmentId,
            userId,
            startAt,
            endAt,
            bookedAt: Date.now(),
            source,
            ...(warnings ? { warnings } : {}),
        };

        const result = await this.runBookSlot(
            [this.slotBookingsKey, this.bookingSpansKey, this.keys.userBookings(userId)],
            [assignmentId, String(startAt), String(endAt), String(this.maxSlotSpanMs), JSON.stringify(booking)],
        );

        if (result[0] === 'already-booked') {
            return { booked: false, refusal: { reason: 'already-booked', holderId: result[1] } };
        }
        if (result[0] === 'clash') {
            return { booked: false, refusal: { reason: 'clash', clashingAssignmentId: result[1] } };
        }

        // The slot is spoken for; it no longer needs re-examining by the sweep.
        await this.redisClient.zRem(this.slotBookingDueAtKey, assignmentId);
        this.emitAssignmentLifecycle({
            kind: 'slotBooked',
            taskId: assignmentId,
            workerId: userId,
            startAt,
            endAt,
            source,
            ...(warnings ? { warnings } : {}),
            at: booking.bookedAt,
        });
        return { booked: true, booking };
    }

    /** The booking held against an assignment, if any. */
    async getSlotBooking(assignmentId: string): Promise<SlotBooking | null> {
        await this.readyPromise;
        const json = await this.redisClient.hGet(this.slotBookingsKey, assignmentId);
        if (!json) return null;
        try {
            return JSON.parse(json) as SlotBooking;
        } catch {
            return null;
        }
    }

    /**
     * Drop a reservation, leaving the assignment slotted but unbooked.
     *
     * Every terminal path calls this with `'terminal'` — the same rule the
     * wait clock and the SLA indexes carry, and for the same reason: a booking
     * row nobody clears goes on blocking that worker's 14:00 forever.
     */
    async releaseSlotBooking(
        assignmentId: string,
        reason: 'hand-back' | 'operator' | 'terminal' = 'operator',
        detail?: string,
    ): Promise<SlotBooking | null> {
        await this.readyPromise;
        const booking = await this.getSlotBooking(assignmentId);
        if (!booking) return null;

        const multi = this.redisClient
            .multi()
            .hDel(this.slotBookingsKey, assignmentId)
            .hDel(this.bookingSpansKey, assignmentId)
            .zRem(this.keys.userBookings(booking.userId), assignmentId);
        // A released booking goes back to the sweep, unless the task is over.
        if (reason !== 'terminal') {
            multi.zAdd(this.slotBookingDueAtKey, { score: Date.now(), value: assignmentId });
        } else {
            multi.zRem(this.slotBookingDueAtKey, assignmentId);
        }
        await multi.exec();

        this.emitAssignmentLifecycle({
            kind: 'slotBookingReleased',
            taskId: assignmentId,
            workerId: booking.userId,
            reason,
            ...(detail ? { detail } : {}),
            at: Date.now(),
        });
        return booking;
    }

    /**
     * The worker raising a problem with an appointment booked onto them.
     *
     * They cannot *decline* it — the planner's decision stands, which is what
     * makes a published calendar worth trusting — but saying "not me" is not
     * declining, and a booking nobody will honour is worse than an unbooked
     * slot. The reservation is dropped and the worker is added to the
     * assignment's rejected set, so the next sweep cannot hand it straight
     * back to them.
     */
    async handBackBooking(assignmentId: string, userId: string, reason?: string): Promise<SlotBooking | null> {
        await this.readyPromise;
        const booking = await this.getSlotBooking(assignmentId);
        if (!booking) return null;
        if (booking.userId !== userId) {
            throw new Error(`Assignment ${assignmentId} is not booked to ${userId}`);
        }
        await this.redisClient.sAdd(this.keys.userRejected(userId), assignmentId);
        return this.releaseSlotBooking(assignmentId, 'hand-back', reason);
    }

    /**
     * Bookings overlapping a window — the calendar read.
     *
     * Half-open on both sides: a booking that ends exactly at `from` or starts
     * exactly at `to` is outside the window, matching the overlap rule so a
     * day view and the clash probe cannot disagree about what "that day"
     * contains.
     */
    async getBookings(query: { from: number; to: number; userId?: string }): Promise<SlotBooking[]> {
        await this.readyPromise;
        const { from, to, userId } = query;

        let ids: string[];
        if (userId) {
            // Reach back a full slot span: a booking that started before the
            // window can still be running inside it.
            ids = await this.redisClient.zRangeByScore(
                this.keys.userBookings(userId),
                Math.max(0, from - this.maxSlotSpanMs),
                `(${to}` as unknown as number,
            );
        } else {
            ids = await this.redisClient.hKeys(this.slotBookingsKey);
        }
        if (ids.length === 0) return [];

        const records = await this.redisClient.hmGet(this.slotBookingsKey, ids);
        const bookings: SlotBooking[] = [];
        for (const json of records) {
            if (!json) continue;
            try {
                const booking = JSON.parse(json) as SlotBooking;
                if (booking.startAt < to && booking.endAt > from) bookings.push(booking);
            } catch {
                // A corrupt row is not worth failing a calendar read over.
            }
        }
        bookings.sort((a, b) => a.startAt - b.startAt);
        return bookings;
    }

    /** Availability for a set of workers, as one batched call into the host. */
    private async loadSlotAvailability(
        userIds: string[],
        from: number,
        to: number,
    ): Promise<Map<string, SlotAvailability>> {
        const byUser = new Map<string, SlotAvailability>();
        if (!this.slotAvailability || userIds.length === 0) return byUser;
        // The host's availability source being down is not a reason to book
        // over somebody's leave: an error here propagates, the sweep restores
        // its index entry and books nobody this pass.
        for (const row of await this.slotAvailability(userIds, from, to)) byUser.set(row.userId, row);
        return byUser;
    }

    /**
     * Drop any reservation a task still carries as it reaches a terminal
     * state. Complete and fail do not go through `removeAssignment`, so
     * without this the worker's calendar keeps an appointment for work that
     * is over, and the hour stays blocked against anything else.
     */
    private async clearBookingOnTerminal(assignmentId: string): Promise<void> {
        const booking = AssignmentMatcher.parseBooking(await this.redisClient.hGet(this.slotBookingsKey, assignmentId));
        if (!booking) return;
        await this.redisClient
            .multi()
            .hDel(this.slotBookingsKey, assignmentId)
            .hDel(this.bookingSpansKey, assignmentId)
            .zRem(this.slotBookingDueAtKey, assignmentId)
            .zRem(this.keys.userBookings(booking.userId), assignmentId)
            .exec();
        this.emitAssignmentLifecycle({
            kind: 'slotBookingReleased',
            taskId: assignmentId,
            workerId: booking.userId,
            reason: 'terminal',
            at: Date.now(),
        });
    }

    private static parseBooking(json: string | null | undefined): SlotBooking | null {
        if (!json) return null;
        try {
            return JSON.parse(json) as SlotBooking;
        } catch {
            return null;
        }
    }

    private static coversSlot(
        intervals: { from: number; to: number; reason: string }[] | undefined,
        startAt: number,
        endAt: number,
    ): { from: number; to: number; reason: string }[] {
        if (!intervals) return [];
        return intervals.filter((interval) => interval.from < endAt && interval.to > startAt);
    }

    /**
     * Who could take this appointment, best first.
     *
     * Ranking goes through the same `evaluateCandidateForAssignment` that
     * `explainMatch` uses, so routing weights, wildcards, zero-weight vetoes,
     * skill thresholds, CIDR and geo all apply. A second, smaller copy of the
     * judgement is how a booking and an explain start disagreeing.
     *
     * Two deliberate departures from live matching: backlog is not counted,
     * because a reservation takes no backlog place and somebody swamped today
     * may be the right person for next Thursday; and a pause is not counted
     * either, for the same reason — being away from the queue now says nothing
     * about a fortnight out.
     */
    async rankSlotCandidates(assignmentId: string): Promise<SlotCandidate[]> {
        await this.readyPromise;

        const held = await this.loadSlottedAssignment(assignmentId);
        if (!held) throw new Error(`Assignment is not a slotted assignment awaiting its slot: ${assignmentId}`);
        const { assignment, slot } = held;

        const users = await this.loadUsers();
        if (users.length === 0) return [];
        const pass = await this.loadBookingPass(users, slot.startAt, slotEndsAt(slot));
        return this.rankForSlot(assignment, slot, users, pass);
    }

    /** Every user, parsed once. */
    private async loadUsers(): Promise<User[]> {
        const all = await this.redisClient.hGetAll(this.usersKey);
        return Object.values(all).map((json) => JSON.parse(json as string));
    }

    /**
     * What one booking pass reads once and every slot in it shares: the
     * host's availability over the whole window, and the learning model.
     */
    private async loadBookingPass(
        users: User[],
        from: number,
        to: number,
    ): Promise<{ availability: Map<string, SlotAvailability>; modelWeights: Record<string, string> | undefined }> {
        const [availability, modelWeights] = await Promise.all([
            this.loadSlotAvailability(
                users.map((user) => user.id),
                from,
                to,
            ),
            this.enableLearning ? this.learning.getModel() : Promise.resolve(undefined),
        ]);
        return { availability, modelWeights };
    }

    private async rankForSlot(
        assignment: Assignment,
        slot: NormalizedSlot,
        users: User[],
        pass: { availability: Map<string, SlotAvailability>; modelWeights: Record<string, string> | undefined },
    ): Promise<SlotCandidate[]> {
        const assignmentId = assignment.id;
        const startAt = slot.startAt;
        const endAt = slotEndsAt(slot);
        const { availability, modelWeights } = pass;
        const tagsCsv = assignment.tags.join(',');
        const basePriority = assignment.priority ?? 0;

        const rejected = await Promise.all(
            users.map((user) => this.redisClient.sIsMember(this.keys.userRejected(user.id), assignmentId)),
        );
        const busy = await Promise.all(users.map((user) => this.findSlotClash(user.id, assignmentId, startAt, endAt)));

        const candidates: SlotCandidate[] = [];
        for (const [index, user] of users.entries()) {
            const trace = await this.evaluateCandidateForAssignment(user, assignment, tagsCsv, basePriority, modelWeights, {
                assignmentId,
                isRejected: Boolean(rejected[index]),
                backlog: 0,
                isPaused: false,
            });
            const blocked = AssignmentMatcher.coversSlot(availability.get(user.id)?.blocked, startAt, endAt);
            const warnings = AssignmentMatcher.coversSlot(availability.get(user.id)?.warnings, startAt, endAt);
            const clashingAssignmentId = busy[index];
            candidates.push({
                userId: user.id,
                score: trace.score,
                effectivePriority: trace.effectivePriority,
                bookable: trace.eligible && blocked.length === 0 && clashingAssignmentId === null,
                reasons: trace.reasons,
                ...(clashingAssignmentId ? { clashingAssignmentId } : {}),
                ...(blocked.length > 0 ? { blocked } : {}),
                ...(warnings.length > 0 ? { warnings } : {}),
            });
        }
        candidates.sort(
            (a, b) =>
                Number(b.bookable) - Number(a.bookable) ||
                b.effectivePriority - a.effectivePriority ||
                b.score - a.score ||
                a.userId.localeCompare(b.userId),
        );
        return candidates;
    }

    /**
     * The id of a booking already on this worker that overlaps the window, or
     * null. Read-only: the authoritative answer is the Lua script's, this one
     * exists so the planner sees the clash before trying.
     */
    private async findSlotClash(
        userId: string,
        assignmentId: string,
        startAt: number,
        endAt: number,
    ): Promise<string | null> {
        const ids = await this.redisClient.zRangeByScore(
            this.keys.userBookings(userId),
            Math.max(0, startAt - this.maxSlotSpanMs),
            `(${endAt}` as unknown as number,
        );
        const others = ids.filter((id) => id !== assignmentId);
        if (others.length === 0) return null;
        const spans = await this.redisClient.hmGet(this.bookingSpansKey, others);
        for (const [index, span] of spans.entries()) {
            if (!span) continue;
            const separator = span.indexOf(':');
            if (separator === -1) continue;
            const otherEnd = Number(span.slice(separator + 1));
            if (Number.isFinite(otherEnd) && otherEnd > startAt) return others[index];
        }
        return null;
    }

    /**
     * Sweep the booking clocks: reserve a worker for every slotted assignment
     * whose book-ahead window has opened.
     *
     * Runs before `processScheduledAssignments()` so a slot booked in this
     * pass is activated onto its holder in the same pass when its start has
     * already arrived. Each zset entry fires once — the `zRem` claim makes
     * concurrent replicas skip entries another sweep already took — and a slot
     * nobody can take is re-indexed `slotBookingRetryMs` out, so it books
     * itself once a clashing job moves or an absence is cancelled.
     *
     * The sweep commits no learning decision and consumes no learned
     * re-ranking, for the same reason `assignToUser` does not: nobody was
     * offered anything and nobody chose.
     */
    async processSlotBookings(): Promise<BookingSweepResult> {
        await this.readyPromise;
        const now = Date.now();
        let booked = 0;
        let unfillable = 0;

        const dueIds = await this.redisClient.zRangeByScore(this.slotBookingDueAtKey, '-inf', now);
        if (dueIds.length === 0) return { booked, unfillable };

        // Claim first, then read once for the whole pass: the host is asked
        // for availability one time over the union of every due slot, not once
        // per slot and again per candidate. Claims that turn out to be stale
        // (activated, removed, already booked) are simply dropped.
        const due: { id: string; assignment: Assignment; slot: NormalizedSlot }[] = [];
        for (const id of dueIds) {
            const claimed = await this.redisClient.zRem(this.slotBookingDueAtKey, id);
            if (!claimed) continue;
            const held = await this.loadSlottedAssignment(id);
            if (!held) continue;
            if (await this.redisClient.hExists(this.slotBookingsKey, id)) continue;
            due.push({ id, ...held });
        }
        if (due.length === 0) return { booked, unfillable };

        const restore = async () => {
            // Without restoring the index entries a failed pass strands every
            // slot in it unbooked forever — nothing else re-examines them.
            for (const entry of due) {
                await this.redisClient.zAdd(this.slotBookingDueAtKey, { score: now, value: entry.id });
            }
        };

        let users: User[];
        let pass: { availability: Map<string, SlotAvailability>; modelWeights: Record<string, string> | undefined };
        try {
            users = await this.loadUsers();
            pass = await this.loadBookingPass(
                users,
                Math.min(...due.map((entry) => entry.slot.startAt)),
                Math.max(...due.map((entry) => slotEndsAt(entry.slot))),
            );
        } catch (err) {
            await restore();
            throw err;
        }

        for (const { id, assignment, slot } of due) {
            const candidates = users.length === 0 ? [] : await this.rankForSlot(assignment, slot, users, pass);

            let placed = false;
            for (const candidate of candidates) {
                if (!candidate.bookable) break;
                const result = await this.reserveSlot(id, candidate.userId, slot, pass.availability.get(candidate.userId), {
                    source: 'sweep',
                });
                if (result.booked) {
                    booked++;
                    placed = true;
                    break;
                }
                // Lost the race to a concurrent sweep, or this worker was
                // booked for something else between the rank and the write.
                if (result.refusal.reason === 'already-booked') {
                    placed = true;
                    break;
                }
            }

            if (!placed) {
                unfillable++;
                await this.redisClient.zAdd(this.slotBookingDueAtKey, {
                    score: now + this.slotBookingRetryMs,
                    value: id,
                });
                this.emitAssignmentLifecycle({
                    kind: 'slotUnfillable',
                    taskId: id,
                    startAt: slot.startAt,
                    endAt: slotEndsAt(slot),
                    at: now,
                });
            }
        }

        return { booked, unfillable };
    }

    /**
     * Assignments held out of matching because their escalation ladder was
     * exhausted under `onExhausted: 'park'` — nobody answered, all the way up.
     */
    async getParkedAssignments(): Promise<Assignment[]> {
        await this.readyPromise;
        const all = await this.redisClient.hGetAll(this.keys.parkedAssignments());
        return Object.values(all).map((json) => JSON.parse(json as string));
    }

    /**
     * Assignments held out of the queue by `schedule.notBefore`, waiting for
     * the scheduled sweep to activate them.
     */
    async getScheduledAssignments(): Promise<Assignment[]> {
        await this.readyPromise;
        const all = await this.redisClient.hGetAll(this.scheduledAssignmentsKey);
        return Object.values(all).map((json) => JSON.parse(json as string));
    }

    // ============================================================================
    // Recurring assignments — standing templates the sweep cuts occurrences from
    // ============================================================================

    /**
     * Register (or update) a recurring assignment: a standing template whose
     * recurrence sweep materializes each occurrence as an ordinary scheduled
     * assignment (id `<templateId>@<openEpochMs>`, offer window derived from
     * the policy). The template itself is never matchable.
     *
     * Re-adding an existing id replaces the template but keeps its clock —
     * occurrences already materialized and the next slot are facts about the
     * past, not properties of the template. Remove and re-add to restart.
     *
     * Occurrences fire with sweep granularity: `startMaintenance()` /
     * `runMaintenanceOnce()` / `processRecurringAssignments()`.
     *
     * @throws when `recurrence` is unusable (`everyMs` missing, the gap between
     *         occurrences — `everyMs / times` — under 1000, or `until` before
     *         `startAt`)
     */
    async addRecurringAssignment(template: RecurringAssignment): Promise<RecurringAssignment> {
        await this.readyPromise;
        const policy = normalizeRecurrencePolicy(template.recurrence);
        if (!policy) {
            throw new Error(
                `addRecurringAssignment: recurrence needs everyMs / times >= ${MIN_EVERY_MS} and a satisfiable until/startAt`,
            );
        }

        const existingJson = await this.redisClient.hGet(this.recurringAssignmentsKey, template.id);
        const existing = existingJson ? (JSON.parse(existingJson) as RecurringAssignmentRecord) : null;
        const record: RecurringAssignmentRecord = {
            template,
            nextAt: existing?.nextAt ?? policy.startAt ?? Date.now(),
            occurrences: existing?.occurrences ?? 0,
        };
        await this.redisClient
            .multi()
            .hSet(this.recurringAssignmentsKey, template.id, JSON.stringify(record))
            .zAdd(this.recurringDueAtKey, { score: sweepDueAt(record, policy), value: template.id })
            .exec();
        return template;
    }

    /**
     * Remove a recurring template: no further occurrences materialize.
     * Occurrences already cut from it are ordinary assignments and live on —
     * `dropScheduled: true` additionally removes the ones still sitting
     * un-activated in the scheduled store (never queued/pending/accepted
     * work).
     *
     * @returns false when the id was not a recurring template
     */
    async removeRecurringAssignment(id: string, opts?: { dropScheduled?: boolean }): Promise<boolean> {
        await this.readyPromise;
        const [removed] = (await this.redisClient
            .multi()
            .hDel(this.recurringAssignmentsKey, id)
            .zRem(this.recurringDueAtKey, id)
            .exec()) as unknown as [number, number];

        if (opts?.dropScheduled) {
            const prefix = `${id}@`;
            const scheduledIds = await this.redisClient.hKeys(this.scheduledAssignmentsKey);
            for (const occId of scheduledIds) {
                if (!occId.startsWith(prefix)) continue;
                await this.redisClient
                    .multi()
                    .hDel(this.scheduledAssignmentsKey, occId)
                    .zRem(this.scheduledActivateAtKey, occId)
                    .zRem(this.scheduleNotAfterKey, occId)
                    .exec();
            }
        }
        return Number(removed) === 1;
    }

    /** One recurring template with its clock, or null. */
    async getRecurringAssignment(id: string): Promise<RecurringAssignmentRecord | null> {
        await this.readyPromise;
        const json = await this.redisClient.hGet(this.recurringAssignmentsKey, id);
        return json ? (JSON.parse(json) as RecurringAssignmentRecord) : null;
    }

    /** Every recurring template with its clock, soonest next occurrence first. */
    async listRecurringAssignments(): Promise<RecurringAssignmentRecord[]> {
        await this.readyPromise;
        const all = await this.redisClient.hGetAll(this.recurringAssignmentsKey);
        return Object.values(all)
            .map((json) => JSON.parse(json as string) as RecurringAssignmentRecord)
            .sort((a, b) => a.nextAt - b.nextAt);
    }

    /**
     * Sweep the recurring templates: materialize every due slot (one interval
     * ahead of its open time, so the next occurrence is visible in the
     * scheduled store before its window opens) and retire templates whose
     * bound (`until` / `maxOccurrences`) is reached.
     *
     * Claims are one-shot zRems like the scheduled sweep, so concurrent
     * replicas skip templates another sweep already took. A crashed pass is
     * healed two ways: the due index is re-derived from the template hash at
     * the top of every sweep (missing entries re-indexed as due now, NX so a
     * live score is never clobbered), and occurrence ids are deterministic,
     * so re-materializing a slot that already landed is an idempotent re-add.
     */
    async processRecurringAssignments(): Promise<RecurrenceSweepResult> {
        await this.readyPromise;
        const now = Date.now();
        let materialized = 0;
        let retired = 0;

        // Self-heal: a template whose sweep crashed between the claim and the
        // state write has no due-index entry and nothing else re-examines it.
        const [templateIds, indexedIds] = await Promise.all([
            this.redisClient.hKeys(this.recurringAssignmentsKey),
            this.redisClient.zRange(this.recurringDueAtKey, 0, -1),
        ]);
        const indexed = new Set(indexedIds);
        const orphaned = templateIds.filter((id) => !indexed.has(id));
        if (orphaned.length > 0) {
            await this.redisClient.zAdd(
                this.recurringDueAtKey,
                orphaned.map((id) => ({ score: now, value: id })),
                { NX: true },
            );
        }

        const dueIds = await this.redisClient.zRangeByScore(this.recurringDueAtKey, '-inf', now);
        for (const id of dueIds) {
            const claimed = await this.redisClient.zRem(this.recurringDueAtKey, id);
            if (!claimed) continue;
            const json = await this.redisClient.hGet(this.recurringAssignmentsKey, id);
            // Removed since the range read: the claim was the whole cleanup.
            if (!json) continue;

            const record: RecurringAssignmentRecord = JSON.parse(json);
            const policy = normalizeRecurrencePolicy(record.template.recurrence);
            if (!policy) {
                // A stored record that no longer normalizes (hand-edited, or a
                // future field contract change): leave the hash entry readable
                // but inert rather than deleting data or looping on it.
                continue;
            }

            const { slots, next, retiredReason } = dueSlots(policy, record, now);
            try {
                for (const [index, openAt] of slots.entries()) {
                    await this.addAssignment(materializeOccurrence(record.template, policy, openAt));
                    materialized++;
                    this.emitAssignmentLifecycle({
                        kind: 'recurrenceMaterialized',
                        taskId: occurrenceId(record.template.id, openAt),
                        recurringId: id,
                        occurrence: record.occurrences + index + 1,
                        opensAt: openAt,
                        at: now,
                    });
                }
            } catch (err) {
                // The claim already consumed the only trigger and the state is
                // deliberately not advanced yet; restore the claim so the next
                // sweep retries. Slots that did land re-add idempotently.
                await this.redisClient.zAdd(this.recurringDueAtKey, { score: now, value: id });
                throw err;
            }

            if (retiredReason) {
                await this.redisClient.hDel(this.recurringAssignmentsKey, id);
                retired++;
                this.emitAssignmentLifecycle({
                    kind: 'recurrenceRetired',
                    recurringId: id,
                    reason: retiredReason,
                    occurrences: next.occurrences,
                    at: now,
                });
            } else {
                const updated: RecurringAssignmentRecord = { ...record, ...next };
                await this.redisClient
                    .multi()
                    .hSet(this.recurringAssignmentsKey, id, JSON.stringify(updated))
                    .zAdd(this.recurringDueAtKey, { score: sweepDueAt(updated, policy), value: id })
                    .exec();
            }
        }

        return { materialized, retired };
    }

    /**
     * Return a parked assignment to the queue, optionally resetting its
     * escalation level so the ladder can run again from the top.
     *
     * `resetSla` clears the first-enqueue clock and rejection counter.
     * Without it an unparked assignment whose freshness TTL already elapsed
     * will simply expire again on the next TTL sweep.
     *
     * `resetSchedule` strips the schedule policy. Without it an assignment
     * parked by a missed offer window (`schedule.notAfter`) will simply
     * miss again on the next scheduled sweep.
     *
     * @returns false when the id was not parked
     */
    async unparkAssignment(
        id: string,
        opts?: { resetEscalation?: boolean; resetSla?: boolean; resetSchedule?: boolean },
    ): Promise<boolean> {
        await this.readyPromise;
        const json = await this.redisClient.hGet(this.keys.parkedAssignments(), id);
        if (!json) return false;

        const assignment: Assignment = JSON.parse(json);
        const record = assignment as Record<string, any>;
        if (opts?.resetEscalation) delete record._escalationLevel;
        if (opts?.resetSchedule) delete record.schedule;
        if (opts?.resetSla) {
            delete record[SLA_ENQUEUED_AT_FIELD];
            delete record[SLA_REJECTION_COUNT_FIELD];
            delete record[SLA_MATCHED_AT_FIELD];
            delete record[SLA_ACCEPTED_AT_FIELD];
            delete record[SLA_ACCEPTED_BY_FIELD];
        }

        // Re-enqueue BEFORE dropping the parked copy: the parked hash holds
        // the only copy of the JSON, so the reverse order loses the assignment
        // outright if the enqueue fails mid-flight. A crash between these two
        // leaves a duplicate (queued + parked), which a repeat unpark heals.
        await this.addAssignment(assignment);
        await this.redisClient.hDel(this.keys.parkedAssignments(), id);
        return true;
    }

    /** Current escalation level of an assignment (0 = never escalated). */
    async getEscalationLevel(id: string): Promise<number> {
        await this.readyPromise;
        const assignment = await this.getAssignment(id);
        return assignment ? escalationLevelOf(assignment) : 0;
    }

    // ============================================================================
    // Maintenance — the periodic sweeps that make deadlines actually fire
    // ============================================================================

    private maintenanceInterval: NodeJS.Timeout | null = null;
    private maintenanceOptions: Required<Omit<MaintenanceOptions, 'intervalMs'>> | null = null;
    private maintenanceRunning = false;

    /**
     * Purge terminal assignments older than `completedAssignmentsRetentionMs`.
     *
     * The completed store has no expiry of its own — an accepted assignment's
     * deadlines all die at accept — so without this sweep it grows forever on
     * busy deployments. The terminal-timestamp index (`completedAssignmentsAt`,
     * written atomically with each completed hSet) keeps the steady-state pass
     * O(eligible) — the same shape as every other deadline sweep — and purges
     * are capped per pass, so enabling retention on a deployment with a large
     * historical store drains it across ticks instead of in one deletion
     * storm. The window applies retroactively: pre-existing records older
     * than it are purged too. Entries without a terminal timestamp
     * (externally injected or corrupt) are never indexed and never deleted.
     * No-op, reporting zero, when no retention window is configured.
     */
    async processCompletedAssignmentsRetention(): Promise<RetentionSweepResult> {
        await this.readyPromise;

        const retentionMs = this.completedAssignmentsRetentionMs;
        if (retentionMs === null) return { purged: 0 };

        await this.backfillCompletedRetentionIndex();

        const cutoff = Date.now() - retentionMs;
        const stale = await this.redisClient.zRangeByScore(this.completedAssignmentsAtKey, '-inf', cutoff, {
            LIMIT: { offset: 0, count: RETENTION_PURGE_BATCH },
        });
        if (stale.length === 0) return { purged: 0 };

        await this.redisClient
            .multi()
            .hDel(this.completedAssignmentsKey, stale)
            .zRem(this.completedAssignmentsAtKey, stale)
            .exec();

        return { purged: stale.length };
    }

    /**
     * One-shot migration for entries written before the terminal-timestamp
     * index existed (same pattern as `backfillWorkflowIndexes()`): a single
     * full HSCAN pass indexes them, then the marker key makes the pass never
     * run again. Entries without a terminal timestamp stay unindexed — and
     * therefore never purgeable — by design.
     */
    private async backfillCompletedRetentionIndex(): Promise<void> {
        if (Number(await this.redisClient.exists(this.keys.completedRetentionIndexed()))) return;

        const multi = this.redisClient.multi();
        let cursor = '0';
        do {
            const { cursor: nextCursor, entries } = await this.redisClient.hScan(this.completedAssignmentsKey, cursor, {
                COUNT: 500,
            });
            cursor = nextCursor;
            for (const entry of entries) {
                try {
                    const parsed = JSON.parse(entry.value);
                    const terminalAt = Number(parsed._completedAt ?? parsed._failedAt);
                    if (Number.isFinite(terminalAt) && terminalAt > 0) {
                        multi.zAdd(this.completedAssignmentsAtKey, { score: terminalAt, value: entry.field });
                    }
                } catch {
                    // Corrupt entries are not the sweep's to index or delete.
                }
            }
        } while (cursor !== '0');
        multi.set(this.keys.completedRetentionIndexed(), '1');
        await multi.exec();
    }

    /**
     * Run every enabled maintenance sweep once: response deadlines and
     * escalations, workflow step timeouts, and idle-user release.
     *
     * Deadlines are not self-firing — something has to sweep them. Hosts that
     * already own a tick (a multi-tenant worker, a serverless schedule) should
     * call this instead of holding a timer per matcher; everyone else should
     * call `startMaintenance()` once and forget about it.
     */
    async runMaintenanceOnce(options?: MaintenanceOptions): Promise<MaintenanceReport> {
        await this.readyPromise;
        const startedAt = Date.now();
        const opts = this.resolveMaintenanceOptions(options);

        let expiredMatches = 0;
        let escalations = 0;
        let parked = 0;
        let expiredSteps = 0;
        let releasedIdleUsers = 0;
        let completionBreaches = 0;
        let slaExpiries = 0;
        let scheduleActivations = 0;
        let scheduleMisses = 0;
        let recurrenceMaterializations = 0;
        let recurrenceRetirements = 0;
        let retentionPurged = 0;
        let slotsBooked = 0;
        let slotsUnfillable = 0;

        // Recurrence before schedule: an occurrence materialized due-now is
        // then activated by the schedule sweep in this same tick.
        if (opts.recurrence) {
            const result = await this.processRecurringAssignments();
            recurrenceMaterializations = result.materialized;
            recurrenceRetirements = result.retired;
        }
        // Bookings before schedule: a slot booked in this pass is handed to
        // its holder by the activation below in the same tick, rather than
        // spending one tick in the open pool first.
        if (opts.slotBookings) {
            const result = await this.processSlotBookings();
            slotsBooked = result.booked;
            slotsUnfillable = result.unfillable;
        }
        // Schedule first: a just-activated assignment's response/SLA clocks
        // then start from this same tick's state.
        if (opts.scheduled) {
            const result = await this.processScheduledAssignments();
            scheduleActivations = result.activated;
            scheduleMisses = result.missed;
        }
        if (opts.responseDeadlines) {
            const result = await this.processResponseDeadlines();
            expiredMatches = result.expired;
            escalations = result.escalations;
            parked = result.parked;
        }
        if (opts.completionDeadlines) {
            completionBreaches = (await this.processCompletionDeadlines()).breached;
        }
        if (opts.slaExpiries) {
            slaExpiries = (await this.processSlaExpiries()).expired;
        }
        if (opts.workflowStepTimeouts && this.enableWorkflows) {
            expiredSteps = await this.processExpiredWorkflowSteps();
        }
        if (opts.idleUsers && this.idleUserTimeoutMs !== null) {
            releasedIdleUsers = (await this.processIdleUsers()).length;
        }
        if (opts.completedRetention && this.completedAssignmentsRetentionMs !== null) {
            retentionPurged = (await this.processCompletedAssignmentsRetention()).purged;
        }

        return {
            expiredMatches,
            escalations,
            parked,
            expiredSteps,
            releasedIdleUsers,
            completionBreaches,
            slaExpiries,
            scheduleActivations,
            scheduleMisses,
            recurrenceMaterializations,
            recurrenceRetirements,
            retentionPurged,
            slotsBooked,
            slotsUnfillable,
            tookMs: Date.now() - startedAt,
        };
    }

    /**
     * Start the periodic maintenance tick. Idempotent; a second call with
     * different options replaces the first.
     *
     * @param options which sweeps to run, plus `intervalMs` (default 5000) for the tick itself
     */
    startMaintenance(options?: MaintenanceOptions): void {
        this.stopMaintenance();
        this.maintenanceOptions = this.resolveMaintenanceOptions(options);
        const intervalMs = options?.intervalMs ?? 5000;
        this.maintenanceInterval = setInterval(() => {
            // Skip a tick rather than pile up overlapping sweeps when a pass
            // takes longer than the interval.
            if (this.maintenanceRunning) return;
            this.maintenanceRunning = true;
            this.runMaintenanceOnce(this.maintenanceOptions ?? undefined)
                .catch((err) => console.error('Maintenance tick failed:', err))
                .finally(() => {
                    this.maintenanceRunning = false;
                });
        }, intervalMs);
        this.maintenanceInterval.unref?.();
    }

    /** Stop the periodic maintenance tick. Safe to call when not started. */
    stopMaintenance(): void {
        if (this.maintenanceInterval) {
            clearInterval(this.maintenanceInterval);
            this.maintenanceInterval = null;
        }
        this.maintenanceOptions = null;
    }

    /** Whether the maintenance tick is currently running. */
    isMaintenanceRunning(): boolean {
        return this.maintenanceInterval !== null;
    }

    private resolveMaintenanceOptions(options?: MaintenanceOptions): Required<Omit<MaintenanceOptions, 'intervalMs'>> {
        return {
            responseDeadlines: options?.responseDeadlines ?? true,
            completionDeadlines: options?.completionDeadlines ?? true,
            slaExpiries: options?.slaExpiries ?? true,
            scheduled: options?.scheduled ?? true,
            slotBookings: options?.slotBookings ?? true,
            recurrence: options?.recurrence ?? true,
            workflowStepTimeouts: options?.workflowStepTimeouts ?? this.enableWorkflows,
            idleUsers: options?.idleUsers ?? this.idleUserTimeoutMs !== null,
            completedRetention: options?.completedRetention ?? this.completedAssignmentsRetentionMs !== null,
        };
    }

    private autoReleaseInterval: NodeJS.Timeout | null = null;

    /** @deprecated Use `startMaintenance()`, which also sweeps workflow step timeouts. */
    startAutoReleaseInterval(intervalMs: number = 10000) {
        if (this.autoReleaseInterval) return;
        this.autoReleaseInterval = setInterval(() => {
            this.processExpiredMatches().catch(console.error);
        }, intervalMs);
    }

    stopAutoReleaseInterval() {
        if (this.autoReleaseInterval) {
            clearInterval(this.autoReleaseInterval);
            this.autoReleaseInterval = null;
        }
    }

    // ============================================================================
    // Idle User Auto-Rejection (opt-in via idleUserTimeoutMs)
    // ============================================================================

    /**
     * Record activity for a user (heartbeat). Resets the idle clock used by
     * processIdleUsers(). Recorded automatically on addUser, on accepting,
     * rejecting, completing or failing an assignment (not on a system fault);
     * consumers can also call it directly as a heartbeat.
     */
    async touchUser(userId: string): Promise<void> {
        await this.readyPromise;
        await this.redisClient.zAdd(this.keys.userActivity(), { score: Date.now(), value: userId });
    }

    /**
     * Detect users that have been idle longer than idleUserTimeoutMs while
     * holding pending (unactioned) assignments. Idle users are removed from
     * the matching pool and their pending assignments are requeued for
     * distribution to other users. Paused users and users with accepted work
     * in progress are never idle.
     *
     * No-op (returns []) when idleUserTimeoutMs is not configured.
     *
     * @returns IDs of users that were removed
     */
    async processIdleUsers(): Promise<string[]> {
        await this.readyPromise;

        if (this.idleUserTimeoutMs === null) return [];

        const cutoff = Date.now() - this.idleUserTimeoutMs;
        const idleCandidates = await this.redisClient.zRangeByScore(this.keys.userActivity(), '-inf', cutoff);

        // Paused users are deliberately absent, not idle - never auto-remove them.
        const paused = new Set<string>(await this.redisClient.sMembers(this.keys.pausedUsers()));

        const removed: string[] = [];
        for (const userId of idleCandidates) {
            if (paused.has(userId)) continue;
            // Skip users no longer in the pool (clean up stale activity entry)
            const exists = await this.redisClient.hExists(this.usersKey, userId);
            if (!exists) {
                await this.redisClient.zRem(this.keys.userActivity(), userId);
                continue;
            }

            // Only consider a user idle if they are sitting on unactioned assignments
            const pendingCount = await this.redisClient.sCard(this.keys.userAssignments(userId));
            if (pendingCount === 0) continue;

            // Accepted work in progress means busy, not idle, and removing the
            // user would hand that work back mid-task. Their offers lapse on
            // the response deadline; abandoned work is sla.completeWithinMs's
            // job. Read after the pending count, so an accept in between shows.
            const accepted = await countLiveAccepted(this.redisClient, this.keys, [userId]);
            if ((accepted.get(userId) ?? 0) > 0) continue;

            await this.releaseUserPendingAssignments(userId, 'idle');
            await this.removeUser(userId);
            removed.push(userId);
        }

        return removed;
    }

    /**
     * Requeue all pending assignments currently held by a user.
     */
    private async releaseUserPendingAssignments(
        userId: string,
        reason: 'idle' | 'operator' = 'operator',
    ): Promise<string[]> {
        const members = await this.redisClient.sMembers(this.keys.userAssignments(userId));
        const now = Date.now();
        const released: string[] = [];

        for (const member of members) {
            const id = member.slice(BACKLOG_MEMBER_PREFIX.length);
            const json = await this.redisClient.hGet(this.pendingAssignmentsKey, id);

            const multi = this.redisClient.multi();
            multi.sRem(this.keys.userAssignments(userId), member);
            multi.hDel(this.pendingAssignmentsKey, id);
            multi.zRem(this.pendingAssignmentsExpiryKey, id);
            multi.hDel(this.assignmentOwnerKey, id);
            await multi.exec();

            this.emitAssignmentLifecycle({
                kind: 'released',
                taskId: id,
                workerId: userId,
                reason,
                releasedAt: now,
            });

            if (this.enableLearning) {
                // Redistribution is an operator/idle-sweep action, so it is
                // never counted as the worker failing the work.
                await this.learning.applyOutcome(id, 'expire', { expectedUserId: userId, systemFault: true });
            }

            // The released work is requeued below, so a workflow step keeps
            // waiting for the next worker rather than failing.
            if (this.enableWorkflows && json) {
                await this.workflow.publishWorkflowEvent({
                    eventId: randomUUID(),
                    type: 'EXPIRED',
                    userId,
                    assignmentId: id,
                    timestamp: now,
                    payload: { requeued: true },
                });
            }

            if (json) {
                await this.addAssignment(JSON.parse(json));
            }
            released.push(id);
        }
        return released;
    }

    private idleUserInterval: NodeJS.Timeout | null = null;

    startIdleUserInterval(intervalMs: number = 10000) {
        if (this.idleUserInterval) return;
        this.idleUserInterval = setInterval(() => {
            this.processIdleUsers().catch(console.error);
        }, intervalMs);
    }

    stopIdleUserInterval() {
        if (this.idleUserInterval) {
            clearInterval(this.idleUserInterval);
            this.idleUserInterval = null;
        }
    }

    /**
     * Get assignments specifically targeted at a user through active workflows.
     * These take priority over general pool assignments for deterministic matching.
     */
    /** The named user a queued workflow assignment is aimed at, if any. */
    private workflowTargetOf(assignment: Record<string, any>): string | undefined {
        const target = assignment._targetUserId;
        return typeof target === 'string' && target && assignment._workflowInstanceId ? target : undefined;
    }

    private targetedIndexReady = false;
    private targetedIndexRebuild: Promise<void> | null = null;

    /**
     * Build the per-user targeted index from the queued store. Runs once per
     * deployment (guarded by a marker key) so work queued by a version that
     * predates the index is still found; also the explicit repair path behind
     * `backfillWorkflowIndexes()`.
     */
    private async rebuildTargetedIndex(): Promise<void> {
        const queued = await this.redisClient.hGetAll(this.assignmentsRefKey);
        const multi = this.redisClient.multi();
        for (const [assignmentId, json] of Object.entries(queued)) {
            if (json.indexOf('"_targetUserId"') === -1) continue;
            try {
                const target = this.workflowTargetOf(JSON.parse(json));
                if (target) multi.sAdd(this.keys.userTargeted(target), assignmentId);
            } catch {
                // Ignore parse errors
            }
        }
        multi.set(this.keys.targetedIndexReady(), '1');
        await multi.exec();
        this.targetedIndexReady = true;
    }

    private async getWorkflowTargetedAssignments(
        userId: string,
    ): Promise<Array<{ id: string; priority: number; tags: string }>> {
        const targeted: Array<{ id: string; priority: number; tags: string }> = [];

        if (!this.targetedIndexReady) {
            // A bulk pass looks up every user at once: they share one check
            // (and one rebuild) rather than each scanning the queue.
            this.targetedIndexRebuild ??= (async () => {
                if (await this.redisClient.exists(this.keys.targetedIndexReady())) this.targetedIndexReady = true;
                else await this.rebuildTargetedIndex();
            })().finally(() => {
                this.targetedIndexRebuild = null;
            });
            await this.targetedIndexRebuild;
        }

        // O(work aimed at this user), not O(queue): this runs on every match
        // pass for every user whenever workflows are enabled.
        const indexKey = this.keys.userTargeted(userId);
        const ids = await this.redisClient.sMembers(indexKey);
        if (ids.length === 0) return targeted;

        const [records, rejectedMembers] = await Promise.all([
            this.redisClient.hmGet(this.assignmentsRefKey, ids),
            this.redisClient.sMembers(this.keys.userRejected(userId)),
        ]);
        const rejected = new Set<string>(rejectedMembers);
        const stale: string[] = [];

        ids.forEach((assignmentId, i) => {
            const json = records[i];
            if (!json) {
                // Claimed, removed or otherwise out of the queue.
                stale.push(assignmentId);
                return;
            }
            try {
                const assignment = JSON.parse(json);
                if (this.workflowTargetOf(assignment) !== userId) {
                    stale.push(assignmentId);
                    return;
                }
                // Hard veto applies even to deterministic workflow targeting,
                // and so does the user's own prior rejection — re-granting a
                // rejected assignment forever violates the rejection contract.
                if (assignment.vetoedUsers?.includes(userId)) return;
                if (rejected.has(assignmentId)) return;
                targeted.push({
                    id: assignmentId,
                    priority: assignment.priority ?? 1000,
                    // Every tag index the record sits in, so the claim clears
                    // them all — including the injected `default` tag, which
                    // is not on the record. Left behind, those entries pile up
                    // at the head of the shared index as unclaimable ghosts.
                    tags: [
                        ...((assignment.tags ?? []) as string[]),
                        ...(this.enableDefaultMatching ? ['default'] : []),
                    ].join(','),
                });
            } catch {
                // Ignore parse errors
            }
        });

        if (stale.length > 0) {
            // A requeue can land between the read above and this removal; its
            // SADD rides with the record write, so re-checking the record
            // afterwards and restoring the entry is correct in every
            // interleaving — the index never loses live work.
            await this.redisClient.sRem(indexKey, stale);
            const recheck = await this.redisClient.hmGet(this.assignmentsRefKey, stale);
            const restored = stale.filter((assignmentId, i) => {
                const json = recheck[i];
                if (!json) return false;
                try {
                    return this.workflowTargetOf(JSON.parse(json)) === userId;
                } catch {
                    return false;
                }
            });
            if (restored.length > 0) await this.redisClient.sAdd(indexKey, restored);
        }

        // Sort by priority (higher first)
        targeted.sort((a, b) => b.priority - a.priority);

        return targeted;
    }

    private async expandTagWildcards(tags: { tag: string; weight: number }[]): Promise<{ tag: string; weight: number }[]> {
        const expanded: { tag: string; weight: number }[] = [];
        const wildcards = tags.filter((t) => t.tag.endsWith('*'));
        const literals = tags.filter((t) => !t.tag.endsWith('*'));

        expanded.push(...literals);

        if (wildcards.length > 0) {
            const promises = wildcards.map((w) => {
                const prefix = w.tag.slice(0, -1);
                return this.redisClient.zRangeByLex(this.allTagsKey, `[${prefix}`, `[${prefix}\xff`);
            });
            const results = await Promise.all(promises);

            for (let i = 0; i < wildcards.length; i++) {
                const w = wildcards[i];
                const matchedTags = results[i];
                for (const tag of matchedTags) {
                    expanded.push({ tag, weight: w.weight });
                }
            }
        }
        return expanded;
    }
}
