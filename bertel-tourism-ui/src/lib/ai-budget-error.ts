export class AiBudgetError extends Error {
  constructor(public readonly code: 'ai_budget_exhausted' | 'ai_budget_unavailable' | 'ai_cost_unbounded') {
    super(code);
  }
}
