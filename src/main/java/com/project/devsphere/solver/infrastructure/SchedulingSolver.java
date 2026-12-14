package com.project.devsphere.solver.infrastructure;

import com.google.ortools.Loader;
import com.google.ortools.sat.BoolVar;
import com.google.ortools.sat.CpModel;
import com.google.ortools.sat.CpSolver;
import com.google.ortools.sat.CpSolverStatus;
import com.google.ortools.sat.IntervalVar;
import com.google.ortools.sat.IntVar;
import com.google.ortools.sat.LinearArgument;
import com.google.ortools.sat.LinearExpr;
import com.google.ortools.sat.Literal;
import com.project.devsphere.resource.api.ResourceCapacitySnapshot;
import com.project.devsphere.resource.api.SkillLevel;
import com.project.devsphere.resource.api.TimeOff;
import com.project.devsphere.resource.api.WeeklySlot;
import com.project.devsphere.solver.domain.SolverInputSnapshot;
import com.project.devsphere.solver.domain.SolverResult;
import com.project.devsphere.operations.infrastructure.metrics.OperationsMetrics;
import org.slf4j.Logger;
import org.slf4j.LoggerFactory;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.stereotype.Service;

import java.math.BigDecimal;
import java.math.RoundingMode;
import java.time.Duration;
import java.time.Instant;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.PriorityQueue;
import java.util.UUID;
import java.util.stream.Collectors;

@Service("cpSatSchedulingSolver")
public class SchedulingSolver implements com.project.devsphere.solver.application.SchedulingSolver {

    private static final Logger log = LoggerFactory.getLogger(SchedulingSolver.class);

    static {
        Loader.loadNativeLibraries();
    }

    private OperationsMetrics metrics;

    /** Optional telemetry recording devsphere_solver_duration_seconds{solver,status}. */
    @Autowired(required = false)
    public void setOperationsMetrics(OperationsMetrics metrics) {
        this.metrics = metrics;
    }

    @Override
    public SolverResult solve(SolverInputSnapshot snapshot) {
        long started = System.nanoTime();
        SolverResult result = null;
        try {
            result = solveSnapshot(snapshot);
            return result;
        } finally {
            if (metrics != null) {
                String status = result == null || result.status() == null ? "ERROR" : result.status().name();
                metrics.recordSolverRun("cp-sat", status, System.nanoTime() - started);
            }
        }
    }

