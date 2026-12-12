/** One webhook delivery the app received, as the dashboard lists it. */
export interface Delivery {
  /** When the app received it, as an ISO 8601 timestamp. */
  at: string;
  /** Such as `direct.member.update`, or `unsigned` for a delivery that failed the signature. */
  type: string;
  /** The member or organization the event is about. */
  subject: string;
  outcome: string;
  ok: boolean;
}

/** The latest deliveries, newest first, in memory: a restart empties it. */
export class DeliveryLog {
  readonly #entries: Delivery[] = [];
  readonly #limit: number;

  constructor(limit = 50) {
    this.#limit = limit;
  }

  add(delivery: Omit<Delivery, 'at'>, at: Date = new Date()): void {
    this.#entries.unshift({ at: at.toISOString(), ...delivery });
    this.#entries.length = Math.min(this.#entries.length, this.#limit);
  }

  list(): readonly Delivery[] {
    return [...this.#entries];
  }
}
