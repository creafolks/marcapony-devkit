/**
 * The rules for `"placement": "dashboard"`: an app the account's team uses
 * inside the Marcapony dashboard. It has no public address and works with team
 * data, so the fields that belong to a visitor-facing app are refused here
 * before the build. `accounts`, `signIn` and `signInScreen` are checked with
 * the sign-in fields.
 */

export interface DashboardFields {
  placement?: unknown
  dataAccess?: unknown
  portal?: unknown
  reservationInvites?: unknown
}

/** Every problem the file states for a dashboard app; empty for any other placement. */
export function dashboardProblems(config: DashboardFields): string[] {
  if (config.placement !== 'dashboard') return []
  const problems: string[] = []
  if (config.portal !== undefined) {
    problems.push(
      'portal does not apply to "placement": "dashboard": the owner sets the menu entry in the dashboard',
    )
  }
  if (config.dataAccess !== undefined && config.dataAccess !== 'team') {
    problems.push('a dashboard app works with team data: "dataAccess" is "team"')
  }
  if (config.reservationInvites === true) {
    problems.push('reservationInvites needs a public app: a dashboard app has no public address')
  }
  return problems
}
