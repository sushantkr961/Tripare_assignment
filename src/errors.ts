/**
 * True when the Temporal workflow failed because BOTH suppliers were down.
 *
 * The client throws a WorkflowFailedError whose `cause` is the ApplicationFailure
 * thrown in the workflow (type "AllSuppliersDown"). Checked by shape rather than
 * instanceof so the service layer does not depend on the Temporal client.
 */
export function isAllSuppliersDown(err: unknown): boolean {
  const cause = (err as { cause?: { type?: string } } | undefined)?.cause;
  return cause?.type === 'AllSuppliersDown';
}
