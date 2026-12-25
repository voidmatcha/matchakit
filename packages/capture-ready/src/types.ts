export type CaptureObservation = {
  sampledAtMs: number | null;
  status: 'clear' | 'blocked' | 'inconclusive';
  reasons: string[];
  metrics: null | {
    nodes: number;
    activeAnimations: number;
    infiniteAnimations: number;
    pendingImages: number;
    failedImages: number;
  };
};
export type CaptureDiagnostic = CaptureObservation & {
  schemaVersion: 1;
  diagnosticOnly: true;
  acceptanceEligible: false;
};
export interface CapturePage {
  evaluate(read: (selector: string) => CaptureObservation, selector: string): Promise<CaptureObservation>;
}
