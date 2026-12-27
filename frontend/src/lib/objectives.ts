/** Natural-language objectives sent to the agent. Wording matters: the backend reads these terms. */
export const DEFAULT_OBJECTIVE =
  'Find the maximum settlement: read and validate all invoices, build the obligation network, find circular dependencies, optimise the offset, verify every financial position and request participant approvals.';

export const REPLAN_OBJECTIVE =
  'Replan the settlement after participant rejections: apply every rejection, limit and withdrawal, find the best settlement that remains, verify every financial position and request fresh approvals.';

export const EXCLUDE_DISPUTED_OBJECTIVE =
  'Validate every invoice, leave disputed and unverified invoices out, optimise the settlement with the invoices that remain, verify every financial position and request participant approvals.';
