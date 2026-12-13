import { useOutletContext } from 'react-router';
import type { DashboardContext } from '~/dashboard/layout';
import { roleLabel } from '~/data/users';
import {
  ACTIONS,
  permissionKey,
  RESOURCES,
  type ActionResource,
  type Permissions,
} from '~/permissions';
import { usePermissions } from '~/usePermissions';

const COLUMNS = ['create', 'read', 'update', 'delete'] as const;

/** One check's answer, labelled `create:projects allowed` (or `denied`) for screen readers. */
function Decision({ check, permissions }: { check: ActionResource; permissions: Permissions }) {
  const key = permissionKey(check);
  const allowed = permissions[key] === true;
  return (
    <span
      role="img"
      aria-label={`${key} ${allowed ? 'allowed' : 'denied'}`}
      className={`inline-flex w-24 justify-center rounded px-2 py-0.5 text-sm font-medium ${
        allowed ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-700'
      }`}
    >
      {allowed ? '✓ allowed' : '✕ denied'}
    </span>
  );
}

/** Every check and Permit's answer for the current user: the reason each card shows or not. */
function PermissionTable({ name, permissions }: { name: string; permissions: Permissions }) {
  return (
    <section className="mt-8 rounded bg-white p-6 shadow" aria-labelledby="permission-table">
      <h2 id="permission-table" className="text-xl font-semibold">
        What {name} may do
      </h2>
      <p className="mt-1 text-sm text-gray-600">
        Permit's answer to each check, from one request to the permission service's{' '}
        <code>/bulk</code> endpoint.
      </p>
      <table className="mt-4 w-full text-left text-sm">
        <thead>
          <tr className="border-b text-gray-600">
            <th className="py-2 font-medium">Resource</th>
            {COLUMNS.map((action) => (
              <th key={action} className="py-2 text-center font-medium">
                {action}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {RESOURCES.map((resource) => (
            <tr key={resource} className="border-b last:border-0">
              <th scope="row" className="py-2 font-medium">
                {resource}
              </th>
              {COLUMNS.map((action) => (
                <td key={action} className="py-2 text-center">
                  {ACTIONS[resource].includes(action) ? (
                    <Decision check={{ action, resource }} permissions={permissions} />
                  ) : (
                    <span className="text-gray-400" title={`${resource} has no ${action} action`}>
                      —
                    </span>
                  )}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </section>
  );
}

export default function Overview() {
  const { user } = useOutletContext<DashboardContext>();
  const { permissions, isLoading, error } = usePermissions(user.id);

  if (isLoading) {
    return <div>Loading...</div>;
  }

  if (error) {
    return <div role="alert">Error: {error}</div>;
  }

  return (
    <main className="flex flex-col p-6">
      <h1 className="text-2xl font-bold">Dashboard Overview</h1>
      <p className="mt-2 text-gray-600">
        Welcome to TaskFlow! Manage your projects and tasks efficiently.
      </p>

      {/* Summary cards: each shows only if Permit lets the user read its resource. */}
      <div className="mt-6 grid grid-cols-1 gap-4 md:grid-cols-3">
        {permissions['read:projects'] && (
          <div className="rounded bg-white p-4 shadow">
            <h2 className="text-lg font-semibold">Active Projects</h2>
            <p className="mt-2 text-3xl font-bold">8</p>
          </div>
        )}

        {permissions['read:tasks'] && (
          <div className="rounded bg-white p-4 shadow">
            <h2 className="text-lg font-semibold">Open Tasks</h2>
            <p className="mt-2 text-3xl font-bold">24</p>
          </div>
        )}

        {permissions['read:teams'] && (
          <div className="rounded bg-white p-4 shadow">
            <h2 className="text-lg font-semibold">Team Members</h2>
            <p className="mt-2 text-3xl font-bold">12</p>
          </div>
        )}
      </div>

      {/* Action cards: `read` shows the card, `create` (or `update`) its main button. */}
      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
        {permissions['read:projects'] && (
          <div className="rounded bg-white p-6 shadow">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold">Projects</h2>
              {permissions['create:projects'] && (
                <button className="rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700">
                  New Project
                </button>
              )}
            </div>
            <p className="mb-4 text-gray-600">Manage your project portfolio</p>
            <button className="w-full rounded border border-blue-600 py-2 text-center text-blue-600 hover:bg-blue-50">
              View All Projects
            </button>
          </div>
        )}

        {permissions['read:tasks'] && (
          <div className="rounded bg-white p-6 shadow">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold">Tasks</h2>
              {permissions['create:tasks'] && (
                <button className="rounded bg-green-600 px-3 py-1 text-sm text-white hover:bg-green-700">
                  Add Task
                </button>
              )}
            </div>
            <p className="mb-4 text-gray-600">Track and update your team's tasks</p>
            <button className="w-full rounded border border-green-600 py-2 text-center text-green-600 hover:bg-green-50">
              View All Tasks
            </button>
          </div>
        )}

        {permissions['read:teams'] && (
          <div className="rounded bg-white p-6 shadow">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold">Teams</h2>
              {permissions['create:teams'] && (
                <button className="rounded bg-purple-600 px-3 py-1 text-sm text-white hover:bg-purple-700">
                  Add Member
                </button>
              )}
            </div>
            <p className="mb-4 text-gray-600">Manage your team members and roles</p>
            <button className="w-full rounded border border-purple-600 py-2 text-center text-purple-600 hover:bg-purple-50">
              View Team
            </button>
          </div>
        )}

        {permissions['read:reports'] && (
          <div className="rounded bg-white p-6 shadow">
            <div className="mb-4 flex items-center justify-between">
              <h2 className="text-xl font-semibold">Reports</h2>
              {permissions['create:reports'] && (
                <button className="rounded bg-amber-600 px-3 py-1 text-sm text-white hover:bg-amber-700">
                  Generate Report
                </button>
              )}
            </div>
            <p className="mb-4 text-gray-600">Access performance metrics and analytics</p>
            <button className="w-full rounded border border-amber-600 py-2 text-center text-amber-600 hover:bg-amber-50">
              View Reports
            </button>
          </div>
        )}

        {permissions['read:settings'] && (
          <div className="rounded bg-white p-6 shadow">
            <h2 className="mb-4 text-xl font-semibold">Settings</h2>
            <p className="mb-4 text-gray-600">Configure system settings and preferences</p>
            {permissions['update:settings'] && (
              <button className="w-full rounded border border-gray-600 py-2 text-center text-gray-600 hover:bg-gray-50">
                Manage Settings
              </button>
            )}
          </div>
        )}
      </div>

      <PermissionTable name={user.name} permissions={permissions} />

      <div className="mt-8 rounded bg-gray-200 p-4">
        <h3 className="font-medium">Current Role: {roleLabel(user.role)}</h3>
        <p className="mt-2 text-sm text-gray-600">
          Every card and button on this page shows only when Permit allows it. Pick another user in
          the header to see the dashboard change. The roles and what they may do are in Permit, not
          in this code.
        </p>
      </div>
    </main>
  );
}
