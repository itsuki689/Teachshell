import fs from 'node:fs/promises';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { Repository } from '../../electron/services/storage/repository.ts';
import { digestFile } from '../../electron/services/storage/atomic.ts';
/** Synthetic schema-compatible data as already persisted by old releases. No import service. */
export async function legacyWebsiteFixture(root: string) {
  const repo = await Repository.open(path.join(root, 'library'), { create: true });
  await repo.createCourse({ name: '旧版网站课程' });
  const courseID = repo.state.courses[0].id;
  for (const [name, content] of [['旧讲义.txt', 'version one'], ['新讲义.txt', 'version two']]) {
    const file = path.join(root, name);
    await fs.writeFile(file, content);
    await repo.importFiles([file], { courseID, copy: true });
  }
  const [first, current] = repo.state.materials;
  const connectionID = randomUUID().toUpperCase();
  const sourcePath = `teaching://${connectionID}/file:resource:91:lecture.txt`;
  const hashes = await Promise.all([first, current].map(async m => digestFile(await repo.resolveMaterial(m.id))));
  await repo.mutate(state => {
    state.teachingConnections = [{
      id: connectionID, courseID, remoteCourseID: '17', remoteTitle: '旧版网站课程', accountID: '99',
      timeZone: 'Asia/Shanghai', includeMaterials: true, includeAssignments: true,
      includeExperiments: true, includeHistory: false, messages: [], folders: [],
      items: [{ id: 'file:resource:91:lecture.txt', localID: current.id, title: '讲义', content: '', digest: hashes[1], ignored: false, submitted: false }],
      retainedUnknownMetadata: 'must survive',
    }];
    for (const [i,m] of state.materials.entries()) {
      m.sourcePath = sourcePath;
      m.teachingVersion = { role: i === 0 ? 'history' : 'current', digest: hashes[i] };
    }
  });
  await repo.savePlan({ title: '已导入作业', materialIDs: [current.id], courseID, content: '保留人工备注' });
  return { repo, first: first.id, current: current.id, connectionID };
}