    private SolverResult solveSnapshot(SolverInputSnapshot snapshot) {
        if (snapshot == null) {
            return SolverResult.error("SolverInputSnapshot must not be null");
        }
        if (snapshot.tasks() == null || snapshot.tasks().isEmpty()) {
            return SolverResult.emptySuccess();
        }

        ZoneId zone;
        try {
            zone = ZoneId.of(snapshot.timezone() != null && !snapshot.timezone().isBlank()
                    ? snapshot.timezone() : "Asia/Ho_Chi_Minh");
        } catch (Exception ex) {
            zone = ZoneId.of("Asia/Ho_Chi_Minh");
        }

        LocalDate horizonStart = snapshot.horizonStart() != null ? snapshot.horizonStart() : LocalDate.now(zone);
        LocalDate horizonEnd = snapshot.horizonEnd() != null ? snapshot.horizonEnd() : horizonStart.plusDays(90);

        if (horizonEnd.isBefore(horizonStart)) {
            return SolverResult.error("horizonEnd cannot be before horizonStart");
        }

        long buildStartNanos = System.nanoTime();

        Instant horizonStartInstant = horizonStart.atStartOfDay(zone).toInstant();
        Instant horizonEndInstant = horizonEnd.atStartOfDay(zone).toInstant();
        long totalHorizonMinutes = Math.max(1L, Duration.between(horizonStartInstant, horizonEndInstant).toMinutes());

        // 1. Build developer working cells
        Map<UUID, DeveloperContext> devContextMap = new LinkedHashMap<>();
        for (ResourceCapacitySnapshot.DeveloperCapacityRecord devRec : snapshot.developers()) {
            if (!devRec.eligible()) {
                continue;
            }
            DeveloperContext ctx = buildDeveloperContext(devRec, horizonStart, horizonEnd, zone, horizonStartInstant, snapshot.frozenEntries());
            devContextMap.put(devRec.developerId(), ctx);
        }

        // 2. Index tasks, frozen anchors, and build dependency DAG + topological order
        Map<UUID, SolverInputSnapshot.TaskItem> taskById = new LinkedHashMap<>();
        Map<UUID, Integer> taskIndex = new HashMap<>();
        Map<UUID, Integer> slotsNeededByTask = new HashMap<>();
        int idxCounter = 0;
        for (SolverInputSnapshot.TaskItem task : snapshot.tasks()) {
            taskById.put(task.taskId(), task);
            taskIndex.put(task.taskId(), idxCounter++);
            slotsNeededByTask.put(task.taskId(), Math.max(1, (task.remainingMinutes() + 29) / 30));
        }

        Map<UUID, SolverInputSnapshot.FrozenScheduleEntry> frozenMap = (snapshot.frozenEntries() == null ? List.<SolverInputSnapshot.FrozenScheduleEntry>of() : snapshot.frozenEntries())
                .stream()
                .collect(Collectors.toMap(SolverInputSnapshot.FrozenScheduleEntry::workItemId, f -> f, (a, b) -> a));

        Map<UUID, List<DepEdge>> outgoingEdges = new HashMap<>();
        Map<UUID, List<DepEdge>> incomingEdges = new HashMap<>();
        Map<UUID, Integer> inDegree = new HashMap<>();
        Map<UUID, Long> earliestStartMin = new HashMap<>();
        Map<UUID, Long> earliestEndMin = new HashMap<>();
        Map<UUID, Long> latestStartMin = new HashMap<>();
        Map<UUID, Long> latestEndMin = new HashMap<>();

        for (UUID tid : taskById.keySet()) {
            outgoingEdges.put(tid, new ArrayList<>());
            incomingEdges.put(tid, new ArrayList<>());
            inDegree.put(tid, 0);
            earliestStartMin.put(tid, 0L);
            latestEndMin.put(tid, totalHorizonMinutes);
        }

        List<SolverInputSnapshot.TaskDependency> deps = snapshot.dependencies() != null ? snapshot.dependencies() : List.of();
        for (SolverInputSnapshot.TaskDependency dep : deps) {
            if (!taskById.containsKey(dep.successorId())) {
                continue;
            }
            int lag = Math.max(0, dep.lagMinutes());
            if (taskById.containsKey(dep.predecessorId())) {
                DepEdge edge = new DepEdge(dep.predecessorId(), dep.successorId(), lag);
                outgoingEdges.get(dep.predecessorId()).add(edge);
                incomingEdges.get(dep.successorId()).add(edge);
                inDegree.merge(dep.successorId(), 1, Integer::sum);
            } else {
                SolverInputSnapshot.FrozenScheduleEntry frozenPred = frozenMap.get(dep.predecessorId());
                if (frozenPred != null) {
                    long frozenEndMin = Duration.between(horizonStartInstant, frozenPred.finishAt()).toMinutes();
                    earliestStartMin.merge(dep.successorId(), Math.max(0L, frozenEndMin + lag), Math::max);
                } else {
                    return SolverResult.infeasible("Predecessor " + dep.predecessorId() + " not found in schedulable tasks or baseline anchors");
                }
            }
        }

        // Priority-topological sort (strict & earliest milestone deadlines first, then longer tasks) + cycle detection
        List<SolverInputSnapshot.TaskItem> topoOrder = computeTopologicalOrder(
                taskById, taskIndex, slotsNeededByTask, outgoingEdges, inDegree);
        if (topoOrder.size() < taskById.size()) {
            return SolverResult.infeasible("Dependency cycle detected among proposal tasks");
        }

        // 3. Initial skill / fixed-assignee / capacity candidate filtering
        int candidatePairsPruned = 0;
        Map<UUID, List<DeveloperCandidate>> initialCandidatesByTask = new HashMap<>();
        for (SolverInputSnapshot.TaskItem task : topoOrder) {
            int slotsNeeded = slotsNeededByTask.get(task.taskId());
            List<DeveloperCandidate> candidates = new ArrayList<>();
            for (DeveloperContext devCtx : devContextMap.values()) {
                if (!isBasicCandidateEligible(task, devCtx, slotsNeeded)) {
                    candidatePairsPruned++;
                    continue;
                }
                candidates.add(new DeveloperCandidate(devCtx, slotsNeeded));
            }
            if (candidates.isEmpty()) {
                return SolverResult.infeasible("Task " + task.taskKey() + " cannot be scheduled: no eligible developer satisfies required skills and capacity");
            }
            initialCandidatesByTask.put(task.taskId(), candidates);
        }

        // 4. Forward earliest-start bound calculation in topological order
        for (SolverInputSnapshot.TaskItem task : topoOrder) {
            UUID tid = task.taskId();
            int slotsNeeded = slotsNeededByTask.get(tid);
            long es = earliestStartMin.get(tid);
            long minStart = Long.MAX_VALUE;
            long minEnd = Long.MAX_VALUE;

            for (DeveloperCandidate cand : initialCandidatesByTask.get(tid)) {
                int maxAllowedStartIdx = cand.devCtx.cells.size() - slotsNeeded;
                int minCell = lowerBound(cand.devCtx.cellStartMinutes, es, 0, maxAllowedStartIdx);
                if (minCell <= maxAllowedStartIdx) {
                    minStart = Math.min(minStart, cand.devCtx.cellStartMinutes[minCell]);
                    minEnd = Math.min(minEnd, cand.devCtx.cellEndMinutes[minCell + slotsNeeded - 1]);
                }
            }

            if (minStart == Long.MAX_VALUE) {
                return SolverResult.infeasible("Task " + task.taskKey() + " cannot fit after predecessor constraints within planning horizon");
            }
            earliestStartMin.put(tid, minStart);
            earliestEndMin.put(tid, minEnd);

            for (DepEdge edge : outgoingEdges.get(tid)) {
                earliestStartMin.merge(edge.successorId(), minEnd + edge.lagMinutes(), Math::max);
            }
        }

        // 5. Backward latest-end bound calculation & domain-based candidate pre-pruning
        Map<UUID, List<DeveloperCandidate>> prunedCandidatesByTask = new HashMap<>();
        SolverResult boundFailure = computeBackwardBoundsAndPrune(
                topoOrder, slotsNeededByTask, outgoingEdges, initialCandidatesByTask,
                earliestStartMin, earliestEndMin, latestStartMin, latestEndMin,
                prunedCandidatesByTask, totalHorizonMinutes, horizonStartInstant, zone);
        if (boundFailure != null) {
            return boundFailure;
        }
        for (SolverInputSnapshot.TaskItem task : topoOrder) {
            int initialCount = initialCandidatesByTask.get(task.taskId()).size();
            int survivingCount = prunedCandidatesByTask.get(task.taskId()).size();
            candidatePairsPruned += (initialCount - survivingCount);
        }

        // 5b. Pure-Java greedy feasible placement BEFORE building CP-SAT IntVars:
        // If a complete feasible placement exists, its objective value (makespan + 10 * lateness)
        // is a sound upper bound on makespan, tightening domains & element tables dramatically.
        Map<UUID, GreedyPlacement> greedyPlacements = computeGreedyPlacements(
                topoOrder, slotsNeededByTask, prunedCandidatesByTask, devContextMap,
                earliestStartMin, latestEndMin, incomingEdges);

        long effectiveHorizonCap = totalHorizonMinutes;
        if (greedyPlacements.size() == topoOrder.size()) {
            long greedyMakespan = 0L;
            long greedyLateness = 0L;
            for (SolverInputSnapshot.TaskItem task : topoOrder) {
                GreedyPlacement gp = greedyPlacements.get(task.taskId());
                greedyMakespan = Math.max(greedyMakespan, gp.endMin());
                if (task.milestoneDeadline() != null && !task.strictMilestone()) {
                    Instant deadlineInstant = task.milestoneDeadline().plusDays(1).atStartOfDay(zone).toInstant();
                    long deadlineMinute = Duration.between(horizonStartInstant, deadlineInstant).toMinutes();
                    if (gp.endMin() > deadlineMinute) {
                        greedyLateness += (gp.endMin() - deadlineMinute);
                    }
                }
            }
            long greedyObjBound = greedyMakespan + 10L * greedyLateness;
            if (greedyObjBound < effectiveHorizonCap) {
                effectiveHorizonCap = greedyObjBound;
                Map<UUID, List<DeveloperCandidate>> tightenedCandidates = new HashMap<>();
                SolverResult tightenCheck = computeBackwardBoundsAndPrune(
                        topoOrder, slotsNeededByTask, outgoingEdges, prunedCandidatesByTask,
                        earliestStartMin, earliestEndMin, latestStartMin, latestEndMin,
                        tightenedCandidates, effectiveHorizonCap, horizonStartInstant, zone);
                if (tightenCheck == null) {
                    for (SolverInputSnapshot.TaskItem task : topoOrder) {
                        int before = prunedCandidatesByTask.get(task.taskId()).size();
                        int after = tightenedCandidates.get(task.taskId()).size();
                        candidatePairsPruned += (before - after);
                    }
                    prunedCandidatesByTask = tightenedCandidates;
                }
            }
        }

        // 6. Build CP-SAT model with tightened domains
        CpModel model = new CpModel();
        Map<UUID, TaskContext> taskContextMap = new LinkedHashMap<>();

        for (SolverInputSnapshot.TaskItem task : topoOrder) {
            UUID tid = task.taskId();
            int slotsNeeded = slotsNeededByTask.get(tid);
            long tsLb = Math.max(0L, earliestStartMin.get(tid));
            long tsUb = Math.max(tsLb, Math.min(effectiveHorizonCap, latestStartMin.get(tid)));
            long teLb = Math.max(tsLb, earliestEndMin.get(tid));
            long teUb = Math.max(teLb, Math.min(effectiveHorizonCap, latestEndMin.get(tid)));

            IntVar taskStart = model.newIntVar(tsLb, tsUb, "task_start_" + tid);
            IntVar taskEnd = model.newIntVar(teLb, teUb, "task_end_" + tid);
            model.addGreaterOrEqual(taskEnd, taskStart);

            taskContextMap.put(tid, new TaskContext(task, slotsNeeded, taskStart, taskEnd, prunedCandidatesByTask.get(tid)));
        }

        // 7. Create CP-SAT decision variables for assignment and tightened intervals
        for (TaskContext tc : taskContextMap.values()) {
            List<Literal> candidateBools = new ArrayList<>(tc.candidates.size());

            for (DeveloperCandidate cand : tc.candidates) {
                DeveloperContext devCtx = cand.devCtx;
                int slotsNeeded = tc.slotsNeeded;
                int minStartCell = cand.minStartCell;
                int maxStartCell = cand.maxStartCell;

                BoolVar assignVar = model.newBoolVar("assign_" + tc.task.taskId() + "_" + devCtx.developerId);
                cand.assignVar = assignVar;
                candidateBools.add(assignVar);

                IntVar startCell = model.newIntVar(minStartCell, maxStartCell, "startCell_" + tc.task.taskId() + "_" + devCtx.developerId);
                IntVar endCell = model.newIntVar(minStartCell + slotsNeeded, maxStartCell + slotsNeeded, "endCell_" + tc.task.taskId() + "_" + devCtx.developerId);
                model.addEquality(endCell, LinearExpr.affine(startCell, 1, slotsNeeded));

                IntervalVar interval = model.newOptionalIntervalVar(
                        startCell,
                        LinearExpr.constant(slotsNeeded),
                        endCell,
                        assignVar,
                        "interval_" + tc.task.taskId() + "_" + devCtx.developerId
                );
                cand.startCellVar = startCell;
                cand.endCellVar = endCell;
                devCtx.intervals.add(interval);

                long rStartLb = devCtx.cellStartMinutes[minStartCell];
                long rStartUb = Math.max(rStartLb, devCtx.cellStartMinutes[maxStartCell]);
                long rEndLb = devCtx.cellEndMinutes[minStartCell + slotsNeeded - 1];
                long rEndUb = Math.max(rEndLb, devCtx.cellEndMinutes[maxStartCell + slotsNeeded - 1]);

                IntVar realStart = model.newIntVar(rStartLb, rStartUb, "realStart_" + tc.task.taskId() + "_" + devCtx.developerId);
                IntVar realEnd = model.newIntVar(rEndLb, rEndUb, "realEnd_" + tc.task.taskId() + "_" + devCtx.developerId);

                if (minStartCell == 0 && maxStartCell == devCtx.cells.size() - slotsNeeded) {
                    IntVar endCellMinusOne = model.newIntVar(
                            slotsNeeded - 1,
                            devCtx.cells.size() - 1,
                            "endCellMinusOne_" + tc.task.taskId() + "_" + devCtx.developerId);
                    model.addEquality(endCellMinusOne, LinearExpr.affine(startCell, 1, slotsNeeded - 1));
                    model.addElement(startCell, devCtx.cellStartMinutes, realStart);
                    model.addElement(endCellMinusOne, devCtx.cellEndMinutes, realEnd);
                } else {
                    IntVar shiftedStart = model.newIntVar(0, maxStartCell - minStartCell, "shiftedStart_" + tc.task.taskId() + "_" + devCtx.developerId);
                    model.addEquality(startCell, LinearExpr.affine(shiftedStart, 1, minStartCell));
                    long[] slicedStarts = Arrays.copyOfRange(devCtx.cellStartMinutes, minStartCell, maxStartCell + 1);
                    long[] slicedEnds = Arrays.copyOfRange(devCtx.cellEndMinutes, minStartCell + slotsNeeded - 1, maxStartCell + slotsNeeded);
                    model.addElement(shiftedStart, slicedStarts, realStart);
                    model.addElement(shiftedStart, slicedEnds, realEnd);
                }

                model.addEquality(tc.taskStart, realStart).onlyEnforceIf(assignVar);
                model.addEquality(tc.taskEnd, realEnd).onlyEnforceIf(assignVar);
            }

            model.addExactlyOne(candidateBools.toArray(new Literal[0]));
        }

        // 8. Enforce NoOverlap per developer
        for (DeveloperContext devCtx : devContextMap.values()) {
            if (!devCtx.intervals.isEmpty()) {
                model.addNoOverlap(devCtx.intervals);
            }
        }

        // 9. Precedence constraints with lag
        for (DepEdge edge : collectEdges(outgoingEdges)) {
            TaskContext predTc = taskContextMap.get(edge.predecessorId());
            TaskContext succTc = taskContextMap.get(edge.successorId());
            model.addGreaterOrEqual(succTc.taskStart, LinearExpr.affine(predTc.taskEnd, 1, edge.lagMinutes()));
        }
        // Frozen predecessors already tightened earliestStartMin, also enforce explicit lower bound on taskStart
        for (SolverInputSnapshot.TaskDependency dep : deps) {
            TaskContext succTc = taskContextMap.get(dep.successorId());
            if (succTc != null && !taskContextMap.containsKey(dep.predecessorId())) {
                SolverInputSnapshot.FrozenScheduleEntry frozenPred = frozenMap.get(dep.predecessorId());
                if (frozenPred != null) {
                    long frozenEndMin = Duration.between(horizonStartInstant, frozenPred.finishAt()).toMinutes();
                    model.addGreaterOrEqual(succTc.taskStart, LinearExpr.constant(frozenEndMin + Math.max(0, dep.lagMinutes())));
                }
            }
        }

        // 10. Milestone Deadlines & Lateness
        List<IntVar> latenessVars = new ArrayList<>();
        for (TaskContext tc : taskContextMap.values()) {
            if (tc.task.milestoneDeadline() != null) {
                Instant deadlineInstant = tc.task.milestoneDeadline().plusDays(1).atStartOfDay(zone).toInstant();
                long deadlineMinute = Duration.between(horizonStartInstant, deadlineInstant).toMinutes();

                if (tc.task.strictMilestone()) {
                    model.addLessOrEqual(tc.taskEnd, deadlineMinute);
                } else {
                    IntVar lateness = model.newIntVar(0, totalHorizonMinutes, "lateness_" + tc.task.taskId());
                    model.addMaxEquality(lateness, new LinearArgument[]{
                            LinearExpr.affine(tc.taskEnd, 1, -deadlineMinute),
                            LinearExpr.constant(0)
                    });
                    latenessVars.add(lateness);
                }
            }
        }

        // 11. Multi-Objective: Minimize Makespan + Lateness Penalties
        long makespanLb = 0L;
        long makespanUb = 0L;
        for (TaskContext tc : taskContextMap.values()) {
            makespanLb = Math.max(makespanLb, earliestEndMin.get(tc.task.taskId()));
            makespanUb = Math.max(makespanUb, latestEndMin.get(tc.task.taskId()));
        }
        IntVar makespan = model.newIntVar(makespanLb, Math.max(makespanLb, makespanUb), "makespan");
        for (TaskContext tc : taskContextMap.values()) {
            model.addGreaterOrEqual(makespan, tc.taskEnd);
        }

        LinearArgument[] objectiveTerms = new LinearArgument[1 + latenessVars.size()];
        long[] objectiveWeights = new long[1 + latenessVars.size()];
        objectiveTerms[0] = makespan;
        objectiveWeights[0] = 1;
        for (int i = 0; i < latenessVars.size(); i++) {
            objectiveTerms[i + 1] = latenessVars.get(i);
            objectiveWeights[i + 1] = 10; // lateness penalty factor
        }
        model.minimize(LinearExpr.weightedSum(objectiveTerms, objectiveWeights));

        // 12. Apply CP-SAT warm-start hints from greedy placement
        int warmStartHintedTasks = applyWarmStartHints(model, taskContextMap, greedyPlacements);

        long modelBuildMs = (System.nanoTime() - buildStartNanos) / 1_000_000L;

        // 13. Configure CP-SAT solver
        CpSolver solver = new CpSolver();
        int maxTime = Math.min(snapshot.maxTimeSeconds() > 0 ? snapshot.maxTimeSeconds() : 30, 30);
        solver.getParameters().setMaxTimeInSeconds(maxTime);

        int workers = Math.min(snapshot.numWorkers() > 0 ? snapshot.numWorkers() : 4, 4);
        solver.getParameters().setNumWorkers(workers);

        if (snapshot.randomSeed() > 0) {
            solver.getParameters().setRandomSeed(snapshot.randomSeed());
        }

        long solveStartNanos = System.nanoTime();
        CpSolverStatus status = solver.solve(model);
        long solverWallMs = (System.nanoTime() - solveStartNanos) / 1_000_000L;
        log.info("CP-SAT solve finished: status={}, tasks={}, devs={}, pruned={}, hinted={}, buildMs={}, solveMs={}, branches={}, conflicts={}",
                status, snapshot.tasks().size(), devContextMap.size(), candidatePairsPruned, warmStartHintedTasks,
                modelBuildMs, solverWallMs, solver.numBranches(), solver.numConflicts());

        // 14. Process result with strict status distinction (NEVER report FEASIBLE as OPTIMAL)
        SolverResult.Status resultStatus;
        if (status == CpSolverStatus.OPTIMAL) {
            resultStatus = SolverResult.Status.OPTIMAL;
        } else if (status == CpSolverStatus.FEASIBLE) {
            resultStatus = SolverResult.Status.FEASIBLE;
        } else if (status == CpSolverStatus.INFEASIBLE) {
            return SolverResult.infeasible("Model proved infeasible by CP-SAT solver");
        } else if (status == CpSolverStatus.MODEL_INVALID) {
            return SolverResult.error("CP-SAT model invalid: " + solver.response().getUserTime());
        } else {
            Map<String, Object> unknownDetails = new HashMap<>();
            unknownDetails.put("workers", workers);
            unknownDetails.put("numWorkers", workers);
            unknownDetails.put("maxTimeSeconds", maxTime);
            unknownDetails.put("candidatePairsPruned", candidatePairsPruned);
            unknownDetails.put("warmStartHintedTasks", warmStartHintedTasks);
            unknownDetails.put("modelBuildMs", modelBuildMs);
            unknownDetails.put("solverWallMs", solverWallMs);
            return new SolverResult(
                    SolverResult.Status.UNKNOWN,
                    List.of(),
                    0L,
                    0L,
                    new SolverResult.Diagnostics(
                            status.name(),
                            solver.wallTime(),
                            solver.userTime(),
                            solver.response().getNumBooleans(),
                            solver.numBranches(),
                            solver.numConflicts(),
                            solver.bestObjectiveBound(),
                            solver.objectiveValue(),
                            "Search inconclusive within time limit (" + maxTime + "s)",
                            Collections.unmodifiableMap(unknownDetails)
                    )
            );
        }

        // 15. Extract assignments
        List<SolverResult.TaskAssignment> assignments = new ArrayList<>();
        for (TaskContext tc : taskContextMap.values()) {
            DeveloperCandidate chosen = null;
            for (DeveloperCandidate cand : tc.candidates) {
                if (solver.booleanValue(cand.assignVar)) {
                    chosen = cand;
                    break;
                }
            }

            if (chosen == null) {
                continue;
            }

            int startIdx = (int) solver.value(chosen.startCellVar);
            int slots = tc.slotsNeeded;
            List<WorkingCell> taskCells = chosen.devCtx.cells.subList(startIdx, startIdx + slots);

            Instant startAt = taskCells.get(0).startInstant;
            Instant finishAt = taskCells.get(taskCells.size() - 1).endInstant;

            // Group contiguous 30-min cells into WorkSegments
            List<SolverResult.WorkSegment> segments = new ArrayList<>();
            Instant segStart = taskCells.get(0).startInstant;
            Instant segEnd = taskCells.get(0).endInstant;
            int segMins = 30;

            for (int i = 1; i < taskCells.size(); i++) {
                WorkingCell cell = taskCells.get(i);
                if (cell.startInstant.equals(segEnd)) {
                    segEnd = cell.endInstant;
                    segMins += 30;
                } else {
                    segments.add(new SolverResult.WorkSegment(segStart, segEnd, segMins));
                    segStart = cell.startInstant;
                    segEnd = cell.endInstant;
                    segMins = 30;
                }
            }
            segments.add(new SolverResult.WorkSegment(segStart, segEnd, segMins));

            assignments.add(new SolverResult.TaskAssignment(
                    tc.task.taskId(),
                    tc.task.taskKey(),
                    chosen.devCtx.developerId,
                    startAt,
                    finishAt,
                    slots * 30,
                    segments
            ));
        }

        long makespanMinutes = (long) solver.value(makespan);
        long totalLateness = 0L;
        for (IntVar lVar : latenessVars) {
            totalLateness += (long) solver.value(lVar);
        }

        Map<String, Object> details = new HashMap<>();
        details.put("numTasks", snapshot.tasks().size());
        details.put("numDevelopers", snapshot.developers().size());
        details.put("numWorkers", workers);
        details.put("maxTimeSeconds", maxTime);
        details.put("candidatePairsPruned", candidatePairsPruned);
        details.put("warmStartHintedTasks", warmStartHintedTasks);
        details.put("modelBuildMs", modelBuildMs);
        details.put("solverWallMs", solverWallMs);

        SolverResult.Diagnostics diag = new SolverResult.Diagnostics(
                status.name(),
                solver.wallTime(),
                solver.userTime(),
                solver.response().getNumBooleans(),
                solver.numBranches(),
                solver.numConflicts(),
                solver.bestObjectiveBound(),
                solver.objectiveValue(),
                "Solved with status: " + status.name(),
                Collections.unmodifiableMap(details)
        );

        return new SolverResult(resultStatus, assignments, makespanMinutes, totalLateness, diag);
    }

