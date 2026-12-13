import type { IResource, Permit } from 'permitio';

import type { Visit } from '#src/data';

/** The PDP calls the approaches make: the part of the Permit SDK they use. */
export type Enforcer = Pick<Permit, 'bulkCheck' | 'check' | 'getUserPermissions'>;

/** The one user every check is made for. Setup gives it the `user` role in the default tenant. */
export const USER = 'fga_user';
const ACTION = 'read';
const TENANT = 'default';

/** One question the app sent the PDP for a visit, and its answer. */
export interface Question {
  label: string;
  allowed: boolean;
}

/** An approach's answer for one visit, with the questions the app asked to get it. */
export interface VisitDecision {
  allowed: boolean;
  questions: Question[];
}

export interface CheckResult {
  decisions: VisitDecision[];
  /** HTTP requests the app sent the PDP. */
  pdpRequests: number;
}

/**
 * Tradeoff 1, dirty enforcement code. Each condition is a simple, separate rule in Permit, so the
 * app asks three kinds of question per visit (the visit, each diagnosis, the practitioner) in one
 * bulk check, then ANDs the answers itself: part of the policy lives in this function.
 */
export async function flatCheck(permit: Enforcer, visits: readonly Visit[]): Promise<CheckResult> {
  const decisions = await Promise.all(
    visits.map(async (visit) => {
      const resources: { label: string; resource: IResource }[] = [
        {
          label: `visit ${visit.appointment_id}`,
          resource: { type: 'visit', tenant: TENANT, attributes: { ...visit } },
        },
        ...visit.diagnosis.map((diagnosis) => ({
          label: `diagnosis ${diagnosis}`,
          resource: { type: 'diagnosis', key: diagnosis, tenant: TENANT },
        })),
        {
          label: `practitioner ${visit.practitioner_id}`,
          resource: { type: 'practitioner', key: visit.practitioner_id, tenant: TENANT },
        },
      ];
      const answers = await permit.bulkCheck(
        resources.map(({ resource }) => ({ user: USER, action: ACTION, resource })),
      );
      if (answers.length !== resources.length)
        throw new Error(
          `The PDP answered ${answers.length} of the ${resources.length} checks for visit ` +
            visit.appointment_id,
        );
      const questions = resources.map(({ label }, i) => ({ label, allowed: answers[i] === true }));
      return { allowed: questions.every((q) => q.allowed), questions };
    }),
  );
  return { decisions, pdpRequests: visits.length };
}

/**
 * The visit roles the bool_mark graph derives. A visit is allowed when the user holds all three:
 * one each for the visit, its diagnoses and its practitioner being allowed.
 */
export const VISIT_ROLES = ['visit_user', 'diagnosis_visit_user', 'practitioner_visit_user'];

/**
 * Tradeoff 3, data manipulation. The relationships synced in advance (src/sync.ts, graphSync) hold
 * the whole rule, so the app sends only the visit keys, in one request, and reads the roles Permit
 * derived for each visit.
 */
export async function graphCheck(permit: Enforcer, visits: readonly Visit[]): Promise<CheckResult> {
  const permissions = await permit.getUserPermissions(
    USER,
    [TENANT],
    visits.map(({ appointment_id }) => `visit:${appointment_id}`),
  );
  const decisions = visits.map(({ appointment_id }) => {
    const roles = permissions[`visit:${appointment_id}`]?.roles ?? [];
    const questions = VISIT_ROLES.map((role) => ({ label: role, allowed: roles.includes(role) }));
    return { allowed: questions.every((q) => q.allowed), questions };
  });
  return { decisions, pdpRequests: 1 };
}

/**
 * Tradeoff 2 (complex policy code) and the foreign-key approach: one plain check per visit, with
 * the visit's own attributes. The policy decides everything. The empty appointment_id keeps the
 * first approach's `non_consealed_visit` rule from answering these checks (see terraform/main.tf).
 */
export async function singleCheck(
  permit: Enforcer,
  visits: readonly Visit[],
): Promise<CheckResult> {
  const decisions = await Promise.all(
    visits.map(async ({ concealed, diagnosis, practitioner_id, appointment_id }) => {
      const allowed = await permit.check(USER, ACTION, {
        type: 'visit',
        tenant: TENANT,
        attributes: { concealed, diagnosis, practitioner_id, appointment_id: '' },
      });
      return { allowed, questions: [{ label: `visit ${appointment_id}`, allowed }] };
    }),
  );
  return { decisions, pdpRequests: visits.length };
}
