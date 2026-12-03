export function createRequestSequence() {
  let latestRequestId = 0;

  return {
    next: () => ++latestRequestId,
    isCurrent: (requestId: number) => requestId === latestRequestId,
  };
}
