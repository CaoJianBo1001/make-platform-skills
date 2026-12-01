export function assertMobileBrandSwitch<Design>(input: {
  plans: readonly [
    { design: Design; primary: string; onPrimary: string; link: string },
    { design: Design; primary: string; onPrimary: string; link: string },
  ];
  applyDesign: (design: Design | null) => void | Promise<void>;
  readTargets: () => {
    host: Element;
    action: Element;
    link: Element;
    field: Element;
    portal: Element;
    portalAction: Element;
  };
  readSession: () => { recordId: string; draft: string; selection: string; requests: number };
  settle: () => void | Promise<void>;
}): Promise<void>;