    private List<SolverInputSnapshot.TaskItem> computeTopologicalOrder(
            Map<UUID, SolverInputSnapshot.TaskItem> taskById,
            Map<UUID, Integer> taskIndex,
            Map<UUID, Integer> slotsNeededByTask,
            Map<UUID, List<DepEdge>> outgoingEdges,
            Map<UUID, Integer> inDegree) {

        Comparator<SolverInputSnapshot.TaskItem> taskPriority = Comparator
                .comparing((SolverInputSnapshot.TaskItem t) -> t.strictMilestone() ? 0 : 1)
                .thenComparing(t -> t.milestoneDeadline() != null ? t.milestoneDeadline() : LocalDate.MAX)
                .thenComparing(t -> -slotsNeededByTask.getOrDefault(t.taskId(), 1))
                .thenComparingInt(t -> taskIndex.getOrDefault(t.taskId(), 0));

        PriorityQueue<SolverInputSnapshot.TaskItem> queue = new PriorityQueue<>(taskPriority);
        Map<UUID, Integer> remainingInDegree = new HashMap<>(inDegree);
        for (Map.Entry<UUID, Integer> entry : remainingInDegree.entrySet()) {
            if (entry.getValue() == 0) {
                queue.add(taskById.get(entry.getKey()));
            }
        }

        List<SolverInputSnapshot.TaskItem> topoOrder = new ArrayList<>(taskById.size());
        while (!queue.isEmpty()) {
            SolverInputSnapshot.TaskItem current = queue.poll();
            topoOrder.add(current);
            for (DepEdge edge : outgoingEdges.getOrDefault(current.taskId(), List.of())) {
                UUID succId = edge.successorId();
                int updated = remainingInDegree.get(succId) - 1;
                remainingInDegree.put(succId, updated);
                if (updated == 0) {
                    queue.add(taskById.get(succId));
                }
            }
        }
        return topoOrder;
    }

