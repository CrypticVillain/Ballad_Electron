// Types for measure-realtime.mjs (its test, apps/desktop/src/main/table/cloud/measure.test.ts, is TypeScript).

export type SendResult = 'ok' | 'rate' | 'error' | 'timeout';

export type MeasurePayload = { s: string; i: number; pad: string };

export interface Transport {
  send(payload: MeasurePayload): Promise<SendResult>;
  onMessage(cb: (payload: unknown) => void): void;
  /** Waits until the connection can send (after a limit closed it). */
  ready?(): Promise<void>;
  /** Rate or limit notices from the server since last asked. */
  notices?(): number;
}

export type Plan = {
  rates: number[];
  seconds: number;
  ratePayload: number;
  sizes: number[];
  sizeCount: number;
  sizeRate: number;
  pause: number;
  settle: number;
  delivered: number;
};

export type StepResult = {
  kind: 'rate' | 'size';
  rate: number;
  bytes: number;
  sent: number;
  ok: number;
  errors: number;
  timeouts: number;
  rateErrors: number;
  received: number;
  ms: number;
};

export type Clock = { now?(): number; sleep?(ms: number): Promise<void>; log?(step: StepResult): void };

export const DEFAULT_PLAN: Plan;
/** Realtime messages a second the project's plan allows all its apps together (the Free plan's). */
export const PLAN_RATE: number;
export function parseEnv(text: string): Record<string, string>;
export function looksSecret(key: string | null | undefined): boolean;
export function runBursts(transport: Transport, plan?: Partial<Plan>, clock?: Clock): Promise<StepResult[]>;
export function recommend(
  results: StepResult[],
  share?: number,
  planRate?: number,
): { sustained: number | null; biggest: number | null; caps: { piece: number | null; perSecond: number | null; burst: number | null } };
