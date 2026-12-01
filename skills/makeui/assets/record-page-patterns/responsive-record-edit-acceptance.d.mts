type EditIdentity = { recordId: string; query: string; draft: string };
type JsonValue = null | string | number | boolean | readonly JsonValue[] | JsonObject;
type JsonObject = { readonly [key: string]: JsonValue };
type EditSnapshot = EditIdentity & {
  width: number;
  mode: 'mobile' | 'tablet' | 'desktop';
  reads: number;
  writes: number;
};
type EditSaveEvidence = {
  recordId: string;
  payload: JsonObject;
  succeeded: boolean;
  readback: { recordId: string; fields: JsonObject };
};

export function assertResponsiveRecordEdit(input: {
  resize: (width: number) => Promise<void>;
  read: () => EditSnapshot;
  save: () => Promise<EditSaveEvidence>;
  expected: EditIdentity & { payload: JsonObject; persisted: JsonObject };
}): Promise<void>;
