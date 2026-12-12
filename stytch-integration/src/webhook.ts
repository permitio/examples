import { Webhook, WebhookVerificationError } from 'standardwebhooks';
import type { PermitClient } from '#src/permit';
import type { StytchClient } from '#src/stytch';
import { deleteMember, deleteOrganization, syncMember, syncOrganization } from '#src/sync';

/** The fields of a Stytch webhook event the sync reads. */
export interface StytchEvent {
  eventId: string;
  /** `source.object_type.action`, lowercase, such as `direct.member.update`. */
  type: string;
  objectType: string;
  action: string;
  /** The ID of the member or organization the event is about. */
  id: string;
  /** The member's organization, for member events. */
  organizationId: string | undefined;
}

/** The request is not a Stytch event signed with the endpoint's secret: 401. */
export class SignatureError extends Error {
  override name = 'SignatureError';
}

/** The signed body is not a Stytch event the app can read: 400. */
export class EventError extends Error {
  override name = 'EventError';
}

/**
 * Checks the signature Stytch's webhook sender, Svix, puts on every delivery (`svix-id`,
 * `svix-timestamp` and `svix-signature` over the raw body), and that the timestamp is within five
 * minutes, so an old delivery can't be replayed. Svix signs to the Standard Webhooks spec, so the
 * spec's reference library checks it. Returns the parsed body.
 */
export function verifySignature(
  secret: string,
  rawBody: string,
  headers: Record<string, string | string[] | undefined>,
): unknown {
  const header = (name: string) => {
    const value = headers[name];
    return typeof value === 'string' ? value : '';
  };
  try {
    return new Webhook(secret).verify(rawBody, {
      'webhook-id': header('svix-id'),
      'webhook-timestamp': header('svix-timestamp'),
      'webhook-signature': header('svix-signature'),
    });
  } catch (err) {
    if (err instanceof WebhookVerificationError)
      throw new SignatureError(`The webhook signature is not valid: ${err.message}`, {
        cause: err,
      });
    throw err;
  }
}

function field(body: Record<string, unknown>, name: string): string {
  const value = body[name];
  if (typeof value !== 'string' || value === '')
    throw new EventError(`The event has no ${name}: expected a Stytch webhook event`);
  return value;
}

/** Reads the fields the sync needs from a verified event body. */
export function parseEvent(body: unknown): StytchEvent {
  if (typeof body !== 'object' || body === null || Array.isArray(body))
    throw new EventError('The event is not a JSON object');
  const event = body as Record<string, unknown>;
  const source = field(event, 'source').toLowerCase();
  const objectType = field(event, 'object_type').toLowerCase();
  const action = field(event, 'action').toLowerCase();
  // Member events carry the organization in the member (create, update) or in details (delete).
  const member = event['member'] as { organization_id?: unknown } | undefined;
  const details = event['details'] as { organization_id?: unknown } | undefined;
  const organizationId = [member?.organization_id, details?.organization_id].find(
    (v): v is string => typeof v === 'string' && v !== '',
  );
  return {
    eventId: field(event, 'event_id'),
    type: `${source}.${objectType}.${action}`,
    objectType,
    action,
    id: field(event, 'id'),
    organizationId,
  };
}

export interface HandlerDeps {
  permit: PermitClient;
  stytch: StytchClient;
}

/**
 * Applies one event to Permit and says what it did. Create and update events are a signal to read
 * the member or organization from Stytch, as Stytch recommends: events can arrive out of order, so
 * the payload may be older than what Stytch holds now. Events for other objects are ignored.
 */
export async function handleEvent({ permit, stytch }: HandlerDeps, event: StytchEvent) {
  const { objectType, action, id } = event;
  if (objectType === 'member' && (action === 'create' || action === 'update')) {
    if (event.organizationId === undefined)
      throw new EventError(`The ${event.type} event names no organization`);
    const found = await stytch.getMember(event.organizationId, id);
    if (found === undefined) return `skipped: ${id} is no longer in Stytch`;
    const sync = await syncMember(permit, found.member, found.organization);
    const roles = sync.roles.length > 0 ? sync.roles.join(', ') : 'no roles';
    const skipped =
      sync.skipped.length > 0 ? `; not in Permit, skipped: ${sync.skipped.join(', ')}` : '';
    const verb = sync.created ? 'created' : 'updated';
    const email = found.member.email_address;
    const organization = found.organization.organization_name;
    return `${verb} user ${email} with ${roles} in ${organization}${skipped}`;
  }
  if (objectType === 'member' && action === 'delete') {
    const result = await deleteMember(permit, id);
    return result === 'deleted' ? `deleted user ${id}` : `user ${id} was already gone`;
  }
  if (objectType === 'organization' && (action === 'create' || action === 'update')) {
    const organization = await stytch.getOrganization(id);
    if (organization === undefined) return `skipped: ${id} is no longer in Stytch`;
    const result = await syncOrganization(permit, organization);
    return `${result} tenant ${organization.organization_name}`;
  }
  if (objectType === 'organization' && action === 'delete') {
    const result = await deleteOrganization(permit, id);
    return result === 'deleted' ? `deleted tenant ${id}` : `tenant ${id} was already gone`;
  }
  return 'ignored: the sync does not handle this event';
}
