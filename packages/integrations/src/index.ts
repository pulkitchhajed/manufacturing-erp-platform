import { createHash, randomUUID } from 'node:crypto';

// -----------------------------------------------------------------------------
// 1. GST GSP/ASP Adapter Interface (IRN, E-Way Bill, 24h Cancel, GSTR-2B)
// -----------------------------------------------------------------------------
export interface GstIrnRequest {
  companyGstin: string;
  docNumber: string;
  docDate: string;
  buyerGstin: string;
  taxableAmount: number;
  gstAmount: number;
}

export interface GstIrnResponse {
  irn: string;
  ackNo: string;
  ackDate: string;
  signedQrCode: string;
}

export interface GstGspAdapter {
  generateIrn(req: GstIrnRequest): Promise<GstIrnResponse>;
  cancelIrn(irn: string, reasonCode: '1' | '2' | '3' | '4'): Promise<{ cancelledAt: string }>;
  generateEwayBill(req: { irn: string; vehicleNo: string; transporterId?: string; distanceKm: number }): Promise<{ ewayBillNo: string; validUpto: string }>;
}

/** Deterministic sandbox adapter (swap with ClearTax / Masters India / Sandbox GSP via env). */
export class SandboxGstGspAdapter implements GstGspAdapter {
  async generateIrn(req: GstIrnRequest): Promise<GstIrnResponse> {
    const irn = createHash('sha256').update(`${req.companyGstin}|${req.docNumber}|${req.docDate}`).digest('hex').toUpperCase();
    return {
      irn,
      ackNo: `SBX-${Date.now().toString().slice(-9)}`,
      ackDate: new Date().toISOString(),
      signedQrCode: `GSTIRN:${req.docNumber}:${irn.slice(0, 12)}`,
    };
  }
  async cancelIrn(_irn: string, _reasonCode: '1' | '2' | '3' | '4') {
    return { cancelledAt: new Date().toISOString() };
  }
  async generateEwayBill(req: { irn: string; vehicleNo: string; distanceKm: number }) {
    const valid = new Date(Date.now() + Math.max(1, Math.ceil(req.distanceKm / 200)) * 86_400_000).toISOString();
    return { ewayBillNo: `EWB-${Date.now().toString().slice(-10)}`, validUpto: valid };
  }
}

// -----------------------------------------------------------------------------
// 2. Email Provider Adapter (AWS SES / Postmark / Sandbox)
// -----------------------------------------------------------------------------
export interface EmailMessage {
  to: string;
  subject: string;
  text: string;
}

export interface EmailAdapter {
  send(msg: EmailMessage): Promise<{ messageId: string }>;
}

export class SandboxEmailAdapter implements EmailAdapter {
  readonly sent: EmailMessage[] = [];
  async send(msg: EmailMessage) {
    this.sent.push(msg);
    return { messageId: `sbx-${randomUUID()}` };
  }
}

// -----------------------------------------------------------------------------
// 3. Transactional Outbox Relay with Retry + Dead-Letter Queue (DLQ)
// -----------------------------------------------------------------------------
export interface OutboxJob {
  id: string;
  eventType: string;
  payload: Record<string, unknown>;
  status: 'PENDING' | 'DONE' | 'DEAD_LETTER';
  attempts: number;
  lastError?: string;
}

export class OutboxRelay {
  readonly queue: OutboxJob[] = [];
  private readonly handlers = new Map<string, (payload: Record<string, unknown>) => Promise<void>>();
  private readonly maxAttempts: number;

  constructor(maxAttempts = 3) {
    this.maxAttempts = maxAttempts;
  }

  register(eventType: string, handler: (payload: Record<string, unknown>) => Promise<void>): void {
    this.handlers.set(eventType, handler);
  }

  enqueue(eventType: string, payload: Record<string, unknown>): OutboxJob {
    const job: OutboxJob = { id: randomUUID(), eventType, payload, status: 'PENDING', attempts: 0 };
    this.queue.push(job);
    return job;
  }

  async flush(): Promise<{ done: number; retried: number; deadLettered: number }> {
    let done = 0;
    let retried = 0;
    let deadLettered = 0;
    for (const job of this.queue) {
      if (job.status !== 'PENDING') continue;
      const handler = this.handlers.get(job.eventType);
      if (!handler) {
        job.attempts++;
        job.lastError = `NO_HANDLER:${job.eventType}`;
        job.status = job.attempts >= this.maxAttempts ? 'DEAD_LETTER' : 'PENDING';
        if (job.status === 'DEAD_LETTER') deadLettered++;
        else retried++;
        continue;
      }
      try {
        job.attempts++;
        await handler(job.payload);
        job.status = 'DONE';
        done++;
      } catch (err) {
        job.lastError = (err as Error).message;
        if (job.attempts >= this.maxAttempts) {
          job.status = 'DEAD_LETTER';
          deadLettered++;
        } else {
          retried++;
        }
      }
    }
    return { done, retried, deadLettered };
  }
}
