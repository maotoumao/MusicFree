/** 投放失败 / 意外断开的一句话说明：设备面板顶部红条与面板关着时的 toast 共用 */
import { t } from '@/i18n';

import type { CastProblem } from '@/core/cast';

export function castProblemText(problem: CastProblem): string {
    const reason = t(`cast.reason.${problem.code}`);
    return problem.kind === 'failed'
        ? t('cast.failed', { name: problem.name, reason })
        : t('cast.ended', { name: problem.name, reason });
}
