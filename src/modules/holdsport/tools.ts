/** MCP tools for Holdsport (Danish sports clubs). */

import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { z } from 'zod';
import { formatCopenhagenDateTime } from '../../core/format.js';
import { fail, ok } from '../../core/result.js';
import {
  DECLINE_REASONS,
  HoldsportActivity,
  HoldsportClient,
  HoldsportError,
  memberName,
  userAnswerForActivity,
} from './client.js';

function renderActivity(a: HoldsportActivity): string {
  const when = a.starttime ? formatCopenhagenDateTime(a.starttime) : '?';
  const users = a.activities_users ?? [];
  const attending = users.filter((u) => u.status_code === 1 || /tilmeldt/i.test(u.status ?? '')).length;
  const declined = users.filter((u) => u.status_code === 2 || /afmeldt/i.test(u.status ?? '')).length;
  const unanswered = (a.no_rsvp ?? []).length;
  return `- [${a.id}] ${when} | ${a.name}${a.place ? ` @ ${a.place}` : ''} | ✓${attending} ✗${declined} ?${unanswered}`;
}

export function registerHoldsportTools(
  server: McpServer,
  opts: { writeEnabled: boolean; allowJoin?: boolean; allowDecline?: boolean; clientFactory?: () => HoldsportClient },
): void {
  const allowJoin = opts.allowJoin ?? opts.writeEnabled;
  const allowDecline = opts.allowDecline ?? opts.writeEnabled;
  const writeSummary =
    allowJoin && allowDecline
      ? 'enabled'
      : allowJoin
        ? 'enabled (holdsport_join only)'
        : allowDecline
          ? 'enabled (holdsport_decline only)'
          : 'disabled (read-only)';

  let cached: HoldsportClient | undefined;
  const getClient = () => {
    if (!cached) cached = opts.clientFactory ? opts.clientFactory() : HoldsportClient.fromEnv();
    return cached;
  };

  server.registerTool(
    'holdsport_status',
    {
      title: 'Holdsport account & teams status',
      description: 'Check Holdsport connectivity and list your teams and whether RSVP write tools are enabled.',
      inputSchema: {},
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async () => {
      try {
        const c = getClient();
        const teams = await c.teams();
        return ok(
          [
            `Holdsport login: ${c.username}`,
            `Teams (${teams.length}): ${teams.map((t) => `${t.name} [${t.id}]`).join(', ') || 'none'}`,
            `Write tools: ${writeSummary}`,
          ].join('\n'),
        );
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'holdsport_overview',
    {
      title: 'Holdsport digest across teams',
      description: 'Compact digest of upcoming activities, unanswered RSVPs, and unread messages/chat rooms across all your Holdsport teams.',
      inputSchema: {
        days: z.number().int().min(1).max(60).default(14),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ days }) => {
      try {
        const c = getClient();
        const teams = await c.teams();
        const nowMs = Date.now();
        const cutoff = nowMs + days * 86_400_000;
        const out: string[] = [];
        for (const t of teams) {
          const acts = (await c.activities(t.id)).filter((a) => {
            if (!a.starttime) return true;
            const ts = Date.parse(a.starttime);
            if (!Number.isFinite(ts)) return true;
            return ts >= nowMs - 3_600_000 && ts <= cutoff;
          });
          out.push(`## ${t.name} [${t.id}] (${acts.length} upcoming in ${days}d)`);
          out.push(...(acts.length ? acts.slice(0, 10).map(renderActivity) : ['- No upcoming activities.']));
        }
        const warnings: string[] = [];
        const msgs = await c.messages().catch((err: unknown) => {
          warnings.push(`Messages unavailable: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        });
        const unreadMsgs = msgs.filter((m) => m.unread);
        const rooms = await c.chatRooms().catch((err: unknown) => {
          warnings.push(`Chat rooms unavailable: ${err instanceof Error ? err.message : String(err)}`);
          return [];
        });
        const unreadRooms = rooms.filter((r) => r.unread);
        if (unreadMsgs.length) {
          out.push('', `Unread messages (${unreadMsgs.length}):`, ...unreadMsgs.slice(0, 5).map((m) => `- ${m.sender} (${m.when}): ${m.subject || m.text.slice(0, 80)}`));
        }
        if (unreadRooms.length) {
          out.push('', `Unread chat rooms (${unreadRooms.length}):`, ...unreadRooms.slice(0, 5).map((r) => `- ${r.name}: ${r.last}`));
        }
        if (warnings.length) {
          out.push('', ...warnings.map((w) => `Note: ${w}`));
        }
        return ok(out.join('\n') || 'No Holdsport teams or activities found.');
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'holdsport_activities',
    {
      title: 'List Holdsport team activities',
      description: 'List upcoming training and matches for a Holdsport team (by name or id).',
      inputSchema: {
        team: z.union([z.string(), z.number()]).describe('Team name (Danish æ/ø/å tolerant) or numeric ID'),
        limit: z.number().int().min(1).max(50).default(15),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ team, limit }) => {
      try {
        const c = getClient();
        const t = await c.findTeam(team);
        const acts = (await c.activities(t.id)).slice(0, limit);
        if (!acts.length) return ok(`No upcoming activities for ${t.name}.`);
        return ok([`Upcoming activities for ${t.name} [${t.id}]:`, ...acts.map(renderActivity)].join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  server.registerTool(
    'holdsport_messages',
    {
      title: 'Read Holdsport messages & chat rooms',
      description: 'Read the Holdsport message center and chat room summaries without marking anything as read.',
      inputSchema: {
        unreadOnly: z.boolean().optional(),
      },
      annotations: { readOnlyHint: true, openWorldHint: true },
    },
    async ({ unreadOnly }) => {
      try {
        const c = getClient();
        const msgs = (await c.messages()).filter((m) => !unreadOnly || m.unread);
        const rooms = (await c.chatRooms()).filter((r) => !unreadOnly || r.unread);
        const lines: string[] = ['## Message center'];
        lines.push(
          ...(msgs.length
            ? msgs.slice(0, 15).map((m) => `- ${m.unread ? '[UNREAD] ' : ''}${m.sender} (${m.when}): ${m.subject}\n  ${m.text.slice(0, 180)}`)
            : ['(none)']),
        );
        lines.push('', '## Chat rooms');
        lines.push(
          ...(rooms.length
            ? rooms.slice(0, 15).map((r) => `- ${r.unread ? '[UNREAD] ' : ''}${r.name} (${r.when}): ${r.last}`)
            : ['(none)']),
        );
        return ok(lines.join('\n'));
      } catch (e) {
        return fail(e);
      }
    },
  );

  if (allowJoin) {
    server.registerTool(
      'holdsport_join',
      {
        title: 'Sign up (Tilmeld) for a Holdsport activity',
        description: 'Sign up a member for a Holdsport activity. Previews first; pass confirm=true only after user approval.',
        inputSchema: {
          team: z.union([z.string(), z.number()]),
          activityId: z.number().int().positive(),
          user: z.union([z.string(), z.number()]).optional(),
          confirm: z.boolean().optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ team, activityId, user, confirm }) => {
        try {
          const c = getClient();
          const t = await c.findTeam(team);
          const member = await c.resolveUser(t.id, user);
          const act = await c.activity(t.id, activityId);
          if (!confirm) {
            return ok(`PREVIEW: Sign up ${memberName(member)} for "${act.name}" (${act.starttime ? formatCopenhagenDateTime(act.starttime) : '?'}) on ${t.name}. Pass confirm=true after user approval.`);
          }
          await c.join(activityId, member.id);
          const after = await c.activity(t.id, activityId);
          const verified = userAnswerForActivity(after, member.id);
          if (!verified || verified.trim().toLowerCase() !== 'tilmeldt') {
            throw new HoldsportError(
              `Sign-up for ${memberName(member)} (id=${member.id}) on "${act.name}" [${activityId}] could not be verified: current status is ${verified ?? 'Unanswered'}.`,
            );
          }
          return ok(`Signed up ${memberName(member)} (id=${member.id}) for "${act.name}" [${activityId}]. Verified status: ${verified}.`);
        } catch (e) {
          return fail(e);
        }
      },
    );
  }

  if (allowDecline) {
    server.registerTool(
      'holdsport_decline',
      {
        title: 'Decline (Afmeld) a Holdsport activity',
        description: `Decline a Holdsport activity with a required reason (e.g. ${DECLINE_REASONS.join(', ')}). Always acts as the logged-in account, skips if already declined, previews first, and verifies afterwards; pass confirm=true only after user approval.`,
        inputSchema: {
          team: z.union([z.string(), z.number()]),
          activityId: z.number().int().positive(),
          reason: z.string().trim().min(1).describe(`Reason to decline, e.g. ${DECLINE_REASONS.join(', ')}`),
          confirm: z.boolean().optional(),
        },
        annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: true },
      },
      async ({ team, activityId, reason, confirm }) => {
        try {
          const c = getClient();
          const t = await c.findTeam(team);
          const act = await c.activity(t.id, activityId);
          const authUid = await c.authenticatedUserId(t.id);
          let who = c.username;
          if (authUid !== undefined) {
            const members = await c.members(t.id).catch(() => []);
            const authMember = members.find((m) => m.id === authUid);
            who = authMember ? `${memberName(authMember)} (id=${authUid})` : `${c.username} (id=${authUid})`;
            const current = userAnswerForActivity(act, authUid);
            if (current && current.trim().toLowerCase() === 'afmeldt') {
              return ok(`Already declined (no change sent): ${who} is already Afmeldt for "${act.name}" [${activityId}] on ${t.name}.`);
            }
          }
          if (!confirm) {
            return ok(`PREVIEW: Decline "${act.name}" (${act.starttime ? formatCopenhagenDateTime(act.starttime) : '?'}) on ${t.name} for logged-in account ${who} with reason "${reason}". Pass confirm=true after user approval.`);
          }
          await c.decline(activityId, reason);
          let verifiedNote = 'Verified on website: not_attending.';
          if (authUid !== undefined) {
            const after = await c.activity(t.id, activityId).catch(() => undefined);
            const apiStatus = after ? userAnswerForActivity(after, authUid) : undefined;
            if (apiStatus && apiStatus.trim().toLowerCase() !== 'afmeldt') {
              throw new HoldsportError(
                `Decline for ${who} on "${act.name}" [${activityId}] could not be verified: current status is ${apiStatus}.`,
              );
            }
            if (apiStatus) verifiedNote = `Verified status: ${apiStatus}.`;
          }
          return ok(`Declined "${act.name}" [${activityId}] for ${who} with reason "${reason}". ${verifiedNote}`);
        } catch (e) {
          return fail(e);
        }
      },
    );
  }
}
