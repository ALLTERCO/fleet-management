// Fair order for a budgeted sweep: an org or rule that spent the budget goes last next time.

// Leader-local: a new leader starts from the first org, which is today's order.
export class OrgRotation {
    #cursor: string | null = null;

    // Sorted ids, starting after the cursor and wrapping, so the order is stable between ticks.
    plan(orgs: readonly string[]): string[] {
        const sorted = [...new Set(orgs)].sort();
        const after = this.#cursor;
        const start = after === null ? 0 : sorted.findIndex((id) => id > after);
        if (start <= 0) return sorted;
        return [...sorted.slice(start), ...sorted.slice(0, start)];
    }

    // Stopping early resumes after the last started org, so the one that spent the budget goes last.
    settle(plan: readonly string[], started: number): void {
        if (started <= 0 || plan.length === 0) return;
        this.#cursor = started >= plan.length ? plan[0] : plan[started - 1];
    }

    reset(): void {
        this.#cursor = null;
    }
}

// Never attempted first, then the least recently attempted; ties keep their order.
export function orderRulesByLastAttempt<T extends {id: number}>(
    rules: readonly T[],
    attempts: {get(id: number): number | undefined}
): T[] {
    const at = (rule: T) => attempts.get(rule.id) ?? Number.NEGATIVE_INFINITY;
    return rules
        .map((rule, index) => ({rule, index, at: at(rule)}))
        .sort((a, b) =>
            a.at === b.at ? a.index - b.index : a.at < b.at ? -1 : 1
        )
        .map((entry) => entry.rule);
}
