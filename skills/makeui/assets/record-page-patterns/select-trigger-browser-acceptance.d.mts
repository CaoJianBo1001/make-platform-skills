export type SelectTriggerAffix = Element | { icon: Element; slot: Element };

export type SelectTriggerElements = {
  trigger: Element;
  border?: Element;
  content: Element;
  affixes: readonly SelectTriggerAffix[];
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
): Promise<SelectTriggerSpacing>;
