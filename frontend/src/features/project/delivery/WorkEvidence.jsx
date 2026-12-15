"use client";

import { useCallback, useState } from "react";
import { DataView, Status, useDeliveryData } from "./DeliveryUI";
import { displayDate, label } from "./delivery-model";
import styles from "./Delivery.module.css";

export default function WorkEvidence({ api, item, refresh }) {
    const [linked, setLinked] = useState(false);
    const load = useCallback(() => api.qualityGate(item.id), [api, item.id]);
    const result = useDeliveryData(load, refresh);

    return (
        <section className={styles.fields} aria-label="Quality gate">
            <div className={styles.toolbar}>
                <h3>Quality gate</h3>
                {!result.loading && !result.error && (
                    <button className={styles.button} type="button" onClick={result.retry}>Refresh evidence</button>
                )}
            </div>
            <DataView result={result} noun="quality gate evidence">
                {(gate) => (
                    <>
                        <Status value={gate.status} />
                        {gate.details && !gate.blockers?.length && <p className={styles.text}>{gate.details}</p>}
                        {gate.blockers?.length > 0 && <ul className={styles.evidenceList}>
                            {gate.blockers.map((blocker, index) => <li className={styles.text} key={index}>{blocker}</li>)}
                        </ul>}
                        {item.workKind === "CODE" && gate.prNumber != null && (
                            <dl className={styles.metrics}>
                                <div><dt>Pull request</dt><dd>#{gate.prNumber}</dd></div>
                                {gate.headSha && <div><dt>Head commit</dt><dd><code title={gate.headSha}>{gate.headSha.slice(0, 12)}</code></dd></div>}
                                <div><dt>CI</dt><dd>{gate.ciPassed ? "Passed" : "Pending or failed"}</dd></div>
                                <div><dt>Human review</dt><dd>{gate.reviewPassed ? "Passed" : "Pending or failed"}</dd></div>
                                <div><dt>Acceptance criteria</dt><dd>{gate.criteriaPassed ? "Verified" : "Unverified"}</dd></div>
                            </dl>
                        )}
                        {item.workKind === "CODE" && gate.headSha && gate.prNumber != null && (
                            <>
                                <div>
                                    <button type="button" className={styles.button} aria-expanded={linked}
                                        onClick={() => setLinked(!linked)}>{linked ? "Hide linked records" : "Show linked records"}</button>
                                </div>
                                {linked && <LinkedRecords api={api} workItemId={item.id} gate={gate} refresh={refresh} />}
                            </>
                        )}
                    </>
                )}
            </DataView>
        </section>
    );
}

function LinkedRecords({ api, workItemId, gate, refresh }) {
    const load = useCallback(() => api.linkedCodeEvidence(workItemId), [api, workItemId]);
    const data = useDeliveryData(load, refresh);
    function matchesGate(record) {
        return record.prNumber === gate.prNumber && record.headSha?.toLowerCase() === gate.headSha.toLowerCase();
    }

    return (
        <DataView result={data} noun="linked CI and review records">
            {({ runs, reviews }) => {
                const matchingRuns = runs.filter(matchesGate);
                const humanReviews = reviews.filter((review) => matchesGate(review) && review.reviewerKind === "HUMAN");
                return (
                    <div className={styles.fields}>
                        <h3>CI runs on this head</h3>
                        {matchingRuns.length ? (
                            <ul className={styles.history}>
                                {matchingRuns.map((run) => <li key={run.id}>
                                    <p>Run {run.githubRunId} · {label(run.status)}{run.conclusion && ` · ${label(run.conclusion)}`}</p>
                                    <span className={styles.subtle}>{displayDate(run.completedAt ?? run.createdAt)}</span>
                                </li>)}
                            </ul>
                        ) : <p className={styles.subtle}>No task-linked CI runs for this head.</p>}
                        <h3>Human reviews on this head</h3>
                        {humanReviews.length ? (
                            <ul className={styles.history}>
                                {humanReviews.map((review) => <li key={review.id}>
                                    <p>{label(review.status)} · {displayDate(review.completedAt ?? review.createdAt)}</p>
                                    {review.summary && <p className={styles.text}>{review.summary}</p>}
                                </li>)}
                            </ul>
                        ) : <p className={styles.subtle}>No task-linked human reviews for this head.</p>}
                    </div>
                );
            }}
        </DataView>
    );
}
