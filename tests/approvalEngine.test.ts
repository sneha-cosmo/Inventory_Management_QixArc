import { describe, expect, it, vi } from 'vitest';
import { deepClone, parseSnapshot, planMerge, serializeSnapshot, validateSnapshot } from '../src/persistence/snapshot';
import { MemorySnapshotStorage, saveCurrentSnapshot } from '../src/persistence/snapshotStorage';
import { approvalBinding, readApprovalHistory, type ApprovalCommand } from '../src/rules/approvalWorkflow';
import { createApprovalEngine, type ApprovalPostingResult } from '../src/services/approvalEngine';
import { approvalFixture, approve, create, fixturePolicy, maker, post, reviewer, seedApproval, submit, viewer } from './approvalEngineFixtures';

describe('approval workflow contract', () => {
  it('validates legacy snapshots and canonicalizes plain payloads without forgiving malformed content', () => {
    expect(validateSnapshot(approvalFixture()).valid).toBe(true);
    expect(approvalBinding({ b: 1, a: 'x' })).toBe(approvalBinding({ a: 'x', b: 1 }));
    for (const payload of [undefined, Number.NaN, Array(1), { bad: 1n }, { bad: () => true }]) {
      expect(() => approvalBinding(payload)).toThrow(/Approval content/);
    }
  });

  it('records decisions without applying effects, then atomically posts and durably replays', async () => {
    const storage = new MemorySnapshotStorage();
    const planner = vi.fn(fixturePolicy().planPosting);
    const engine = await seedApproval(storage, fixturePolicy(planner));
    const approved = (await storage.load())!;
    expect(planner).not.toHaveBeenCalled();
    expect(readApprovalHistory(approved.data.approvalWorkflow).requests.get('fixture-approval')).toMatchObject({
      status: 'approved', revision: 3, ownerId: maker, approverId: reviewer, submittedRevision: 2, approvedRevision: 3
    });
    const result = await engine.execute(post);
    const saved = (await storage.load())!;
    expect(result).toMatchObject({ status: 'posted', revision: 4, replayed: false, effectIds: ['category:fixture-post'] });
    expect(saved.revision).toBe(5);
    expect(saved.data.categories).toHaveLength(approved.data.categories.length + 1);
    expect(saved.data.auditLogs[0]).toMatchObject({ id: result.auditId, operatorId: maker, action: 'Approval post' });
    expect(saved.data.approvalWorkflow?.events.at(-1)).toMatchObject({ auditId: result.auditId, actorId: maker, effectIds: result.effectIds });
    expect(parseSnapshot(serializeSnapshot(saved))).toMatchObject({ valid: true, snapshot: saved });
    const restarted = createApprovalEngine(storage, new Map([['fixture', fixturePolicy(planner)]]));
    expect(await restarted.execute(post)).toEqual({ ...result, replayed: true });
    expect(planner).toHaveBeenCalledTimes(1);
    expect(await storage.load()).toEqual(saved);
    await expect(restarted.execute({ ...post, actorId: reviewer })).rejects.toMatchObject({ code: 'conflict' });
    await expect(restarted.execute({ ...post, command: { ...post.command, commandId: 'new-post' } })).rejects.toMatchObject({ code: 'stale' });
  });

  it('uses persisted roles, prevents self-review even for admins, and requires an owner to edit', async () => {
    const storage = new MemorySnapshotStorage();
    await storage.save(approvalFixture());
    const engine = createApprovalEngine(storage, new Map([['fixture', fixturePolicy()]]));
    await expect(engine.execute({ ...create, actorId: viewer })).rejects.toMatchObject({ code: 'denied' });
    await expect(engine.execute({ ...create, actorId: 'forged-admin' })).rejects.toMatchObject({ code: 'denied' });
    await engine.execute({ ...create, actorId: reviewer });
    await expect(engine.execute(submit)).rejects.toMatchObject({ code: 'denied' });
    await engine.execute({ ...submit, actorId: reviewer });
    await expect(engine.execute(approve)).rejects.toMatchObject({ code: 'denied' });
    await expect(engine.execute({ ...approve, actorId: maker })).rejects.toMatchObject({ code: 'denied' });
    expect((await storage.load())!.revision).toBe(3);
  });

  it('rejects stale revisions and requires a new submission and decision after edits', async () => {
    const storage = new MemorySnapshotStorage();
    const engine = await seedApproval(storage);
    const revision: ApprovalCommand = {
      action: 'revise', commandId: 'revise', requestId: 'fixture-approval', expectedRevision: 3, payload: { count: 4 }
    };
    await expect(engine.execute({ actorId: maker, expectedSnapshotRevision: 3, command: revision })).rejects.toMatchObject({ code: 'stale' });
    await expect(engine.execute({ actorId: maker, expectedSnapshotRevision: 4, command: { ...revision, expectedRevision: 2 } }))
      .rejects.toMatchObject({ code: 'stale' });
    const revised = await engine.execute({ actorId: maker, expectedSnapshotRevision: 4, command: revision });
    expect(revised).toMatchObject({ status: 'draft', revision: 4 });
    const draft = (await storage.load())!;
    expect(readApprovalHistory(draft.data.approvalWorkflow).requests.get('fixture-approval')?.approvedRevision).toBeUndefined();
    await expect(engine.execute({ ...post, expectedSnapshotRevision: 5, command: {
      action: 'post', expectedRevision: 4, commandId: 'early-post', requestId: 'fixture-approval'
    } })).rejects.toMatchObject({ code: 'transition' });
  });

  it('records reasons on rejection and cancellation without permitting a subsequent posting', async () => {
    const storage = new MemorySnapshotStorage();
    await storage.save(approvalFixture());
    const engine = createApprovalEngine(storage, new Map([['fixture', fixturePolicy()]]));
    await engine.execute(create);
    await engine.execute(submit);
    const reject = { ...approve, command: { action: 'reject', commandId: 'reject', requestId: 'fixture-approval', expectedRevision: 2, reason: 'Missing lot evidence' } } as const;
    await expect(engine.execute({ ...reject, command: { ...reject.command, reason: ' ' } })).rejects.toMatchObject({ code: 'invalid' });
    expect(await engine.execute(reject)).toMatchObject({ status: 'rejected' });
    expect(await engine.execute({ actorId: maker, expectedSnapshotRevision: 4, command: {
      action: 'cancel', commandId: 'cancel', requestId: 'fixture-approval', expectedRevision: 3, reason: 'Withdrawn'
    } })).toMatchObject({ status: 'cancelled' });
    const snapshot = (await storage.load())!;
    expect(snapshot.data.approvalWorkflow?.events.map(event => event.command.action)).toEqual(['create', 'submit', 'reject', 'cancel']);
    expect(snapshot.data.auditLogs[0].details).toContain('Withdrawn');
  });

  it('rolls back thrown planners and rejects malformed or protected collection replacements', async () => {
    const storage = new MemorySnapshotStorage();
    const mutate = fixturePolicy(context => {
      context.snapshot.data.categories.length = 0;
      throw new Error('Missing evidence');
    });
    const engine = await seedApproval(storage, mutate);
    const before = await storage.load();
    await expect(engine.execute(post)).rejects.toThrow('Missing evidence');
    expect(await storage.load()).toEqual(before);
    const badResults = [
      { changes: { auditLogs: [] }, effectIds: ['audit:bad'] },
      { changes: { staff: [] }, effectIds: ['staff:bad'] },
      { changes: { categories: [undefined] }, effectIds: ['category:bad'] },
      { changes: { categories: [{ id: 'x', name: undefined }] }, effectIds: ['category:bad'] },
      { changes: { categories: [{ id: 'x', name: new Map() }] }, effectIds: ['category:bad'] },
      { changes: { categories: [] }, effectIds: ['dup', 'dup'] },
      { changes: { categories: before!.data.categories }, effectIds: ['category:phantom'] }
    ];
    for (const output of badResults) {
      const client = createApprovalEngine(storage, new Map([['fixture', fixturePolicy(() => output as ApprovalPostingResult)]]));
      await expect(client.execute(post)).rejects.toMatchObject({ code: 'invalid' });
      expect(await storage.load()).toEqual(before);
    }
  });

  it('refuses ordinary stale writes, including fabricated revision matches that discard approval history', async () => {
    const storage = new MemorySnapshotStorage();
    const before = approvalFixture();
    const engine = await seedApproval(storage);
    await engine.execute(post);
    const posted = (await storage.load())!;
    expect(await saveCurrentSnapshot(storage, { ...before, revision: 2 }, 1)).toBe(false);
    expect(await saveCurrentSnapshot(storage, { ...before, revision: 6 }, 5)).toBe(false);
    expect(await saveCurrentSnapshot(storage, { ...posted, revision: 6 }, 5)).toBe(true);
    expect((await storage.load())?.data).toEqual(posted.data);
  });

  it('rechecks the approver and posting actor against the current workspace', async () => {
    const storage = new MemorySnapshotStorage();
    const engine = await seedApproval(storage);
    const current = (await storage.load())!;
    const next = deepClone(current);
    next.revision++;
    next.data.staff.find(row => row.id === reviewer)!.role = 'viewer';
    expect(await saveCurrentSnapshot(storage, next, current.revision)).toBe(true);
    await expect(engine.execute({ ...post, expectedSnapshotRevision: next.revision })).rejects.toMatchObject({ code: 'denied' });
    expect(await storage.load()).toEqual(next);
  });

  it('blocks divergent additive backup histories and rejects changed bound content on import', async () => {
    const storage = new MemorySnapshotStorage();
    await seedApproval(storage);
    const current = (await storage.load())!;
    expect(planMerge(current, approvalFixture()).blockingErrors).toContain(
      'Backup approval histories differ. Adding records could separate a posting from its approval receipt.'
    );
    const tampered = deepClone(current);
    const cmd = tampered.data.approvalWorkflow?.events[0].command;
    if (cmd?.action !== 'create') throw new Error('The creation event is missing.');
    cmd.payload = { different: true };
    expect(validateSnapshot(tampered)).toMatchObject({ valid: false, errors: expect.arrayContaining([expect.stringMatching(/bound request/)]) });
  });
});
