import type { StudyTask } from '../../shared/model';
import { useLibrary } from '../stores/library';

export const submissionHint =
  '请确认已在教学平台或按要求交作业。这里只记录状态，不会上传文件。确认后将停止本项提醒。';

export const seriesSubmissionHint =
  '这会把整组作业（含未来各次）默认记为已提交并停止提醒。若只提交了一次，请在作业中心单独记录该次。';

export async function confirmSubmission(task: StudyTask) {
  const store = useLibrary();
  const guard = store.workspaceGuard();
  if (
    !(await store.confirm(
      '确认作业已提交？',
      '「' + task.title + '」' + (task.repeatRule ? '（仅本次）' : '') + '\n' + submissionHint,
      '确认已提交',
    ))
  )
    return false;
  if (store.isCurrentGuard(guard)) return true;
  store.error = '资料库已变化，请重新确认作业状态。';
  return false;
}
