export type SelectTriggerElements = {
  trigger: Element;
  content: Element;
  affixes: readonly Element[];
};

export type SelectTriggerSpacing = {
  endInset: number;
  contentGap: number;
};

export function assertSelectTriggerSpacing(
  input: { actual: SelectTriggerElements } & (
    | { reference: SelectTriggerElements; minimum?: never }
    | { minimum: SelectTriggerSpacing; reference?: never }
  ),
): SelectTriggerSpacing;