    private boolean isBasicCandidateEligible(
            SolverInputSnapshot.TaskItem task,
            DeveloperContext devCtx,
            int slotsNeeded) {
        if (task.fixedAssigneeId() != null && !task.fixedAssigneeId().equals(devCtx.developerId)) {
            return false;
        }
        for (SolverInputSnapshot.SkillRequirement req : task.requiredSkills()) {
            String normSkill = req.skill().strip().toLowerCase(Locale.ROOT);
            int devLevel = devCtx.skills.getOrDefault(normSkill, 0);
            if (devLevel < req.level()) {
                return false;
            }
        }
        return devCtx.cells.size() >= slotsNeeded;
    }

    /** Binary search for smallest index in [low, high] where values[idx] >= target; returns high + 1 if none. */
    private int lowerBound(long[] values, long target, int low, int high) {
        int lo = low;
        int hi = high;
        int ans = high + 1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (values[mid] >= target) {
                ans = mid;
                hi = mid - 1;
            } else {
                lo = mid + 1;
            }
        }
        return ans;
    }

    /** Binary search for largest index in [0, high] where cellEndMinutes[idx + slotsNeeded - 1] <= targetEnd; returns -1 if none. */
    private int upperBoundEnd(long[] cellEndMinutes, long targetEnd, int slotsNeeded, int high) {
        int lo = 0;
        int hi = high;
        int ans = -1;
        while (lo <= hi) {
            int mid = (lo + hi) >>> 1;
            if (cellEndMinutes[mid + slotsNeeded - 1] <= targetEnd) {
                ans = mid;
                lo = mid + 1;
            } else {
                hi = mid - 1;
            }
        }
        return ans;
    }

    private List<DepEdge> collectEdges(Map<UUID, List<DepEdge>> outgoingEdges) {
        List<DepEdge> all = new ArrayList<>();
        for (List<DepEdge> list : outgoingEdges.values()) {
            all.addAll(list);
        }
        return all;
    }

    private SolverResult computeBackwardBoundsAndPrune(
            List<SolverInputSnapshot.TaskItem> topoOrder,
            Map<UUID, Integer> slotsNeededByTask,
            Map<UUID, List<DepEdge>> outgoingEdges,
            Map<UUID, List<DeveloperCandidate>> sourceCandidatesByTask,
            Map<UUID, Long> earliestStartMin,
            Map<UUID, Long> earliestEndMin,
            Map<UUID, Long> latestStartMin,
            Map<UUID, Long> latestEndMin,
            Map<UUID, List<DeveloperCandidate>> targetCandidatesByTask,
            long horizonCapMinutes,
            Instant horizonStartInstant,
            ZoneId zone) {

        for (int i = topoOrder.size() - 1; i >= 0; i--) {
            SolverInputSnapshot.TaskItem task = topoOrder.get(i);
            UUID tid = task.taskId();
            int slotsNeeded = slotsNeededByTask.get(tid);

            long le = horizonCapMinutes;
            if (task.milestoneDeadline() != null && task.strictMilestone()) {
                Instant deadlineInstant = task.milestoneDeadline().plusDays(1).atStartOfDay(zone).toInstant();
                long deadlineMinute = Duration.between(horizonStartInstant, deadlineInstant).toMinutes();
                le = Math.min(le, deadlineMinute);
            }
            for (DepEdge edge : outgoingEdges.get(tid)) {
                long succLatestStart = latestStartMin.get(edge.successorId());
                le = Math.min(le, succLatestStart - edge.lagMinutes());
            }

            if (le < earliestEndMin.get(tid)) {
                return SolverResult.infeasible("Task " + task.taskKey() + " violates horizon or strict milestone deadline bounds");
            }

            long es = earliestStartMin.get(tid);
            List<DeveloperCandidate> validCands = new ArrayList<>();
            long maxStart = Long.MIN_VALUE;
            long maxEnd = Long.MIN_VALUE;

            for (DeveloperCandidate cand : sourceCandidatesByTask.get(tid)) {
                int maxAllowedStartIdx = cand.devCtx.cells.size() - slotsNeeded;
                int minCell = lowerBound(cand.devCtx.cellStartMinutes, es, 0, maxAllowedStartIdx);
                int maxCell = upperBoundEnd(cand.devCtx.cellEndMinutes, le, slotsNeeded, maxAllowedStartIdx);
                if (minCell > maxCell) {
                    continue;
                }
                cand.minStartCell = minCell;
                cand.maxStartCell = maxCell;
                validCands.add(cand);
                maxStart = Math.max(maxStart, cand.devCtx.cellStartMinutes[maxCell]);
                maxEnd = Math.max(maxEnd, cand.devCtx.cellEndMinutes[maxCell + slotsNeeded - 1]);
            }

            if (validCands.isEmpty()) {
                return SolverResult.infeasible("Task " + task.taskKey() + " has no eligible developer within feasible time window");
            }

            latestStartMin.put(tid, maxStart);
            latestEndMin.put(tid, maxEnd);
            targetCandidatesByTask.put(tid, validCands);
        }
        return null;
    }

    private Map<UUID, GreedyPlacement> computeGreedyPlacements(
            List<SolverInputSnapshot.TaskItem> topoOrder,
            Map<UUID, Integer> slotsNeededByTask,
            Map<UUID, List<DeveloperCandidate>> candidatesByTask,
            Map<UUID, DeveloperContext> devContextMap,
            Map<UUID, Long> earliestStartMin,
            Map<UUID, Long> latestEndMin,
            Map<UUID, List<DepEdge>> incomingEdges) {

        Map<UUID, boolean[]> devUsedCells = new HashMap<>(devContextMap.size());
        for (DeveloperContext devCtx : devContextMap.values()) {
            devUsedCells.put(devCtx.developerId, new boolean[devCtx.cells.size()]);
        }

        Map<UUID, Long> greedyEndMin = new HashMap<>(topoOrder.size());
        Map<UUID, GreedyPlacement> placements = new HashMap<>(topoOrder.size());

        for (SolverInputSnapshot.TaskItem task : topoOrder) {
            UUID tid = task.taskId();
            int slotsNeeded = slotsNeededByTask.get(tid);
            List<DeveloperCandidate> cands = candidatesByTask.get(tid);
            long readyMin = earliestStartMin.getOrDefault(tid, 0L);
            for (DepEdge inEdge : incomingEdges.getOrDefault(tid, List.of())) {
                Long predFinish = greedyEndMin.get(inEdge.predecessorId());
                if (predFinish != null) {
                    readyMin = Math.max(readyMin, predFinish + inEdge.lagMinutes());
                }
            }
            long maxAllowedEnd = latestEndMin.getOrDefault(tid, Long.MAX_VALUE);

            DeveloperCandidate bestCand = null;
            int bestStartIdx = -1;
            long bestStartMin = Long.MAX_VALUE;
            long bestEndMin = Long.MAX_VALUE;

            for (DeveloperCandidate cand : cands) {
                boolean[] used = devUsedCells.get(cand.devCtx.developerId);
                int minSearch = lowerBound(cand.devCtx.cellStartMinutes, readyMin, cand.minStartCell, cand.maxStartCell);
                int startIdx = findContiguousFreeSlot(used, minSearch, cand.maxStartCell, slotsNeeded);
                if (startIdx < 0) {
                    continue;
                }
                long candEnd = cand.devCtx.cellEndMinutes[startIdx + slotsNeeded - 1];
                if (candEnd > maxAllowedEnd) {
                    continue;
                }
                long candStart = cand.devCtx.cellStartMinutes[startIdx];
                if (candEnd < bestEndMin || (candEnd == bestEndMin && candStart < bestStartMin)) {
                    bestCand = cand;
                    bestStartIdx = startIdx;
                    bestStartMin = candStart;
                    bestEndMin = candEnd;
                }
            }

            if (bestCand == null) {
                return Map.of();
            }

            boolean[] used = devUsedCells.get(bestCand.devCtx.developerId);
            for (int k = 0; k < slotsNeeded; k++) {
                used[bestStartIdx + k] = true;
            }
            greedyEndMin.put(tid, bestEndMin);
            placements.put(tid, new GreedyPlacement(bestCand, bestStartIdx, bestStartMin, bestEndMin));
        }

        return placements;
    }

    private int applyWarmStartHints(
            CpModel model,
            Map<UUID, TaskContext> taskContextMap,
            Map<UUID, GreedyPlacement> placements) {
        if (placements.size() != taskContextMap.size()) {
            return 0;
        }
        for (TaskContext tc : taskContextMap.values()) {
            GreedyPlacement gp = placements.get(tc.task.taskId());
            if (gp == null) {
                return 0;
            }
            for (DeveloperCandidate cand : tc.candidates) {
                boolean chosen = cand == gp.candidate();
                model.addHint(cand.assignVar, chosen ? 1L : 0L);
                if (chosen) {
                    model.addHint(cand.startCellVar, gp.startCell());
                }
            }
            model.addHint(tc.taskStart, gp.startMin());
            model.addHint(tc.taskEnd, gp.endMin());
        }
        return placements.size();
    }

    private int findContiguousFreeSlot(boolean[] used, int minStart, int maxStart, int slotsNeeded) {
        int i = minStart;
        while (i <= maxStart) {
            int blockedAt = -1;
            for (int k = 0; k < slotsNeeded; k++) {
                if (used[i + k]) {
                    blockedAt = i + k;
                    break;
                }
            }
            if (blockedAt < 0) {
                return i;
            }
            i = blockedAt + 1;
        }
        return -1;
    }

    private DeveloperContext buildDeveloperContext(
            ResourceCapacitySnapshot.DeveloperCapacityRecord devRec,
            LocalDate horizonStart,
            LocalDate horizonEnd,
            ZoneId zone,
            Instant horizonStartInstant,
            List<SolverInputSnapshot.FrozenScheduleEntry> frozenEntries) {

        UUID devId = devRec.developerId();
        Map<String, Integer> skills = new HashMap<>();
        List<WorkingCell> cells = new ArrayList<>();

        // Aggregate skills
        for (ResourceCapacitySnapshot.CapacityInterval interval : devRec.intervals()) {
            for (SkillLevel sl : interval.skills()) {
                String norm = sl.skill().strip().toLowerCase(Locale.ROOT);
                skills.merge(norm, sl.level(), Math::max);
            }
        }

        // Frozen intervals for this developer
        List<TimeOff> frozenBlocks = new ArrayList<>();
        if (frozenEntries != null) {
            for (SolverInputSnapshot.FrozenScheduleEntry frozen : frozenEntries) {
                if (devId.equals(frozen.assigneeId())) {
                    frozenBlocks.add(new TimeOff(frozen.startAt(), frozen.finishAt()));
                }
            }
        }

        // Compile cells for each date
        LocalDate curDate = horizonStart;
        while (!curDate.isAfter(horizonEnd.minusDays(1))) {
            final LocalDate date = curDate;
            ResourceCapacitySnapshot.CapacityInterval matchingInterval = devRec.intervals().stream()
                    .filter(c -> !date.isBefore(c.effectiveFrom()) &&
                            (c.effectiveTo() == null || date.isBefore(c.effectiveTo())))
                    .findFirst()
                    .orElse(null);

            if (matchingInterval != null) {
                int dayOfWeek = date.getDayOfWeek().getValue();
                int minutesPerWorkday = matchingInterval.minutesPerDay();
                BigDecimal allocPct = matchingInterval.allocationPct() != null ? matchingInterval.allocationPct() : new BigDecimal("100");
                int dailyBudget = BigDecimal.valueOf(minutesPerWorkday)
                        .multiply(allocPct)
                        .divide(BigDecimal.valueOf(100), 0, RoundingMode.FLOOR)
                        .intValue();

                int maxSlotsOnDate = dailyBudget / 30;

                if (maxSlotsOnDate > 0) {
                    List<WeeklySlot> slotsForDay = matchingInterval.weeklySlots().stream()
                            .filter(s -> s.dayOfWeek() == dayOfWeek)
                            .sorted(Comparator.comparingInt(WeeklySlot::startMinute))
                            .toList();

                    Instant dayStart = date.atStartOfDay(zone).toInstant();
                    Instant dayEnd = date.plusDays(1).atStartOfDay(zone).toInstant();

                    // All time off + frozen blocks on this date
                    List<TimeOff> allBlocks = new ArrayList<>(matchingInterval.timeOff());
                    allBlocks.addAll(frozenBlocks);

                    List<BusyInterval> busyList = new ArrayList<>();
                    for (TimeOff block : allBlocks) {
                        if (block.startAt().isBefore(dayEnd) && block.endAt().isAfter(dayStart)) {
                            ZonedDateTime bStart = block.startAt().atZone(zone);
                            ZonedDateTime bEnd = block.endAt().atZone(zone);

                            int startMin = 0;
                            if (!bStart.toLocalDate().isBefore(date)) {
                                startMin = bStart.getHour() * 60 + bStart.getMinute();
                            }
                            int endMin = 1440;
                            if (!bEnd.toLocalDate().isAfter(date)) {
                                endMin = bEnd.getHour() * 60 + bEnd.getMinute();
                                if (bEnd.getSecond() > 0 || bEnd.getNano() > 0) {
                                    endMin = Math.min(1440, endMin + 1);
                                }
                            }
                            if (endMin > startMin) {
                                busyList.add(new BusyInterval(startMin, endMin));
                            }
                        }
                    }

                    List<AvailableInterval> available = new ArrayList<>();
                    for (WeeklySlot ws : slotsForDay) {
                        available.addAll(subtractBusy(new AvailableInterval(ws.startMinute(), ws.endMinute()), busyList));
                    }

                    int slotsAddedForDate = 0;
                    for (AvailableInterval ai : available) {
                        for (int m = ai.start; m + 30 <= ai.end; m += 30) {
                            if (slotsAddedForDate >= maxSlotsOnDate) {
                                break;
                            }
                            Instant cStart = date.atStartOfDay(zone).plusMinutes(m).toInstant();
                            Instant cEnd = date.atStartOfDay(zone).plusMinutes(m + 30).toInstant();
                            long startMinH = Duration.between(horizonStartInstant, cStart).toMinutes();
                            long endMinH = Duration.between(horizonStartInstant, cEnd).toMinutes();

                            cells.add(new WorkingCell(cells.size(), date, m, m + 30, cStart, cEnd, startMinH, endMinH));
                            slotsAddedForDate++;
                        }
                        if (slotsAddedForDate >= maxSlotsOnDate) {
                            break;
                        }
                    }
                }
            }
            curDate = curDate.plusDays(1);
        }

        long[] startMinutes = new long[cells.size()];
        long[] endMinutes = new long[cells.size()];
        for (int i = 0; i < cells.size(); i++) {
            startMinutes[i] = cells.get(i).startMinuteFromHorizon;
            endMinutes[i] = cells.get(i).endMinuteFromHorizon;
        }

        return new DeveloperContext(devId, skills, cells, startMinutes, endMinutes);
    }

    private List<AvailableInterval> subtractBusy(AvailableInterval base, List<BusyInterval> busyList) {
        List<AvailableInterval> current = new ArrayList<>(List.of(base));
        for (BusyInterval busy : busyList) {
            List<AvailableInterval> next = new ArrayList<>();
            for (AvailableInterval avail : current) {
                if (busy.end <= avail.start || busy.start >= avail.end) {
                    next.add(avail);
                } else {
                    if (busy.start > avail.start) {
                        next.add(new AvailableInterval(avail.start, busy.start));
                    }
                    if (busy.end < avail.end) {
                        next.add(new AvailableInterval(busy.end, avail.end));
                    }
                }
            }
            current = next;
        }
        return current;
    }

    // Context helper classes
    private static class DeveloperContext {
        final UUID developerId;
        final Map<String, Integer> skills;
        final List<WorkingCell> cells;
        final long[] cellStartMinutes;
        final long[] cellEndMinutes;
        final List<IntervalVar> intervals = new ArrayList<>();

        DeveloperContext(UUID developerId, Map<String, Integer> skills, List<WorkingCell> cells, long[] cellStartMinutes, long[] cellEndMinutes) {
            this.developerId = developerId;
            this.skills = skills;
            this.cells = cells;
            this.cellStartMinutes = cellStartMinutes;
            this.cellEndMinutes = cellEndMinutes;
        }
    }

    private static class DeveloperCandidate {
        final DeveloperContext devCtx;
        final int slotsNeeded;
        int minStartCell;
        int maxStartCell;
        BoolVar assignVar;
        IntVar startCellVar;
        IntVar endCellVar;

        DeveloperCandidate(DeveloperContext devCtx, int slotsNeeded) {
            this.devCtx = devCtx;
            this.slotsNeeded = slotsNeeded;
        }
    }

    private record DepEdge(UUID predecessorId, UUID successorId, int lagMinutes) {}

    private record GreedyPlacement(DeveloperCandidate candidate, int startCell, long startMin, long endMin) {}

    private static class TaskContext {
        final SolverInputSnapshot.TaskItem task;
        final int slotsNeeded;
        final IntVar taskStart;
        final IntVar taskEnd;
        final List<DeveloperCandidate> candidates;

        TaskContext(SolverInputSnapshot.TaskItem task, int slotsNeeded, IntVar taskStart, IntVar taskEnd, List<DeveloperCandidate> candidates) {
            this.task = task;
            this.slotsNeeded = slotsNeeded;
            this.taskStart = taskStart;
            this.taskEnd = taskEnd;
            this.candidates = candidates;
        }
    }

    private record WorkingCell(
            int index,
            LocalDate date,
            int startMinuteOfDay,
            int endMinuteOfDay,
            Instant startInstant,
            Instant endInstant,
            long startMinuteFromHorizon,
            long endMinuteFromHorizon
    ) {}

    private record BusyInterval(int start, int end) {}
    private record AvailableInterval(int start, int end) {}
}
